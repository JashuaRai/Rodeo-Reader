// Thin wrapper around pdf.js: loading, region rendering, text, glyph maps.
import * as pdfjsLib from '../vendor/pdf.mjs';

const VENDOR = new URL('../vendor/', import.meta.url).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = VENDOR + 'pdf.worker.mjs';
export const OPS = pdfjsLib.OPS;
export const Util = pdfjsLib.Util;

export async function openPdf(bytes) {
  return pdfjsLib.getDocument({
    data: bytes.slice(), // pdf.js transfers (detaches) the buffer it gets
    cMapUrl: VENDOR + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: VENDOR + 'standard_fonts/',
    wasmUrl: VENDOR + 'wasm/',
    fontExtraProperties: true,
    isEvalSupported: false,
    enableXfa: false,
  }).promise;
}

// Viewport at 1 unit = 1 PDF point, honoring the page's own /Rotate.
export function baseViewport(pdfPage) {
  return pdfPage.getViewport({ scale: 1 });
}

// Render a rectangle (in units) of a page at `scale` px/unit.
// `filter(i, opList)` may veto individual drawing operations.
export async function renderRegion(pdfPage, { scale, rect, filter, record = false }) {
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
    annotationMode: pdfjsLib.AnnotationMode.ENABLE_FORMS,
  }).promise;
  return canvas;
}

// ---------- edit renders ----------
// Edits render from a private second copy of the document so swapping an op's
// arguments can never race with on-screen rendering. Renders run one at a time.
const editDocs = new WeakMap();
let editQueue = Promise.resolve();
const serial = (fn) => (editQueue = editQueue.then(fn, fn));

export async function editPage(page) {
  const pdf = page.source.pdf;
  if (!editDocs.has(pdf)) editDocs.set(pdf, openPdf(page.source.bytes));
  const doc2 = await editDocs.get(pdf);
  return doc2.getPage(page.index + 1);
}

// Bounding boxes (units) of every showText op on the edit copy.
export async function textOpBoxes(page) {
  const p2 = await editPage(page);
  if (p2._lsTextOps) return p2._lsTextOps;
  return serial(async () => {
    const vp = baseViewport(p2);
    if (!p2.recordedBBoxes) await renderRegion(p2, { scale: 1, record: true });
    const bb = p2.recordedBBoxes;
    const ol = await p2.getOperatorList({ annotationMode: pdfjsLib.AnnotationMode.ENABLE_FORMS });
    const boxes = [];
    // Outline drawn around glyphs (text render mode 2 = fill + stroke, common
    // in printed PDFs as a slightly heavier weight), in page units.
    let st = { tr: 0, lw: 1, s: 1 };
    const stack = [];
    const scaleOf = (m) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    if (bb) {
      for (let i = 0; i < ol.fnArray.length; i++) {
        const fn = ol.fnArray[i], args = ol.argsArray[i];
        if (fn === OPS.save) stack.push({ ...st });
        else if (fn === OPS.restore) st = stack.pop() || st;
        else if (fn === OPS.paintFormXObjectBegin) {
          stack.push({ ...st });
          if (Array.isArray(args?.[0])) st = { ...st, s: st.s * scaleOf(args[0]) };
        } else if (fn === OPS.paintFormXObjectEnd) st = stack.pop() || st;
        else if (fn === OPS.transform) st = { ...st, s: st.s * scaleOf(args) };
        else if (fn === OPS.setLineWidth) st = { ...st, lw: args[0] };
        else if (fn === OPS.setGState) {
          for (const [k, v] of args[0] || []) if (k === 'LW') st = { ...st, lw: v };
        } else if (fn === OPS.setTextRenderingMode) st = { ...st, tr: args[0] };
        if (fn !== OPS.showText || i >= bb.length || bb.isEmpty(i)) continue;
        const stroke = [1, 2, 5, 6].includes(st.tr) ? st.lw * st.s : 0;
        boxes.push({ op: i, x0: bb.minX(i) * vp.width, y0: bb.minY(i) * vp.height, x1: bb.maxX(i) * vp.width, y1: bb.maxY(i) * vp.height, stroke });
      }
    }
    p2._lsTextOps = boxes;
    return boxes;
  });
}

// Render a region with the glyphs of `skip` ops made invisible. Their pen
// advance is kept (glyphs become equivalent spacing numbers), so later text in
// the same text object stays exactly where it was.
export async function renderWithout(page, { scale, rect, skip }) {
  const p2 = await editPage(page);
  return serial(async () => {
    const swapped = new Map();
    let ol = null;
    let st = { fs: 1, dir: 1, tc: 0, tw: 0 };
    const setFont = (size) => {
      st.fs = Math.abs(size) || 1;
      st.dir = size < 0 ? -1 : 1;
    };
    const stack = [];
    const restore = () => {
      for (const [i, a] of swapped) ol.argsArray[i] = a;
      swapped.clear();
    };
    const filter = (i, list) => {
      ol = list;
      if (swapped.size) restore();
      const fn = list.fnArray[i], args = list.argsArray[i];
      if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) stack.push({ ...st });
      else if ((fn === OPS.restore || fn === OPS.paintFormXObjectEnd) && stack.length) st = stack.pop();
      else if (fn === OPS.setFont) setFont(args[1]);
      else if (fn === OPS.setGState) {
        for (const [k, v] of args[0] || []) if (k === 'Font' && Array.isArray(v)) setFont(v[1]);
      }
      else if (fn === OPS.setCharSpacing) st.tc = args[0];
      else if (fn === OPS.setWordSpacing) st.tw = args[0];
      else if (fn === OPS.showText && skip.has(i) && Array.isArray(args?.[0])) {
        swapped.set(i, args);
        const glyphs = args[0].map((g) =>
          typeof g === 'number' ? g : g ? -((g.width || 0) + ((st.tc + (g.isSpace ? st.tw : 0)) * st.dir * 1000) / st.fs) : 0,
        );
        list.argsArray[i] = [glyphs, ...args.slice(1)];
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
  const ol = await pdfPage.getOperatorList();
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
