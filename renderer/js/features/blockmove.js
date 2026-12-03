// Moving a text block with its words (Edit Text; typed boxes in Add Text too), as Acrobat's
// Edit mode does: the pointer on a box's outline (or up to 8 px outside it, never on a glyph) shows a move cursor and a stronger outline; a drag there moves the block, a plain
// click selects it (arrows nudge, Delete removes, Escape or any other press deselects); a
// selected block moves from anywhere inside it. See docs/briefs/W5-I-edit2.md, Part 2.
//
// The selection is this file's own state (never app.selObj): its keys act only while the
// page area has the keyboard and no dialog is open, and everything else that happens clears
// it (any press elsewhere, focus leaving the page area, a tool change, a tab switch, a
// checkpoint, an edit of its page, another drag).
import { registerFeature, dialogOpen } from '../features.js';
import { boxesOf, paintedBoxes, within, OUT } from './editboxes.js';
import { moveDrag, GRAB, boxDist, TEXT_EDGE } from './dragmove.js';
import { freshModel, textModelFor, buildTextEdit, buildTextEdits, isConsumed, linesBox } from '../textmodel.js';
import { objectBounds, layoutText, areaRegion, rasterizeObject, withBox } from '../render.js';
import { keepAnchor } from '../texteditor.js';
import { makeCanvas, maskFromRect, clipMask } from '../raster.js';
import { scanTextIn, withScanText } from '../ocrpage.js';
import { uid } from '../model.js';

const PAD = 2; // the painted outline's padding around a box (editboxes.css), CSS px
let ctx = null, app = null, ops = null, viewport = null;
let sel = null; // { page, v, box, id } (an object) or { page, v, box, ids, scan } (the page's lines)
let own = false; // one of this file's drags is live
let layer = null; // the selection's outline and handles
let cur = null; // the block a move or nudge being applied started from (its view turns arrows into page units)
let committing = false; // a move or nudge is being applied (its own events don't clear; keys wait)
let interrupted = false; // something that clears the selection happened while it was applied: nothing is selected after
const nudge = { dx: 0, dy: 0 }; // arrows pressed meanwhile, applied once it is in
const blockTool = () => app.rectangleBlocks();
const canSelect = () => blockTool() || app.isTextTool?.();
const selectionControl = (el) => blockTool() && el?.closest?.('.sel-bar, #panel [data-keep][data-pcmd]');
const selectionFocus = (el) => el === viewport || selectionControl(el);

const same = (a, b) => a === b || (!!a && !!b && a.page === b.page && (a.id ? a.id === b.id : !b.id && String(a.ids) === String(b.ids)));

// is page point u on a glyph box (a line of the page's text, a line of a text object)? The
// caret's: a press there never grabs an outline.
function onGlyphs(page, u, but = null) {
  const has = (b) => u.x >= b.x && u.x <= b.x + b.w && u.y >= b.y && u.y <= b.y + b.h;
  for (const l of freshModel(page)?.lines || []) if (!isConsumed(page, l) && has(linesBox([l]))) return true;
  for (const o of page.objects) {
    if (o.kind !== 'text' || o.id === but || !has(objectBounds(o))) continue;
    if (o.rot) return true;
    const lay = layoutText(o), n = lay.lines.length;
    // (each line's own box: down to the next one's top, as wide as its text)
    for (let i = 0; i < n; i++) {
      const l = lay.lines[i], top = i ? (lay.lines[i - 1].baseline + l.baseline) / 2 - 0.3 * (l.baseline - lay.lines[i - 1].baseline) : lay.y;
      const bottom = i + 1 < n ? l.baseline + 0.4 * (lay.lines[i + 1].baseline - l.baseline) : lay.y + lay.h;
      if (has({ x: l.x, y: top, w: l.width, h: bottom - top })) return true;
    }
  }
  return false;
}
const padded = (b) => ({ x: b.x - PAD / app.zoom, y: b.y - PAD / app.zoom, w: b.w + (2 * PAD) / app.zoom, h: b.h + (2 * PAD) / app.zoom });
// The block whose outline is grabbed at page point u of view v: within the band around its
// painted outline (dragmove.js GRAB: the 1 px line and up to 8 px outside; inside it every press is
// the caret's), not on a glyph; of several,
// the one whose edge is nearest. Deep inside another box is that box's text, unless the block
// lies in it. null otherwise.
function outlineAt(v, u) {
  if (!app.isTextTool?.() || !v?.inner.isConnected) return null;
  const page = v.page, z = app.zoom, deep = [];
  let best = null, bd = Infinity;
  for (const b of paintedBoxes(v)) {
    if (b.turn || (b.kind === 'object' && !b.block)) continue; // (turned text, pictures: not here)
    const s = boxDist(padded(b), u, z);
    if (s <= -GRAB.in) deep.push(b);
    if (app.tool === 'addtext' && !b.obj) continue; // (Add Text: the boxes the user made)
    if (s > -GRAB.in && s <= GRAB.out && Math.abs(s) < bd) (bd = Math.abs(s)), (best = b);
  }
  if (!best || onGlyphs(page, u)) return null;
  const within = (a, o) => a.x >= o.x - 0.5 && a.y >= o.y - 0.5 && a.x + a.w <= o.x + o.w + 0.5 && a.y + a.h <= o.y + o.h + 0.5;
  if (deep.some((o) => !within(best, o))) return null;
  return blockOf(v, best);
}
// What a press at page point u moves: the selected block from anywhere inside it or in its band
// (another box's glyph there is still the caret's), else the block whose outline is there.
// { blk, inside: the selected block's interior, where a press that doesn't travel is a Text click }
function grabAt(v, u) {
  if (sel && v && sel.page === v.page && canSelect() && (app.tool !== 'addtext' || sel.id)) {
    const s = boxDist(padded(boxOf(sel)), u, app.zoom);
    if (s <= 0) return { blk: sel, inside: s <= -GRAB.in || onGlyphs(v.page, u) };
    if (s <= GRAB.out && !onGlyphs(v.page, u)) return { blk: sel, inside: false };
  }
  const blk = outlineAt(v, u);
  return blk && { blk, inside: false };
}
function blockOf(v, b) {
  const page = v.page, box = { x: b.x, y: b.y, w: b.w, h: b.h };
  if (b.obj) return page.objects.some((o) => o.id === b.obj) ? { page, v, box, id: b.obj } : null;
  const L = linesOf(page, b.ids);
  return L ? { page, v, box, ids: b.ids, scan: L[0].source === 'ocr' } : null;
}
// the model lines with these ids, all still there and untaken, else null
function linesOf(page, ids) {
  const m = freshModel(page);
  if (!m || !ids?.length) return null;
  const L = ids.map((id) => m.lines.find((l) => l.id === id));
  return L.every((l) => l && !isConsumed(page, l)) ? L : null;
}
const objOf = (blk) => blk.id && blk.page.objects.find((o) => o.id === blk.id);
function boxOf(blk) {
  const o = objOf(blk);
  return o ? objectBounds(o) : blk.box;
}
function baselineOf(blk) {
  const o = objOf(blk);
  if (o) return o.kind === 'text' && !o.rot ? o.y + layoutText(o).baseOff : null;
  return linesOf(blk.page, blk.ids)?.[0].baseline ?? null;
}

