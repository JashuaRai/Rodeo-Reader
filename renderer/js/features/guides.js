// Alignment guides (View ▸ Snap to Guides): while something is dragged on a page (an object,
// a resize or wrap handle, a lasso or marquee selection, a text block), thin green lines show
// where its edges, centres or first baseline line up with the page's other blocks, objects,
// centre lines and content margins, and it snaps to them within 5 screen px. Control held
// suspends both. The candidates are collected once at drag start, from what is already read
// (Show Editable Boxes' boxes, else a read text model; no read is started), into two sorted
// arrays; each move is a binary search per feature. See docs/briefs/W5-I-edit2.md.
import { registerFeature } from '../features.js';
import { objectBounds, layoutText } from '../render.js';
import { freshModel, linesBox, isConsumed } from '../textmodel.js';
import { textContent, baseViewport, withPage, Util } from '../pdfengine.js';
import { paintedBoxes } from './editboxes.js';

const KEY = 'snapGuides';
const SNAP_PX = 5; // snap reach, screen (CSS) px
let on = true;
try { on = localStorage.getItem(KEY) !== '0'; } catch {}
let ctx = null, app = null;
let live = null; // the drag's guides (one drag at a time)
const stats = { moves: 0, total: 0, max: 0, collect: 0, lines: 0 }; // per-move cost and the last drag start's collection (ms, candidates), tests

const sortedUnique = (a) => {
  const s = Float64Array.from(a).sort(), out = [];
  for (const v of s) if (!out.length || v - out[out.length - 1] > 0.01) out.push(v);
  return Float64Array.from(out);
};
// the candidate closest to v (sorted a), or null
function nearest(a, v) {
  let lo = 0, hi = a.length - 1;
  if (hi < 0) return null;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && v - a[lo - 1] < a[lo] - v ? a[lo - 1] : a[lo];
}
// a text object's first baseline (page units), else null
function firstBaseline(o) {
  if (o.kind !== 'text' || o.rot) return null;
  try { return o.y + layoutText(o).baseOff; } catch { return null; }
}
const inside = (b, r, e = 1) => b.x >= r.x - e && b.y >= r.y - e && b.x + b.w <= r.x + r.w + e && b.y + b.h <= r.y + r.h + e;

// The page's candidate lines, leaving out what lies inside r0 (the dragged thing itself, a
// selection's own content) and objects in skipIds.
function collect(page, view, r0, skipIds) {
  const xs = [page.width / 2], ys = [page.height / 2];
  let c = null; // the content's outer edges
  const add = (b, base = null) => {
    if (!(b.w >= 0 && b.h >= 0) || (r0 && inside(b, r0))) return;
    xs.push(b.x, b.x + b.w / 2, b.x + b.w);
    ys.push(b.y, b.y + b.h / 2, b.y + b.h);
    if (base != null) ys.push(base);
    c = c ? { x0: Math.min(c.x0, b.x), y0: Math.min(c.y0, b.y), x1: Math.max(c.x1, b.x + b.w), y1: Math.max(c.y1, b.y + b.h) } : { x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h };
  };
  // (by the active tool, whatever else is cached, r4: the Text tools align to the blocks they
  // show; the other tools to the PDF's own text runs, read while the pointer rested, else the
  // read model's blocks)
  const m = freshModel(page), byId = m && new Map(m.lines.map((l) => [l.id, l]));
  // (runs are the file's own text: once a line of the page was edited, the model's blocks,
  // which leave out what an edit took)
  const text = !!app.isTextTool?.(), runs = runBoxes.get(page), edited = m?.lines.some((l) => isConsumed(page, l));
  const boxes = text && view && paintedBoxes(view);
  if (!text && runs?.length && !edited) for (const b of runs) add(b, b.base);
  else if (boxes?.length) {
    // (the blocks as the Text tools show them; their first line's baseline from the model)
    for (const b of boxes) if (!b.obj && !b.turn && b.kind === 'text') add(b, b.ids && byId?.get(b.ids[0])?.baseline);
  } else if (m) {
    for (const blk of m.blocks || []) {
      const L = blk.lines.filter((l) => !isConsumed(page, l) && !(l.angle && Math.abs(Math.sin(2 * l.angle)) > 0.02));
      if (L.length) add(linesBox(L), L[0].baseline);
    }
  } else for (const b of runs || []) add(b, b.base); // (the runs read while the pointer rested)
  for (const o of page.objects) if (!skipIds?.has(o.id) && !(o.rot && Math.abs(Math.sin((o.rot * Math.PI) / 90)) > 0.02)) add(objectBounds(o), firstBaseline(o));
  if (c) xs.push(c.x0, c.x1), ys.push(c.y0, c.y1);
  return { xs: sortedUnique(xs), ys: sortedUnique(ys) };
}

