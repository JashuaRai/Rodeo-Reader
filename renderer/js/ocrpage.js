// page.ocr: Recognize Text results on a page, which of them apply to the page's
// current pixels, and which words later edits hid (docs/ARCHITECTURE.md).
//
// page._ocr = { results: [R, ...] (newest last), published }
// R = { id, raw: { lines, source, scale }, base: Set(layer), replaces }
//   base: the layers the page had when its pixels were read. A result applies while
//   all of them are still there, so undo/redo switch to the result read from those
//   pixels (or to none). Layers added since ("fresh") hide the words whose ink they
//   cover, by the exporter's rule for invisible source text (hiddenGlyphs).
// It's an own property, so Save's frozen page copies (frozenDoc) carry it.
import { Page } from './model.js';
import { renderRegion, textContent, baseViewport } from './pdfengine.js';
import { drawLayers } from './render.js';
import { makeCanvas } from './raster.js';

const MAX_RESULTS = 4;
let ids = 0;

export function addResult(page, raw, layers, { replaces = false } = {}) {
  const o = (page._ocr ||= { results: [], published: undefined });
  const base = new Set(layers);
  const R = { id: ++ids, raw, base, replaces, views: new WeakMap(), prov: new WeakMap() };
  const same = (r) => r.base.size === base.size && [...r.base].every((l) => base.has(l));
  o.results = [...o.results.filter((r) => !same(r)), R].slice(-MAX_RESULTS);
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

// `page.ocr`: the exact view once computed for these layers, else a provisional one
// that drops every word a fresh layer paints over at all (never keeps erased text).
Object.defineProperty(Page.prototype, 'ocr', {
  configurable: true,
  get() {
    const R = current(this);
    if (!R) return undefined;
    const layers = this.layers;
    let v = R.views.get(layers) || R.prov.get(layers);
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

// The exact view of R under `layers` (cached): words whose own ink fresh layers hide go.
export async function exactView(page, R, layers = page.layers) {
  let v = R.views.get(layers);
  if (v) return v;
  const fresh = freshOf(R, layers);
  const cand = [];
  if (fresh.length) R.raw.lines.forEach((ln, i) => ln.words.forEach((w, k) => fresh.some((l) => touches(w, l)) && cand.push({ w, i, k })));
  if (!cand.length) v = view(R, R.raw.lines, []);
  else {
    const hidden = await inkHidden(page, cand.map((c) => c.w), layers.filter((l) => R.base.has(l)), fresh);
    const gone = new Set(cand.filter((_, n) => hidden[n]).map((c) => `${c.i}.${c.k}`));
    v = filterLines(R, (w, i, k) => gone.has(`${i}.${k}`));
  }
  R.views.set(layers, v);
  return v;
}

// For each box in `boxes` (page units): is its ink hidden by `fresh` layers, over the
// page's pixels with `base` layers? The exporter's rule for invisible text
// (hiddenGlyphs, same thresholds): ink is what differs from the dominant colour around
// the box in the pixels it was read from; it's hidden when under 15% of that ink still
// shows, or, with no ink in it, when the fresh layers cover 90% of the box. "Shows" is
// judged on the result (the ink pixel still differs from that colour with the fresh
// layers drawn over it), not on the layers' alpha alone: an erase that paints paper
// over exactly the ink (a magic-wand mask, partly transparent once resampled) hides it,
// and a layer that redraws the same ink (Whiten) doesn't.
export async function inkHidden(page, boxes, base, fresh) {
  if (!boxes.length) return [];
  const pad = Math.max(2, Math.max(...boxes.map((b) => Math.min(b.w, b.h))) * 0.6);
  const x0 = Math.max(0, Math.min(...boxes.map((b) => b.x)) - pad), y0 = Math.max(0, Math.min(...boxes.map((b) => b.y)) - pad);
  const R = { x: x0, y: y0, w: Math.min(page.width, Math.max(...boxes.map((b) => b.x + b.w)) + pad) - x0, h: Math.min(page.height, Math.max(...boxes.map((b) => b.y + b.h)) + pad) - y0 };
  const s = Math.max(0.5, Math.min(3, Math.sqrt(4e6 / Math.max(1, R.w * R.h))));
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
  g.save();
  g.translate(-R.x * s, -R.y * s);
  drawLayers(g, page, s, base);
  g.restore();
  const img = g.getImageData(0, 0, W, H).data;
  g.save();
  g.translate(-R.x * s, -R.y * s);
  drawLayers(g, page, s, fresh);
  g.restore();
  const now = g.getImageData(0, 0, W, H).data;
  const ac = makeCanvas(W, H);
  const ag = ac.getContext('2d', { willReadFrequently: true });
  ag.translate(-R.x * s, -R.y * s);
  drawLayers(ag, page, s, fresh);
  const alpha = ag.getImageData(0, 0, W, H).data;
  c.width = c.height = ac.width = ac.height = 0;
  const px = (b) => [Math.max(0, Math.floor((b.x0 - R.x) * s)), Math.min(W, Math.ceil((b.x1 - R.x) * s)), Math.max(0, Math.floor((b.y0 - R.y) * s)), Math.min(H, Math.ceil((b.y1 - R.y) * s))];
  return boxes.map((b) => {
    const span = Math.min(b.w, b.h), e = span * 0.5;
    const [ax0, ax1, ay0, ay1] = px({ x0: b.x - e, x1: b.x + b.w + e, y0: b.y - e, y1: b.y + b.h + e });
    const bins = new Map();
    for (let y = ay0; y < ay1; y++) for (let x = ax0; x < ax1; x++) {
      const i = (y * W + x) * 4, k = ((img[i] >> 4) << 8) | ((img[i + 1] >> 4) << 4) | (img[i + 2] >> 4);
      bins.set(k, (bins.get(k) || 0) + 1);
    }
    const mode = [...bins].sort((p, q) => q[1] - p[1])[0]?.[0] ?? 0xfff;
    const bg = [0, 0, 0];
    let nb = 0;
    for (let y = ay0; y < ay1; y++) for (let x = ax0; x < ax1; x++) {
      const i = (y * W + x) * 4;
      if ((((img[i] >> 4) << 8) | ((img[i + 1] >> 4) << 4) | (img[i + 2] >> 4)) !== mode) continue;
      bg[0] += img[i], bg[1] += img[i + 1], bg[2] += img[i + 2], nb++;
    }
    bg.forEach((v, k) => (bg[k] = v / (nb || 1)));
    const dist = (i, d = img) => Math.max(Math.abs(d[i] - bg[0]), Math.abs(d[i + 1] - bg[1]), Math.abs(d[i + 2] - bg[2]));
    let sq = 0, nq = 0;
    for (let y = ay0; y < ay1; y++) for (let x = ax0; x < ax1; x++) {
      const d = dist((y * W + x) * 4);
      if (d < 24) sq += d * d, nq++;
    }
    const thr = Math.max(12, 3 * Math.sqrt(sq / (nq || 1)));
    const [gx0, gx1, gy0, gy1] = px({ x0: b.x, x1: b.x + b.w, y0: b.y, y1: b.y + b.h });
    let all = 0, cov = 0, ink = 0, shown = 0;
    for (let y = gy0; y < gy1; y++) for (let x = gx0; x < gx1; x++) {
      const i = (y * W + x) * 4;
      all++;
      if (alpha[i + 3] === 255) cov++;
      if (dist(i) > thr) ink++, dist(i, now) > thr && shown++;
    }
    if (ink < Math.max(4, 0.01 * all)) return all > 0 && cov >= 0.9 * all;
    return shown < Math.max(3, 0.15 * ink);
  });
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
// worker can't read. No image encodings, so scan clean-up skips such pages.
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
export async function imageStream(page, im) {
  await openSource(page);
  return call({ type: 'image', key: page.source.key, index: page.index, name: im.name, form: im.form });
}
