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
import { renderRegion, textContent, baseViewport, fontObject, OPS } from './pdfengine.js';
import { drawLayers, drawObject, paintBounds } from './render.js';
import { stillShowing } from './exporter.js';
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
    // (tests and other features: a result read from the current pixels)
    if (v) addResult(this, { lines: v.lines, source: v.source || 'vision', scale: v.scale || 1 }, this.layers);
    else this._ocr = undefined;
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
    const res = await stillShows(page, cand.map((c) => ({ cells: wordCells(c.w), unit: 'word' })), layers.filter((l) => R.base.has(l)), fresh, objects);
    const gone = new Set(cand.filter((_, n) => res[n][0]).map((c) => `${c.i}.${c.k}`));
    v = filterLines(R, (w, i, k) => gone.has(`${i}.${k}`));
  }
  slot(R.views, layers).set(objects, v);
  return v;
}

// ---------- does it still show (exporter.js stillShowing: one rule for all text) ----------
// "What removes text" in docs/ARCHITECTURE.md. Items are judged in one region render:
// `base` the page's pixels as they were read (pristine + the `base` layers), `now` with
// the `fresh` layers drawn over them and, for a flattened file only, `objects` in a
// second pass (an object can hide a word, never bring a removed one back).
// Each item is { cells: [{ x, y, w, h, quad? }] (page units), unit: 'word' | 'glyph',
// painted }: a recognized word has no glyph boxes, so its box is cut into one cell per
// character and it's gone when more than half of them are; the file's own text is judged
// glyph by glyph (one cell each). Returns, per item, an array of gone flags (one per
// cell) or, for a word, [gone].
export async function stillShows(page, items, base, fresh, objects = []) {
  const cells = items.flatMap((it) => it.cells);
  if (!cells.length) return items.map(() => []);
  const s = Math.max(2, page.workScale || 2);
  const pad = (RING + 1) / s + Math.max(...cells.map((c) => 0.3 * Math.min(c.w, c.h) || 1));
  const x0 = Math.max(0, Math.min(...cells.map((c) => c.x)) - pad), y0 = Math.max(0, Math.min(...cells.map((c) => c.y)) - pad);
  const R = { x: x0, y: y0, w: Math.min(page.width, Math.max(...cells.map((c) => c.x + c.w)) + pad) - x0, h: Math.min(page.height, Math.max(...cells.map((c) => c.y + c.h)) + pad) - y0 };
  const W = Math.max(1, Math.round(R.w * s)), H = Math.max(1, Math.round(R.h * s));
  let c;
  if (page.source.type === 'pdf') c = await renderRegion(page.pdfPage, { scale: s, rect: R });
  else {
    c = makeCanvas(W, H);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff';
    g.fillRect(0, 0, W, H);
    if (page.source.canvas) g.drawImage(page.source.canvas, -R.x * s, -R.y * s, page.width * s, page.height * s);
  }
  const g = c.getContext('2d', { willReadFrequently: true });
  const over = (layers, objs) => {
    g.setTransform(1, 0, 0, 1, -R.x * s, -R.y * s);
    drawLayers(g, page, s, layers);
    g.scale(s, s);
    for (const o of objs) drawObject(g, o, s);
    g.setTransform(1, 0, 0, 1, 0, 0);
    return g.getImageData(0, 0, W, H).data;
  };
  const baseImg = over(base, []);
  const now = over(fresh, []);
  const nowAll = objects.length ? over([], objects) : null;
  c.width = c.height = 0;
  // the cells in pixels: core where it lies, ink its neighbourhood (0.3 of its size)
  const px = (q) => {
    const e = 0.3 * Math.min(q.w, q.h);
    const r = (a, b, k) => [Math.floor((a - R.x) * s), Math.ceil((b - R.x) * s), Math.floor((k[0] - R.y) * s), Math.ceil((k[1] - R.y) * s)];
    return { core: r(q.x, q.x + q.w, [q.y, q.y + q.h]), ink: r(q.x - e, q.x + q.w + e, [q.y - e, q.y + q.h + e]), quad: q.quad?.map(([x, y]) => [(x - R.x) * s, (y - R.y) * s]) };
  };
  const glyphs = cells.map(px);
  const judge = (img) => {
    let gone = stillShowing(baseImg, baseImg, img, null, W, H, glyphs);
    if (gone) return gone;
    // no measurable ink anywhere (text over blank paper): its boxes stand in for its ink,
    // filled in the colour that stands out from what is there (the exporter's way)
    const sc = makeCanvas(W, H), sg = sc.getContext('2d', { willReadFrequently: true });
    const paint = (d) => {
      sg.putImageData(new ImageData(new Uint8ClampedArray(d), W, H), 0, 0);
      for (const q of glyphs) {
        const [a, b, y, z] = q.core;
        const k = sg.getImageData(a, y, Math.max(1, b - a), Math.max(1, z - y)).data;
        let l = 0;
        for (let i = 0; i < k.length; i += 4) l += k[i] * 0.299 + k[i + 1] * 0.587 + k[i + 2] * 0.114;
        sg.fillStyle = l / (k.length / 4) > 128 ? '#000' : '#fff';
        sg.fillRect(a, y, b - a, z - y);
      }
      return sg.getImageData(0, 0, W, H).data;
    };
    // (the stand-in where the cover is now: the same boxes over `img` where it differs)
    const solid = paint(baseImg), solidNow = new Uint8ClampedArray(solid);
    for (let i = 0; i < solid.length; i += 4) if (img[i] !== baseImg[i] || img[i + 1] !== baseImg[i + 1] || img[i + 2] !== baseImg[i + 2]) (solidNow[i] = img[i]), (solidNow[i + 1] = img[i + 1]), (solidNow[i + 2] = img[i + 2]);
    gone = stillShowing(solid, baseImg, solidNow, null, W, H, glyphs.map((q) => ({ ...q, ink: q.core })));
    return gone || glyphs.map(() => false);
  };
  const g1 = judge(now), g2 = nowAll ? judge(nowAll) : null;
  const gone = g1.map((v, k) => v || !!g2?.[k]);
  // painted text with no ink where it lies, even before any edit, is hidden in the file
  // itself (painted over, white on white): the same dark-pixel test stillShowing uses
  const lum = (i) => baseImg[i] * 0.299 + baseImg[i + 1] * 0.587 + baseImg[i + 2] * 0.114;
  const inkless = (q) => {
    const [a, b, y0, y1] = q.ink, [c0, c1, d0, d1] = q.core;
    const ls = [];
    for (let y = Math.max(0, y0); y < Math.min(H, y1); y++) for (let x = Math.max(0, a); x < Math.min(W, b); x++) ls.push(lum((y * W + x) * 4));
    if (!ls.length) return true;
    ls.sort((u, v) => u - v);
    const paper = ls[Math.floor(ls.length * 0.9)];
    let n = 0;
    for (let y = Math.max(0, d0); y < Math.min(H, d1); y++) for (let x = Math.max(0, c0); x < Math.min(W, c1); x++) if (lum((y * W + x) * 4) < paper - 20) n++;
    return n < 3;
  };
  let k = 0;
  return items.map((it) => {
    const from = k, mine = gone.slice(k, (k += it.cells.length));
    if (it.painted) for (let j = 0; j < mine.length; j++) if (inkless(glyphs[from + j])) mine[j] = true;
    return it.unit === 'word' ? [mine.filter(Boolean).length * 2 > mine.length] : mine;
  });
}
const RING = 2;