// ---------- the selection ----------
function paintSel() {
  layer?.remove();
  layer = null;
  if (!sel || own) return;
  const { page, v } = sel;
  if (!v.inner.isConnected || !app.doc?.pages.includes(page)) return void (sel = null);
  const b = boxOf(sel);
  layer = Object.assign(document.createElement('div'), { className: 'bm-layer' });
  const o = objOf(sel);
  // (the width handles: the middle of each side and the corners, a corner its side's)
  const handles = (o ? o.kind === 'text' && !o.rot : linesOf(page, sel.ids)) ? ['w', 'e', 'nw', 'ne', 'sw', 'se'].map((at) => `<div class="tb-h bm-h ${at}" data-bm="${at.includes('w') ? 'w' : 'e'}" title="Drag to change the box width"></div>`).join('') : '';
  layer.innerHTML = `<div class="bm-sel" style="${within(b, page, ...OUT)}">${handles}</div>`;
  v.inner.appendChild(layer);
}
function select(blk) {
  const changed = sel !== blk;
  sel = blk;
  paintSel();
  if (changed && blockTool()) app.renderPanel();
}
async function selectRange(v, area, live) {
  const { page } = v;
  const model = page.source.type === 'pdf' || page.ocr ? await textModelFor(app, page) : null;
  if (!live() || !v.visible) return;
  const pad = 1 / app.zoom;
  const x0 = area.x - pad, y0 = area.y - pad, x1 = area.x + area.w + pad, y1 = area.y + area.h + pad;
  const items = boxesOf(page, model, false, true)
    .filter((b) => b.x < x1 && b.x + b.w > x0 && b.y < y1 && b.y + b.h > y0)
    .map((b) => blockOf(v, b)).filter(Boolean);
  select(selectionOf(items));
}

