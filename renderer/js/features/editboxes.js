// Show Editable Boxes (View menu): with the Text tool, every block a click would open is
// outlined on the pages in view, as Acrobat's edit mode does. What a box is comes from
// the click's own functions (textmodel.js editableRun / linesBox, render.js objectBounds),
// so a box is exactly what a click inside it opens. See docs/briefs/W4-H-editmode.md.
import { registerFeature, dialogOpen } from '../features.js';
import { textModelFor, editableRun, linesBox, isConsumed, releaseModel, buildTextEdit } from '../textmodel.js';
import { objectBounds } from '../render.js';

const KEY = 'editBoxes';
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
// the page has (or may get) model lines: PDF pages, image pages with Recognize Text's
// results, and any page whose model already holds lines (a Text click recognized them)
const hasText = (page) => page.source.type === 'pdf' || !!page.ocr || !!page._textModel?.lines.length;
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
      // (a line that won't open, part of it erased or covered, gets nothing: what the user
      // took out leaves no outline behind; a click there starts a new text box, as before)
      const run = editableRun(page, ln, alt);
      if (!run) continue;
      for (const l of run) seen.add(l);
      out.push({ ...linesBox(run), kind: 'text', ids: run.map((l) => l.id) });
    }
  }
  const ed = app.editor?.active;
  for (const o of page.objects) {
    if (ed?.page === page && ed.obj?.id === o.id) continue; // (the editor has its own frame)
    out.push({ ...objectBounds(o), kind: o.kind === 'text' ? 'text' : 'object', ...(o.kind === 'text' && { obj: o.id }) });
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
  if (picked?.v === v && !rec.boxes.some((b) => sameBox(b, picked.box))) picked = null; // (gone from the page)
  rec.el.innerHTML = rec.boxes.map((b) => `<div class="eb-${b.kind}" style="left:calc(${pc(b.x, W)} - 2px);top:calc(${pc(b.y, H)} - 2px);width:calc(${pc(b.w, W)} + 4px);height:calc(${pc(b.h, H)} + 4px)"></div>`).join('');
  if (picked?.v === v) mark(v);
}
// (and the text model this feature caused, by the warm list's rule: textmodel.js releaseModel)
function drop(v) {
  want.delete(v);
  const rec = layers.get(v);
  if (rec) rec.el.remove(), layers.delete(v);
  if (picked?.v === v) picked = null;
  if (asked.has(v.page)) asked.delete(v.page), releaseModel(app, v.page);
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
      // (the view was dropped while the model was read: let the model go now, w4-h r2)
      if ((!active() || !v.visible) && !layers.has(v) && asked.has(page)) asked.delete(page), releaseModel(app, page);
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

// ---------- a block picked by its outline ----------
// With the Text tool, a press within 3 CSS px of a text block's outline, outside the block
// itself (where the caret click would not land in text), picks the block: its box takes
// the hover's stronger style and no editor opens. Delete or Backspace removes it in one
// Undo step, as opening it, selecting all, deleting and committing does (the PDF's lines:
// the edit's patches, no object; a text object: gone). Escape, a click elsewhere, a tool
// change or any edit of the page lets it go.
let picked = null; // { v, page, box }
function pick(p) {
  const was = picked;
  picked = p;
  for (const x of new Set([was?.v, p?.v])) if (x && layers.has(x)) mark(x);
  if (was || p) app.refreshTextHover?.();
}
function mark(v) {
  const rec = layers.get(v);
  [...rec.el.children].forEach((e, k) => e.classList.toggle('eb-picked', picked?.v === v && sameBox(rec.boxes[k], picked.box)));
}
const sameBox = (a, b) => !!a && !!b && a.kind === b.kind && (a.obj ? a.obj === b.obj : String(a.ids) === String(b.ids));
function outlinePress(e, hit) {
  const v = hit.v, rec = v && layers.get(v);
  let found = rec && !e.shiftKey && !e.altKey && e.button === 0 && active() ? outlineAt(rec.boxes, hit.u) : null;
  // (only where the Text click's own hit test finds nothing to open: app.textHitAt, the
  // click's object test with its margin and turn, and its line and block test)
  if (found && app.textHitAt(v.page, hit.u, e.altKey)) found = null;
  pick(found ? { v, page: v.page, box: found } : null);
  return !!found;
}
function outlineAt(boxes, u) {
  const pad = 2 / app.zoom, near = 3 / app.zoom;
  for (const b of boxes) {
    if (b.kind !== 'text') continue;
    const inside = u.x >= b.x && u.x <= b.x + b.w && u.y >= b.y && u.y <= b.y + b.h;
    const x0 = b.x - pad, x1 = b.x + b.w + pad, y0 = b.y - pad, y1 = b.y + b.h + pad;
    const dx = Math.max(x0 - u.x, 0, u.x - x1), dy = Math.max(y0 - u.y, 0, u.y - y1);
    const outside = Math.hypot(dx, dy), edge = Math.min(Math.abs(u.x - x0), Math.abs(u.x - x1), Math.abs(u.y - y0), Math.abs(u.y - y1));
    if (!inside && (outside > 0 ? outside <= near : edge <= near)) return b;
  }
  return null;
}
async function removePicked() {
  const { page, box } = picked;
  pick(null);
  await ctx.mutate(async () => {
    if (!app.doc?.pages.includes(page)) return;
    if (box.obj) {
      if (!page.objects.some((o) => o.id === box.obj)) return;
      ctx.history().push();
      page.objects = page.objects.filter((o) => o.id !== box.obj);
      return ctx.refresh(page);
    }
    // the same lines, still a whole run a click would open
    const lines = (page._textModel?.lines || []).filter((l) => box.ids.includes(l.id));
    const run = lines[0] && editableRun(page, lines[0], box.ids.length === 1 && alt);
    if (lines.length !== box.ids.length || !run || String(run.map((l) => l.id)) !== String(box.ids)) return;
    ctx.history().push();
    try {
      const { patches } = await ctx.busy('Removing text…', () => buildTextEdit(page, lines));
      page.layers = [...page.layers, ...patches];
      ctx.refresh(page);
    } catch (err) {
      ctx.history().revertLast();
      throw err;
    }
  });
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
    c.on('tool', () => (pick(null), updateAll()));
    c.on('tab-switch', () => (pick(null), updateAll()));
    c.on('page-edited', (page) => {
      if (picked?.page === page) pick(null);
      updatePage(page);
      app.refreshTextHover?.(); // (no hover left over what an edit took away)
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
        app.refreshTextHover?.();
        return r;
      };
    }
    for (const type of ['keydown', 'keyup']) window.addEventListener(type, (e) => {
      if (e.key !== 'Alt' || alt === (type === 'keydown')) return;
      alt = type === 'keydown';
      if (active()) for (const v of layers.keys()) update(v);
    }, true);
    window.addEventListener('blur', () => alt && ((alt = false), active() && updateAll()));
    // a click on a block's outline selects the block (app.js textToolDown asks first)
    app.textOutlinePress = outlinePress;
    // (its keys act only while the page area has the keyboard: a dialog, a menu, the Find
    // bar, a page field, the Organize grid or any other focused control suspends them, and
    // any press that isn't on its outline, or focus moving elsewhere, lets it go)
    const pageFocused = () => { const a = document.activeElement; return !a || a === document.body || a.id === 'viewport'; };
    window.addEventListener('pointerdown', () => picked && pick(null), true); // (outlinePress picks again on an outline)
    document.addEventListener('focusin', () => picked && !pageFocused() && pick(null));
    window.addEventListener('keydown', (e) => {
      if (!picked) return;
      if (dialogOpen() || !pageFocused()) return pick(null);
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        e.stopImmediatePropagation();
        removePicked();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        pick(null);
      }
    }, true);
    // tests
    window.__lsEditBoxes = {
      on: () => on,
      busy: () => running || want.size > 0,
      picked: () => (picked ? { page: app.doc.pages.indexOf(picked.page), ...picked.box } : null),
      boxes: (i) => {
        const v = app.views.get(app.doc?.pages[i]), rec = v && layers.get(v);
        return rec && rec.el.isConnected ? rec.boxes.map((b) => ({ ...b })) : null;
      },
      layers: () => [...layers.values()].filter((r) => r.el.isConnected).length,
      held: () => layers.size + want.size,
      // each model line of page i: its id and box (page units); the box of some lines by id
      lines: (i) => (app.doc.pages[i]._textModel?.lines || []).map((l) => ({ id: l.id, consumed: isConsumed(app.doc.pages[i], l), ...linesBox([l]) })),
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
