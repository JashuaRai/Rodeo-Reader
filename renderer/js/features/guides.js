// Alignment guides (View ▸ Snap to Guides): while something is dragged (an object, a typed box,
// a text block, a lasso or marquee piece, a resize or side handle) four thin green lines run
// across the whole view along the moving box's left, right, top and bottom edges, from the first
// frame to the end, on every page and between them; it snaps within 5 screen px to the page's
// other blocks, objects, centre lines and content margins, and an edge that sits on one of
// those is drawn fuller (so its line passes through what it is aligned with; a centre that sits
// on one, when neither edge of that axis does, adds its centre line). Control held: no snap. The candidates are collected once at drag
// start, from what is already read (no read is started), into two sorted arrays; each move is a
// binary search per feature. See docs/briefs/W5-I-edit2.md.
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

// ---------- the moving box's lines ----------
// one fixed layer over the pages, the view's size (its box read when a drag starts and when the
// window resizes, never on a move)
const SIDES = ['l', 'r', 't', 'b', 'cx', 'cy', 'base'];
let layer = null, lineOf = {}, at = null, linesLive = null;
function fitLayer() {
  const vp = document.getElementById('viewport'), r = vp.getBoundingClientRect();
  at = { x: r.left + vp.clientLeft, y: r.top + vp.clientTop };
  Object.assign(layer.style, { left: at.x + 'px', top: at.y + 'px', width: vp.clientWidth + 'px', height: vp.clientHeight + 'px' });
}
function clearAll() {
  layer?.remove();
  layer = null;
  lineOf = {};
}
// The lines of one drag: place(v, r, hit) puts them at the box r (page units of view v's page,
// through its turn and zoom; clear: nothing drawn over the box itself); hit: which of its features sit on a candidate ({ l, cx, r, t, cy, b }).
export function edgeLines() {
  let last = null;
  const me = {
    place(v, r, hit = null, clear = false) {
      if (linesLive !== me) return;
      last = { v, r, hit, clear };
      if (!on) return clearAll();
      if (!layer) {
        layer = Object.assign(document.createElement('div'), { className: 'guides-layer' });
        for (const k of SIDES) lineOf[k] = Object.assign(document.createElement('div'), { className: 'guide' }), (lineOf[k].dataset.side = k);
        document.body.appendChild(layer);
        fitLayer();
      }
      const a = app.unitsToClient(v, r.x, r.y), b = app.unitsToClient(v, r.x + r.w, r.y + r.h);
      const turned = (v.page.userRotation || 0) % 180 !== 0, d = window.devicePixelRatio || 1;
      // (a turned page: its left and right edges lie across the screen)
      const line = (k, vertical, p, strong, show = true) => {
        const e = lineOf[k];
        if (!show) return void e.remove();
        const o = vertical ? at.x : at.y, px = Math.round((p - 0.5) * d) / d - o;
        e.className = `guide ${vertical ? 'guide-v' : 'guide-h'}${strong ? ' snapped' : ''}`;
        e.style.transform = vertical ? `translate(${px}px, 0)` : `translate(0, ${px}px)`;
        if (!e.parentNode) layer.appendChild(e);
      };
      const [x0, x1, y0, y1] = turned ? [a.y, b.y, a.x, b.x] : [a.x, b.x, a.y, b.y];
      line('l', !turned, x0, hit?.l);
      line('r', !turned, x1, hit?.r);
      line('t', turned, y0, hit?.t);
      line('b', turned, y1, hit?.b);
      line('cx', !turned, (x0 + x1) / 2, true, !!hit?.cx && !hit.l && !hit.r);
      // (a resize: not over the box's own outline and handles, which are in the page under this layer)
      const X0 = Math.min(a.x, b.x) - at.x - 8, X1 = Math.max(a.x, b.x) - at.x + 8, Y0 = Math.min(a.y, b.y) - at.y - 8, Y1 = Math.max(a.y, b.y) - at.y + 8;
      layer.style.clipPath = clear ? `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${X0}px ${Y0}px, ${X1}px ${Y0}px, ${X1}px ${Y1}px, ${X0}px ${Y1}px, ${X0}px ${Y0}px)` : '';
      line('cy', turned, (y0 + y1) / 2, true, !!hit?.cy && !hit.t && !hit.b);
      if (hit?.base != null) {
        const p = app.unitsToClient(v, r.x, hit.base);
        line('base', turned, turned ? p.x : p.y, true);
      } else lineOf.base.remove();
    },
    again: () => last && me.place(last.v, last.r, last.hit, last.clear),
    end() {
      if (linesLive !== me) return;
      linesLive = null;
      clearAll();
    },
  };
  linesLive?.end();
  linesLive = me;
  return me;
}