function selectionOf(items) {
  if (items.length <= 1) return items[0] || null;
  const { page, v } = items[0], boxes = items.map(boxOf);
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  const box = { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
  return { page, v, box, items };
}
function clear() {
  if (!sel && !layer) return;
  select(null);
}
// whatever clears the selection (a press elsewhere, focus, tool, tab, an edit): also while a
// move is being applied, so the moved block isn't selected afterwards, and pending nudges go
function drop() {
  if (committing) (interrupted = true), (nudge.dx = nudge.dy = 0);
  clear();
}
// visibly selected: a piece of its drawn outline (one of the four border strips) or one of
// its handles is inside the viewport, and what is at that piece is the page area (nothing over
// it: a dialog, the Organize grid). Not the block's area: a big block can fill the view with
// none of its outline showing (r1, r2).
function shown() {
  if (!sel || !layer?.isConnected || !sel.v.visible || !app.doc?.pages.includes(sel.page)) return false;
  const box = layer.firstElementChild, b = box.getBoundingClientRect(), r = viewport.getBoundingClientRect();
  const L = r.left + viewport.clientLeft, T = r.top + viewport.clientTop, R = L + viewport.clientWidth, B = T + viewport.clientHeight;
  const bw = parseFloat(getComputedStyle(box).borderTopWidth) || 2;
  const pieces = [
    { left: b.left, right: b.right, top: b.top, bottom: b.top + bw },
    { left: b.left, right: b.right, top: b.bottom - bw, bottom: b.bottom },
    { left: b.left, right: b.left + bw, top: b.top, bottom: b.bottom },
    { left: b.right - bw, right: b.right, top: b.top, bottom: b.bottom },
    ...[...box.querySelectorAll('.bm-h')].map((h) => h.getBoundingClientRect()),
  ];
  for (const p of pieces) {
    const x0 = Math.max(p.left, L), x1 = Math.min(p.right, R), y0 = Math.max(p.top, T), y1 = Math.min(p.bottom, B);
    if (x1 <= x0 || y1 <= y0) continue;
    const el = document.elementFromPoint((x0 + x1) / 2, (y0 + y1) / 2);
    if (el && viewport.contains(el)) return true;
  }
  return false;
}
// the selection goes as soon as it isn't visibly selected any more (scrolled or zoomed out of
// view, covered, unmounted)
const keepIfShown = () => sel && !shown() && drop();

// ---------- moving ----------
// One queued edit, one checkpoint: the block is taken (a text object: as it is; the page's
// own lines: as opening them for editing takes them, unchanged; recognized lines on a scan:
// their picture, as a marquee lift), then put dx, dy away or on another page (to: a page
// point, with u0 the grab point). gone: Delete, nothing is put back.
function commit(blk, dx, dy, { to = null, u0 = null, gone = false, duplicate = false, lift = false } = {}) {
  const { page } = blk;
  committing = true;
  interrupted = false;
  cur = blk;
  clear(); // (no outline at the old place while it is applied; the moved block is selected after)
  return ops.mutate(async () => {
    if (!app.doc?.pages.includes(page)) return;
    // (never placed outside its page, r4: refused before anything changes)
    if (!gone) {
      const b = boxOf(blk);
      // (arrows: a block already at the page's edge goes no further)
      if (!u0) ({ dx, dy } = ops.boundStep(page, b, dx, dy, TEXT_EDGE));
      if (!u0 && !dx && !dy && !duplicate && !lift) return;
      const P = to ? to.page : page, k = to ? page.ptPerUnit / to.page.ptPerUnit : 1;
      const x = to ? to.u.x - (u0.x - b.x) * k : b.x + dx, y = to ? to.u.y - (u0.y - b.y) * k : b.y + dy;
      ops.assertOnPage(P, { kind: 'shape', x, y, w: b.w * k, h: b.h * k }, { from: P === page ? b : null });
    }
    if (blk.items || duplicate) return commitGroup(page, blk.items || [blk], dx, dy, to, u0, gone, duplicate);
    let o = objOf(blk);
    if (blk.id) {
      if (!o) return;
      app.history.push();
    } else {
      const L = linesOf(page, blk.ids);
      if (!L) return; // (taken or changed meanwhile)
      if (blk.scan) {
        const ws = page.workScale, b = blk.box, e = 1; // (1 unit around the ink)
        const { W, H } = ops.pageWork(page);
        const mask = clipMask(maskFromRect((b.x - e) * ws, (b.y - e) * ws, (b.w + 2 * e) * ws, (b.h + 2 * e) * ws), W, H);
        const said = scanTextIn(page, { x: b.x - e, y: b.y - e, w: b.w + 2 * e, h: b.h + 2 * e });
        o = await ops.liftSelectionNow({ page, mask }, false, { objects: false }); // (its own checkpoint; placed objects stay, r1)
        o = withScanText({ ...o, fromBlock: true }, said);
        ops.replaceObj(page, o);
      } else {
        app.history.push();
        let built;
        try {
          built = await ops.busy('Moving the text…', async () => (app.textMatchDelay && (await new Promise((r) => setTimeout(r, app.textMatchDelay))), buildTextEdit(page, L))); // (tests: a slow match)
        } catch (err) {
          app.history.revertLast(); // (nothing changed: the checkpoint goes too)
          throw err;
        }
        const { patches, obj } = built;
        if (!linesOf(page, blk.ids)) return app.history.revertLast();
        page.layers = [...page.layers, ...patches];
        page.objects = [...page.objects, obj];
        o = obj;
      }
    }
    // (the page's own lines: the text built from them can be a hair wider than their box; its last
    // letter stays on the page too. A box that hung over already: as it was)
    const r0 = boxOf(blk);
    const wide = (n, P) => {
      if (blk.id || blk.scan || (P === page && (r0.x < 0 || r0.x + r0.w > page.width))) return n;
      const b = objectBounds(n), x = Math.max(Math.min(b.x, P.width - b.w - 0.1), Math.min(0.1, b.x));
      return x === b.x || b.w > P.width ? n : ops.translateObj(n, x - b.x, 0);
    };
    let at = { page, id: o.id };
    if (gone) page.objects = page.objects.filter((x) => x.id !== o.id), (at = null);
    else if (to && to.page !== page) {
      // dropped on another page: it goes there (the object move's rule)
      page.objects = page.objects.filter((x) => x.id !== o.id);
      const k = page.ptPerUnit / to.page.ptPerUnit;
      const n = wide(ops.placeAt(o, k, to.u.x - (u0.x - o.x) * k, to.u.y - (u0.y - o.y) * k), to.page);
      to.page.objects = [...to.page.objects, n];
      ops.refresh(to.page);
      at = { page: to.page, id: n.id };
    } else ops.replaceObj(page, wide(ops.translateObj(o, dx, dy), page));
    ops.refresh(page);
    return at;
  }, ops.here(page)).then((at) => new Promise((done) => setTimeout(() => {
    // (selected again once the edit's own events are out)
    committing = false;
    const v = at && app.views.get(at.page);
    if (!interrupted && v?.visible && canSelect() && !app.drag && document.activeElement === viewport) {
      const ids = new Set(at.ids || [at.id]);
      select(selectionOf(at.page.objects.filter((o) => ids.has(o.id)).map((o) => ({ page: at.page, v, box: objectBounds(o), id: o.id }))));
    } else clear();
    const { dx: nx, dy: ny } = nudge;
    nudge.dx = nudge.dy = 0;
    if (sel && (nx || ny)) nudgeBy(sel, nx, ny);
    done();
  }, 0)), (err) => {
    committing = false;
    clear();
    throw err;
  });
}

async function blockParts(page, items, remove) {
  const runs = items.filter((b) => !b.id && !b.scan).map((b) => linesOf(page, b.ids));
  if (runs.includes(null) || items.some((b) => b.id ? !objOf(b) : !linesOf(page, b.ids))) return;
  const layers = [...page.layers], objects = [], taken = new Set();
  const built = runs.length ? await buildTextEdits(page, runs) : [];
  if (remove) for (const { patches } of built) layers.push(...patches);
  let j = 0;
  for (const block of items) {
    if (block.id) {
      objects.push(objOf(block));
      taken.add(block.id);
    } else if (block.scan) {
      const b = block.box, ws = page.workScale, e = 1, { W, H } = ops.pageWork(page);
      const rect = { x: b.x - e, y: b.y - e, w: b.w + 2 * e, h: b.h + 2 * e };
      const mask = clipMask(maskFromRect(rect.x * ws, rect.y * ws, rect.w * ws, rect.h * ws), W, H);
      const bare = { ...page, layers };
      const { piece } = await ops.selectionParts({ page: bare, mask }, !remove, { objects: false });
      if (remove) layers.push(await ops.fillPatch(bare, mask));
      objects.push(withScanText({ ...piece, fromBlock: true }, scanTextIn(page, rect)));
    } else objects.push(built[j++].obj);
  }
  return { layers, objects, taken };
}

async function commitGroup(page, items, dx, dy, to, u0, gone, duplicate) {
  const parts = await ops.busy(duplicate ? 'Duplicating…' : 'Moving the selection…', () => blockParts(page, items, !duplicate));
  if (!parts) return;
  const { layers, objects, taken } = parts;
  const target = to?.page || page, k = page.ptPerUnit / target.ptPerUnit;
  const moved = gone ? [] : objects.map((o) => {
    if (duplicate) o = { ...o, id: uid() };
    return target === page ? ops.translateObj(o, dx, dy)
      : ops.placeAt(o, k, to.u.x - (u0.x - o.x) * k, to.u.y - (u0.y - o.y) * k);
  });
  app.history.push();
  if (!duplicate) page.layers = layers;
  if (duplicate) {
    page.objects = [...page.objects, ...moved];
  } else if (target === page) {
    const movedById = new Map(moved.map((o) => [o.id, o]));
    page.objects = page.objects.flatMap((o) => taken.has(o.id) ? (movedById.has(o.id) ? [movedById.get(o.id)] : []) : [o]);
    page.objects.push(...moved.filter((o) => !taken.has(o.id)));
  } else {
    page.objects = page.objects.filter((o) => !taken.has(o.id));
    target.objects = [...target.objects, ...moved];
  }
  ops.refresh(page);
  if (target !== page) ops.refresh(target);
  return moved.length ? { page: target, ids: moved.map((o) => o.id) } : null;
}

async function copyBlocks(blk, cut) {
  const { page } = blk;
  const parts = await ops.mutate(() => {
    if (sel !== blk) return;
    return ops.busy('Copying…', () => blockParts(page, blk.items || [blk], false));
  }, ops.here(page));
  if (!parts?.objects.length) return false;
  await ops.copyObjects(page, parts.objects);
  if (cut && sel === blk) await commit(blk, 0, 0, { gone: true });
  return true;
}

// The picture of the page's own lines while they are dragged: cut from the rendered page, then
// drawn again at the screen's own resolution (sharp) once that is ready; their place on the page
// covered with the paper colour around (under the placed objects, as the result's patch is).
// Returns { picture: { canvas, rect }, sharp: Promise<picture>, cover(on) }.
function linesPicture(v, b) {
  const page = v.page, s = v.base.width / page.width, e = 2 / app.zoom;
  const r = { x: b.x - e, y: b.y - e, w: b.w + 2 * e, h: b.h + 2 * e };
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(r.w * s));
  c.height = Math.max(1, Math.round(r.h * s));
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(v.base, r.x * s, r.y * s, r.w * s, r.h * s, 0, 0, c.width, c.height);
  // the paper: the most common light colour along the cut's edge
  const d = g.getImageData(0, 0, c.width, c.height).data, count = new Map();
  for (let x = 0; x < c.width; x++) for (const y of [0, c.height - 1]) {
    const i = (y * c.width + x) * 4, key = `${d[i]},${d[i + 1]},${d[i + 2]}`;
    count.set(key, (count.get(key) || 0) + 1);
  }
  const paper = [...count].sort((a, b2) => b2[1] - a[1])[0]?.[0] || '255,255,255';
  // (in the page's own fractions: it follows the page through any zoom during the drag, r4)
  const z = app.zoom, cover = Object.assign(document.createElement('div'), { className: 'bm-cover' }), pc = (n, of) => (n / of) * 100 + '%';
  Object.assign(cover.style, { background: `rgb(${paper})`, left: pc(r.x, page.width), top: pc(r.y, page.height), width: pc(r.w, page.width), height: pc(r.h, page.height) });
  return {
    picture: { canvas: c, rect: r },
    sharp: areaRegion(page, r, z * (window.devicePixelRatio || 1)).then((canvas) => ({ canvas, rect: r })),
    cover: (on) => (on ? v.objs.before(cover) : cover.remove()),
  };
}

