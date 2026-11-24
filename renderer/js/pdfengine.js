// Thin wrapper around pdf.js: loading, region rendering, text, glyph maps.
import * as pdfjsLib from '../vendor/pdf.mjs';

const VENDOR = new URL('../vendor/', import.meta.url).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = VENDOR + 'pdf.worker.mjs';
export const OPS = pdfjsLib.OPS;
export const Util = pdfjsLib.Util;

// One JPEG decoder for every document the app opens: pdf.js's own (as in
// Firefox). The browser's (WebCodecs ImageDecoder) is closer to libjpeg at
// colour edges of 4:2:0 JPEGs, but keeps ~0.6 GB of native memory per pass over
// a scan packet that nothing gives back, and screen and edit pixels must come
// from the same decoder (a lifted piece left in place changes nothing). p118.
// A file that fails to open (not a PDF, a wrong password) has its loading task, and so its
// worker, destroyed here: callers only ever get the opened document.
export async function openPdf(bytes, { password } = {}) {
  const task = pdfjsLib.getDocument({
    ...(password != null ? { password } : {}),
    data: bytes.slice(), // pdf.js transfers (detaches) the buffer it gets
    cMapUrl: VENDOR + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: VENDOR + 'standard_fonts/',
    wasmUrl: VENDOR + 'wasm/',
    fontExtraProperties: true,
    isEvalSupported: false,
    enableXfa: false,
    isImageDecoderSupported: false,
  });
  try {
    return await task.promise;
  } catch (e) {
    task.destroy().catch(() => {});
    throw e;
  }
}

// ---------- page holds ----------
// pdf.js keeps a page's decoded images and operator lists until cleanup(). Every
// user of a PDFPageProxy that needs them to stay (an on-screen view in any tab,
// raster analysis, a thumbnail render; save/export, OCR, text extraction and the
// text model when they wait on decoded objects) holds the proxy while it works:
//   const release = holdPage(pp); try { ... } finally { release(); }
// or withPage(pp, () => ...). Two tabs can share a proxy (extracted pages).
// When the last hold is released the page is cleaned up, but only once pdf.js
// has nothing in flight for it (a cleanup it has to defer would fire later,
// under a newer holder); until then it is retried.
const holds = new Map(); // pp -> count
const cleanLater = new Set();
let cleanTimer = 0;
export function holdPage(pp) {
  if (!pp) return () => {};
  holds.set(pp, (holds.get(pp) || 0) + 1);
  cleanLater.delete(pp);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const n = holds.get(pp) - 1;
    if (n > 0) return void holds.set(pp, n);
    holds.delete(pp);
    tryClean(pp);
  };
}
export async function withPage(pp, fn) {
  const release = holdPage(pp);
  try {
    return await fn();
  } finally {
    release();
  }
}
export const pageHeld = (pp) => holds.has(pp);
function tryClean(pp) {
  if (holds.has(pp) || pp.destroyed) return void cleanLater.delete(pp);
  const busy = [...(pp._intentStates?.values() || [])].some((st) => st.renderTasks?.size || (st.operatorList && !st.operatorList.lastChunk));
  if (!busy) {
    cleanLater.delete(pp);
    pp.cleanup();
    return;
  }
  cleanLater.add(pp);
  clearTimeout(cleanTimer);
  cleanTimer = setTimeout(() => [...cleanLater].forEach(tryClean), 500);
}

// Viewport at 1 unit = 1 PDF point, honoring the page's own /Rotate.
export function baseViewport(pdfPage) {
  return pdfPage.getViewport({ scale: 1 });
}

