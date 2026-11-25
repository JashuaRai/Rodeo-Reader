// Show Editable Boxes (View menu): with the Text tool, every block a click would open is
// outlined on the pages in view, as Acrobat's edit mode does. What a box is comes from
// the click's own functions (textmodel.js editableRun / linesBox, render.js objectBounds),
// so a box is exactly what a click inside it opens. See docs/briefs/W4-H-editmode.md.
import { registerFeature } from '../features.js';
import { textModelFor, hasPixelEdits, editableRun, linesBox, isConsumed, releaseModel, upright, runFrame, reskewPoint, boxed, modelListeners, hitLine } from '../textmodel.js';
import { objectBounds } from '../render.js';

const KEY = 'editBoxes';
let ctx, app;
let on = true;
try { on = localStorage.getItem(KEY) !== '0'; } catch {}
let alt = false; // ⌥ held: single lines, as the click and the hover
const layers = new Map(); // view -> { el, boxes: [{ x, y, w, h, kind }] }, mounted views only
const want = new Set(); // views waiting for their boxes
let running = false;
const tries = new WeakMap(); // view -> reads in a row that found the page changed again

const active = () => on && !!app.isTextTool?.() && !!app.doc; // (Edit Text and Add Text, w5-i)
// the page has (or may get) model lines that get boxes: PDF pages, and image pages with
// Recognize Text's results (lines a single click recognized get no box: release behaviour)
const hasText = (page) => page.source.type === 'pdf' || !!page.ocr;
// the model as the click would see it now, without waiting (null: not read yet)
function readyModel(page) {
  const m = page._textModel;
  if (!m || (page.ocr && m.ocrOf !== page.ocr) || (!page.ocr && m.ocrOf)) return null;
  return !hasPixelEdits(page) || m.lines.every((l) => l._ink) ? m : null;
}

// The boxes of one page, in page units.
export function boxesOf(page, model, single = alt, allObjects = false) {
  const out = [];
  if (model) {
    const seen = new Set();
    for (const ln of model.lines) {
      if (seen.has(ln) || isConsumed(page, ln)) continue; // (a line an edit took: its object has the box)
      // (a line that won't open, part of it erased or covered, gets nothing: what the user
      // took out leaves no outline behind; a click there starts a new text box, as before)
      const run = editableRun(page, ln, single);
      if (!run) continue;
      for (const l of run) seen.add(l);
      if (!boxed(page, run)) continue; // (recognized by a single click: no box, as released)
      // (turned text, not a multiple of 90 degrees: its own turned rectangle, as the click
      // only opens it on its lines; turn: { x, y, w, h, deg } placed from its top-left corner)
      const f = !upright(run) && runFrame(run), o = f && reskewPoint(f.x, f.top, f.angle);
      out.push({ ...linesBox(run), kind: 'text', ids: run.map((l) => l.id), ...(f && { turn: { x: o.x, y: o.y, w: f.w, h: f.h, deg: (f.angle * 180) / Math.PI, origin: '0 0' } }) });
    }
  }
  const ed = app.editor?.active;
  for (const o of page.objects) {
    if (ed?.page === page && ed.obj?.id === o.id) continue; // (the editor has its own frame)
    // (a turned object: its own turned box, turned about its middle as the object is)
    const turned = o.rot && Math.abs(Math.sin((o.rot * Math.PI) / 90)) > 0.02;
    out.push({ ...objectBounds(o), kind: o.kind === 'text' ? 'text' : 'object', ...((allObjects || o.kind === 'text') && { obj: o.id }), ...(o.fromBlock && { obj: o.id, block: true }), ...(turned && { turn: { x: o.x, y: o.y, w: o.w, h: o.h, deg: o.rot, origin: 'center' } }) });
  }
  return out;
}

// The boxes painted on view v now (page units), for the outline hit test and the guides
// (w5-i); [] while hidden (a drag) or not drawn.
export function paintedBoxes(v) {
  const rec = layers.get(v);
  return rec && rec.el.isConnected ? rec.boxes : [];
}