function groupPicture(blk) {
  const { v } = blk, scale = app.zoom * (window.devicePixelRatio || 1), e = 2 / app.zoom;
  const b = boxOf(blk), rect = { x: b.x - e, y: b.y - e, w: b.w + 2 * e, h: b.h + 2 * e };
  const parts = blk.items.map((block) => {
    const o = objOf(block);
    if (!o) return linesPicture(v, boxOf(block));
    const el = v.objEls.get(o.id)?.el;
    return { picture: rasterizeObject({ ...o, kept: null }, scale), cover: (on) => { if (el) el.style.visibility = on ? 'hidden' : ''; } };
  });
  const combine = (pictures) => {
    const canvas = makeCanvas(Math.max(1, Math.ceil(rect.w * scale)), Math.max(1, Math.ceil(rect.h * scale)));
    const g = canvas.getContext('2d');
    for (const p of pictures) g.drawImage(p.canvas, (p.rect.x - rect.x) * scale, (p.rect.y - rect.y) * scale, p.rect.w * scale, p.rect.h * scale);
    return { canvas, rect };
  };
  return {
    picture: combine(parts.map((p) => p.picture)),
    sharp: Promise.all(parts.map((p) => p.sharp || p.picture)).then(combine),
    cover: (on) => {
      parts.forEach((p) => p.cover(on));
      if (blk.items.some((block) => block.id)) v.setWhole(on || null);
    },
  };
}
// A press on a block's outline: a pure drag (nothing changes until release; a cancel only
// drops the preview). Moved less than 4 px: a click, which selects the block (inside the selected
// one: a Text click there). The move across
// the pages is dragmove.js's (r3): guides and the snap on the page under the pointer, the
// preview in one layer over the pages, the last frame's place is what lands.
function startMove(e, hit, blk, click = null) {
  const { page, v } = blk, u0 = hit.u, r0 = boxOf(blk), base = baselineOf(blk);
  let moved = false, md = null;
  const begin = () => {
    if (blk.id) {
      const o = objOf(blk), rec = v.objEls.get(blk.id);
      return moveDrag({ page, view: v, box: r0, grab: u0, base, skipIds: new Set([blk.id]), framed: true, text: true, picture: rasterizeObject({ ...o, kept: null }, app.zoom * (window.devicePixelRatio || 1)), hide: (on) => (rec && (rec.el.style.visibility = on ? 'hidden' : ''), v.setWhole(on ? blk.id : null)) });
    }
    const lp = blk.items ? groupPicture(blk) : linesPicture(v, r0);
    const d = moveDrag({ page, view: v, box: r0, grab: u0, base, framed: true, text: true, skipIds: new Set(blk.items?.map((b) => b.id).filter(Boolean)), picture: lp.picture, hide: lp.cover });
    lp.sharp.then((p) => app.drag && d.setPicture(p), () => {});
    return d;
  };
  own = true;
  paintSel();
  app.drag = {
    page,
    move: (ev) => {
      const u = v.toUnits(ev.clientX, ev.clientY);
      if (!moved && Math.hypot(u.x - u0.x, u.y - u0.y) * app.zoom < GRAB.start) return;
      moved = true;
      (md ||= begin()).frame(ev.clientX, ev.clientY, ev.ctrlKey, ev.shiftKey);
    },
    up: (ev) => {
      const L = md?.release(ev.clientX, ev.clientY, ev.ctrlKey, ev.shiftKey);
      md?.end();
      own = false;
      // (at once, its keys taken from the next one typed)
      if (!moved) return click ? (clear(), void Promise.resolve(click()).catch(ctx.fail)) : select(blk);
      if (!L) return void paintSel(); // (released where no page is: cancelled, nothing changes, r4)
      const to = L.page !== page ? md.hit() : null, dx = L.rect.x - r0.x, dy = L.rect.y - r0.y;
      if (!to && Math.hypot(dx, dy) < 0.5) return select(blk); // (dropped where it was: nothing changes)
      return commit(blk, dx, dy, { to, u0 });
    },
    cancel: () => (md?.end(), (own = false), paintSel()),
  };
}