// Render a rectangle (in units) of a page at `scale` px/unit.
// `filter(i, opList)` may veto individual drawing operations.
// The page is held while it renders (an off-screen read, an export or OCR
// frees its decoded images when done); edit-copy pages manage their own.
export async function renderRegion(pdfPage, opts) {
  if (editPages.has(pdfPage)) return renderRegionNow(pdfPage, opts);
  return withPage(pdfPage, () => renderRegionNow(pdfPage, opts));
}
async function renderRegionNow(pdfPage, { scale, rect, filter, record = false }) {
  const vp = pdfPage.getViewport({ scale });
  const r = rect || { x: 0, y: 0, w: vp.width / scale, h: vp.height / scale };
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(r.w * scale));
  canvas.height = Math.max(1, Math.round(r.h * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await pdfPage.render({
    canvasContext: ctx,
    canvas,
    viewport: vp,
    transform: [1, 0, 0, 1, -r.x * scale, -r.y * scale],
    operationsFilter: filter || undefined,
    recordOperations: record,
    // forms are painted too: there is no HTML form layer, and Save keeps them
    annotationMode: pdfjsLib.AnnotationMode.ENABLE,
  }).promise;
  return canvas;
}

// ---------- edit renders ----------
// Edits render from a private second copy of the document so swapping an op's
// arguments can never race with on-screen rendering. Renders run one at a time.
const editDocs = new WeakMap(); // pdf -> { doc: Promise, users, drop }
const editPages = new WeakSet(); // pages of edit copies (not held: cleanEditDoc frees them)
let editQueue = Promise.resolve();
const serial = (fn) => (editQueue = editQueue.then(fn, fn));

// A page of the edit copy, held until release(): the copy is only closed when
// nobody holds it (an export's clean-up while a read or render is still
// getting its page waits for that to finish).
export async function acquireEdit(page) {
  const pdf = page.source.pdf;
  let e = editDocs.get(pdf);
  if (!e) editDocs.set(pdf, (e = { doc: openPdf(page.source.bytes, { password: pdf._lsPassword }), users: 0, drop: false }));
  e.users++;
  e.drop = false;
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    if (--e.users === 0 && e.drop) closeEdit(pdf, e);
  };
  try {
    const p2 = await (await e.doc).getPage(page.index + 1);
    editPages.add(p2);
    return { p2, release };
  } catch (err) {
    release();
    throw err;
  }
}
// (the page without holding the copy: code that only reads the page right
// away; anything that renders or waits should acquireEdit)
export async function editPage(page) {
  const { p2, release } = await acquireEdit(page);
  release();
  return p2;
}
function closeEdit(pdf, e) {
  if (editDocs.get(pdf) === e) editDocs.delete(pdf);
  e.doc.then((d) => d.loadingTask?.destroy?.()).catch(() => {});
}

// Is there an edit copy of `pdf`, free its caches, or let it go: an export
// cleans up after itself, so saving leaves no second parse of the file and no
// decoded images behind; both wait while anyone holds the copy.
export const hasEditDoc = (pdf) => editDocs.has(pdf);
// Free what renders cached in the edit copy (decoded images, operator lists).
export function cleanEditDoc(pdf) {
  const e = editDocs.get(pdf);
  if (!e || e.users) return Promise.resolve();
  return serial(async () => {
    if (!e.users) await (await e.doc).cleanup().catch(() => {});
  });
}
// Free what the edit copy keeps of one page (its text operators' boxes, its operator list, megabytes
// for a dense page): they come back when it is read again. Not while anyone holds the copy.
export function forgetEditPage(page) {
  const e = editDocs.get(page.source.pdf);
  if (!e || e.users) return;
  serial(async () => {
    if (e.users || editDocs.get(page.source.pdf) !== e) return;
    const p2 = await (await e.doc).getPage(page.index + 1);
    if (e.users) return;
    delete p2._lsTextOps;
    p2.cleanup();
  }).catch(() => {});
}
// (also when the last tab showing `pdf` closes: app.js forgetDoc)
export function dropEditDoc(pdf) {
  const e = editDocs.get(pdf);
  if (!e) return Promise.resolve();
  if (e.users) e.drop = true; // (closed by the last release)
  else closeEdit(pdf, e);
  return Promise.resolve();
}
// page holds of a closed document's pages (their proxies are destroyed)
export function forgetPageHolds(pps) {
  for (const pp of pps) holds.delete(pp), cleanLater.delete(pp);
}

// Text state that decides how far a showText op moves the pen.
function trackText(st, stack, fn, args) {
  const setFont = (name, size) => {
    st.font = name;
    st.fs = Math.abs(size) || 1;
    st.dir = size < 0 ? -1 : 1;
  };
  if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) stack.push({ ...st });
  else if ((fn === OPS.restore || fn === OPS.paintFormXObjectEnd) && stack.length) Object.assign(st, stack.pop());
  else if (fn === OPS.setFont) setFont(args[0], args[1]);
  else if (fn === OPS.setGState) {
    for (const [k, v] of args[0] || []) if (k === 'Font' && Array.isArray(v)) setFont(v[0], v[1]);
  }
  else if (fn === OPS.setCharSpacing) st.tc = args[0];
  else if (fn === OPS.setWordSpacing) st.tw = args[0];
}
const newTextState = () => ({ font: null, fs: 1, dir: 1, tc: 0, tw: 0 });

