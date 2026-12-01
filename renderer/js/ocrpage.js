// page.ocr: Recognize Text results on a page, which of them apply to the page's
// current pixels, and which words later edits hid (docs/ARCHITECTURE.md).
//
// page._ocr = { results: [R, ...] (newest last) }, replaced (never changed) on every
// update, so Save's frozen page copy (frozenDoc copies own properties) keeps the
// results it was frozen with.
// R = { id, raw: { lines, source, scale }, base: Set(layer), redo, replaces, shows }
//   base: the layers the page had when its pixels were read. A result applies while
//   all of them are still there, so undo/redo switch to the result read from those
//   pixels (or to none). Layers added since and the page's objects ("cover") hide the
//   words whose ink they cover (stillShows). Results live while some state the undo
//   history can still reach has their pixels.
import { Page } from './model.js';
import { renderRegion, textContent, baseViewport, textOpBoxes, takeBytes } from './pdfengine.js';
import { drawLayers, paintBounds } from './render.js';
import { editedArea, paperInk, scanInk, inkGone, GONE_OCR, hiddenGlyphs, glyphBoxes, glyphWords } from './exporter.js';
import { makeCanvas } from './raster.js';

let ids = 0;

// `reachable`: the layer arrays of every state the page's undo history can reach (the
// current one included); results none of them can show again are let go
export function addResult(page, raw, layers, { redo = false, replaces = false, shows = null, drop = [], reachable = null } = {}) {
  const base = new Set(layers);
  const R = { id: ++ids, raw, base, redo, replaces, shows, drop, views: new WeakMap(), prov: new WeakMap() };
  const same = (r) => r.base.size === base.size && [...r.base].every((l) => base.has(l));
  let rs = [...(page._ocr?.results || []).filter((r) => !same(r)), R];
  if (reachable) {
    const sets = reachable.map((L) => new Set(L));
    rs = rs.filter((r) => r === R || sets.some((S) => [...r.base].every((l) => S.has(l))));
  }
  page._ocr = { results: rs.slice(-64) };
  return R;
}

// the newest result whose pixels the page still has under `layers`
export function current(page, layers = page.layers) {
  const rs = page._ocr?.results;
  if (!rs?.length) return null;
  const have = new Set(layers);
  for (let i = rs.length - 1; i >= 0; i--) if ([...rs[i].base].every((l) => have.has(l))) return rs[i];
  return null;
}
const freshOf = (R, layers) => layers.filter((l) => !R.base.has(l));
const touches = (w, l) => l.x < w.x + w.w && w.x < l.x + l.w && l.y < w.y + w.h && w.y < l.y + l.h;
// views cached per (layers, objects) pair: both arrays are replaced on every edit
const slot = (map, layers) => {
  let m = map.get(layers);
  if (!m) map.set(layers, (m = new WeakMap()));
  return m;
};

// `page.ocr`: the exact view once computed for these layers, else a provisional one
// that drops every word a fresh layer paints over at all (never keeps removed text).
// Objects placed on top (images, signatures, text boxes, a dropped piece) don't remove
// words: see "What removes text" in docs/ARCHITECTURE.md.
const NO_OBJECTS = [];
Object.defineProperty(Page.prototype, 'ocr', {
  configurable: true,
  get() {
    const R = current(this);
    if (!R) return undefined;
    const layers = this.layers;
    let v = slot(R.views, layers).get(NO_OBJECTS) || R.prov.get(layers);
    if (!v) R.prov.set(layers, (v = provisional(R, layers)));
    return v;
  },
  set(v) {
    // (tests and other features: a result read from the current pixels; a line given
    // without its quad gets its box's corners)
    const quad = (l) => l.quad || [l.x, l.y, l.x + l.w, l.y, l.x + l.w, l.y + l.h, l.x, l.y + l.h];
    if (v) addResult(this, { lines: v.lines.map((l) => ({ ...l, quad: quad(l) })), source: v.source || 'vision', scale: v.scale || 1 }, this.layers);
    else this._ocr = undefined;
  },
});

// page.ocrReplacesLayer: the page's current result came from Redo and replaces its old
// invisible text layer (replaceable said so): that layer is no text of the page any more,
// for the exporter's carried text of a flattened page too.
Object.defineProperty(Page.prototype, 'ocrReplacesLayer', {
  configurable: true,
  get() {
    return !!current(this)?.replaces;
  },
  // (set by hand, tests and other features: that value, the page's own)
  set(v) {
    Object.defineProperty(this, 'ocrReplacesLayer', { value: !!v, writable: true, configurable: true, enumerable: true });
  },
});

// (one object per set of kept words: the same words give the same object, so
// listeners and caches keyed on page.ocr see a change only when there is one)
function view(R, lines, dropped) {
  const sig = `${R.id}:${dropped.join(',')}`;
  R.bySig ||= new Map();
  let v = R.bySig.get(sig);
  if (!v) R.bySig.set(sig, (v = { lines, source: R.raw.source, scale: R.raw.scale, baseLayers: [...R.base], sig }));
  return v;
}
// lines with the words `gone(word, line index, word index)` says went
function filterLines(R, gone) {
  const dropped = [], lines = [];
  R.raw.lines.forEach((ln, i) => {
    const words = ln.words.filter((w, k) => !(gone(w, i, k) && dropped.push(`${i}.${k}`)));
    if (words.length === ln.words.length) lines.push(ln);
    else if (words.length) lines.push(shrink(ln, words));
  });
  return view(R, dropped.length ? lines : R.raw.lines, dropped);
}