// Guides for one drag on `page` (its view v). r0: the dragged thing's box at the start (page
// units), its contents never count. skipIds: objects that never count (the dragged one).
// Returns { move(r0, dx, dy, ev, base), edges(fx, fy, ev), hits(...), end() }:
// - move: the rectangle r0 moved by (dx, dy), its left / centre / right and top / middle /
//   bottom (and the first baseline at base, page units, when given) snapped; returns the
//   snapped { dx, dy } and hit: which of them now sit on a candidate (edgeLines);
// - edges: free features (a resize's moving edges): x values fx, y values fy; returns the
//   correction { dx, dy } to add to them;
// - hits: which features of the box r sit on a candidate, of those in `moving` ('l', 'b', ...).
export function startGuides(page, v, r0 = null, skipIds = null) {
  if (!page || !v) return null;
  const c0 = performance.now(), cand = collect(page, v, r0, skipIds);
  stats.collect = performance.now() - c0;
  stats.lines = cand.xs.length + cand.ys.length;
  // best correction for features f (one axis) against sorted candidates a
  const axis = (a, f, tol) => {
    let best = null;
    for (const x of f) {
      const n = nearest(a, x);
      if (n != null && Math.abs(n - x) <= tol && (best == null || Math.abs(n - x) < Math.abs(best))) best = n - x;
    }
    return best ?? 0;
  };
  const meets = (a, x) => {
    const n = nearest(a, x);
    return n != null && Math.abs(n - x) < 0.02;
  };
  const off = (ev) => !on || ev?.ctrlKey;
  const snapFeatures = (fx, fy, ev) => {
    if (off(ev)) return { dx: 0, dy: 0 };
    const t0 = performance.now(), tol = SNAP_PX / app.zoom;
    const s = { dx: axis(cand.xs, fx, tol), dy: axis(cand.ys, fy, tol) };
    const ms = performance.now() - t0;
    stats.moves++;
    stats.total += ms;
    stats.max = Math.max(stats.max, ms);
    return s;
  };
  const g = {
    page,
    candidates: cand,
    move(r, dx, dy, ev, base = null) {
      const x = r.x + dx, y = r.y + dy;
      const fy = [y, y + r.h / 2, y + r.h];
      if (base != null) fy.push(base + dy);
      const s = snapFeatures([x, x + r.w / 2, x + r.w], fy, ev);
      return { dx: dx + s.dx, dy: dy + s.dy, hit: g.hits({ x: x + s.dx, y: y + s.dy, w: r.w, h: r.h }, ev, SIDES, base == null ? null : base + dy + s.dy) };
    },
    edges: (fx, fy, ev) => snapFeatures(fx, fy, ev),
    hits(r, ev, moving = SIDES, base = null) {
      if (off(ev)) return null;
      const f = { l: r.x, cx: r.x + r.w / 2, r: r.x + r.w }, h = { t: r.y, cy: r.y + r.h / 2, b: r.y + r.h }, out = {};
      for (const k in f) out[k] = moving.includes(k) && meets(cand.xs, f[k]);
      for (const k in h) out[k] = moving.includes(k) && meets(cand.ys, h[k]);
      if (base != null && moving.includes('base') && meets(cand.ys, base)) out.base = base;
      return out;
    },
    end() {
      if (live === g) live = null;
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
    c.on('drag', (d) => !d && (live?.end(), linesLive?.end(), clearAll()));
    // (whatever moves the pages under a still pointer moves the lines with the box)
    document.getElementById('viewport').addEventListener('scroll', () => linesLive?.again(), { passive: true });
    window.addEventListener('resize', () => layer && (fitLayer(), linesLive?.again()));
    c.on('zoom', () => setTimeout(() => layer && (fitLayer(), linesLive?.again()), 0));
    // (the sidebar's place or width, changed from another window: the view moves, no window resize, w6)
    c.on('sidebar-layout', () => setTimeout(() => layer && (fitLayer(), linesLive?.again()), 0));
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
      app.drag.move({ ...lastPtr, ctrlKey: type === 'keydown', shiftKey: e.shiftKey, type: 'pointermove' }, app.pagePointAt?.(lastPtr.clientX, lastPtr.clientY) || null);
    }, true);
    window.addEventListener('storage', (e) => e.key === KEY && setOn(e.newValue !== '0'));
    window.__lsGuides = {
      on: () => on,
      set: (v) => setOn(!!v), // (tests: not remembered)
      stats: () => ({ ...stats }),
      reset: () => Object.assign(stats, { moves: 0, total: 0, max: 0, collect: 0, lines: 0 }),
      // (the lines on screen: their side, their middle in client px, what they span, stronger or not)
      shown: () => [...document.querySelectorAll('.guides-layer > div')].map((d) => {
        const r = d.getBoundingClientRect(), v = d.classList.contains('guide-v');
        return { side: d.dataset.side, vertical: v, at: v ? (r.left + r.right) / 2 : (r.top + r.bottom) / 2, from: v ? r.top : r.left, to: v ? r.bottom : r.right, snapped: d.classList.contains('snapped') };
      }),
      live: () => live && { xs: live.candidates.xs.length, ys: live.candidates.ys.length },
      candidates: () => live && { page: app.doc.pages.indexOf(live.page), xs: [...live.candidates.xs], ys: [...live.candidates.ys] },
      collect: (i) => { const p = app.doc.pages[i], r = collect(p, app.views.get(p), null, null); return { xs: [...r.xs], ys: [...r.ys] }; },
    };
  },
});