// Where an outline `pad` CSS px around box b (`padY` above and below) lies on its page: none of it past
// the page's edge.
export const OUT = [6, 3]; // a text box's line, off its letters (the hover, the selection and the open box lie there too)
export function within(b, page, pad, padY = pad) {
  const side = (n, d, p = pad) => `max(0px, calc(${((n / d) * 100).toFixed(4)}% - ${p}px))`;
  return `left:${side(b.x, page.width)};top:${side(b.y, page.height, padY)};right:${side(page.width - b.x - b.w, page.width)};bottom:${side(page.height - b.y - b.h, page.height, padY)}`;
}
function paint(v, model) {
  const page = v.page;
  let rec = layers.get(v);
  if (!rec) layers.set(v, (rec = { el: Object.assign(document.createElement('div'), { className: 'eb-layer' }), boxes: [] }));
  if (rec.el.parentNode !== v.inner) v.inner.appendChild(rec.el);
  rec.boxes = boxesOf(page, model);
  const W = page.width, H = page.height, pc = (n, d) => ((n / d) * 100).toFixed(4) + '%';
  // (percent of the page: zoom moves nothing; a text box's line OUT from its ink, an object's 2 CSS px, up to the page's edge)
  rec.el.innerHTML = rec.boxes.map((b) => {
    if (!b.turn) return `<div class="eb-${b.kind}" style="${b.kind === 'text' ? within(b, page, ...OUT) : within(b, page, 2)}"></div>`;
    const r = b.turn, [dx, dy] = b.kind === 'text' ? OUT : [2, 2];
    // (a turned box: placed unturned, then turned about its corner or middle; its line in its own frame)
    const turn = `;transform-origin:${r.origin === 'center' ? 'center' : `${dx}px ${dy}px`};transform:rotate(${r.deg.toFixed(3)}deg)`;
    return `<div class="eb-${b.kind}" style="left:calc(${pc(r.x, W)} - ${dx}px);top:calc(${pc(r.y, H)} - ${dy}px);width:calc(${pc(r.w, W)} + ${2 * dx}px);height:calc(${pc(r.h, H)} + ${2 * dy}px)${turn}"></div>`;
  }).join('');
}
// (and the text model this feature caused, by the warm list's rule: textmodel.js releaseModel)
function drop(v) {
  want.delete(v);
  const rec = layers.get(v);
  if (rec) rec.el.remove(), layers.delete(v);
  releaseModel(app, v.page); // (a model still being read goes when the read is done)
}
// (a page's boxes taken off, its layer kept)
function hide(v) {
  const rec = layers.get(v);
  if (rec) (rec.el.innerHTML = ''), (rec.boxes = []);
}
// A drag in progress (a move, a resize or turn handle, a text box's side handle, a lasso or
// marquee, the remove brush, a box being drawn out with the Text tool, a pan): the boxes in
// view are hidden, since what lies under the drag is changing (a carried piece can land on
// another page: all of them); when it ends or is cancelled they are drawn again from the
// pages as they are then.
let dragging = false;
function onDrag(d) {
  const was = dragging;
  dragging = !!d;
  if (dragging) for (const v of layers.keys()) hide(v);
  else if (was) updateAll();
}
function dropAll() {
  for (const v of [...layers.keys()]) drop(v);
  want.clear();
}

// A page's boxes now if its model is ready, else once it is read.
function update(v) {
  if (!active() || !v.visible) return drop(v);
  if (dragging) return hide(v); // (drawn again when the drag ends, from the page as it is then)
  v.page._dropWanted = false; // (back in view: a release still waiting on a read is off)
  const m = hasText(v.page) ? readyModel(v.page) : null;
  if (m || !hasText(v.page)) return paint(v, m);
  // (the page changed and its model is being read: no boxes from before the change meanwhile)
  const rec = layers.get(v);
  if (rec) (rec.el.innerHTML = ''), (rec.boxes = []);
  want.add(v);
  pump();
}
function updatePage(page) {
  const v = app.views.get(page);
  if (v && (layers.has(v) || want.has(v) || v.visible)) update(v);
}
function updateAll() {
  if (!active()) return dropAll();
  for (const v of app.views.values()) if (v.visible) update(v);
}