// a small alpha map of a layer (cached per canvas; layer canvases are never redrawn)
const alphaMaps = new WeakMap();
function alphaOf(l) {
  let a = alphaMaps.get(l.canvas);
  if (!a) {
    const k = Math.min(1, 512 / Math.max(l.canvas.width, l.canvas.height));
    const w = Math.max(1, Math.round(l.canvas.width * k)), h = Math.max(1, Math.round(l.canvas.height * k));
    const c = makeCanvas(w, h);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(l.canvas, 0, 0, w, h);
    a = { w, h, d: g.getImageData(0, 0, w, h).data };
    alphaMaps.set(l.canvas, a);
  }
  return a;
}
function paintsIn(l, w) {
  const a = alphaOf(l);
  for (let i = 0; i <= 5; i++) for (let j = 0; j <= 3; j++) {
    const x = w.x + (w.w * i) / 5, y = w.y + (w.h * j) / 3;
    if (x < l.x || y < l.y || x >= l.x + l.w || y >= l.y + l.h) continue;
    const px = Math.min(a.w - 1, Math.floor(((x - l.x) / l.w) * a.w)), py = Math.min(a.h - 1, Math.floor(((y - l.y) / l.h) * a.h));
    if (a.d[(py * a.w + px) * 4 + 3] > 0) return true;
  }
  return false;
}
function provisional(R, layers) {
  const fresh = freshOf(R, layers);
  if (!fresh.length) return view(R, R.raw.lines, []);
  return filterLines(R, (w) => fresh.some((l) => touches(w, l) && paintsIn(l, w)));
}

// The exact view of R under `layers` (cached): words whose original ink fresh layers
// hide go. `objects` too, for a flattened file only (it bakes them into the picture).
export async function exactView(page, R, layers = page.layers, objects = NO_OBJECTS) {
  let v = slot(R.views, layers).get(objects);
  if (v) return v;
  const fresh = freshOf(R, layers), boxes = objects.map(paintBounds);
  const cand = [];
  if (fresh.length || boxes.length) R.raw.lines.forEach((ln, i) => ln.words.forEach((w, k) => (fresh.some((l) => touches(w, l)) || boxes.some((b) => touches(w, b))) && cand.push({ w, i, k })));
  if (!cand.length) v = view(R, R.raw.lines, []);
  else {
    const res = await stillShows(page, cand.map((c) => c.w), layers.filter((l) => R.base.has(l)), fresh, { objects: objects.length > 0, text: R.raw.lines.flatMap((l) => l.words), quads: cand.map((c) => R.raw.lines[c.i].quad) });
    const gone = new Set(cand.filter((_, n) => res[n]).map((c) => `${c.i}.${c.k}`));
    v = filterLines(R, (w, i, k) => gone.has(`${i}.${k}`));
  }
  slot(R.views, layers).set(objects, v);
  return v;
}