// Matrix product: apply `a`, then `b` (PDF [a b c d e f] convention).
const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];

// pdf.js's glyph widths are in the font's own units: 1/1000 em, or its FontMatrix's (1/2048 for
// a CFF program drawn on a 2048 em, as Save embeds one): times this they are 1/1000 em. Every
// reader of a glyph's width takes it from here.
export const widthUnit = (f) => (f?.fontMatrix ? f.fontMatrix[0] * 1000 : 1);

// What a glyph reads as: pdf.js gives ZapfDingbats' own codes as Latin letters (a check mark as
// "3"); as characters they are Unicode's Dingbats block, in the same order, with those Unicode
// had already.
const DING = { 0x25: 0x260e, 0x2a: 0x261b, 0x2b: 0x261e, 0x48: 0x2605, 0x6c: 0x25cf, 0x6e: 0x25a0, 0x73: 0x25b2, 0x74: 0x25bc, 0x75: 0x25c6, 0x77: 0x25d7, 0xa8: 0x2663, 0xa9: 0x2666, 0xaa: 0x2665, 0xab: 0x2660, 0xd5: 0x2192, 0xd6: 0x2194, 0xd7: 0x2195 };
export const isDingbats = (f) => !!f && !f.composite && /^(?:[A-Z]{6}\+)?(?:ITC)?Zapf ?Dingbats/i.test(f.name || '');
export function dingbat(ch) {
  const c = ch === '\u03bc' ? 0xb5 : ch.codePointAt(0);
  if (DING[c]) return String.fromCodePoint(DING[c]);
  if (c > 0x20 && c < 0x7f) return String.fromCodePoint(0x2700 + c - 0x20);
  if (c >= 0x80 && c <= 0x8d) return String.fromCodePoint(0x2768 + c - 0x80);
  if (c >= 0xac && c <= 0xb5) return String.fromCodePoint(0x2460 + c - 0xac);
  return c > 0xa0 && c < 0xff && c !== 0xf0 ? String.fromCodePoint(0x2761 + c - 0xa1) : ch;
}
const readsAs = (f, g) => (g.unicode && isDingbats(f) ? [...g.unicode].map(dingbat).join('') : g.unicode);

// TJ numbers that advance the pen exactly like `glyphs` without painting.
function blankGlyphs(pdfPage, glyphs, st) {
  const f = fontObject(pdfPage, st.font);
  const fm = widthUnit(f);
  return glyphs.map((g) =>
    typeof g === 'number' ? g : g ? -((g.width || 0) * fm + ((st.tc + (g.isSpace ? st.tw : 0)) * st.dir * 1000) / st.fs) : 0,
  );
}

