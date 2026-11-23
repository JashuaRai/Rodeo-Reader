// Thin wrapper around pdf.js: loading, region rendering, text, glyph maps.
import * as pdfjsLib from '../vendor/pdf.mjs';

const VENDOR = new URL('../vendor/', import.meta.url).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = VENDOR + 'pdf.worker.mjs';
// ---------- decoded pictures ----------
// pdf.js's workers decode into software bitmaps (scripts/vendor.mjs); one worker for the app
// makes GPU bitmaps of them, so drawing one scales it on the GPU: a software picture is scaled on
// the main thread, 15 ms a page at 300 dpi and more above. One, so there is one set of transfer
// buffers (~100 MB), not one per open document. It is never stopped: the bitmaps it made go blank
// with it. Small pictures stay as they are (the browser keeps canvases of that size in software
// anyway), and so does a picture it can't take.
const GPU_FROM = 128 * 129;
let uploader = null, uploadId = 0, noUploader = false;
const uploads = new Map(); // id -> resolve
globalThis.lsToGpu = (bitmap) => {
  if (noUploader || bitmap.width * bitmap.height < GPU_FROM) return Promise.resolve(bitmap);
  if (!uploader) {
    uploader = new Worker(new URL('./upload-worker.js', import.meta.url));
    uploader.onmessage = ({ data }) => {
      uploads.get(data.id)?.(data.bitmap);
      uploads.delete(data.id);
    };
    // (it crashed or could not load: what it had is lost, as a picture that fails to decode; the
    // rest are drawn as they come)
    uploader.onerror = () => {
      noUploader = true;
      for (const r of uploads.values()) r(null);
      uploads.clear();
    };
  }
  return new Promise((r) => {
    uploads.set(++uploadId, r);
    uploader.postMessage({ id: uploadId, bitmap }, [bitmap]);
  });
};

export const OPS = pdfjsLib.OPS;
export const Util = pdfjsLib.Util;