// ---------- does it still show (exporter.js's glyph rule: one rule for all text) ----------
// "What removes text" in docs/ARCHITECTURE.md. Recognized words, each one unit, judged in
// one region render by the exporter's editedArea / paperInk / scanInk / inkGone, the way
// it judges invisible OCR glyphs: `base` the page's pixels as they were read (the
// original render with the `base` layers over it); K what the `fresh` layers cover and,
// for a flattened file only (`objects`), the page's objects too (an object can hide a
// word, never bring a removed one back). A word's ink is the scan's ink in its box, the
// paper (plain or patterned) read around it, with every word in `text` (all of the
// result's words) never paper. Returns a gone flag per word.
export async function stillShows(page, words, base, fresh, { objects = false, text = words, quads = [] } = {}) {
  if (!words.length) return [];
  // the region: every word and the paper around it (0.3 of its height above and below),
  // at up to ~16 Mpx, on the page's pixel grid at that scale (as layers are)
  const pad = Math.max(...words.map((w) => 0.3 * Math.min(w.w, w.h))) + 1;
  const x0 = Math.max(0, Math.min(...words.map((c) => c.x)) - pad), y0 = Math.max(0, Math.min(...words.map((c) => c.y)) - pad);
  const R = { x: x0, y: y0, w: Math.min(page.width, Math.max(...words.map((c) => c.x + c.w)) + pad) - x0, h: Math.min(page.height, Math.max(...words.map((c) => c.y + c.h)) + pad) - y0 };
  if (!(R.w > 0 && R.h > 0)) return words.map(() => false);
  const s = Math.min(Math.max(2, page.workScale || 2), Math.sqrt(16e6 / (R.w * R.h)));
  const gx = Math.floor(R.x * s) / s, gy = Math.floor(R.y * s) / s;
  Object.assign(R, { x: gx, y: gy, w: Math.ceil((R.x + R.w) * s) / s - gx, h: Math.ceil((R.y + R.h) * s) / s - gy });
  const W = Math.max(1, Math.round(R.w * s)), H = Math.max(1, Math.round(R.h * s));
  let c;
  if (page.source.type === 'pdf') c = await renderRegion(page.pdfPage, { scale: s, rect: R });
  else {
    c = makeCanvas(W, H);
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, W, H);
    if (page.source.canvas) g.drawImage(page.source.canvas, -R.x * s, -R.y * s, page.width * s, page.height * s);
  }
  const g = c.getContext('2d', { willReadFrequently: true });
  g.setTransform(1, 0, 0, 1, -R.x * s, -R.y * s);
  drawLayers(g, page, s, base, true);
  g.setTransform(1, 0, 0, 1, 0, 0);
  const baseImg = g.getImageData(0, 0, W, H).data;
  c.width = c.height = 0;
  // ponytail: editedArea draws page.layers; a view of the page with only the fresh ones
  // (both content accessors given: the page's own read a store keyed by the page itself)
  const view = Object.create(page, { layers: { value: fresh }, objects: { value: page.objects } });
  const area = await editedArea(view, R, s, { base: baseImg, objects });
  const px = (w) => [Math.floor((w.x - R.x) * s), Math.ceil((w.x + w.w - R.x) * s), Math.floor((w.y - R.y) * s), Math.ceil((w.y + w.h - R.y) * s)];
  // Vision's box can take in a tinted row around the word (a shaded table cell): the
  // paper read above and below it is then the page's, and every stripe in the box ink.
  // The box is cut down to the rows holding clearly dark ink (80 levels under the box's
  // median), when there are any (a faint word keeps its box)
  // ponytail: rows by a median threshold; a per-word ink model if words on dark fills need it
  const lum = (p) => area.base[p * 4] * 0.299 + area.base[p * 4 + 1] * 0.587 + area.base[p * 4 + 2] * 0.114;
  const inkRows = (r) => {
    const [x0, x1, y0, y1] = [Math.max(0, r[0]), Math.min(W, r[1]), Math.max(0, r[2]), Math.min(H, r[3])];
    const ls = [];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x += 2) ls.push(lum(y * W + x));
    if (!ls.length) return r;
    ls.sort((a, b) => a - b);
    const cut = ls[ls.length >> 1] - 80;
    let a = -1, b = -1, left = Infinity, right = -Infinity;
    for (let y = y0; y < y1; y++) {
      let n = 0;
      for (let x = x0; x < x1; x++) if (lum(y * W + x) < cut) n++, (left = Math.min(left, x)), (right = Math.max(right, x));
      if (n >= 2) (a < 0 && (a = y)), (b = y + 1);
    }
    // (only ink that reaches across the word is its strokes: a dark mark in a faint word isn't)
    return a < 0 || b - a < 3 || right - left < 0.5 * (x1 - x0) ? r : [r[0], r[1], a, b];
  };
  // How far the edits reach along a word, as a share of its length, inside the word's own
  // turned box: its line's direction (from the line quad `q`, page units), its centre the
  // box's, its length L and height h from the box (a turned L x h rect's box projects to
  // L + h s along the baseline and h + L s across, s = |sin 2a|). Its length is the
  // extent of its ink (`ink`, pixel indices) along the baseline where that's the word:
  // always for one letter (an I fills a fraction of its box), for longer words when the
  // ink reaches across half the box (a lone dark mark in a faint word doesn't).
  const span = (w, q, ink) => {
    const P = (x, y) => [(x - R.x) * s, (y - R.y) * s];
    const [tlx, tly] = P(q[0], q[1]), [trx, try_] = P(q[2], q[3]);
    let ux = trx - tlx, uy = try_ - tly;
    const L0 = Math.hypot(ux, uy) || 1;
    (ux /= L0), (uy /= L0);
    const nx = -uy, ny = ux;
    const r = px(w), cx = (r[0] + r[1]) / 2, cy = (r[2] + r[3]) / 2;
    const bw = r[1] - r[0], bh = r[3] - r[2];
    const Eu = bw * Math.abs(ux) + bh * Math.abs(uy), En = bw * Math.abs(uy) + bh * Math.abs(ux);
    const sn = Math.min(0.9, Math.abs(2 * ux * uy));
    const len = Math.max(0.5 * Eu, (Eu - sn * En) / (1 - sn * sn)), ht = Math.max(0.5 * En, (En - sn * Eu) / (1 - sn * sn));
    const t = (p) => { const x = (p % W) + 0.5 - cx, y = ((p - (p % W)) / W) + 0.5 - cy; return [x * ux + y * uy, x * nx + y * ny]; };
    const inside = ([a, b]) => Math.abs(a) <= len / 2 + 1 && Math.abs(b) <= ht / 2 + 1;
    let lo = -len / 2, hi = len / 2;
    if (ink?.length && !ink.box) {
      let a0 = Infinity, a1 = -Infinity;
      for (const p of ink) {
        const v = t(p);
        if (inside(v)) (a0 = Math.min(a0, v[0])), (a1 = Math.max(a1, v[0]));
      }
      if (a1 > a0 && a1 - a0 < len && ([...w.text].length === 1 || a1 - a0 >= 0.5 * len)) (lo = a0), (hi = a1);
    }
    const [x0, x1, y0, y1] = [Math.max(0, r[0]), Math.min(W, r[1]), Math.max(0, r[2]), Math.min(H, r[3])];
    let e0 = Infinity, e1 = -Infinity;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (area.K[y * W + x]) {
      const v = t(y * W + x);
      if (!inside(v) || v[0] < lo - 1 || v[0] > hi + 1) continue;
      e0 = Math.min(e0, v[0]);
      e1 = Math.max(e1, v[0]);
    }
    const share = e1 < e0 ? 0 : Math.min(1, (Math.min(e1, hi) - Math.max(e0, lo) + 1) / Math.max(1, hi - lo + 1));
    return { share, inside: (p) => inside(t(p)) };
  };

  // (every word's box, so cut down, by 64 px grid cell: a pixel is checked against its
  // cell's only; none of it is paper)
  const grid = new Map();
  for (const r of text.map((w) => inkRows(px(w)))) {
    if (r[1] <= 0 || r[0] >= W || r[3] <= 0 || r[2] >= H) continue;
    for (let cy = Math.max(0, r[2]) >> 6; cy <= (Math.min(H, r[3]) - 1) >> 6; cy++) for (let cx = Math.max(0, r[0]) >> 6; cx <= (Math.min(W, r[1]) - 1) >> 6; cx++) (grid.get(cy * 1e5 + cx) || grid.set(cy * 1e5 + cx, []).get(cy * 1e5 + cx)).push(r);
  }
  const isText = (x, y) => (grid.get((y >> 6) * 1e5 + (x >> 6)) || []).some((r) => x >= r[0] && x < r[1] && y >= r[2] && y < r[3]);
  return words.map((w, n) => {
    // gone needs both: the edits reach across at least half the word along its line (a
    // speck erased in a faint word, its strokes too pale to count as ink, leaves it), and
    // its ink is under them (a thin strike-through across it leaves it)
    const r = inkRows(px(w));
    // (the word's real ink: what differs from the paper expected there, striped or plain)
    const ex = paperInk(area, r, isText).expected || null;
    const M = scanInk(area, r, null, undefined, ex);
    const sp = span(w, quads[n] || [w.x, w.y, w.x + w.w, w.y, w.x + w.w, w.y + w.h, w.x, w.y + w.h], scanInk(area, px(w), null, undefined, ex));
    if (sp.share < 0.5) return false;
    // (its ink share inside the word's own turned box: on tilted text the upright box
    // around it holds ink of its neighbours; post/kept-layer)
    const own = M.box ? M : M.filter(sp.inside);
    return inkGone(area, own.length >= 0.3 * M.length ? own : M, GONE_OCR, null, { expected: ex });
  });
}