// The open editor's edge (its outline, and around it as any box's; over other text only as far as its
// painted halo): a drag moves the box, the text and the caret stay as they are and the editor open,
// what it holds is committed as ever at the end. A press that doesn't travel is one in the text.
const HALO = 4;
function openEdge(e, hit) {
  const ed = app.editor, a = ed.active;
  if (!a || !app.isTextTool?.() || a.page !== hit?.page || e.target?.closest?.('.text-editor, .ed-h')) return false;
  const s = ed.edgeDist(e.clientX, e.clientY, OUT);
  return s != null && s <= GRAB.out && (s <= HALO || (!onGlyphs(a.page, hit.u, a.obj.id) && !outlineAt(hit.v, hit.u)));
}
function openPress(e, hit) {
  if (e.button !== 0 || e.target?.dataset?.bm || !openEdge(e, hit)) return false;
  const ed = app.editor, a = ed.active, { page, view } = a, u0 = hit.u, at = { x: e.clientX, y: e.clientY }, extend = e.shiftKey;
  let md = null, box = null;
  const begin = () => {
    let o = withBox({ ...a.obj, kept: null, lines: ed.current() });
    if (a.anchor) o = keepAnchor(o, a.anchor);
    box = objectBounds(o);
    return moveDrag({ page, view, box, grab: u0, base: o.rot ? null : o.y + layoutText(o).baseOff, skipIds: new Set([o.id]), framed: true, text: true, picture: rasterizeObject(o, app.zoom * (window.devicePixelRatio || 1)), hide: (on) => (a.box.style.opacity = on ? 0 : '') }); // (not hidden: the caret would go)
  };
  app.drag = {
    page,
    move: (ev) => {
      if (ed.active !== a) return;
      const u = view.toUnits(ev.clientX, ev.clientY);
      if (!md && Math.hypot(u.x - u0.x, u.y - u0.y) * app.zoom < GRAB.start) return;
      (md ||= begin()).frame(ev.clientX, ev.clientY, ev.ctrlKey, ev.shiftKey);
    },
    up: (ev) => {
      const L = md?.release(ev.clientX, ev.clientY, ev.ctrlKey, ev.shiftKey);
      md?.end();
      if (ed.active !== a) return;
      a.el.focus({ preventScroll: true });
      if (!md) return app.openOtherTextAt(e, a) ?? ed.placeCaret(at.x, at.y, extend);
      ed.restoreSelection();
      if (!L || L.page === page) return L && ed.moveBy(L.rect.x - box.x, L.rect.y - box.y);
      // (dropped on another page: the edit is committed, then the box moved there, as a box not open)
      const to = md.hit(), id = a.obj.id;
      const go = (done) => {
        if (done === false || !page.objects.some((o) => o.id === id)) return;
        const r = objectBounds(page.objects.find((o) => o.id === id));
        return commit({ page, v: view, box: r, id }, 0, 0, { to, u0 });
      };
      const done = app.finishText(); // (after its face loads, if one is loading)
      return done?.then ? done.then(go) : go(done);
    },
    cancel: () => md?.end(),
  };
  return true;
}

