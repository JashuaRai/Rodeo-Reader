// Moving a text block with its words (Edit Text; typed boxes in Add Text too), as Acrobat's
// Edit mode does: the pointer over a box's outline (outside its text) shows a move cursor; a
// drag there moves the block, a plain click selects it (arrows nudge, Delete removes, Escape
// or any other press deselects). See docs/briefs/W5-I-edit2.md, Part 2.
//
// The selection is this file's own state (never app.selObj): its keys act only while the
// page area has the keyboard and no dialog is open, and everything else that happens clears
// it (any press elsewhere, focus leaving the page area, a tool change, a tab switch, a
// checkpoint, an edit of its page, another drag).
import { registerFeature, dialogOpen } from '../features.js';
import { paintedBoxes } from './editboxes.js';
import { startGuides } from './guides.js';
import { freshModel, buildTextEdit, isConsumed } from '../textmodel.js';
import { objectBounds, layoutText } from '../render.js';
import { maskFromRect, clipMask } from '../raster.js';

const PAD = 2; // the painted outline's padding around a box (editboxes.css), CSS px
const REACH = 5; // how far beyond it a press still grabs the outline, CSS px
let ctx = null, app = null, ops = null, viewport = null;
let sel = null; // { page, v, box, id } (an object) or { page, v, box, ids, scan } (the page's lines)
let own = false; // one of this file's drags is live
let layer = null; // the selection's outline and handles
let committing = false; // a move or nudge is being applied (its own events don't clear; keys wait)
let interrupted = false; // something that clears the selection happened while it was applied: nothing is selected after
const nudge = { dx: 0, dy: 0 }; // arrows pressed meanwhile, applied once it is in

const same = (a, b) => !!a && !!b && a.page === b.page && (a.id ? a.id === b.id : !b.id && String(a.ids) === String(b.ids));

// The block whose outline is at page point u of view v: outside its painted box, at most
// REACH px beyond it, where the caret test takes nothing. null otherwise.
function outlineAt(v, u) {
  if (!app.isTextTool?.() || !v?.inner.isConnected) return null;
  const page = v.page, z = app.zoom;
  if (ops.textTarget(page, freshModel(page), u, false)) return null; // (the caret's: never an outline)
  const pad = PAD / z, reach = REACH / z;
  let best = null, bd = Infinity;
  for (const b of paintedBoxes(v)) {
    if (b.turn || (b.kind === 'object' && !b.block)) continue; // (turned text, pictures: not here)
    if (app.tool === 'addtext' && !b.obj) continue; // (Add Text: the boxes the user made)
    const x0 = b.x - pad, y0 = b.y - pad, x1 = b.x + b.w + pad, y1 = b.y + b.h + pad;
    const dx = Math.max(x0 - u.x, 0, u.x - x1), dy = Math.max(y0 - u.y, 0, u.y - y1);
    const d = Math.hypot(dx, dy);
    if (d > 0 && d <= reach && d < bd) (bd = d), (best = b);
  }
  return best && blockOf(v, best);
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
  const b = boxOf(sel), W = page.width, H = page.height, pc = (n, d) => ((n / d) * 100).toFixed(4) + '%';
  layer = Object.assign(document.createElement('div'), { className: 'bm-layer' });
  const o = objOf(sel);
  const handles = o?.kind === 'text' && !o.rot ? '<div class="bm-h w" data-bm="w"></div><div class="bm-h e" data-bm="e"></div>' : '';
  layer.innerHTML = `<div class="bm-sel" style="left:calc(${pc(b.x, W)} - ${PAD}px);top:calc(${pc(b.y, H)} - ${PAD}px);width:calc(${pc(b.w, W)} + ${2 * PAD}px);height:calc(${pc(b.h, H)} + ${2 * PAD}px)">${handles}</div>`;
  v.inner.appendChild(layer);
}
function select(blk) {
  sel = blk;
  paintSel();
}
function clear() {
  if (!sel && !layer) return;
  sel = null;
  paintSel();
}
// whatever clears the selection (a press elsewhere, focus, tool, tab, an edit): also while a
// move is being applied, so the moved block isn't selected afterwards, and pending nudges go
function drop() {
  if (committing) (interrupted = true), (nudge.dx = nudge.dy = 0);
  clear();
}
// visibly selected: its outline is on screen
const shown = () => !!sel && !!layer?.isConnected && sel.v.visible;