// the line cut down to `words`: its quad keeps its angle, spanning only them
export function shrink(ln, words) {
  const q = ln.quad;
  const ux = q[2] - q[0], uy = q[3] - q[1], len = Math.hypot(ux, uy) || 1;
  const along = (x, y) => ((x - q[0]) * ux + (y - q[1]) * uy) / len;
  let t0 = Infinity, t1 = -Infinity;
  for (const w of words) for (const [x, y] of [[w.x, w.y], [w.x + w.w, w.y], [w.x, w.y + w.h], [w.x + w.w, w.y + w.h]]) {
    const t = along(x, y);
    t0 = Math.min(t0, t);
    t1 = Math.max(t1, t);
  }
  t0 = Math.max(0, t0);
  t1 = Math.min(len, t1);
  const ex = ux / len, ey = uy / len, dx = q[6] - q[0], dy = q[7] - q[1];
  const tl = [q[0] + ex * t0, q[1] + ey * t0], tr = [q[0] + ex * t1, q[1] + ey * t1];
  const quad = [...tl, ...tr, tr[0] + dx, tr[1] + dy, tl[0] + dx, tl[1] + dy];
  const xs = [quad[0], quad[2], quad[4], quad[6]], ys = [quad[1], quad[3], quad[5], quad[7]];
  const x = Math.min(...xs), y = Math.min(...ys);
  return { text: words.map((w) => w.text).join(' '), x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, quad, words };
}

// The page's own text (pdf.js text content) as OCR-shaped lines in page units, one
// per text item, words split at spaces with widths by character.
export async function sourceLines(page) {
  if (page.source.type !== 'pdf') return [];
  const vp = baseViewport(page.pdfPage);
  const out = [];
  for (const it of (await textContent(page.pdfPage)).items) {
    if (!it.str?.trim() || !it.width) continue;
    const [a, b, c, d, e, f] = it.transform;
    const la = Math.hypot(a, b) || 1, lc = Math.hypot(c, d) || 1, h = it.height || lc;
    // PDF space: baseline start, along the baseline, up
    const P = (s, u) => vp.convertToViewportPoint(e + (a / la) * s + (c / lc) * u, f + (b / la) * s + (d / lc) * u);
    const tl = P(0, 0.8 * h), tr = P(it.width, 0.8 * h), br = P(it.width, -0.2 * h), bl = P(0, -0.2 * h);
    const quad = [...tl, ...tr, ...br, ...bl];
    const box = (pts) => {
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    };
    const n = it.str.length, words = [];
    for (const m of it.str.matchAll(/\S+/g)) {
      const s0 = (it.width * m.index) / n, s1 = (it.width * (m.index + m[0].length)) / n;
      words.push({ text: m[0], ...box([P(s0, 0.8 * h), P(s1, 0.8 * h), P(s1, -0.2 * h), P(s0, -0.2 * h)]) });
    }
    out.push({ text: words.map((w) => w.text).join(' '), ...box([tl, tr, br, bl]), quad, words });
  }
  return out;
}