// The page's own lines (a scan's recognized ones too) for a width drag: read as opening them for
// editing reads them, nothing on the page until the release, which puts them there re-wrapped.
function linesWidth(blk, done) {
  const { page, v } = blk, L = linesOf(page, blk.ids), lp = linesPicture(v, boxOf(blk));
  let covered = false;
  return {
    box: boxOf(blk),
    load: async () => (app.textMatchDelay && (await new Promise((r) => setTimeout(r, app.textMatchDelay))), buildTextEdit(page, L)), // (tests: a slow match)
    cover: (on) => on !== covered && lp.cover((covered = on)),
    commit: (result, { patches }) => {
      if (!app.doc?.pages.includes(page) || !linesOf(page, blk.ids)) return; // (taken or changed meanwhile)
      app.history.push();
      page.layers = [...page.layers, ...patches];
      page.objects = [...page.objects, result];
      ops.refresh(page);
      done(page, result);
    },
  };
}

// a pointer-down in a Text tool (app.js onPointerDown): ours if it is on a block's outline or
// on the selected block's side handle
function press(e, hit) {
  const side = e.target?.dataset?.bm;
  paintHover(null);
  const g = side && sel ? { blk: sel } : grabAt(hit.v, hit.u), blk = g?.blk;
  if (!blk) return false;
  // (an edit whose face is still loading ends once it has loaded; the press is spent on that)
  if (app.editor.isOpen && (app.editor.active.fontRefit ? (app.finishText(), true) : app.commitText() === false)) return true;
  app.current = hit.page;
  viewport.focus({ preventScroll: true });
  if (side) {
    const target = { page: blk.page, id: blk.id };
    own = true;
    paintSel();
    const done = (page, r) => setTimeout(() => {
      const v = app.views.get(page);
      if (!interrupted && v?.visible && canSelect() && document.activeElement === viewport) select({ page, v, box: objectBounds(r), id: r.id });
    }, 0);
    ops.startWrapDrag(e, hit, side, target, done, blk.id ? null : linesWidth(blk, done));
    if (!app.drag) return (own = false), paintSel(), true;
    // (a pure drag here, nothing changes until release: its commit goes through the edit queue,
    // owned by its page, as the Move tool's handle commit does; selected again after it, as a move)
    const d = app.drag, up = d?.up;
    if (up) d.up = (...a) => {
      committing = true;
      interrupted = false;
      clear();
      return ops.mutate(() => up(...a), ops.here(target.page)).finally(() => setTimeout(() => (committing = false), 0));
    };
    return true;
  }
  startMove(e, hit, blk, g.inside && !blockTool() ? () => ops.textToolDown(e, hit, { released: true }) : null);
  return true;
}
// a pointer move in a Text tool, no button down (app.js onPointerMove): over an outline or
// the selected block's handle, the move (or resize) cursor and no hover outline
function hover(e, hit, ask = true) {
  if (!ask || !hit) return void (viewport.classList.remove('over-block'), paintHover(null)); // (not asked: no move cursor left behind, r1)
  const side = e.target?.dataset?.bm;
  if (!side && openEdge(e, hit)) return viewport.classList.add('over-block'), paintHover(null), true;
  const g = side ? null : grabAt(hit.v, hit.u);
  viewport.classList.toggle('over-block', !!g);
  paintHover(g && g.blk !== sel ? g.blk : null);
  return !!g || !!side;
}
// the stronger outline of the block a press here would move
let hoverEl = null, hoverBlk = null;
function paintHover(blk) {
  if (blk && same(blk, hoverBlk) && hoverEl?.isConnected) return;
  hoverEl?.remove();
  (hoverEl = null), (hoverBlk = blk);
  if (!blk) return;
  hoverEl = Object.assign(document.createElement('div'), { className: 'bm-hover' });
  hoverEl.style.cssText = within(boxOf(blk), blk.page, ...OUT);
  blk.v.inner.appendChild(hoverEl);
}