// One page at a time, nearest the middle of the viewport first, a macrotask between pages.
async function pump() {
  if (running) return;
  running = true;
  try {
    while (want.size && active()) {
      const vr = document.getElementById('viewport').getBoundingClientRect(), mid = (vr.top + vr.bottom) / 2; // (the view's middle, not the window's)
      let v = null, best = Infinity;
      for (const w of want) {
        const r = w.el.getBoundingClientRect(), d = Math.abs((r.top + r.bottom) / 2 - mid);
        if (d < best) (best = d), (v = w);
      }
      want.delete(v);
      if (!v.visible) continue;
      const page = v.page;
      const model = await textModelFor(app, page).catch(() => null);
      // (the view was dropped while the model was read: let the model go now, w4-h r2)
      // (still wanted, and nothing changed meanwhile that needs another read)
      if (active() && v.visible && !want.has(v) && !dragging) {
        if (model && readyModel(page) !== model && (tries.get(v) || 0) < 3) want.add(v), tries.set(v, (tries.get(v) || 0) + 1);
        else paint(v, model), tries.delete(v);
      }
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    running = false;
  }
}

function toggle() {
  setOn(!on);
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch {}
  ctx.toast(on ? 'Editable boxes shown with the Text tool.' : 'Editable boxes hidden.', 1600);
}
// (one setting for the app: every window follows the one that changed it, through the
// shared storage's event, and sends the same menu check)
function setOn(v) {
  on = v;
  ctx.setMenuChecked('editboxes.toggle', on);
  updateAll();
}

registerFeature({
  id: 'editboxes',
  css: true,
  menu: [{ menu: 'View', label: 'Show Editable Boxes', cmd: 'editboxes.toggle', checked: on, separatorBefore: true }],
  commands: { 'editboxes.toggle': () => toggle() },
  noDoc: ['editboxes.toggle'],
  init(c) {
    ctx = c;
    app = c.app;
    c.on('view-visible', (page, v) => active() && update(v));
    c.on('view-hidden', (page, v) => drop(v));
    // (every read that installs a page's model: after Undo, Redo, a recognition result or a
    // rebuild, that page's boxes and the hover under a resting pointer follow it)
    modelListeners.add((page) => {
      if (active()) updatePage(page);
      app.clearTextHover?.(page); // (no hover from before the new model; the pointer's next move brings it)
    });
    c.on('drag', (d) => (app.clearTextHover?.(), onDrag(d)));
    c.on('tool', updateAll);
    c.on('tab-switch', updateAll);
    c.on('page-edited', (page) => {
      updatePage(page);
      app.clearTextHover?.(); // (no hover left over what an edit took away)
    });
    window.addEventListener('storage', (e) => e.key === KEY && setOn(e.newValue !== '0'));
    c.on('ocr-page', (page) => updatePage(page));
    c.on('doc-close', (doc) => {
      for (const v of [...layers.keys(), ...want]) if (doc.pages.includes(v.page) || !app.doc?.pages.includes(v.page)) drop(v);
    });
    // the block open in the editor has no box; it comes back when the editor closes
    const ed = app.editor;
    for (const name of ['open', 'close']) {
      const fn = ed[name].bind(ed);
      ed[name] = (...a) => {
        const before = ed.active?.page;
        const r = fn(...a);
        for (const p of new Set([before, ed.active?.page])) if (p) updatePage(p);
        app.clearTextHover?.();
        return r;
      };
    }
    for (const type of ['keydown', 'keyup']) window.addEventListener(type, (e) => {
      if (e.key !== 'Alt' || alt === (type === 'keydown')) return;
      alt = type === 'keydown';
      if (active()) for (const v of layers.keys()) update(v);
    }, true);
    window.addEventListener('blur', () => alt && ((alt = false), active() && updateAll()));
    // tests
    window.__lsEditBoxes = {
      on: () => on,
      busy: () => running || want.size > 0,
      boxes: (i) => {
        const v = app.views.get(app.doc?.pages[i]), rec = v && layers.get(v);
        return rec && rec.el.isConnected ? rec.boxes.map((b) => ({ ...b })) : null;
      },
      layers: () => [...layers.values()].filter((r) => r.el.isConnected).length,
      held: () => layers.size + want.size,
      // each model line of page i: its id and box (page units); the box of some lines by id
      lines: (i) => (app.doc.pages[i]._textModel?.lines || []).map((l) => ({ id: l.id, consumed: isConsumed(app.doc.pages[i], l), ...linesBox([l]) })),
      // what a Text click at (x, y) on page i opens (app.textHitAt, the click's own order):
      // its box as the hover draws it (linesBox, objectBounds), or null
      clickBox: (i, x, y, single = false) => {
        const page = app.doc.pages[i], h = app.textHitAt(page, { x, y }, single);
        return h ? (h.obj ? objectBounds(page.objects.find((o) => o.id === h.obj.id)) : linesBox(h.run)) : null;
      },
      // what the release's hit test (hitLine, its own margin, no boxes) opens at (x, y) on
      // a page whose lines have no box: the run's box, or null
      releaseBox: (i, x, y) => {
        const page = app.doc.pages[i], m = page._textModel, l = m && hitLine(page, m, x, y), r = l && editableRun(page, l);
        return r ? linesBox(r) : null;
      },
      // each model line in its own frame (turned text: x, top, w, bottom along its angle)
      frames: (i) => (app.doc.pages[i]._textModel?.lines || []).map((l) => ({ id: l.id, x: l.x, top: l.top, w: l.w, bottom: l.bottom, angle: l.angle || 0, text: l.text })),
      // each untouched line's run (ids), as the click would open it
      runs: (i, single = false) => {
        const page = app.doc.pages[i];
        return (page._textModel?.lines || []).filter((l) => !isConsumed(page, l)).map((l) => ({ id: l.id, run: editableRun(page, l, single)?.map((x) => x.id) || null }));
      },
      runBox: (i, ids) => {
        const L = (app.doc.pages[i]._textModel?.lines || []).filter((l) => ids.includes(l.id));
        return L.length ? linesBox(L) : null;
      },
    };
  },
});