// ---------- what a page is made of (ocrscan-worker.js) ----------
// page._makeup = { images: [{ x, y, w, h, scale (px per unit), px: [w, h], bpc, mask,
//   filters, cs, n, smask, decode, name, form, axis (placed upright, unflipped) }],
//   visible: [boxes of painted text], inv: { chars, boxes }, vector }  (page units)
let worker = null, seq = 0;
const calls = new Map(), opened = new Map();
function call(msg, transfer = []) {
  if (!worker) {
    worker = new Worker(new URL('./ocrscan-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const c = calls.get(e.data.id);
      calls.delete(e.data.id);
      if (e.data.error) c?.reject(new Error(e.data.error));
      else c?.resolve(e.data);
    };
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    calls.set(id, { resolve, reject });
    worker.postMessage({ ...msg, id }, transfer);
  });
}
// the worker gets its own copy of the source's bytes, made in slices so the page
// never stalls for long (a 120 MB file in 8 MB steps)
let opening = 0;
async function openSource(page) {
  const key = page.source.key;
  if (!opened.has(key)) {
    opened.set(key, (async () => {
      opening++;
      try {
        const own = await takeBytes(page.source); // (as pdf.js's worker sends it: no copy made here)
        if (own) return await call({ type: 'open', key, bytes: own }, [own.buffer]);
        const src = page.source.bytes, copy = new Uint8Array(src.length);
        for (let i = 0; i < src.length; i += 8 << 20) {
          copy.set(src.subarray(i, i + (8 << 20)), i);
          await new Promise((r) => setTimeout(r, 0));
        }
        return await call({ type: 'open', key, bytes: copy }, [copy.buffer]);
      } finally {
        opening--;
      }
    })());
  }
  return opened.get(key);
}
// let the worker and the documents it parsed go (a run ended)
export function releaseMakeup() {
  worker?.terminate();
  worker = null;
  for (const c of calls.values()) c.reject(new Error('cancelled'));
  calls.clear();
  opened.clear();
}

// the same when nothing is asking the worker anything (Save uses the
// classifier too: it lets the worker go after a save unless OCR is at work; integ)
export function releaseMakeupIfIdle() {
  if (!calls.size && !opening) releaseMakeup();
}

// what Redo needs to know about the page's own content (ocrscan-worker.js redoInfo),
// or null when the worker can't read the file
export async function redoInfo(page) {
  if (page.source.type !== 'pdf') return null;
  if ((await openSource(page).catch(() => ({ encrypted: true }))).encrypted) return null;
  return (await call({ type: 'redo', key: page.source.key, index: page.index })).info;
}

export async function makeup(page) {
  if (page._makeup) return page._makeup;
  if (page.source.type !== 'pdf') return null;
  if ((await openSource(page).catch(() => ({ encrypted: true }))).encrypted) return (page._makeup = await renderedMakeup(page));
  const { page: m } = await call({ type: 'page', key: page.source.key, index: page.index });
  const vp = baseViewport(page.pdfPage);
  const box = (q) => {
    const pts = [0, 2, 4, 6].map((i) => vp.convertToViewportPoint(q[i], q[i + 1]));
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), pts };
  };
  const images = m.images.map((im) => {
    const b = box(im.q);
    // upright and unflipped on screen: corner 0 (the image's bottom-left) at bottom-left
    const [p0, p1, , p3] = b.pts;
    const axis = Math.abs(p0[1] - p1[1]) < 0.01 && Math.abs(p0[0] - p3[0]) < 0.01 && p1[0] > p0[0] && p3[1] < p0[1];
    return { ...im, x: b.x, y: b.y, w: b.w, h: b.h, scale: b.w > 0 && im.w ? (axis ? im.w / b.w : Math.hypot(im.w, im.h) / Math.hypot(b.w, b.h)) : 0, px: [im.w, im.h], axis };
  });
  const visible = [], inv = { chars: 0, boxes: [] };
  for (const t of m.texts) {
    const b = box(t.q);
    if (t.vis) visible.push(b);
    else (inv.chars += t.chars), inv.boxes.push(b);
  }
  return (page._makeup = { images, visible, inv, vector: m.vector, incomplete: !!m.incomplete });
}
// The same from pdf.js (decrypts, but decodes the page's images): for files the
// worker can't read.
async function renderedMakeup(page) {
  const { rasterInfo } = await import('./render.js');
  await rasterInfo(page);
  const vp = baseViewport(page.pdfPage);
  const visible = page.vectorText || [], inv = { chars: 0, boxes: [] };
  for (const it of (await textContent(page.pdfPage)).items) {
    if (!it.str?.trim()) continue;
    const [a, b, c, d, e, f] = it.transform;
    const [x, y] = vp.convertToViewportPoint(e, f);
    if (visible.some((r) => x >= r.x - 1 && x <= r.x + r.w + 1 && y >= r.y - 1 && y <= r.y + r.h + 1)) continue;
    const la = Math.hypot(a, b) || 1, lc = Math.hypot(c, d) || 1, hgt = it.height || lc;
    const q = [[e, f], [e + (a / la) * it.width, f + (b / la) * it.width], [e + (c / lc) * hgt, f + (d / lc) * hgt]].map(([u, v]) => vp.convertToViewportPoint(u, v));
    const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
    inv.boxes.push({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) + Math.abs(xs[2] - xs[0]), h: Math.max(...ys) - Math.min(...ys) });
    inv.chars += it.str.replace(/\s+/g, '').length;
  }
  const images = (page.images || []).map((im) => ({ ...(im.vis || im), scale: im.scale, px: null, filters: [], axis: false }));
  return { images, visible, inv, vector: (page.vectorInk?.share || 0) > 0, rendered: true };
}