// an arrow's move: as far as the page goes (a block at its edge stays, selected, nothing recorded)
function nudgeBy(blk, dx, dy) {
  const b = boxOf(blk), k = ops.keepOn(blk.page, { ...b, x: b.x + dx, y: b.y + dy }, b);
  if (Math.abs(k.x - b.x) > 1e-6 || Math.abs(k.y - b.y) > 1e-6) commit(blk, k.x - b.x, k.y - b.y).catch(ctx.fail);
}
// An arrow's move in the page's units: the screen direction (a rotated page turns it), `pt`
// points long whatever the page's unit (an image page's pixels), r1
function nudgeUnits(blk, [x, y], pt) {
  const v = blk.v, a = v.toUnits(0, 0), b = v.toUnits(x, y);
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1, k = pt / (blk.page.ptPerUnit || 1) / len;
  return { dx: (b.x - a.x) * k, dy: (b.y - a.y) * k };
}
function onKey(e) {
  if ((!sel && !committing) || e.isComposing) return;
  // (only the page area's own keys, no dialog, no drag, no editor or waiting text click)
  if (document.activeElement !== viewport || dialogOpen() || app.drag || app.editor.isOpen || document.querySelector('.type-ahead')) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (committing) {
    // (a nudge being applied: arrows add to the next one, Escape drops them; Delete and
    // Backspace do nothing until it is in and selected again)
    if (arrows[e.key]) {
      const d = nudgeUnits(cur, arrows[e.key], e.shiftKey ? 10 : 1);
      nudge.dx += d.dx;
      nudge.dy += d.dy;
    } else if (e.key === 'Escape') nudge.dx = nudge.dy = 0;
    else if (e.key !== 'Delete' && e.key !== 'Backspace') return;
  } else if (e.key === 'Escape') {
    clear();
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (!shown()) return;
    const blk = sel;
    clear();
    commit(blk, 0, 0, { gone: true }).catch(ctx.fail);
  } else if (arrows[e.key]) {
    if (!shown()) return;
    const d = nudgeUnits(sel, arrows[e.key], e.shiftKey ? 10 : 1);
    nudgeBy(sel, d.dx, d.dy); // (no snapping for nudges)
  } else return;
  e.preventDefault();
  e.stopImmediatePropagation();
}