// ---------- moving ----------
// One queued edit, one checkpoint: the block is taken (a text object: as it is; the page's
// own lines: as opening them for editing takes them, unchanged; recognized lines on a scan:
// their picture, as a marquee lift), then put dx, dy away or on another page (to: a page
// point, with u0 the grab point). gone: Delete, nothing is put back.
function commit(blk, dx, dy, { to = null, u0 = null, gone = false } = {}) {
  const { page } = blk;
  committing = true;
  interrupted = false;
  clear(); // (no outline at the old place while it is applied; the moved block is selected after)
  return ops.mutate(async () => {
    if (!app.doc?.pages.includes(page)) return;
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
        o = await ops.liftSelectionNow({ page, mask }, false); // (its own checkpoint)
        o = { ...o, fromBlock: true };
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
    let at = { page, id: o.id };
    if (gone) page.objects = page.objects.filter((x) => x.id !== o.id), (at = null);
    else if (to && to.page !== page) {
      // dropped on another page: it goes there (the object move's rule)
      page.objects = page.objects.filter((x) => x.id !== o.id);
      const k = page.ptPerUnit / to.page.ptPerUnit;
      const n = ops.placeAt(o, k, to.u.x - (u0.x - o.x) * k, to.u.y - (u0.y - o.y) * k);
      to.page.objects = [...to.page.objects, n];
      ops.refresh(to.page);
      at = { page: to.page, id: n.id };
    } else ops.replaceObj(page, ops.translateObj(o, dx, dy));
    ops.refresh(page);
    return at;
  }, ops.here(page)).then((at) => new Promise((done) => setTimeout(() => {
    // (selected again once the edit's own events are out)
    committing = false;
    const v = at && app.views.get(at.page), o = at && at.page.objects.find((x) => x.id === at.id);
    if (!interrupted && v?.visible && o && app.isTextTool?.() && !app.drag && document.activeElement === viewport) select({ page: at.page, v, box: objectBounds(o), id: at.id });
    else clear();
    const { dx: nx, dy: ny } = nudge;
    nudge.dx = nudge.dy = 0;
    if (sel && (nx || ny)) commit(sel, nx, ny).catch(ctx.fail);
    done();
  }, 0)), (err) => {
    committing = false;
    clear();
    throw err;
  });
}

// The picture of the page's own lines that follows the pointer while they are dragged: cut
// from the rendered page, in a 1 px frame; their place covered with the paper colour around.
function linesPreview(v, b) {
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
  const z = app.zoom, place = (el) => Object.assign(el.style, { left: r.x * z + 'px', top: r.y * z + 'px', width: r.w * z + 'px', height: r.h * z + 'px' });
  const cover = Object.assign(document.createElement('div'), { className: 'bm-cover' });
  cover.style.background = `rgb(${paper})`;
  const pic = Object.assign(document.createElement('div'), { className: 'bm-moving' });
  pic.appendChild(c);
  place(cover);
  place(pic);
  v.inner.append(cover, pic);
  return { show: (dx, dy) => (pic.style.transform = `translate(${dx * z}px, ${dy * z}px)`), remove: () => (cover.remove(), pic.remove()) };
}
function objectPreview(v, id) {
  const rec = v.objEls.get(id), z = app.zoom;
  rec?.el.classList.add('bm-moving-obj');
  return {
    show: (dx, dy) => v.previewTransform(id, `translate(${dx * z}px, ${dy * z}px)`),
    remove: () => (v.previewTransform(id, ''), rec?.el.classList.remove('bm-moving-obj')),
  };
}

// A press on a block's outline: a pure drag (nothing changes until release; a cancel only
// drops the preview). Moved less than 3 px: a click, which selects the block.
function startMove(e, hit, blk) {
  const { page, v } = blk, u0 = hit.u, r0 = boxOf(blk), base = baselineOf(blk);
  const g = startGuides(page, v, r0, blk.id ? new Set([blk.id]) : null);
  let moved = false, d = { dx: 0, dy: 0 }, preview = null;
  const end = () => (g?.end(), preview?.remove(), (preview = null));
  own = true;
  paintSel();
  app.drag = {
    page,
    move: (ev) => {
      const u = v.toUnits(ev.clientX, ev.clientY), dx = u.x - u0.x, dy = u.y - u0.y;
      if (!moved && Math.hypot(dx, dy) * app.zoom < 3) return;
      if (!moved) (moved = true), (preview = blk.id ? objectPreview(v, blk.id) : linesPreview(v, r0));
      d = g ? g.move(r0, dx, dy, ev, base) : { dx, dy };
      preview.show(d.dx, d.dy);
    },
    up: (ev, h) => {
      if (moved) {
        const u = v.toUnits(ev.clientX, ev.clientY);
        d = g ? g.move(r0, u.x - u0.x, u.y - u0.y, ev, base) : { dx: u.x - u0.x, dy: u.y - u0.y };
      }
      end();
      own = false;
      if (!moved) return select(blk);
      const to = h && h.page !== page ? h : null;
      if (!to && Math.hypot(d.dx, d.dy) < 0.5) return select(blk); // (dropped where it was: nothing changes)
      return commit(blk, d.dx, d.dy, { to, u0 });
    },
    cancel: () => (end(), (own = false), paintSel()),
  };
}