// ---------- the page's recognized text: one answer for Save and for Find ----------
// pageText: the recognized words a page has right now, and where: what Save writes as the
// page's invisible layer (features/ocr.js, its export hook) and, with ownWords, all that
// Find indexes for a recognized page (search-index.js, through findLines / findOwn).
// "What removes text" decides which recognized words still show (layers, and for a
// flattened file objects too). The page's own text is read from its text operators as
// Save sees them (textOpBoxes, the exporter's glyph boxes and glyph rule): real glyph
// positions and render modes, never estimates. A recognized word is left out only where
// the page's own text has a word with the same letters (NFC, case, accents and
// punctuation aside) within two text heights, matched one to one, closest first;
// objects (typed text, stamps) never count. `replaced`: Redo strips the old invisible
// layer, the only text the page had, so nothing is left to avoid. A flattened page whose
// Redo kept the old layer carries every invisible word of it that pixel edits left (the
// exporter carries invisible text only over ink and judges it with objects; objects
// never remove text); its printed text goes by the flattened rule, the final picture.
// (integ, review r2-r3)
export const norm = (t) => t.normalize('NFC').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// The page's own words as a normal Save keeps them: [{ text, quad (4 points, page
// units), c (centre), h, inv (render mode 3 or 7) }], split at spaces and where a glyph
// is gone (the exporter's glyph rule for pixel edits, hiddenGlyphs).
// Glyphs pdf.js leaves out of a page's text: those off the page, by its own test
// (evaluator's compareWithLastPosition, the one case it drops there: a glyph drawn twice in
// one place is kept twice), in PDF space: (pt: where the glyph starts, page units; w: its
// width before any scaling; slack: how far past the edge) -> is it out
export function leftOut(page) {
  const k = page.ptPerUnit || 1;
  const pdf = page.source.type === 'pdf', vp = pdf ? baseViewport(page.pdfPage) : null;
  const [x0, y0, x1, y1] = pdf ? page.pdfPage.view : [0, 0, page.width * k, page.height * k];
  return (pt, w = 0, slack = 0) => {
    const [x, y] = pdf ? vp.convertToPdfPoint(pt[0], pt[1]) : [pt[0] * k, (page.height - pt[1]) * k];
    return x + w < x0 - slack || x > x1 + slack || y < y0 - slack || y > y1 + slack;
  };
}
// (glyph k of text operator b: its width as that test takes it)
export const glyphWidth = (b, k) => ((b.gl?.widths?.[k] ?? 0) / 1000) * Math.abs(b.geo.fs);
export async function ownWords(page) {
  if (page.source.type !== 'pdf') return [];
  const out = leftOut(page);
  const boxes = await textOpBoxes(page);
  const gone = page.layers.length ? await hiddenGlyphs(page, boxes) : new Map();
  // the surviving glyphs in content order, across text operators, made into words by
  // the exporter's one word rule (glyphWords: Sil + ver in two shows is one word,
  // Silver Silver set by TJ gaps alone is two); an erased glyph or a dropped operator
  // ends a word
  const glyphs = [];
  for (const b of boxes) {
    const h = gone.get(b);
    if (b.annot || !b.parts || !b.glyph || !b.uni || !b.geo || b.adv == null || h === true) {
      glyphs.push({ brk: true });
      continue;
    }
    const inv = [3, 7].includes(b.tr);
    const off = (g) => out(g.quad[0], glyphWidth(b, g.el)); // (no text of the page: pdf.js leaves it out)
    glyphBoxes(b).forEach((g, j) => glyphs.push((h && h.keep && !h.keep[j]) || off(g) ? { brk: true } : { ch: b.uni[g.el] ?? '', quad: g.quad, em: g.em, inv, op: b.op, el: g.el }));
  }
  // (op0, op: its first and last glyph's text operator; glyphs: each glyph's text, quad and
  // identity in the page's content, operator and element, which no edit changes)
  return glyphWords(glyphs).map(({ text, quad, c, h, inv, first, last, glyphs: gs }) => ({ text, quad, c, h, inv, op0: first.op, op: last.op, glyphs: gs.map((g) => ({ ch: g.ch, quad: g.quad, id: g.op + '.' + g.el })) }));
}
const boxOf = (q) => {
  const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};

// A mixed page may keep an old invisible line after Redo. Remember the
// source operators that OCR superseded, even after an edit hides a new word.
const supersededByResult = new WeakMap();
export async function supersededOcrOps(page) {
  const R = current(page);
  if (page.source.type !== 'pdf' || !R?.redo || R.replaces) return new Set();
  if (!supersededByResult.has(R)) {
    const original = Object.create(page, { layers: { value: [...R.base] } });
    supersededByResult.set(R, matchOldLines(original, R.raw.lines).catch(() => {
      supersededByResult.delete(R);
      return new Set();
    }));
  }
  return supersededByResult.get(R);
}