// Bounding boxes (units) of every showText op on the edit copy, invisible
// (Tr 3) text included. For the exporter each box also gets `adv`, the TJ
// number that moves the pen the same distance without painting (`parts`: the
// same per element of the op, `glyph`: which elements are glyphs, `geo`: where
// its text space lies on the page, see glyphBoxes in exporter.js), and an address
// in the content streams: `ord`, its position among the text-show operators of
// the page content (form = -1) or of the `form`-th form XObject the page
// content paints (-1 deeper down and in annotations). `boxes.shows[form + 1]`
// counts those operators and `boxes.forms` the forms, so the exporter can check
// it reads the same streams.
export const FORM_DEPTH = 4; // (how deep in nested forms Save can take text out)
export async function textOpBoxes(page) {
  const { p2, release } = await acquireEdit(page);
  try {
    if (p2._lsTextOps) return p2._lsTextOps;
    return await textOpBoxesOf(p2);
  } finally {
    release();
  }
}
function textOpBoxesOf(p2) {
  return serial(async () => {
    const vp = baseViewport(p2);
    // Indices must be those of the render's own operator list: that's what the
    // bboxes and renderWithout's filter use, and rendering optimizes the list
    // (merged path ops), so getOperatorList() indices can differ.
    // Invisible text is recorded as if filled, so it has a box too.
    let ol = null;
    const swapped = [];
    const filter = (i, list) => {
      ol = list;
      if (list.fnArray[i] === OPS.setTextRenderingMode && list.argsArray[i][0] === 3) {
        swapped.push([i, list.argsArray[i]]);
        list.argsArray[i] = [0];
      }
      return true;
    };
    try {
      await renderRegion(p2, { scale: 1, record: true, filter });
    } finally {
      for (const [i, a] of swapped) ol.argsArray[i] = a;
    }
    const bb = p2.recordedBBoxes;
    const boxes = [];
    // Outline drawn around glyphs (text render mode 2 = fill + stroke, common
    // in printed PDFs as a slightly heavier weight), in page units.
    // ctm / th (horizontal scale) / rise / leading: graphics state; T: where
    // the text is (matrix and pen, text space), as pdf.js keeps it
    let st = { tr: 0, lw: 1, lj: 0, ml: 10, s: 1, depth: 0, form: -1, ctm: [1, 0, 0, 1, 0, 0], th: 1, rise: 0, leading: 0, fill: '#000000', stroke: '#000000' };
    let T = { m: [1, 0, 0, 1, 0, 0], x: 0, y: 0, lx: 0, ly: 0 };
    const stack = [];
    const ts = newTextState(), tstack = [];
    const shows = [0];
    let annots = false;
    const scaleOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    if (bb && ol) {
      for (let i = 0; i < ol.fnArray.length; i++) {
        const fn = ol.fnArray[i], args = ol.argsArray[i];
        trackText(ts, tstack, fn, args);
        if (fn === OPS.beginAnnotation) annots = true;
        if (fn === OPS.save) stack.push({ ...st });
        else if (fn === OPS.restore) st = stack.pop() || st;
        else if (fn === OPS.paintFormXObjectBegin) {
          stack.push({ ...st });
          st = { ...st, depth: st.depth + 1 };
          // forms painted by the page, and those they paint, up to
          // FORM_DEPTH deep, are numbered in painting order, so Save can
          // rewrite private copies
          if (st.depth <= FORM_DEPTH && !annots) shows.push(0), (st.form = shows.length - 2);
          if (args?.[0]?.length === 6) st.s *= scaleOf(args[0]), (st.ctm = mul([...args[0]], st.ctm));
        } else if (fn === OPS.paintFormXObjectEnd) st = stack.pop() || st;
        else if (fn === OPS.transform) st = { ...st, s: st.s * scaleOf(args), ctm: mul(args, st.ctm) };
        // (the colours text is painted in; null: not one plain colour)
        else if (fn === OPS.setFillRGBColor) st = { ...st, fill: args[0] };
        else if (fn === OPS.setStrokeRGBColor) st = { ...st, stroke: args[0] };
        else if (fn === OPS.setFillColorN || fn === OPS.setFillTransparent) st = { ...st, fill: null };
        else if (fn === OPS.setStrokeColorN || fn === OPS.setStrokeTransparent) st = { ...st, stroke: null };
        else if (fn === OPS.setHScale) st = { ...st, th: args[0] / 100 };
        else if (fn === OPS.setTextRise) st = { ...st, rise: args[0] };
        else if (fn === OPS.setLeading) st = { ...st, leading: -args[0] };
        else if (fn === OPS.beginText) T = { m: [1, 0, 0, 1, 0, 0], x: 0, y: 0, lx: 0, ly: 0 };
        else if (fn === OPS.setTextMatrix) T = { m: [...(args[0]?.length === 6 ? args[0] : args)], x: 0, y: 0, lx: 0, ly: 0 };
        else if (fn === OPS.moveText || fn === OPS.setLeadingMoveText || fn === OPS.nextLine) {
          const [dx, dy] = fn === OPS.nextLine ? [0, st.leading] : args;
          if (fn === OPS.setLeadingMoveText) st = { ...st, leading: dy };
          const lx = T.lx + dx, ly = T.ly + dy;
          T = { ...T, x: lx, y: ly, lx, ly };
        }
        else if (fn === OPS.setLineWidth) st = { ...st, lw: args[0] };
        else if (fn === OPS.setLineJoin) st = { ...st, lj: args[0] };
        else if (fn === OPS.setMiterLimit) st = { ...st, ml: args[0] };
        else if (fn === OPS.setGState) {
          for (const [k, v] of args[0] || []) if (k === 'LW') st = { ...st, lw: v };
          else if (k === 'LJ') st = { ...st, lj: v };
          else if (k === 'ML') st = { ...st, ml: v };
          else if (k === 'ca') st = { ...st, ca: v };
          else if (k === 'CA') st = { ...st, CA: v };
        } else if (fn === OPS.setTextRenderingMode) st = { ...st, tr: args[0] };
        if (fn !== OPS.showText) continue;
        const ord = !annots && st.depth <= FORM_DEPTH ? shows[st.form + 1]++ : -1;
        const f = fontObject(p2, ts.font);
        const fs = ts.fs * ts.dir;
        // text space -> page units at the start of this op, and the pen advance
        // (bbox: the font's FontBBox in text space units, its corners through the whole
        // FontMatrix, for the ink a glyph can reach; null when the font doesn't say.
        // reach: how far a stroked outline paints past it, in page units: half the
        // line width, times the miter limit at mitered joins)
        const fm = f?.fontMatrix || [0.001, 0, 0, 0.001, 0, 0], fb = f?.bbox;
        let bbox = null;
        if (fb?.length === 4 && fb.some((v) => v)) {
          const cs = [[fb[0], fb[1]], [fb[2], fb[1]], [fb[0], fb[3]], [fb[2], fb[3]]].map(([u, v]) => [u * fm[0] + v * fm[2] + fm[4], u * fm[1] + v * fm[3] + fm[5]]);
          bbox = [Math.min(...cs.map((q) => q[0])), Math.min(...cs.map((q) => q[1])), Math.max(...cs.map((q) => q[0])), Math.max(...cs.map((q) => q[1]))];
        }
        const reach = [1, 2, 5, 6].includes(st.tr) ? (Math.abs(st.lw * st.s) / 2) * (st.lj === 0 ? Math.max(1, st.ml) : 1) : 0;
        const geo = { m: mul(mul(T.m, st.ctm), vp.transform), x: T.x, y: T.y + st.rise, fs, th: st.th, asc: f?.ascent || 0.8, desc: f?.descent || -0.2, bbox, reach };
        const all = Array.isArray(args?.[0]) ? blankGlyphs(p2, args[0], ts) : null;
        if (all) T = { ...T, x: T.x - (all.reduce((a, b) => a + b, 0) / 1000) * fs * st.th };
        // (an invisible layer's glyphs can paint nothing at all, as a glyphless font's: their bounds
        // are the font's, over the pen's advance, as any glyph's that does paint)
        const none = i >= bb.length || bb.isEmpty(i);
        if (none && !([3, 7].includes(st.tr) && all && !f?.vertical && args[0].some((g) => g && typeof g === 'object'))) continue;
        const stroke = [1, 2, 5, 6].includes(st.tr) ? st.lw * st.s : 0;
        // clipping modes (4-7) and vertical fonts can't be swapped for a plain advance
        const ok = st.tr < 4 && !f?.vertical && !!all;
        // per element (glyph or TJ number): the TJ number that moves the pen like it
        const parts = ok ? all : null;
        const adv = ok ? parts.reduce((a, b) => a + b, 0) : null;
        const glyph = ok ? args[0].map((g) => !!g && typeof g === 'object') : null;
        // (where its glyphs are even when it can't be rewritten: clipping
        // modes, for text a flattened export carries)
        const allGlyph = all ? args[0].map((g) => !!g && typeof g === 'object') : null;
        // (pdf.js can record a flipped box, e.g. for mirrored OCR text)
        const wide = all ? (-all.reduce((a, b) => a + b, 0) / 1000) * fs * st.th : 0;
        const pts = none ? [0, wide].flatMap((u) => [geo.desc, geo.asc].map((v) => { const X = geo.x + u, Y = geo.y + v * fs; return [X * geo.m[0] + Y * geo.m[2] + geo.m[4], X * geo.m[1] + Y * geo.m[3] + geo.m[5]]; })) : null;
        const xs = pts ? pts.map((p) => p[0]) : [bb.minX(i) * vp.width, bb.maxX(i) * vp.width], ys = pts ? pts.map((p) => p[1]) : [bb.minY(i) * vp.height, bb.maxY(i) * vp.height];
        // (every glyph's pen position and font character, whatever the mode: where its outline sits)
        // (and for a Type3 glyph its procedure's operator list, which may paint nothing)
        const gl = all && !f?.vertical ? { parts: all, chars: args[0].map((g) => (g && typeof g === 'object' ? g.fontChar : null)), procs: args[0].map((g) => (g && typeof g === 'object' && f?.charProcOperatorList?.get?.(g.operatorListId)) || null), widths: args[0].map((g) => (g && typeof g === 'object' && !g.isSpace ? (g.width || 0) * widthUnit(f) : null)), font: f } : null;
        boxes.push({ op: i, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), stroke, fillColor: (st.ca ?? 1) < 1 ? null : st.fill, strokeColor: (st.CA ?? 1) < 1 ? null : st.stroke, form: st.form, ord, adv, parts, glyph, geo, annot: annots, tr: st.tr, font: ts.font, allParts: f?.vertical ? null : all, allGlyph, uni: ok ? args[0].map((g) => (g && typeof g === 'object' ? readsAs(f, g) ?? '' : null)) : null, allUni: all ? args[0].map((g) => (g && typeof g === 'object' ? readsAs(f, g) ?? '' : null)) : null, gl });
      }
    }
    boxes.shows = shows;
    boxes.forms = shows.length - 1;
    p2._lsTextOps = boxes;
    return boxes;
  });
}