function layerOf(v) {
  let el = v.inner.querySelector(':scope > .guides-layer');
  if (!el) el = v.inner.appendChild(Object.assign(document.createElement('div'), { className: 'guides-layer' }));
  return el;
}
function clearAll() {
  for (const el of document.querySelectorAll('.guides-layer')) el.remove();
}

// Guides for one drag on `page` (its view v). r0: the dragged thing's box at the start (page
// units), its contents never count. skipIds: objects that never count (the dragged one).
// Returns { move(r0, dx, dy, ev, base), edges(fx, fy, ev), end() }:
// - move: the rectangle r0 moved by (dx, dy), its left / centre / right and top / middle /
//   bottom (and the first baseline at base, page units, when given) snapped; returns the
//   snapped { dx, dy };
// - edges: free features (a resize's moving edges): x values fx, y values fy; returns the
//   correction { dx, dy } to add to them.
export function startGuides(page, v, r0 = null, skipIds = null) {
  if (!page || !v) return null;
  clearAll();
  const c0 = performance.now(), cand = collect(page, v, r0, skipIds);
  stats.collect = performance.now() - c0;
  stats.lines = cand.xs.length + cand.ys.length;
  let shown = '', over = false;
  const paint = (gx, gy) => {
    const key = gx.join() + '|' + gy.join();
    if (key === shown || over) return; // (once ended, a late snap computes but paints nothing)
    shown = key;
    if (!v.inner.isConnected) return;
    const el = layerOf(v), W = page.width, H = page.height;
    el.innerHTML = gx.map((x) => `<div class="guide-v" style="left:${((x / W) * 100).toFixed(4)}%"></div>`).join('') + gy.map((y) => `<div class="guide-h" style="top:${((y / H) * 100).toFixed(4)}%"></div>`).join('');
  };
  // best correction for features f (one axis) against sorted candidates a
  const axis = (a, f, tol) => {
    let best = null;
    for (const x of f) {
      const n = nearest(a, x);
      if (n != null && Math.abs(n - x) <= tol && (best == null || Math.abs(n - x) < Math.abs(best))) best = n - x;
    }
    return best ?? 0;
  };
  // the candidates the snapped features meet
  const meets = (a, f) => {
    const out = [];
    for (const x of f) {
      const n = nearest(a, x);
      if (n != null && Math.abs(n - x) < 0.02 && !out.includes(n)) out.push(n);
    }
    return out;
  };
  // (draw: false, the caller constrains the result first, then shows what it meets, r1)
  const snapFeatures = (fx, fy, ev, draw = true) => {
    const t0 = performance.now();
    if (!on || ev?.ctrlKey) {
      paint([], []);
      return { dx: 0, dy: 0 };
    }
    const tol = SNAP_PX / app.zoom;
    const dx = axis(cand.xs, fx, tol), dy = axis(cand.ys, fy, tol);
    if (draw) paint(meets(cand.xs, fx.map((x) => x + dx)), meets(cand.ys, fy.map((y) => y + dy)));
    const ms = performance.now() - t0;
    stats.moves++;
    stats.total += ms;
    stats.max = Math.max(stats.max, ms);
    return { dx, dy };
  };
  const g = {
    page,
    candidates: cand,
    move(r, dx, dy, ev, base = null) {
      const x = r.x + dx, y = r.y + dy;
      const fy = [y, y + r.h / 2, y + r.h];
      if (base != null) fy.push(base + dy);
      const s = snapFeatures([x, x + r.w / 2, x + r.w], fy, ev);
      return { dx: dx + s.dx, dy: dy + s.dy };
    },
    edges: (fx, fy, ev, draw = true) => snapFeatures(fx, fy, ev, draw),
    // the lines for the features as they finally are (nothing with Control or the setting off)
    show(fx, fy, ev) {
      if (!on || ev?.ctrlKey) return paint([], []);
      paint(meets(cand.xs, fx), meets(cand.ys, fy));
    },
    // the lines off until the next move (Control pressed)
    hide() {
      shown = '';
      v.inner.querySelector(':scope > .guides-layer')?.remove();
    },
    end() {
      if (live === g) live = null;
      over = true;
      v.inner.querySelector(':scope > .guides-layer')?.remove();
    },
  };
  live = g;
  return g;
}