async function matchOldLines(page, lines) {
  const ops = new Set(), groups = new Map(), split = new Set();
  for (const w of await ownWords(page)) {
    if (!w.inv) continue;
    if (w.op0 !== w.op) {
      for (const g of w.glyphs) split.add(Number(g.id.split('.')[0]));
      continue;
    }
    if (!groups.has(w.op)) groups.set(w.op, []);
    groups.get(w.op).push(w);
  }
  for (const b of await textOpBoxes(page)) {
    const words = groups.get(b.op);
    if (b.tr !== 3 || b.ord < 0 || !words || words.length < 3 || split.has(b.op)) continue;
    const ids = new Set(words.flatMap((w) => w.glyphs.map((g) => g.id)));
    if (b.glyph.some((present, i) => present && (!b.uni[i] || !/^\s+$/.test(b.uni[i])) && !ids.has(b.op + '.' + i))) continue;
    const boxes = words.map((w) => boxOf(w.quad));
    const keys = words.map((w) => norm(w.text));
    const candidates = lines.filter((line) => {
      if (line.words.length !== words.length) return false;
      const heights = line.words.map((w, i) => Math.min(boxes[i].h, w.h));
      if (!line.words.every((w, i) => Math.abs(boxes[i].x - w.x) <= heights[i] * 0.5)) return false;
      const same = line.words.filter((w, i) => keys[i] && norm(w.text) === keys[i]).length;
      const offsets = line.words.map((w, i) => boxes[i].y + boxes[i].h / 2 - w.y - w.h / 2);
      if (offsets.every((dy, i) => Math.abs(dy) <= heights[i] * 0.5)) return same >= 2 && same < words.length;
      // Beyond the per-word pairing range, require a complete matching line
      // that moved by the same amount. A lone word is too ambiguous.
      return same === words.length
        && offsets.every((dy, i) => Math.abs(dy) > 2 * line.words[i].h && Math.abs(dy) <= 4 * heights[i] && Math.abs(dy - offsets[0]) <= 0.5 * heights[i]);
    });
    if (candidates.length === 1) ops.add(b.op);
  }
  return ops;
}

