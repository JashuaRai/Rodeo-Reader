// Show Editable Boxes (View menu): with the Text tool, every block a click would open is
// outlined on the pages in view, as Acrobat's edit mode does. What a box is comes from
// the click's own functions (textmodel.js editableRun / linesBox, render.js objectBounds),
// so a box is exactly what a click inside it opens. See docs/briefs/W4-H-editmode.md.
import { registerFeature } from '../features.js';
import { textModelFor, editableRun, linesBox, isConsumed, releaseModel } from '../textmodel.js';
import { objectBounds } from '../render.js';

const KEY = 'editBoxes';
const MSG = 'Part of this line was erased. Click to start a new text box.';
let ctx, app;
let on = true;
try { on = localStorage.getItem(KEY) !== '0'; } catch {}
let alt = false; // ⌥ held: single lines, as the click and the hover
const layers = new Map(); // view -> { el, boxes: [{ x, y, w, h, kind }] }, mounted views only
const want = new Set(); // views waiting for their boxes
const asked = new WeakSet(); // pages whose text model this feature caused (released when they leave the view)
let running = false;
const tries = new WeakMap(); // view -> reads in a row that found the page changed again

const active = () => on && app.tool === 'text' && !!app.doc;
// the pixel edits erasedPart looks at (textmodel.js coreEdited / wordErased): without
// any, no line can be refused, so the model is read without its ink pass
const pixelEdited = (page) => page.layers.some((l) => l.kind === 'patch' && !l.srcLines && l.canvas) || page.objects.some((o) => o.kind === 'image');
// the page has (or may get) model lines: PDF pages, and image pages with recognized text
const hasText = (page) => page.source.type === 'pdf' || !!page.ocr;
// the model as the click would see it now, without waiting (null: not read yet)
function readyModel(page) {
  const m = page._textModel;
  if (!m || (page.ocr && m.ocrOf !== page.ocr) || (!page.ocr && m.ocrOf)) return null;
  return !pixelEdited(page) || m.lines.every((l) => l._ink) ? m : null;
}

// The boxes of one page, in page units.
function boxesOf(page, model) {
  const out = [];
  if (model) {
    const seen = new Set();
    for (const ln of model.lines) {
      if (seen.has(ln) || isConsumed(page, ln)) continue; // (a line an edit took: its object has the box)
      const run = editableRun(page, ln, alt);
      if (!run) {
        seen.add(ln);
        out.push({ ...linesBox([ln]), kind: 'refused' });
        continue;
      }
      for (const l of run) seen.add(l);
      out.push({ ...linesBox(run), kind: 'text' });
    }
  }
  const ed = app.editor?.active;
  for (const o of page.objects) {
    if (ed?.page === page && ed.obj?.id === o.id) continue; // (the editor has its own frame)
    out.push({ ...objectBounds(o), kind: o.kind === 'text' ? 'text' : 'object' });
  }
  return out;
}

function paint(v, model) {
  const page = v.page;
  let rec = layers.get(v);
  if (!rec) layers.set(v, (rec = { el: Object.assign(document.createElement('div'), { className: 'eb-layer' }), boxes: [] }));
  if (rec.el.parentNode !== v.inner) v.inner.appendChild(rec.el);
  rec.boxes = boxesOf(page, model);
  const W = page.width, H = page.height, pc = (n, d) => ((n / d) * 100).toFixed(4) + '%';
  // (percent of the page: zoom moves nothing; 2 CSS px around, like the hover outline)
  rec.el.innerHTML = rec.boxes.map((b) => `<div class="eb-${b.kind}" style="left:calc(${pc(b.x, W)} - 2px);top:calc(${pc(b.y, H)} - 2px);width:calc(${pc(b.w, W)} + 4px);height:calc(${pc(b.h, H)} + 4px)"></div>`).join('');
}
function drop(v) {
  want.delete(v);
  const rec = layers.get(v);
  if (rec) rec.el.remove(), layers.delete(v);
  if (v.el.title === MSG) v.el.title = '';
}
function dropAll() {
  for (const v of [...layers.keys()]) drop(v);
  want.clear();
}

// A page's boxes now if its model is ready, else once it is read.
function update(v) {
  if (!active() || !v.visible) return drop(v);
  const m = hasText(v.page) ? readyModel(v.page) : null;
  if (m || !hasText(v.page)) return paint(v, m);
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
      const mid = innerHeight / 2;
      let v = null, best = Infinity;
      for (const w of want) {
        const r = w.el.getBoundingClientRect(), d = Math.abs((r.top + r.bottom) / 2 - mid);
        if (d < best) (best = d), (v = w);
      }
      want.delete(v);
      if (!v.visible) continue;
      const page = v.page;
      if (!page._textModel && !page._tmBusy) asked.add(page);
      const model = await textModelFor(app, page, { ink: pixelEdited(page) }).catch(() => null);
      // (still wanted, and nothing changed meanwhile that needs another read)
      if (active() && v.visible && !want.has(v)) {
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
  on = !on;
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch {}
  ctx.setMenuChecked('editboxes.toggle', on);
  updateAll();
  ctx.toast(on ? 'Editable boxes shown with the Text tool.' : 'Editable boxes hidden.', 1600);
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
    c.on('view-hidden', (page, v) => {
      drop(v);
      if (asked.has(page)) asked.delete(page), releaseModel(app, page);
    });
    c.on('tool', updateAll);
    c.on('tab-switch', updateAll);
    c.on('page-edited', (page) => updatePage(page));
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
        return r;
      };
    }
    for (const type of ['keydown', 'keyup']) window.addEventListener(type, (e) => {
      if (e.key !== 'Alt' || alt === (type === 'keydown')) return;
      alt = type === 'keydown';
      if (active()) for (const v of layers.keys()) update(v);
    }, true);
    window.addEventListener('blur', () => alt && ((alt = false), active() && updateAll()));
    // boxes never take the pointer: a refused line's reason is the page's tooltip
    document.getElementById('viewport').addEventListener('pointermove', (e) => {
      const v = e.target.closest?.('.page')?._view, rec = v && layers.get(v);
      if (!rec) return;
      const u = v.toUnits(e.clientX, e.clientY);
      const over = rec.boxes.some((b) => b.kind === 'refused' && u.x >= b.x && u.x <= b.x + b.w && u.y >= b.y && u.y <= b.y + b.h);
      if (over) v.el.title = MSG;
      else if (v.el.title === MSG) v.el.title = '';
    }, { passive: true });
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
      runBox: (i, ids) => {
        const L = (app.doc.pages[i]._textModel?.lines || []).filter((l) => ids.includes(l.id));
        return L.length ? linesBox(L) : null;
      },
    };
  },
});