// One JPEG decoder for every document the app opens: screen and edit pixels must come
// from the same one (a lifted piece left in place changes nothing, p118). The browser's
// libjpeg, through createImageBitmap in pdf.js's worker (scripts/vendor.mjs: a quarter of
// the CPU of pdf.js's own, and libjpeg's pixels at colour edges of 4:2:0 JPEGs). Not
// WebCodecs' ImageDecoder (isImageDecoderSupported): it keeps ~0.6 GB of native memory per
// pass over a scan packet that nothing gives back.
// A file that fails to open (not a PDF, a wrong password) has its loading task, and so its
// worker, destroyed here: callers only ever get the opened document.
// (give: the caller is done with `bytes`, whole, so pdf.js may have that buffer itself)
export async function openPdf(bytes, { password, give = false } = {}) {
  const task = pdfjsLib.getDocument({
    ...(password != null ? { password } : {}),
    data: give ? bytes : bytes.slice(), // pdf.js transfers (detaches) the buffer it gets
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

// ---------- a source's file bytes ----------
// pdf.js's worker keeps the file for as long as the document is open, so the app keeps no second
// copy: what needs the bytes (Save, the edit copy, OCR's classifier, font programs) asks for them
// here, and they go when nothing has them any more. `src`: a page's source or one of
// doc.sources. A source with bytes of its own (an image, an unlocked copy of a protected file)
// answers with those.
const files = new WeakMap(); // pdf -> { path, length, mark, bytes: Promise or null, timer }
const KEEP_BYTES = 1500; // (Find's page saves come one after another)
// what a file's bytes are known by, should they have to be read from the disk again
function markOf(b) {
  let h = 0x811c9dc5;
  const n = 256, step = Math.max(1, Math.floor(b.length / n));
  for (let k = 0; k <= n; k++) {
    const at = k < n ? k * step : Math.max(0, b.length - 4096);
    for (let i = at, e = Math.min(b.length, at + 4096); i < e; i++) h = Math.imul(h ^ b[i], 0x01000193);
  }
  return h >>> 0;
}
export function noteFile(pdf, bytes, path) {
  files.set(pdf, { path, length: bytes.length, mark: markOf(bytes), bytes: null, timer: 0 });
}
async function fetchBytes(pdf) {
  const f = files.get(pdf);
  let late = 0, err = null;
  try {
    const b = await Promise.race([pdf.getData(), new Promise((_, no) => (late = setTimeout(() => no(new Error('pdf.js did not answer')), 20000)))]);
    if (!f || b.length === f.length) return b;
  } catch (e) {
    err = e;
  } finally {
    clearTimeout(late);
  }
  // pdf.js's worker is stuck or gone: the file itself, if it is still the one that was opened
  const b = f?.path ? new Uint8Array((await window.host.loadFile(f.path).catch(() => null))?.bytes || 0) : null;
  if (b && b.length === f.length && markOf(b) === f.mark) return b;
  throw err || new Error("the file's contents could not be read");
}
// The bytes for a caller to give away (a worker): its own, not kept here; null when the source has
// bytes of its own (those stay where they are: copy them).
export const takeBytes = (src) => (src.bytes ? Promise.resolve(null) : fetchBytes(src.pdf));
export async function sourceBytes(src) {
  if (src.bytes) return src.bytes;
  const pdf = src.pdf;
  if (!files.has(pdf)) files.set(pdf, { path: null, length: -1, mark: 0, bytes: null, timer: 0 });
  const f = files.get(pdf);
  // (someone still has them, a Save: the same ones)
  const alive = !f.bytes && f.ref?.deref();
  if (alive) return alive;
  f.bytes ||= fetchBytes(pdf);
  const mine = f.bytes;
  const later = () => {
    clearTimeout(f.timer);
    f.timer = setTimeout(() => (f.bytes = null), KEEP_BYTES);
  };
  later();
  try {
    const b = await mine;
    f.ref = new WeakRef(b);
    later();
    return b;
  } catch (e) {
    if (f.bytes === mine) f.bytes = null;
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

// ---------- fonts ----------
// pdf.js keeps every font of every page drawn: its data here and the face the browser made of it
// (0.2 + 0.6 MB each in a real packet with a set of fonts per record: half a gigabyte). Which
// fonts a page uses is noted when it is drawn; trimFonts lets go of the ones used longest ago once
// there are many, except those of the pages `keep` names (on screen, or with text read) and of any
// list pdf.js holds. A page that comes back has its operator list read again by the worker, which
// then sends the font again, as the first time: the page waits for it before it draws.
const MANY_FONTS = 160, KEEP_FONTS = 100;
const fontUse = new WeakMap(); // pdf (its transport) -> Map(font name -> turn)
let fontTurn = 0, trimming = false;
const listsOf = (pp) => [...(pp._intentStates?.values() || [])].map((st) => st.operatorList).filter(Boolean);
function fontsIn(list, out) {
  const { fnArray, argsArray } = list;
  for (let i = 0; i < fnArray.length; i++) if (fnArray[i] === OPS.dependency) for (const id of argsArray[i]) if (/^g_.*_f\d+$/.test(id)) out.add(id);
  return out;
}
function noteFonts(pp) {
  const tr = pp._transport, names = new Set();
  for (const l of listsOf(pp)) fontsIn(l, names);
  if (!names.size) return;
  pp._lsFonts = [...names];
  let m = fontUse.get(tr);
  if (!m) fontUse.set(tr, (m = new Map()));
  fontTurn++;
  for (const n of names) m.set(n, fontTurn);
}
// pps: every page object of `pdf` in any tab; keep: those whose fonts stay
export async function trimFonts(pdf, pps, keep) {
  const tr = pdf._transport, use = fontUse.get(tr);
  if (trimming || !use || use.size <= MANY_FONTS) return 0;
  const kept = () => {
    const s = new Set();
    for (const pp of pps()) if (keep(pp) || holds.has(pp)) for (const n of pp._lsFonts || []) s.add(n);
    for (const pp of pps()) for (const l of listsOf(pp)) fontsIn(l, s);
    return s;
  };
  const here = kept(), gone = [];
  for (const [name] of [...use].sort((a, b) => a[1] - b[1])) {
    if (use.size - gone.length <= KEEP_FONTS) break;
    const f = !here.has(name) && tr.commonObjs.has(name) && tr.commonObjs.get(name);
    if (f?.lsFace && !f.disableFontFace && !f.isType3Font) gone.push(name);
  }
  if (!gone.length) return 0;
  trimming = true;
  // names the worker sends from now on: it has read them again and won't a second time
  const sent = (tr.lsSent = new Set());
  try {
    await tr.messageHandler.sendWithPromise('LsForgetFonts', gone);
    // lists that were being read meanwhile may name one sent long ago: until they are whole
    const open = pps().flatMap(listsOf).filter((l) => !l.lastChunk);
    for (let i = 0; open.some((l) => !l.lastChunk && pps().some((pp) => listsOf(pp).includes(l))); i++) {
      if (tr.destroyed || i > 100) return 0; // (they stay; what the worker sends again is ignored)
      await new Promise((r) => setTimeout(r, 50));
    }
    if (tr.destroyed) return 0;
    const now = kept();
    let n = 0;
    for (const name of gone) {
      if (sent.has(name) || now.has(name) || !tr.commonObjs.has(name)) continue;
      tr.fontLoader.removeNativeFontFace(tr.commonObjs.get(name).lsFace);
      tr.commonObjs.delete(name);
      use.delete(name);
      n++;
    }
    for (const pp of pps()) if (pp._lsGlyphs && pp._lsFonts?.some((f) => !tr.commonObjs.has(f))) pp._lsGlyphs = null;
    return n;
  } finally {
    tr.lsSent = null;
    trimming = false;
  }
}
// The font `loadedName` of a page, once it is here (its list names it: glyphMaps has read that).
export async function loadedFont(pdfPage, loadedName) {
  const f = fontObject(pdfPage, loadedName);
  if (f || !listsOf(pdfPage).some((l) => fontsIn(l, new Set()).has(loadedName))) return f;
  return Promise.race([new Promise((r) => pdfPage.commonObjs.get(loadedName, r)), new Promise((r) => setTimeout(() => r(null), 5000))]);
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
  if (!editPages.has(pdfPage)) noteFonts(pdfPage);
  return canvas;
}

// ---------- edit renders ----------
// Edits render from a private second copy of the document so swapping an op's
// arguments can never race with on-screen rendering. Renders run one at a time.
const editDocs = new Map(); // pdf -> { doc: Promise, users, drop, timer } (open copies only)
const editPages = new WeakSet(); // pages of edit copies (not held: cleanEditDoc frees them)
let editQueue = Promise.resolve();
const serial = (fn) => (editQueue = editQueue.then(fn, fn));

// A page of the edit copy, held until release(): the copy is only closed when
// nobody holds it (an export's clean-up while a read or render is still
// getting its page waits for that to finish).
export async function acquireEdit(page) {
  const pdf = page.source.pdf;
  let e = editDocs.get(pdf);
  if (!e) {
    // (its own fetch of the bytes, handed over; a source with bytes of its own lends them)
    const open = takeBytes(page.source).then((b) => openPdf(b || page.source.bytes, { password: pdf._lsPassword, give: !!b }));
    open.catch(() => editDocs.get(pdf) === e && editDocs.delete(pdf)); // (tried again next time)
    editDocs.set(pdf, (e = { doc: open, users: 0, drop: false, timer: 0, pages: new Map(), recent: [] }));
  }
  e.users++;
  e.drop = false;
  clearTimeout(e.timer);
  let held = true, p2 = null;
  const release = () => {
    if (!held) return;
    held = false;
    if (p2) e.pages.set(p2, e.pages.get(p2) - 1);
    if (--e.users === 0 && e.drop) closeEdit(pdf, e);
    else if (!e.users) idleEdit(pdf, e);
    if (p2) trimEdit(e, p2);
  };
  try {
    p2 = await (await e.doc).getPage(page.index + 1);
    e.pages.set(p2, (e.pages.get(p2) || 0) + 1);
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
// The copy's pages keep what their renders decoded (a scan page's 33 MB picture) only for the
// last two pages used (their text boxes, too): reading a page left one behind for every page visited.
// Those two let the pictures go as well once the copy has rested.
const EDIT_PAGES = 2, EDIT_REST = 10000;
function trimEdit(e, p2) {
  e.recent = [p2, ...e.recent.filter((x) => x !== p2)];
  const clean = (p, ops) => serial(async () => { e.pages.get(p) || p.destroyed || (ops && delete p._lsTextOps, p.cleanup()); });
  for (const old of e.recent.splice(EDIT_PAGES)) clean(old, true);
  clearTimeout(e.rest);
  e.rest = setTimeout(() => e.recent.forEach((p) => clean(p, false)), EDIT_REST);
}
// A copy nobody has used for a while is closed (it is a second parse of the file, its bytes
// included), unless the app wants it warm (keepEditDocs: the Text tools' own document); whenever
// that answer can change (the tool, the tab), settleEditDocs looks again. No timer polls.
const EDIT_IDLE = 45000;
let editWanted = () => false;
export const keepEditDocs = (fn) => (editWanted = fn);
function idleEdit(pdf, e) {
  clearTimeout(e.timer);
  if (e.users || editWanted(pdf)) return;
  e.timer = setTimeout(() => !e.users && !editWanted(pdf) && closeEdit(pdf, e), EDIT_IDLE);
}
export function settleEditDocs() {
  for (const [pdf, e] of editDocs) idleEdit(pdf, e);
}
function closeEdit(pdf, e) {
  clearTimeout(e.timer);
  clearTimeout(e.rest);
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
// (also when the last tab showing `pdf` closes: app.js forgetDoc)
export function dropEditDoc(pdf) {
  const f = files.get(pdf);
  if (f) clearTimeout(f.timer), (f.bytes = null); // (its bytes, if something had asked for them)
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

// TJ numbers that advance the pen exactly like `glyphs` without painting.
function blankGlyphs(pdfPage, glyphs, st) {
  const f = fontObject(pdfPage, st.font);
  // (glyph widths are in the font's own units: 1/1000 em, or its FontMatrix's,
  // e.g. 1/2048 for an OpenType font program, as pdf.js advances the pen)
  const fm = f?.fontMatrix ? f.fontMatrix[0] * 1000 : 1;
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
    let st = { tr: 0, lw: 1, lj: 0, ml: 10, s: 1, depth: 0, form: -1, ctm: [1, 0, 0, 1, 0, 0], th: 1, rise: 0, leading: 0 };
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
        if (i >= bb.length || bb.isEmpty(i)) continue;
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
        const xs = [bb.minX(i) * vp.width, bb.maxX(i) * vp.width], ys = [bb.minY(i) * vp.height, bb.maxY(i) * vp.height];
        // (every glyph's pen position and font character, whatever the mode: where its outline sits)
        // (and for a Type3 glyph its procedure's operator list, which may paint nothing)
        const gl = all && !f?.vertical ? { parts: all, chars: args[0].map((g) => (g && typeof g === 'object' ? g.fontChar : null)), procs: args[0].map((g) => (g && typeof g === 'object' && f?.charProcOperatorList?.get?.(g.operatorListId)) || null), widths: args[0].map((g) => (g && typeof g === 'object' && !g.isSpace ? (g.width || 0) * (f?.isType3Font && f.fontMatrix ? f.fontMatrix[0] * 1000 : 1) : null)), font: f } : null;
        boxes.push({ op: i, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), stroke, form: st.form, ord, adv, parts, glyph, geo, annot: annots, tr: st.tr, font: ts.font, allParts: f?.vertical ? null : all, allGlyph, uni: ok ? args[0].map((g) => (g && typeof g === 'object' ? g.unicode ?? '' : null)) : null, allUni: all ? args[0].map((g) => (g && typeof g === 'object' ? g.unicode ?? '' : null)) : null, gl });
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
  // (the same list the raster analysis reads: no picture decoded for it, scripts/vendor.mjs)
  const list = () => pdfPage.getOperatorList({ intent: 'any', isEditing: true });
  const ol = editPages.has(pdfPage) ? await list() : await withPage(pdfPage, list);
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
      for (const g of args[0]) {
        if (!g || typeof g !== 'object' || !g.unicode || g.fontChar == null) continue;
        if (!m.has(g.unicode)) m.set(g.unicode, { fontChar: g.fontChar, width: g.width });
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