// ---------- a recognized block moved away (blockmove.js) ----------
// Its picture goes, and its words with it: object.scanText, lines of words placed as fractions
// of the picture's box, so any later move, resize, turn or other page keeps them on it.
// The recognized words of `page` (Recognize Text's, or a saved scan's own lines) whose middle
// lies in rect, asked before the picture is taken.
export function scanTextIn(page, rect) {
  const quadOf = (l) => (l.layer ? l.quad?.flatMap((p) => [p.x, p.y]) : l.quad) || [[l.x, l.top], [l.x + l.w, l.top], [l.x + l.w, l.bottom], [l.x, l.bottom]].flatMap(([u, v]) => { const a = l.angle || 0; return [u * Math.cos(a) - v * Math.sin(a), u * Math.sin(a) + v * Math.cos(a)]; });
  const lines = page.ocr ? page.ocr.lines : (page._textModel?.lines || []).filter((l) => l.layer && l.words && !page.layers.some((k) => k.srcLines?.includes(l.id)));
  const inside = (w) => { const x = w.x + w.w / 2, y = w.y + w.h / 2; return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h; };
  return lines.map((l) => ({ text: l.text, quad: quadOf(l), words: l.words.filter(inside) })).filter((l) => l.words.length);
}
export function withScanText(o, lines) {
  const rel = (q) => q.map((v, i) => (i % 2 ? (v - o.y) / o.h : (v - o.x) / o.w));
  if (!lines.length) return o;
  return { ...o, scanText: lines.map((l) => ({ quad: rel(l.quad), words: l.words.map((w) => ({ text: w.text, quad: rel([w.x, w.y, w.x + w.w, w.y, w.x + w.w, w.y + w.h, w.x, w.y + w.h]) })) })) };
}
// An object's words where they are now, as recognized lines (page units), for Save and Find
export function liftedText(o) {
  if (!o.scanText) return [];
  const a = ((o.rot || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  const at = (q) => [0, 2, 4, 6].map((i) => { const x = (q[i] - 0.5) * o.w, y = (q[i + 1] - 0.5) * o.h; return [cx + x * c - y * s, cy + x * s + y * c]; });
  return o.scanText.map((l) => {
    const q = at(l.quad), words = l.words.map((w) => { const wq = at(w.quad); return { text: w.text, ...boxOf(wq), quad: wq.flat() }; });
    return { text: words.map((w) => w.text).join(' '), ...boxOf(q), quad: q.flat(), words };
  });
}

export async function pageText(page, R, { flat = false, sourceText = null, toPdf = null, replaced = false, superseded = null } = {}) {
  if (!R) return [];
  const lines = (await (flat ? exactView(page, R, page.layers, page.objects) : exactView(page, R, page.layers))).lines;
  if (page.source.type !== 'pdf' || replaced || (!lines.length && !flat)) return lines;
  // the page's own words as { key, c: centre } in one space: PDF space for a flattened
  // page, page units otherwise
  let own, at, kept = [];
  if (flat) {
    // (the exporter's carried words: already whole, by glyphWords, the one word rule)
    const st = sourceText || [];
    own = st.map((w, i) => ({ key: norm(w.text), c: [(w.quad[0][0] + w.quad[2][0]) / 2, (w.quad[0][1] + w.quad[2][1]) / 2], parts: [i], inv: w.inv }));
    at = (x, y) => toPdf(x, y);
    if (!R.replaces) {
      // the kept layer: its invisible words (by render mode) the exporter didn't carry
      const carried = (w) => {
        const [x, y] = toPdf(...w.c), k = norm(w.text);
        return st.some((s) => norm(s.text) === k && inQuad(s.quad, x, y));
      };
      const inv = (await ownWords(page)).filter((w) => w.inv && !superseded?.has(w.op) && !carried(w));
      kept = inv.map((w) => {
        const b = boxOf(w.quad);
        return { text: w.text, ...b, quad: [w.quad[3], w.quad[2], w.quad[1], w.quad[0]].flat(), words: [{ text: w.text, ...b }] }; // (quad: top-left, top-right, bottom-right, bottom-left)
      });
      inv.forEach((w, n) => own.push({ key: norm(w.text), c: toPdf(...w.c), parts: ['k' + n], inv: true }));
    }
  } else {
    own = (await ownWords(page)).flatMap((w, n) => superseded?.has(w.op) ? [] : [{ key: norm(w.text), c: w.c, parts: [n], inv: w.inv }]);
    at = (x, y) => [x, y];
  }
  // matched one to one, closest first (c-ocr's pairing): a kept invisible word within
  // two text heights (an old layer can be out of register); a painted word only when its
  // centre lies in the recognized word's box (the word read again from the print), so a
  // scanned word beside a printed one of the same letters stays
  const pairs = [];
  for (const l of lines) for (const w of l.words) {
    const [cx, cy] = at(w.x + w.w / 2, w.y + w.h / 2), [tx, ty] = at(w.x + w.w / 2, w.y + w.h / 2 + w.h);
    const reach = 2 * Math.hypot(tx - cx, ty - cy), k = norm(w.text);
    const box = [at(w.x, w.y), at(w.x + w.w, w.y), at(w.x + w.w, w.y + w.h), at(w.x, w.y + w.h)];
    if (k) for (const o of own) {
      const d = Math.hypot(o.c[0] - cx, o.c[1] - cy);
      if (o.key === k && (o.inv ? d <= reach : inQuad(box, o.c[0], o.c[1]))) pairs.push({ w, o, d });
    }
  }
  pairs.sort((a, b) => a.d - b.d);
  const taken = new Set(), dup = new Set(), pairedAt = new Map();
  for (const { w, o } of pairs) if (!dup.has(w) && !o.parts.some((n) => taken.has(n))) dup.add(w), o.parts.forEach((n) => (taken.add(n), pairedAt.set(n, w)));
  // (pairedAt: own word -> the recognized word it stands for, where the print is; Find
  // draws a kept word's hit there, settleFindLines)
  return Object.assign([...kept, ...lines.map((l) => ({ ...l, words: l.words.filter((w) => !dup.has(w)) }))], { pairedAt });
}
// inside a convex quad (corners in order)
export function inQuad(q, x, y) {
  let sign = 0;
  for (let i = 0; i < q.length; i++) {
    const [ax, ay] = q[i], [bx, by] = q[(i + 1) % q.length];
    const c = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (c && sign && Math.sign(c) !== sign) return false;
    if (c) sign = Math.sign(c);
  }
  return true;
}

// What Find indexes for a page's recognized text: pageText for a normal Save, worked
// out after each change (features/ocr.js publish) and read synchronously here. null
// while it is being worked out (Find re-indexes the page on `ocr-page`). Objects never
// change it, so it is keyed by the result and the layers only.
const findCache = new WeakMap(); // page -> { R, layers, lines, own }
const NO_LINES = Object.freeze([]); // (one object: Find compares it to tell a page is unchanged)
export function findLines(page) {
  const R = current(page);
  if (!R) return NO_LINES;
  const c = findCache.get(page);
  return c && c.R === R && c.layers === page.layers ? c.lines : null;
}
// the page's own words Find indexes with them (a normal Save's: ownWords, less a
// replaced old layer; `at`: the recognized word one stands for, pageText's pairing);
// null for a page without recognized text or still being worked out
export function findOwn(page) {
  const R = current(page), c = R && findCache.get(page);
  return c && c.R === R && c.layers === page.layers ? c.own : null;
}
// work it out for the page as it is now; true when it changed
export async function settleFindLines(page) {
  const R = current(page), layers = page.layers;
  if (!R) return findCache.delete(page);
  const c = findCache.get(page);
  if (c && c.R === R && c.layers === layers) return false;
  let lines, own;
  try {
    lines = await pageText(page, R, { replaced: !!R.replaces });
    // (pageText pairs by ownWords' order, the same words; a replaced layer pairs nothing)
    own = (await ownWords(page)).map((w, n) => (lines.pairedAt?.has(n) ? { ...w, at: lines.pairedAt.get(n) } : w)).filter((w) => !(R.replaces && w.inv));
  } catch {
    return false; // (its document closed meanwhile, a render cancelled: nothing to index)
  }
  if (page.layers !== layers || current(page) !== R) return false; // (edited meanwhile: its own settle follows)
  findCache.set(page, { R, layers, lines, own });
  return true;
}