// A press anywhere that is not this block's outline or handle clears the selection.
function anyPress(e) {
  if (e.target?.closest?.('[data-keep]') || ops.onScrollbar(e)) return; // (a scrollbar, the appearance's or the inspector's switch: nothing ends)
  viewport.classList.remove('over-block');
  paintHover(null);
  if (committing) drop(); // (a press while a move is applied: nothing is selected after it)
  if (!sel || e.target?.dataset?.bm) return;
  const hit = viewport.contains(e.target) && ops.pagePoint(e);
  if (hit && same(grabAt(hit.v, hit.u)?.blk, sel)) return;
  drop();
}

registerFeature({
  id: 'blockmove',
  css: true,
  init(c) {
    ctx = c;
    app = c.app;
    ops = app.blockOps;
    viewport = document.getElementById('viewport');
    app.blockPress = press;
    app.selectBlockRange = selectRange;
    app.openPress = openPress;
    app.blockHover = hover;
    app.blockSelection = () => blockTool() ? sel : null;
    app.copyBlocks = copyBlocks;
    app.selectPastedBlocks = (page, objects) => {
      const v = app.views.get(page);
      if (!blockTool() || !v?.visible) return false;
      queueMicrotask(() => {
        if (!blockTool() || app.views.get(page) !== v || !v.visible) return;
        if (app.selObj) app.selectObject(null);
        select(selectionOf(objects.map((o) => ({ page, v, box: objectBounds(o), id: o.id }))));
      });
      return true;
    };
    app.blockAction = (cmd, blk) => {
      if (!blockTool() || sel !== blk) return;
      viewport.focus({ preventScroll: true });
      if (cmd === 'liftMove') {
        if ((blk.items || [blk]).some((b) => !b.id)) return commit(blk, 0, 0, { lift: true });
      } else if (cmd === 'duplicate') return commit(blk, 10 / app.zoom, 10 / app.zoom, { duplicate: true });
      else if (cmd === 'delete') return commit(blk, 0, 0, { gone: true });
    };
    app.blockGrabs = (v, u) => !!grabAt(v, u); // (app.js viewFromPoint: its band reaches off the page)
    window.addEventListener('pointerdown', anyPress, true);
    window.addEventListener('keydown', onKey, true);
    viewport.addEventListener('focusout', (e) => !selectionFocus(e.relatedTarget) && drop());
    window.addEventListener('focusin', (e) => !selectionFocus(e.target) && drop(), true);
    for (const ev of ['tool', 'tab-switch', 'pages-changed', 'doc-close']) c.on(ev, () => (drop(), (nudge.dx = nudge.dy = 0), viewport.classList.remove('over-block'), paintHover(null)));
    // (any checkpoint and any edit of its page, but this file's own move)
    c.on('history', () => !committing && clear());
    for (const ev of ['history', 'page-edited', 'view-hidden', 'drag']) c.on(ev, () => paintHover(null));
    c.on('page-edited', (page) => !committing && sel?.page === page && clear());
    c.on('drag', (d) => (d ? !own && drop() : ((own = false), paintSel()))); // (own drag over: its selection back, unless it went)
    c.on('view-hidden', (page) => sel?.page === page && clear());
    c.on('zoom', () => sel && (paintSel(), setTimeout(keepIfShown, 0)));
    viewport.addEventListener('scroll', () => keepIfShown(), { passive: true });
    window.addEventListener('resize', () => setTimeout(keepIfShown, 0));
    // any command (the native menu, a toolbar button, a shortcut) clears it before it runs, r1
    app.blockClear = () => drop();
    // tests
    window.__lsBlocks = {
      selected: () => sel && { page: app.doc.pages.indexOf(sel.page), id: sel.id || null, ids: sel.ids || null, box: { ...boxOf(sel) }, items: sel.items?.length, shown: shown() },
      grabAt: (i, x, y) => {
        const g = grabAt(app.views.get(app.doc.pages[i]), { x, y });
        return g && { id: g.blk.id || null, ids: g.blk.ids || null, inside: !!g.inside };
      },
      hovered: () => hoverBlk && hoverEl?.isConnected && { id: hoverBlk.id || null, ids: hoverBlk.ids || null },
      outlineAt: (i, x, y) => {
        const p = app.doc.pages[i], b = outlineAt(app.views.get(p), { x, y });
        return b && { id: b.id || null, ids: b.ids || null, box: b.box, scan: !!b.scan };
      },
    };
  },
});