// Pages hovered with the Move, Lasso, Marquee or Wand tool get their text runs read while the
// pointer rests (pdf.js's text content of the document itself, which Find reads too), so the
// runs' boxes are candidates by the time a drag starts; nothing is read during a drag. Not
// the text model: reading that opens the PDF's edit copy, ~150 MB on a big packet (r1, p111).
let restTimer = 0, lastPtr = null;
const runBoxes = new WeakMap(); // page -> its upright text runs' boxes (page units, with baselines), or null while read
// The boxes of a page's upright text runs, from pdf.js's text content
function boxesOfRuns(page, tc) {
  const vp = baseViewport(page.pdfPage), out = [];
  for (const it of tc.items) {
    if (!it.str?.trim()) continue;
    const tx = Util.transform(vp.transform, it.transform), size = Math.hypot(tx[2], tx[3]);
    if (size < 1 || Math.abs(tx[1]) > 0.01 * size || tx[0] <= 0) continue; // (upright only)
    const w = it.width * Math.hypot(vp.transform[0], vp.transform[1]);
    out.push({ x: tx[4], y: tx[5] - 0.8 * size, w, h: size, base: tx[5] });
  }
  return out;
}
function hoverWarm(e) {
  clearTimeout(restTimer);
  if (!on || e.buttons || app.drag || !app.doc || !['move', 'lasso', 'marquee', 'wand'].includes(app.tool)) return;
  const page = app.pointer?.page;
  if (!page || runBoxes.has(page) || page.source.type !== 'pdf') return;
  restTimer = setTimeout(() => {
    if (app.drag || app.pointer?.page !== page || runBoxes.has(page)) return;
    runBoxes.set(page, null);
    withPage(page.pdfPage, () => textContent(page.pdfPage)).then((tc) => runBoxes.set(page, boxesOfRuns(page, tc)), () => runBoxes.delete(page));
  }, 250);
}

function setOn(v) {
  on = v;
  ctx.setMenuChecked('guides.toggle', on);
  if (!on) clearAll();
}

registerFeature({
  id: 'guides',
  css: true,
  menu: [{ menu: 'View', label: 'Snap to Guides', cmd: 'guides.toggle', checked: on }],
  commands: {
    'guides.toggle': () => {
      setOn(!on);
      try { localStorage.setItem(KEY, on ? '1' : '0'); } catch {}
      ctx.toast(on ? 'Snap to Guides on (hold ⌃ while dragging to place freely).' : 'Snap to Guides off.', 1800);
    },
  },
  noDoc: ['guides.toggle'],
  init(c) {
    ctx = c;
    app = c.app;
    // (nothing is left on screen once a drag ends or is cancelled, whoever ends it)
    c.on('drag', (d) => !d && (live?.end(), clearAll()));
    window.addEventListener('pointermove', hoverWarm, { passive: true });
    // ⌃ pressed or let go mid-drag: the guides follow at once (the snap at the next move)
    // Control pressed or let go mid-drag: the drag is run again at the pointer's last place with
    // the key's new state, so what shows is what a release then applies (r1)
    // (only a pointer move of this drag counts: a press, then Control, with no move between,
    // changes nothing, r2)
    window.addEventListener('pointerdown', () => (lastPtr = null), { capture: true, passive: true });
    window.addEventListener('pointermove', (e) => (lastPtr = e.buttons ? { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey, pointerId: e.pointerId, buttons: e.buttons } : null), { capture: true, passive: true });
    for (const type of ['keydown', 'keyup']) window.addEventListener(type, (e) => {
      if (e.key !== 'Control' || !live || !app.drag?.move || !lastPtr || lastPtr.pointerId !== app.drag.pointerId) return;
      app.drag.move({ ...lastPtr, ctrlKey: type === 'keydown', type: 'pointermove' }, app.pagePointAt?.(lastPtr.clientX, lastPtr.clientY) || null);
    }, true);
    window.addEventListener('storage', (e) => e.key === KEY && setOn(e.newValue !== '0'));
    window.__lsGuides = {
      on: () => on,
      set: (v) => setOn(!!v), // (tests: not remembered)
      stats: () => ({ ...stats }),
      reset: () => Object.assign(stats, { moves: 0, total: 0, max: 0, collect: 0, lines: 0 }),
      shown: () => [...document.querySelectorAll('.guides-layer > div')].map((d) => ({ kind: d.className, at: d.style.left || d.style.top })),
      live: () => live && { xs: live.candidates.xs.length, ys: live.candidates.ys.length },
      collect: (i) => { const p = app.doc.pages[i], r = collect(p, app.views.get(p), null, null); return { xs: [...r.xs], ys: [...r.ys] }; },
    };
  },
});