// Render a region with the glyphs of `skip` ops (a Set of op indices, or a
// Map of op index -> the elements of its TJ array to blank) made invisible. Their pen
// advance is kept (glyphs become equivalent spacing numbers), so later text in
// the same text object stays exactly where it was.
export async function renderWithout(page, { scale, rect, skip }) {
  const { p2, release } = await acquireEdit(page);
  try {
    return await renderWithoutOn(p2, { scale, rect, skip });
  } finally {
    release();
  }
}
function renderWithoutOn(p2, { scale, rect, skip }) {
  return serial(async () => {
    const swapped = new Map();
    let ol = null;
    const st = newTextState();
    const stack = [];
    const restore = () => {
      for (const [i, a] of swapped) ol.argsArray[i] = a;
      swapped.clear();
    };
    const filter = (i, list) => {
      ol = list;
      if (swapped.size) restore();
      const fn = list.fnArray[i], args = list.argsArray[i];
      trackText(st, stack, fn, args);
      if (fn === OPS.showText && skip.has(i) && Array.isArray(args?.[0])) {
        swapped.set(i, args);
        // (skip may be a Map: op -> the elements of it to blank, the rest drawn)
        const some = skip instanceof Map ? skip.get(i) : null, blank = blankGlyphs(p2, args[0], st);
        list.argsArray[i] = [some ? args[0].map((g, k) => (some.has(k) ? blank[k] : g)) : blank, ...args.slice(1)];
      }
      return true;
    };
    try {
      return await renderRegion(p2, { scale, rect, filter });
    } finally {
      if (ol) restore();
    }
  });
}