// a recognized word's cells: one per character along its longer side
export function wordCells(w) {
  const n = Math.max(1, [...w.text].length), along = w.w >= w.h;
  return Array.from({ length: n }, (_, i) => (along ? { x: w.x + (w.w * i) / n, y: w.y, w: w.w / n, h: w.h } : { x: w.x, y: w.y + (w.h * i) / n, w: w.w, h: w.h / n }));
}

// the line cut down to `words`: its quad keeps its angle, spanning only them
function shrink(ln, words) {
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

// The page's own words with their real glyph positions and whether they're painted,
// from pdf.js's operator list (unicode and advance of every glyph, the text state and
// the CTM, forms included, annotations not): OCR-shaped lines in page units, one per
// text-show, each { ..., vis }. For the text of flattened pages, where every glyph must
// land where it's drawn.
export async function pageWords(page) {
  if (page.source.type !== 'pdf') return [];
  const pp = page.pdfPage, O = OPS;
  const ol = await pp.getOperatorList();
  const vp = baseViewport(pp);
  const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
  let st = { ctm: [1, 0, 0, 1, 0, 0], tr: 0, font: null, fs: 1, tc: 0, tw: 0, th: 1, rise: 0, tl: 0 };
  const stack = [];
  let tm = [1, 0, 0, 1, 0, 0], tlm = tm, annots = 0;
  const lines = [];
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], a = ol.argsArray[i];
    if (fn === O.beginAnnotation) annots++;
    else if (fn === O.endAnnotation) annots--;
    if (annots) continue;
    if (fn === O.save) stack.push({ ...st });
    else if (fn === O.restore) st = stack.pop() || st;
    else if (fn === O.paintFormXObjectBegin) stack.push({ ...st }), a?.[0]?.length === 6 && (st = { ...st, ctm: mul(a[0], st.ctm) });
    else if (fn === O.paintFormXObjectEnd) st = stack.pop() || st;
    else if (fn === O.transform) st = { ...st, ctm: mul(a, st.ctm) };
    else if (fn === O.setFont) st = { ...st, font: a[0], fs: a[1] || 1 };
    else if (fn === O.setTextRenderingMode) st = { ...st, tr: a[0] };
    else if (fn === O.setCharSpacing) st = { ...st, tc: a[0] };
    else if (fn === O.setWordSpacing) st = { ...st, tw: a[0] };
    else if (fn === O.setHScale) st = { ...st, th: a[0] / 100 };
    else if (fn === O.setTextRise) st = { ...st, rise: a[0] };
    else if (fn === O.setLeading) st = { ...st, tl: a[0] };
    else if (fn === O.beginText) tm = tlm = [1, 0, 0, 1, 0, 0];
    else if (fn === O.setTextMatrix) tm = tlm = [...(a[0]?.length === 6 ? a[0] : a)];
    else if (fn === O.moveText || fn === O.setLeadingMoveText) {
      if (fn === O.setLeadingMoveText) st = { ...st, tl: -a[1] };
      tm = tlm = mul([1, 0, 0, 1, a[0], a[1]], tlm);
    } else if (fn === O.nextLine) tm = tlm = mul([1, 0, 0, 1, 0, -st.tl], tlm);
    else if (fn === O.showText && Array.isArray(a?.[0])) {
      const f = fontObject(pp, st.font);
      if (f?.vertical) continue;
      const fm = f?.fontMatrix?.[0] || 0.001, asc = f?.ascent || 0.8, desc = f?.descent || -0.2;
      const m = mul(tm, st.ctm);
      const P = (x, y) => vp.convertToViewportPoint(...[m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
      const top = asc * st.fs + st.rise, bot = desc * st.fs + st.rise;
      const box = (x0, x1) => {
        const pts = [P(x0, top), P(x1, top), P(x1, bot), P(x0, bot)];
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), pts };
      };
      // our glyphless font spans -0.2..0.8 em: a size S = (ascent - descent) and a baseline
      // 0.2 S above the font's descent put each saved word's box on the glyphs' box
      const S = (asc - desc) * st.fs, yb = desc * st.fs + st.rise + 0.2 * S;
      let pen = 0, start = null, txt = '', end = 0, gl = [];
      const words = [];
      // base: a run's own baseline ends and its up direction (page units), so it's written
      // exactly where it was drawn, whatever the matrices
      const baseOf = (p0, p1) => {
        const [x0, y0] = P(p0, yb), [x1, y1] = P(p1, yb), [ux, uy] = P(p0, yb + S);
        const hs = Math.hypot(ux - x0, uy - y0);
        return { x0, y0, x1, y1, ux: (ux - x0) / (hs || 1), uy: (uy - y0) / (hs || 1), h: hs };
      };
      const flush = () => {
        // each glyph: its box (cell, for stillShows) and its pen span along the baseline
        if (txt) words.push({ text: txt, ...box(start, end), base: baseOf(start, end), glyphs: gl.map((q) => {
          const b = box(q.p0, q.p1);
          return { ch: q.ch, x: b.x, y: b.y, w: b.w, h: b.h, quad: b.pts, p0: q.p0, p1: q.p1, base: baseOf(q.p0, q.p1) };
        }) });
        (txt = ''), (start = null), (gl = []);
      };
      for (const g of a[0]) {
        if (typeof g === 'number') {
          pen -= (g / 1000) * st.fs * st.th;
          continue;
        }
        if (!g) continue;
        const w0 = (g.width || 0) * fm * st.fs * st.th; // the glyph itself, before spacing
        const adv = w0 + (st.tc + (g.isSpace ? st.tw : 0)) * st.th;
        if (g.isSpace || !g.unicode?.trim()) flush();
        else {
          if (start == null) start = pen;
          txt += g.unicode;
          end = pen + w0;
          gl.push({ ch: g.unicode, p0: pen, p1: pen + w0 });
        }
        pen += adv;
      }
      flush();
      tm = mul([1, 0, 0, 1, pen, 0], tm);
      if (!words.length) continue;
      const lb = box(0, pen);
      for (const w of words) {
        delete w.pts;
        for (const q of w.glyphs) q.quad = q.quad.map(([x, y]) => [x, y]);
      }
      const [tl, tr, br, bl] = lb.pts;
      lines.push({ text: words.map((w) => w.text).join(' '), x: lb.x, y: lb.y, w: lb.w, h: lb.h, quad: [...tl, ...tr, ...br, ...bl], words, vis: st.tr !== 3 && st.tr !== 7 });
    }
  }
  return lines;
}

// pdf.js keeps a page's decoded images until cleanup(); pages off screen let theirs go
export const onScreen = new Set();
export function release(page) {
  if (page.source.type === 'pdf' && !onScreen.has(page)) page.pdfPage?.cleanup?.();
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
async function openSource(page) {
  const key = page.source.key;
  if (!opened.has(key)) {
    opened.set(key, (async () => {
      const src = page.source.bytes, copy = new Uint8Array(src.length);
      for (let i = 0; i < src.length; i += 8 << 20) {
        copy.set(src.subarray(i, i + (8 << 20)), i);
        await new Promise((r) => setTimeout(r, 0));
      }
      return call({ type: 'open', key, bytes: copy }, [copy.buffer]);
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
  return (page._makeup = { images, visible, inv, vector: m.vector });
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
  release(page);
  return { images, visible, inv, vector: (page.vectorInk?.share || 0) > 0, rendered: true };
}