// a pointer-down in a Text tool (app.js onPointerDown): ours if it is on a block's outline or
// on the selected block's side handle
function press(e, hit) {
  const side = e.target?.dataset?.bm;
  const blk = side && sel ? sel : outlineAt(hit.v, hit.u);
  if (!blk) return false;
  if (app.editor.isOpen) app.commitText();
  app.current = hit.page;
  viewport.focus({ preventScroll: true });
  if (side) {
    const target = { page: blk.page, id: blk.id };
    own = true;
    paintSel();
    ops.startWrapDrag(e, hit, side, target, (page, r) => setTimeout(() => {
      const v = app.views.get(page);
      if (!interrupted && v?.visible && app.isTextTool?.() && document.activeElement === viewport) select({ page, v, box: objectBounds(r), id: r.id });
    }, 0));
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
  startMove(e, hit, blk);
  return true;
}
// a pointer move in a Text tool, no button down (app.js onPointerMove): over an outline or
// the selected block's handle, the move (or resize) cursor and no hover outline
function hover(e, hit) {
  const side = e.target?.dataset?.bm;
  const on = !side && !!outlineAt(hit.v, hit.u);
  viewport.classList.toggle('over-block', on);
  return on || !!side;
}

function onKey(e) {
  if ((!sel && !committing) || e.isComposing) return;
  // (only the page area's own keys, no dialog, no drag, no editor or waiting text click)
  if (document.activeElement !== viewport || dialogOpen() || app.drag || app.editor.isOpen || document.querySelector('.type-ahead')) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (committing) {
    // (a nudge being applied: arrows add to the next one, Escape drops them; nothing else waits)
    if (arrows[e.key]) {
      const step = e.shiftKey ? 10 : 1;
      nudge.dx += arrows[e.key][0] * step;
      nudge.dy += arrows[e.key][1] * step;
    } else if (e.key === 'Escape') nudge.dx = nudge.dy = 0;
    else return;
  } else if (e.key === 'Escape') {
    clear();
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    if (!shown()) return;
    const blk = sel;
    clear();
    commit(blk, 0, 0, { gone: true }).catch(ctx.fail);
  } else if (arrows[e.key]) {
    if (!shown()) return;
    const step = e.shiftKey ? 10 : 1, [x, y] = arrows[e.key];
    commit(sel, x * step, y * step).catch(ctx.fail); // (no snapping for nudges)
  } else return;
  e.preventDefault();
  e.stopImmediatePropagation();
}

// A press anywhere that is not this block's outline or handle clears the selection.
function anyPress(e) {
  viewport.classList.remove('over-block');
  if (committing) drop(); // (a press while a move is applied: nothing is selected after it)
  if (!sel || e.target?.dataset?.bm) return;
  const hit = viewport.contains(e.target) && ops.pagePoint(e);
  if (hit && same(outlineAt(hit.v, hit.u), sel)) return;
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
    app.blockHover = hover;
    window.addEventListener('pointerdown', anyPress, true);
    window.addEventListener('keydown', onKey, true);
    // focus anywhere but the page area: no selection (its keys would go elsewhere)
    viewport.addEventListener('focusout', () => drop());
    window.addEventListener('focusin', (e) => e.target !== viewport && drop(), true);
    for (const ev of ['tool', 'tab-switch', 'pages-changed', 'doc-close']) c.on(ev, () => (drop(), (nudge.dx = nudge.dy = 0), viewport.classList.remove('over-block')));
    // (any checkpoint and any edit of its page, but this file's own move)
    c.on('history', () => !committing && clear());
    c.on('page-edited', (page) => !committing && sel?.page === page && clear());
    c.on('drag', (d) => (d ? !own && drop() : ((own = false), paintSel()))); // (own drag over: its selection back, unless it went)
    c.on('view-hidden', (page) => sel?.page === page && clear());
    c.on('zoom', () => sel && paintSel());
    // tests
    window.__lsBlocks = {
      selected: () => sel && { page: app.doc.pages.indexOf(sel.page), id: sel.id || null, ids: sel.ids || null, box: { ...boxOf(sel) }, shown: shown() },
      outlineAt: (i, x, y) => {
        const p = app.doc.pages[i], b = outlineAt(app.views.get(p), { x, y });
        return b && { id: b.id || null, ids: b.ids || null, box: b.box, scan: !!b.scan };
      },
    };
  },
});