// Per-font map of unicode -> { fontChar, width } built from the operator list.
export async function glyphMaps(pdfPage) {
  if (pdfPage._lsGlyphs) return pdfPage._lsGlyphs;
  const ol = editPages.has(pdfPage) ? await pdfPage.getOperatorList() : await withPage(pdfPage, () => pdfPage.getOperatorList());
  const maps = new Map();
  let font = null;
  const stack = [];
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i];
    const args = ol.argsArray[i];
    if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) stack.push(font);
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) font = stack.length ? stack.pop() : font;
    else if (fn === OPS.setFont) font = args[0];
    else if (fn === OPS.setGState) {
      for (const [k, v] of args[0] || []) if (k === 'Font' && Array.isArray(v)) font = v[0];
    }
    else if (fn === OPS.showText && font && Array.isArray(args?.[0])) {
      let m = maps.get(font);
      if (!m) maps.set(font, (m = new Map()));
      const fo = fontObject(pdfPage, font), unit = widthUnit(fo);
      for (const g of args[0]) {
        if (!g || typeof g !== 'object' || !g.unicode || g.fontChar == null) continue;
        const uni = readsAs(fo, g);
        if (!m.has(uni)) m.set(uni, { fontChar: g.fontChar, width: g.width * unit }); // (1/1000 em)
      }
    }
  }
  pdfPage._lsGlyphs = maps;
  return maps;
}

export function fontObject(pdfPage, loadedName) {
  try {
    return pdfPage.commonObjs.has(loadedName) ? pdfPage.commonObjs.get(loadedName) : null;
  } catch {
    return null;
  }
}

export async function textContent(pdfPage) {
  if (!pdfPage._lsText) pdfPage._lsText = await pdfPage.getTextContent();
  return pdfPage._lsText;
}
