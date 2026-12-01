// Saving: vector PDF with edits overlaid, flattened PDF, or images.
import {
  PDFDocument, PDFPage, PDFObjectCopier, PDFName, PDFDict, PDFArray, PDFStream, PDFNull, PDFString, PDFHexString, StandardFonts, decodePDFRawStream, degrees,
  PDFWidgetAnnotation, createPDFAcroField, PDFAcroPushButton, PDFAcroCheckBox, PDFAcroComboBox, PDFAcroListBox, PDFAcroText, PDFAcroRadioButton,
  PDFButton, PDFCheckBox, PDFDropdown, PDFOptionList, PDFTextField, PDFRadioGroup,
  PDFParser, PDFRawStream, PDFWriter, PDFStreamWriter,
} from '../vendor/pdf-lib.mjs';
import { copiesOf, renderComposite, layoutText, drawLayers, objectRaster, rasterInfo, areaRegion, drawObject, runWidth } from './render.js';
import { supersededOcrOps } from './ocrpage.js';
import { layerCanvas, shiftsOf } from './scanwords.js';
import { baseViewport, textOpBoxes, renderWithout, hasEditDoc, dropIdleEditDoc, FORM_DEPTH, acquireEdit, fontObject, openPdf, renderRegion, OPS, sourceBytes } from './pdfengine.js';
import { makeCanvas, ctxOf } from './raster.js';
import { jsAnalyze, jsDocUnsafe, jsIdentifiers, jsIsStandard, jsRewrite } from './scripts.js';
import { paintBounds, typedCharId } from './render.js';
import { textWriter } from './textpdf.js';
import { cssFont } from './fonts.js';
import { loadShared } from './pdfsource.js';
import { decryptPdf } from './decrypt.js';
import { formStorage, indexFields } from './form-data.js';
import { glyphlessFont, finishGlyphless, visualOrder } from './glyphless.js';
import inflateRaw from '../vendor/tiny-inflate.mjs';

// `dpi`: physical resolution written into the file (PNG pHYs, JPEG JFIF).
export async function canvasBytes(c, type = 'image/png', quality = 0.92, dpi = 0) {
  const blob = await new Promise((r) => c.toBlob(r, type, quality));
  const b = new Uint8Array(await blob.arrayBuffer());
  return dpi ? withDensity(b, dpi) : b;
}

const CRC = new Int32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
const crc32 = (b) => {
  let c = -1;
  for (const v of b) c = CRC[(c ^ v) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
function withDensity(b, dpi) {
  if (b[0] === 0x89) {
    // PNG: a pHYs chunk (pixels per meter) right after IHDR
    const ppm = Math.round(dpi / 0.0254);
    const chunk = new Uint8Array(21);
    const v = new DataView(chunk.buffer);
    v.setUint32(0, 9);
    chunk.set([0x70, 0x48, 0x59, 0x73], 4);
    v.setUint32(8, ppm);
    v.setUint32(12, ppm);
    chunk[16] = 1;
    v.setUint32(17, crc32(chunk.subarray(4, 17)));
    const at = 33; // 8 signature + 25 IHDR
    const out = new Uint8Array(b.length + 21);
    out.set(b.subarray(0, at));
    out.set(chunk, at);
    out.set(b.subarray(at), at + 21);
    return out;
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    // JPEG: density in the JFIF APP0 segment (added if the encoder wrote none)
    const d = Math.min(65535, Math.round(dpi));
    if (b[2] === 0xff && b[3] === 0xe0 && b[6] === 0x4a && b[7] === 0x46) {
      const out = b.slice();
      out.set([1, d >> 8, d & 255, d >> 8, d & 255], 13);
      return out;
    }
    const app0 = [0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, d >> 8, d & 255, d >> 8, d & 255, 0, 0];
    const out = new Uint8Array(b.length + app0.length);
    out.set(b.subarray(0, 2));
    out.set(app0, 2);
    out.set(b.subarray(2), 2 + app0.length);
    return out;
  }
  return b;
}

// IJG quality (1-100) a JPEG was saved at, from its luminance quantization table.
const STD_LUMA = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
export function jpegQuality(b) {
  if (b?.[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 4 < b.length && b[i] === 0xff; ) {
    const m = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
    if (m === 0xdb && b[i + 4] >> 4 === 0 && (b[i + 4] & 15) === 0) {
      let sum = 0;
      for (let k = 0; k < 64; k++) sum += b[i + 5 + k];
      const sc = (100 * sum) / STD_LUMA.reduce((a, v) => a + v, 0);
      return Math.max(1, Math.min(100, Math.round(sc <= 100 ? (200 - sc) / 2 : 5000 / sc)));
    }
    if (m === 0xda) break;
    i += 2 + len;
  }
  return null;
}

// px/unit a whole page is rasterized at: a scan's own resolution, else `dpi`.
async function pageScale(page, dpi) {
  await rasterInfo(page);
  return page.scanScale || (dpi / 72) * page.ptPerUnit;
}

// JPEG quality (0-1) for re-encoding a page: the quality its scan was saved at
// (largest JPEG it paints), 0.92 otherwise. Never below 0.75 (text stays clean).
const pdfLoads = new WeakMap();
async function sourceQuality(page) {
  let q = null;
  if (page.source.type === 'image') q = jpegQuality(page.source.bytes);
  else if (page.source.type === 'pdf' && page.scanScale) {
    try {
      const bytes = await sourceBytes(page.source);
      if (!pdfLoads.has(bytes)) pdfLoads.set(bytes, loadShared(bytes));
      const node = (await pdfLoads.get(bytes)).getPage(page.index).node;
      const xo = node.Resources()?.lookup(N('XObject'));
      let best = null;
      for (const [, ref] of xo instanceof PDFDict ? xo.entries() : []) {
        const st = node.context.lookup(ref);
        const f = st?.dict?.lookup(N('Filter'));
        const names = (f instanceof PDFArray ? f.asArray() : [f]).map(String);
        if (names.at(-1) !== '/DCTDecode' || names.slice(0, -1).some((n) => n !== '/FlateDecode')) continue;
        const px = (st.dict.lookup(N('Width'))?.asNumber() || 0) * (st.dict.lookup(N('Height'))?.asNumber() || 0);
        if (!best || px > best.px) best = { px, st, flate: names.length > 1 };
      }
      if (best) {
        let b = best.st.contents;
        if (best.flate) b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
        q = jpegQuality(b);
      }
    } catch {}
  }
  return q ? Math.max(0.75, q / 100) : 0.92;
}

// EXIF orientation of a JPEG (1 = upright).
export function jpegOrientation(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 1;
  let i = 2;
  while (i + 4 < b.length && b[i] === 0xff) {
    const marker = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
    if (marker === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) {
      const t = i + 10, le = b[t] === 0x49;
      const u16 = (o) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
      const u32 = (o) => (le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 2 ** 24 : b[o] * 2 ** 24 + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]));
      const ifd = t + u32(t + 4);
      const n = u16(ifd);
      for (let k = 0; k < n; k++) {
        const e = ifd + 2 + k * 12;
        if (u16(e) === 0x0112) return u16(e + 8) || 1;
      }
      return 1;
    }
    if (marker === 0xda) break;
    i += 2 + len;
  }
  return 1;
}

function rotateCanvas(src, deg) {
  if (!deg) return src;
  const swap = deg % 180 !== 0;
  const c = makeCanvas(swap ? src.height : src.width, swap ? src.width : src.height);
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

// A flattened page stays searchable: an invisible layer over the picture
// (glyphless font) with the page's own text that still shows in it
// (sourceWords) and its text objects' characters that still show
// (showingChars), each where the page shows it. Returns { pg, words }: the
// own text's words, with their quads in pg's PDF space, for hooks.
async function flatTextLayer(out, st, pg, page) {
  const superseded = await supersededOcrOps(page);
  const own = await sourceWords(page, superseded).catch((e) => (console.debug('page text not carried:', e), []));
  const texts = page.objects.filter((o) => o.kind === 'text');
  if (!texts.length && !own.length) return { pg, words: [], superseded };
  const font = glyphlessFont(out, st.fontCache);
  const name = String(pg.node.newFontDictionary('LsText', font.ref));
  const toPdf = flatToPdf(page);
  let ops = '';
  const words = [];
  const mine = []; // (the page's own words, for textLayerOps)
  for (const w of own) {
    const P = (x, y) => toPdf(x, y);
    const [sx, sy] = P(...w.s), [ex, ey] = P(...w.e), [ux, uy] = P(w.s[0] + w.up[0], w.s[1] + w.up[1]);
    const len = Math.hypot(ex - sx, ey - sy), size = Math.hypot(ux - sx, uy - sy);
    if (!font.encode(w.text).n || !size) continue;
    const dx = len ? (ex - sx) / len : 1, dy = len ? (ey - sy) / len : 0, vx = (ux - sx) / size, vy = (uy - sy) / size;
    mine.push({ text: w.text, s: [sx, sy], e: [ex, ey], ux: [dx, dy], vy: [vx, vy], size, src: true });
    const top = (x, y) => [x + vx * size * 0.8, y + vy * size * 0.8];
    words.push({ text: w.text, inv: !!w.inv, quad: [[sx, sy], [ex, ey], top(ex, ey), top(sx, sy)].map((p) => p.map((v) => +v.toFixed(3))) });
  }
  const typed = [];
  for (const o of texts) {
    await st.breathe();
    textLayer(page, o, toPdf, await showingChars(page, o), typed);
  }
  ops += textLayerOps(typed, font, name, mine);
  addContent(out, pg, 'q\n' + ops + 'Q\n');
  return { pg, words, superseded };
}

// The page's own text (printed in any mode that paints, clipping ones
// included, and any invisible layer it has) that still shows on the finished
// flattened page, as words: a printed glyph must paint something in the
// source's own render, over its whole height (not one its own fill already
// hides), an invisible one must sit on ink in the finished picture, and no
// glyph may be gone under the pixel edits or the placed objects
// (hiddenGlyphs). Words by glyphWords' rule, across operators. A word runs from its first glyph's baseline start to its
// last glyph's end (that glyph's own advance, without character spacing),
// through the glyph's whole matrix (forms included), in page units:
// [{ text, s, e, up }] (up: one em up from s). An exact overprint (the same
// text from the same start to the same end) is one word.
async function sourceWords(page, superseded) {
  if (page.source.type !== 'pdf') return [];
  const geom = (b) => (b.parts ? b : b.allParts ? { ...b, parts: b.allParts, glyph: b.allGlyph } : null);
  // (a page whose new OCR replaces its old invisible layer: that layer isn't carried)
  const boxes = (await textOpBoxes(page)).filter((b) => !superseded.has(b.op) && geom(b) && !b.annot && !(page.ocrReplacesLayer && [3, 7].includes(b.tr)));
  if (!boxes.length) return [];
  const gone = await hiddenGlyphs(page, boxes, { objects: true });
  const { p2, release } = await acquireEdit(page);
  release();
  try {
    return await wordsOf(page, boxes, gone, geom);
  } finally {
    // (each page is read once per flattened export: pdf.js's caches for it
    // on the edit copy go, or hundreds of pages pile up)
    delete p2._lsTextOps;
    p2.cleanup?.();
  }
}
async function wordsOf(page, boxes, gone, geom) {
  // printed text (fill, stroke and clipping modes) that paints something:
  // the page against itself without its text; invisible text that sits on
  // ink: its box in the finished picture (the pixel edits and objects over
  // the source) holds some
  const s = 1, R = { x: 0, y: 0, w: page.width, h: page.height };
  const W = Math.round(R.w * s), H = Math.round(R.h * s);
  const printed = new Set(boxes.filter((b) => ![3, 7].includes(b.tr)).map((b) => b.op));
  const fc = await renderWithout(page, { scale: s, rect: R, skip: new Set() });
  const base = pixelsOf(fc, W, H);
  const bare = printed.size ? pixelsOf(await renderWithout(page, { scale: s, rect: R, skip: printed }), W, H) : null;
  let fin = null;
  const finished = () => {
    if (fin) return fin;
    const g = fc.getContext('2d', { willReadFrequently: true });
    g.setTransform(1, 0, 0, 1, 0, 0);
    drawLayers(g, page, s);
    g.scale(s, s);
    for (const o of page.objects) drawObject(g, o, s);
    g.setTransform(1, 0, 0, 1, 0, 0);
    return (fin = g.getImageData(0, 0, W, H).data);
  };
  // How many pixels of glyph box g (its quad) show it: printed, where the
  // page and the page without its text differ at all (an exact comparison:
  // faint print counts); invisible, where the finished picture holds ink
  // (more than 24 from the paper around). At `S` px/unit over just its
  // neighbourhood when S isn't the page's scale.
  const count = async (g, ocr, S = s) => {
    let img = ocr ? finished() : base, ref = bare, w = W, h = H, x0 = 0, y0 = 0;
    if (S !== s) {
      const Rg = { x: g.x0 - 1, y: g.y0 - 1, w: g.x1 - g.x0 + 2, h: g.y1 - g.y0 + 2 };
      const c = await renderWithout(page, { scale: S, rect: Rg, skip: new Set() });
      (w = c.width), (h = c.height), (x0 = Rg.x * S), (y0 = Rg.y * S);
      if (ocr) {
        const k = c.getContext('2d', { willReadFrequently: true });
        k.setTransform(1, 0, 0, 1, -x0, -y0);
        drawLayers(k, page, S);
        k.scale(S, S);
        for (const o of page.objects) drawObject(k, o, S);
        k.setTransform(1, 0, 0, 1, 0, 0);
      }
      img = pixelsOf(c, w, h);
      if (!ocr) ref = pixelsOf(await renderWithout(page, { scale: S, rect: Rg, skip: printed }), w, h);
    }
    const q = g.quad.map(([a, b]) => [a * S - x0, b * S - y0]);
    const bx0 = Math.max(0, Math.floor(g.x0 * S - x0)), bx1 = Math.min(w, Math.ceil(g.x1 * S - x0)), by0 = Math.max(0, Math.floor(g.y0 * S - y0)), by1 = Math.min(h, Math.ceil(g.y1 * S - y0));
    const paper = ocr ? paperColor({ base: img }, (f) => {
      for (let y = Math.max(0, by0 - 4 * S); y < Math.min(h, by1 + 4 * S); y++) for (let x = Math.max(0, bx0 - 4 * S); x < Math.min(w, bx1 + 4 * S); x++) f(y * w + x);
    }) : null;
    let n = 0;
    for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++) {
      if (!inQuad(q, x + 0.5, y + 0.5)) continue;
      const i = (y * w + x) * 4;
      if (ocr ? Math.max(Math.abs(img[i] - paper[0]), Math.abs(img[i + 1] - paper[1]), Math.abs(img[i + 2] - paper[2])) > 24 : maxDiff(img, ref, i) > 2) n++;
    }
    return n;
  };
  // does glyph box g show: clearly (12 pixels or more), clearly not, or for
  // little ink (punctuation, an i's dot) on a 4x render of its
  // neighbourhood; null when even that can't tell (it then follows the
  // nearest glyph of its operator)
  const shows = async (g, ocr) => {
    if ((await count(g, ocr)) >= 12) return true;
    const n4 = await count(g, ocr, 4);
    return n4 >= 3 ? true : n4 === 0 ? false : null;
  };
  // the glyphs that show, in content order, then the one word rule (glyphWords). Every
  // glyph's character, width and position come from textOpBoxes, the list its bounds
  // come from (post/kept-layer: a second operator list's indices differ when images
  // repeat)
  const glyphs = [];
  for (const b of boxes) {
    const v = geom(b), uni = b.uni || b.allUni;
    if (!uni) {
      glyphs.push({ brk: true });
      continue;
    }
    const core = glyphBoxes(v), full = glyphBoxes(v, 'full'), hidden = gone.get(b), inv = !printed.has(b.op);
    // (which of its glyphs show, decided first: an undecided one as the
    // nearest decided one of this operator)
    const vis = [];
    for (let jj = 0, k = 0; k < v.parts.length; k++) {
      if (!v.glyph[k]) continue;
      const ch = uni[k] ?? '';
      const show = !(hidden === true || (hidden && !hidden.keep[jj]));
      vis.push(!show || !ch || /^\s+$/.test(ch) ? false : await shows(full[jj], inv));
      jj++;
    }
    for (let jj = 0; jj < vis.length; jj++) if (vis[jj] === null) {
      for (let d = 1; d < vis.length; d++) {
        const l = vis[jj - d], r = vis[jj + d];
        if (typeof l === 'boolean' && l !== null) { vis[jj] = l; break; }
        if (typeof r === 'boolean' && r !== null) { vis[jj] = r; break; }
      }
      if (vis[jj] === null) vis[jj] = true; // (carry when in doubt)
    }
    // (a combining mark paints next to nothing of its own: it shows when its letter does)
    for (let k = 0, n = -1; k < v.parts.length; k++) if (v.glyph[k] && ++n > 0 && /^\p{M}+$/u.test(uni[k] ?? '')) vis[n] = vis[n - 1];
    const { m, x, y, fs, th } = b.geo;
    const at = (u, w) => [u * m[0] + w * m[2] + m[4], u * m[1] + w * m[3] + m[5]];
    let pen = 0, j = 0;
    v.parts.forEach((part, k) => {
      const u0 = x + (pen / 1000) * fs * th;
      pen -= part;
      if (!v.glyph[k]) return; // (a TJ gap: glyphWords judges the glyphs' positions)
      const jj = j++;
      if (!vis[jj]) return void glyphs.push({ brk: true });
      // (its end: its own width, without character spacing)
      const wd = b.gl?.widths?.[k], u1 = wd != null ? u0 + (wd / 1000) * fs * th : x + (pen / 1000) * fs * th;
      const s0 = at(u0, y), up = at(u0, y + fs);
      glyphs.push({ ch: uni[k] ?? '', quad: core[jj].quad, em: core[jj].em, inv, s: s0, e: at(u1, y), up: [up[0] - s0[0], up[1] - s0[1]] });
    });
  }
  // (an exact overprint, the same text from the same start to the same end, is one word)
  const words = [], seen = new Set();
  for (const w of glyphWords(glyphs)) {
    const word = { text: w.text, s: w.first.s, e: w.last.e, up: w.first.up, inv: w.inv };
    const key = `${word.text}|${word.s.map((v) => Math.round(v * 2)).join()}|${word.e.map((v) => Math.round(v * 2)).join()}`;
    if (!seen.has(key)) seen.add(key), words.push(word);
  }
  return words;
}

// Which characters of text object `o` still show on the finished page, by
// the glyph rule: a character's ink is its own outline drawn alone, K what
// the objects placed after it cover (alpha of at least 0.5) or visibly
// change. Map `${line}|${run}` -> keep flag per code unit, or null when
// nothing can cover it. A right-to-left run is judged whole.
async function showingChars(page, o) {
  const i = page.objects.indexOf(o);
  const B = paintBounds(o);
  const R = { x: Math.max(0, B.x), y: Math.max(0, B.y) };
  R.w = Math.min(page.width, B.x + B.w) - R.x;
  R.h = Math.min(page.height, B.y + B.h) - R.y;
  const over = page.objects.slice(i + 1).filter((q) => {
    const b = paintBounds(q);
    return b.x < R.x + R.w && R.x < b.x + b.w && b.y < R.y + R.h && R.y < b.y + b.h;
  });
  if (!over.length || R.w <= 0 || R.h <= 0) return null;
  const s = Math.max(2, page.workScale);
  const c = await areaRegion(page, R, s);
  const W = c.width, H = c.height;
  // draws `list` (or, given `paint`, that) in page units onto canvas `cv`
  const draw = (cv, list, paint = null) => {
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.save();
    g.translate(-R.x * s, -R.y * s);
    g.scale(s, s);
    if (paint) paint(g);
    else for (const q of list) drawObject(g, q, s);
    g.restore();
    return g.getImageData(0, 0, W, H).data;
  };
  draw(c, page.objects.slice(0, i));
  const base = draw(c, [o]);
  const cover = draw(makeCanvas(W, H), over);
  const now = draw(c, over);
  const area = { R, s, W, H, base, now, K: coverMask(cover, W, H) };
  // each character's outline, alone, where the object draws it
  const lay = layoutText(o);
  const a = ((o.rot || 0) * Math.PI) / 180;
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  const keep = new Map();
  for (const [li, ln] of lay.lines.entries()) for (const [ri, r] of ln.runs.entries()) {
    if (!r.text?.trim()) continue;
    const chars = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/.test(r.text) ? [r.text] : [...r.text];
    const flags = [];
    let pre = '';
    for (const ch of chars) {
      const x = ln.x + r.x + (pre ? runWidth({ ...r, text: pre }) : 0);
      pre += ch;
      const alpha = draw(makeCanvas(W, H), null, (g) => {
        if (a) g.translate(cx, cy), g.rotate(a), g.translate(-cx, -cy);
        g.font = cssFont(r.style, r.style.size);
        g.fillStyle = '#000';
        g.textBaseline = 'alphabetic';
        for (const [dx, dy] of copiesOf(r.style)) {
          g.fillText(ch, x + dx, ln.baseline + dy);
          if (r.style.stroke > 0) (g.lineWidth = r.style.stroke), (g.strokeStyle = '#000'), g.strokeText(ch, x + dx, ln.baseline + dy);
        }
      });
      const M = [], strong = [];
      for (let p = 0; p < W * H; p++) if (alpha[p * 4 + 3] > 64) M.push(p), strong.push(alpha[p * 4 + 3] > 128);
      const gone = M.length ? inkGone(area, M, GONE_PRINTED, strong) : flags.length ? !flags.at(-1) : false;
      for (let u = 0; u < ch.length; u++) flags.push(!gone);
    }
    keep.set(`${li}|${ri}`, flags);
  }
  return keep;
}
// page units -> PDF space of a page flatPage made (its own size, origin bottom left)
const flatToPdf = (page) => (x, y) => [x * page.ptPerUnit, (page.height - y) * page.ptPerUnit];
async function flatPage(out, page, dpi) {
  const scale = await pageScale(page, dpi);
  const c = await renderComposite(page, Math.min(scale, 5000 / Math.max(page.width, page.height)));
  const img = await out.embedJpg(await canvasBytes(c, 'image/jpeg', await sourceQuality(page)));
  const pg = out.addPage([page.width * page.ptPerUnit, page.height * page.ptPerUnit]);
  pg.drawImage(img, { x: 0, y: 0, width: pg.getWidth(), height: pg.getHeight() });
  pg.setRotation(degrees(page.userRotation));
  balancedPages.add(pg.node);
  return pg;
}

const N = (k) => PDFName.of(k);
const num = (v) => String(+v.toFixed(4));
const latin1 = (b) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return s;
};
const bytesOf = (s) => {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
};
const items = (a) => (a instanceof PDFArray ? a.asArray() : []);
const numbers = (a) => (a instanceof PDFArray ? a.asArray().map((v) => v.asNumber?.() ?? 0) : null);

// Operators of a content stream with the span of each, operands included.
const DELIMS = '()<>[]{}/%';
export function contentOps(s) {
  const ops = [];
  const n = s.length;
  const ws = (c) => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0;
  let i = 0, start = -1, bi = -1;
  while (i < n) {
    const c = s.charCodeAt(i);
    if (ws(c)) { i++; continue; }
    if (s[i] === '%') { while (i < n && s[i] !== '\n' && s[i] !== '\r') i++; continue; }
    if (start < 0) start = i;
    if (s[i] === '(') {
      for (let d = 0; i < n; i++) {
        if (s[i] === '\\') i++;
        else if (s[i] === '(') d++;
        else if (s[i] === ')' && --d === 0) { i++; break; }
      }
      continue;
    }
    if (s.startsWith('<<', i) || s.startsWith('>>', i)) { i += 2; continue; }
    if (s[i] === '<') { i = s.indexOf('>', i) + 1 || n; continue; }
    if (DELIMS.includes(s[i]) && s[i] !== '/') { i++; continue; }
    let j = i + 1;
    while (j < n && !ws(s.charCodeAt(j)) && !DELIMS.includes(s[j])) j++;
    const tok = s.slice(i, j);
    i = j;
    if (tok[0] === '/' || /^[+\-.\d]/.test(tok) || tok === 'true' || tok === 'false' || tok === 'null') continue;
    if (tok === 'BI') bi = i;
    const op = { op: tok, start, end: i };
    ops.push(op);
    start = -1;
    if (tok === 'ID') {
      // image data read to its own end, or not at all: what follows can't
      // be told apart from it, so reading stops there (ops.unreadable: the
      // offset of that data; the ID operator says exact: false)
      const k = inlineImageEnd(s, i, bi >= 0 ? s.slice(bi, i - 2) : '');
      op.exact = k >= 0;
      if (k < 0) {
        ops.unreadable = i;
        break;
      }
      i = k;
    }
  }
  return ops;
}

// The keys of an inline image's dictionary (the text between BI and ID),
// read as PDF tokens: comments, names with #xx escapes, numbers, booleans,
// strings, arrays and nested dictionaries. Values: { name } for a name,
// numbers, booleans, null, strings, arrays, and Maps for dictionaries.
function inlineDict(src) {
  let i = 0;
  const n = src.length;
  const ws = (c) => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0;
  const skip = () => {
    for (;;) {
      while (i < n && ws(src.charCodeAt(i))) i++;
      if (src[i] !== '%') return;
      while (i < n && src[i] !== '\n' && src[i] !== '\r') i++;
    }
  };
  const regular = (c) => !ws(src.charCodeAt(c)) && !DELIMS.includes(src[c]);
  const value = () => {
    skip();
    if (i >= n) return undefined;
    const c = src[i];
    if (c === '/') {
      let j = i + 1;
      while (j < n && regular(j)) j++;
      const name = src.slice(i + 1, j).replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
      i = j;
      return { name };
    }
    if (src.startsWith('<<', i)) {
      i += 2;
      const m = new Map();
      for (;;) {
        skip();
        if (i >= n) return m;
        if (src.startsWith('>>', i)) return (i += 2), m;
        const k = value();
        if (!k?.name) return m;
        m.set(k.name, value());
      }
    }
    if (c === '[') {
      i++;
      const a = [];
      for (;;) {
        skip();
        if (i >= n) return a;
        if (src[i] === ']') return i++, a;
        a.push(value());
      }
    }
    if (c === '(') {
      let d = 0, out = '';
      for (; i < n; i++) {
        if (src[i] === '\\') out += src[++i];
        else if (src[i] === '(' && d++ === 0) continue;
        else if (src[i] === ')' && --d === 0) { i++; break; }
        else out += src[i];
      }
      return out;
    }
    if (c === '<') {
      const j = src.indexOf('>', i);
      const out = src.slice(i + 1, j < 0 ? n : j);
      i = j < 0 ? n : j + 1;
      return out;
    }
    let j = i;
    while (j < n && regular(j)) j++;
    if (j === i) j++;
    const t = src.slice(i, j);
    i = j;
    return t === 'true' ? true : t === 'false' ? false : t === 'null' ? null : isNaN(+t) ? { op: t } : +t;
  };
  const out = new Map();
  for (;;) {
    skip();
    if (i >= n) return out;
    const k = value();
    if (!k?.name) continue;
    out.set(k.name, value());
  }
}

// Where an inline image's data ends (the index of its EI), given the text
// after BI and ID's end: the exact size of unfiltered data, or the outermost
// filter's own end marker (see filteredEnd); -1 when it can't be read to its
// own end (damaged or truncated data, CCITT fax data, an unfiltered image
// whose size can't be told): never a guess.
function inlineImageEnd(s, i, src) {
  const n = s.length, start = i + 1; // (one white-space after ID)
  const ws = (c) => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0;
  const d = inlineDict(src);
  const get = (...keys) => keys.map((k) => d.get(k)).find((v) => v !== undefined);
  const eiAfter = (k) => {
    while (k < n && ws(s.charCodeAt(k))) k++;
    return s.startsWith('EI', k) && (k + 2 >= n || ws(s.charCodeAt(k + 2)) || DELIMS.includes(s[k + 2])) ? k : -1;
  };
  let filter = get('F', 'Filter');
  if (Array.isArray(filter)) filter = filter[0];
  if (!filter) {
    const w = +get('W', 'Width'), h = +get('H', 'Height'), mask = get('IM', 'ImageMask') === true;
    const bpc = mask ? 1 : +(get('BPC', 'BitsPerComponent') ?? 8);
    const cs = get('CS', 'ColorSpace');
    const csName = cs?.name ?? (Array.isArray(cs) ? cs[0]?.name : null);
    const known = { G: 1, DeviceGray: 1, CalGray: 1, I: 1, Indexed: 1, RGB: 3, DeviceRGB: 3, CalRGB: 3, Lab: 3, CMYK: 4, DeviceCMYK: 4 }[csName];
    if (!(w > 0 && h > 0 && bpc > 0)) return -1;
    // (a color space named in the resources: the one size of 1, 3 or 4
    // components that ends at EI with content after it, or none)
    const sizes = mask ? [1] : known ? [known] : [1, 3, 4];
    const ends = sizes.map((c) => eiAfter(start + Math.ceil((w * c * bpc) / 8) * h)).filter((k) => k >= 0 && (known || mask || readsAsContent(s, k + 2)));
    return ends.length === 1 ? ends[0] : -1;
  }
  let parms = get('DP', 'DecodeParms');
  if (Array.isArray(parms)) parms = parms[0];
  const early = parms instanceof Map && parms.get('EarlyChange') === 0 ? 0 : 1;
  const end = filteredEnd(s, start, FILTERS[filter.name] || filter.name, early);
  return end >= 0 ? eiAfter(end) : -1;
}

const FILTERS = { AHx: 'ASCIIHexDecode', A85: 'ASCII85Decode', LZW: 'LZWDecode', Fl: 'FlateDecode', RL: 'RunLengthDecode', CCF: 'CCITTFaxDecode', DCT: 'DCTDecode' };
// Where data of filter `name` that starts at s[start] ends (the index after
// its last byte), by the filter's own end: -1 when it doesn't decode, or the
// filter has no end of its own (CCITT fax).
function filteredEnd(s, start, name, early = 1) {
  const n = s.length, at = (k) => s.charCodeAt(k);
  if (name === 'ASCIIHexDecode') {
    const k = s.indexOf('>', start);
    return k < 0 ? -1 : k + 1;
  }
  if (name === 'ASCII85Decode') {
    const k = s.indexOf('~>', start);
    return k < 0 ? -1 : k + 2;
  }
  if (name === 'RunLengthDecode') {
    // length byte: 0-127 copies the next n+1 bytes, 129-255 repeats the next one, 128 ends
    for (let k = start; k < n;) {
      const L = at(k);
      if (L === 128) return k + 1;
      k += L < 128 ? L + 2 : 2;
    }
    return -1;
  }
  if (name === 'LZWDecode') {
    // codes MSB first, 9 to 12 bits wide; 256 clears the table, 257 ends
    let bit = start * 8, width = 9, next = 258, prev = false;
    const read = () => {
      let v = 0;
      for (let i = 0; i < width; i++, bit++) {
        const k = bit >> 3;
        if (k >= n) return -1;
        v = (v << 1) | ((at(k) >> (7 - (bit & 7))) & 1);
      }
      return v;
    };
    for (;;) {
      const code = read();
      if (code < 0) return -1;
      if (code === 257) return (bit + 7) >> 3;
      if (code === 256) {
        width = 9;
        next = 258;
        prev = false;
        continue;
      }
      if (code > next) return -1; // not LZW data
      if (prev && next < 4096) next++;
      prev = true;
      if (next + early >= 1 << width && width < 12) width++;
    }
  }
  if (name === 'DCTDecode') {
    // JPEG: segments by their lengths; after a scan header, entropy-coded
    // data up to the next marker (FF then neither 00 nor a restart marker)
    if (at(start) !== 0xff || at(start + 1) !== 0xd8) return -1;
    for (let k = start + 2; k + 1 < n;) {
      if (at(k) !== 0xff) return -1;
      while (k < n && at(k) === 0xff) k++;
      const m = at(k++);
      if (m === 0xd9) return k;
      if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) continue;
      const len = (at(k) << 8) | at(k + 1);
      if (len < 2) return -1;
      k += len;
      if (m === 0xda) {
        while (k + 1 < n && !(at(k) === 0xff && at(k + 1) !== 0 && !(at(k + 1) >= 0xd0 && at(k + 1) <= 0xd7))) k++;
      }
    }
    return -1;
  }
  if (name === 'FlateDecode') {
    // zlib: a 2-byte header, the deflate data (inflated here to learn how
    // many bytes it takes), a 4-byte checksum
    const c0 = at(start), c1 = at(start + 1);
    if ((c0 & 15) !== 8 || ((c0 << 8) | c1) % 31 !== 0) return -1;
    const raw = new Uint8Array(Math.min(n, start + 2 + 16 * 1024 * 1024) - start - 2);
    for (let k = 0; k < raw.length; k++) raw[k] = at(start + 2 + k);
    try {
      inflateRaw(raw, new Uint8Array(65536)); // (output past the buffer is dropped; only the count matters)
      return start + 2 + inflateRaw.consumed + 4;
    } catch {
      return -1;
    }
  }
  return -1;
}

// Does what follows `i` read as content (as pdf.js checks after an EI): text,
// not binary, and its first operators known ones with a fitting operand count.
const OPERATORS = { b: 0, B: 0, 'b*': 0, 'B*': 0, BDC: 2, BI: 0, BMC: 1, BT: 0, BX: 0, c: 6, cm: 6, CS: 1, cs: 1, d: 2, d0: 2, d1: 6, Do: 1, DP: 2, EMC: 0, ET: 0, EX: 0, f: 0, F: 0, 'f*': 0, G: 1, g: 1, gs: 1, h: 0, i: 1, j: 1, J: 1, K: 4, k: 4, l: 2, m: 2, M: 1, MP: 1, n: 0, q: 0, Q: 0, re: 4, RG: 3, rg: 3, ri: 1, s: 0, S: 0, SC: -1, sc: -1, SCN: -1, scn: -1, sh: 1, 'T*': 0, Tc: 1, Td: 2, TD: 2, Tf: 2, TJ: 1, Tj: 1, TL: 1, Tm: 6, Tr: 1, Ts: 1, Tw: 1, Tz: 1, v: 4, w: 1, W: 0, 'W*': 0, y: 4, "'": 1, '"': 3 };
function readsAsContent(s, i) {
  const n = Math.min(s.length, i + 200);
  for (let j = i; j < n; j++) {
    const c = s.charCodeAt(j);
    if (c > 0x7e || (c < 0x20 && c !== 10 && c !== 13 && c !== 9 && c !== 12)) return false;
  }
  if (i >= s.length) return true;
  let args = 0, seen = 0;
  for (const m of s.slice(i, n).matchAll(/\([^)]*\)|<[^>]*>|\[|\]|\/[^\s\/\[\]()<>{}%]+|[+\-]?(?:\d+\.?\d*|\.\d+)|[A-Za-z'"*]+[0-9*]?/g)) {
    const t = m[0];
    if (/^[A-Za-z'"]/.test(t)) {
      if (!(t in OPERATORS)) return false;
      const want = OPERATORS[t];
      if (want >= 0 && t !== 'TJ' && args !== want && !(t === 'BDC' || t === 'Tj' || t === "'")) return false;
      if (++seen >= 2) return true;
      args = 0;
    } else if (t !== '[' && t !== ']') args++;
  }
  return seen > 0 || n === s.length;
}

// What to put before and after content `s` so that whatever it leaves open
// or undoes, what comes after starts from the state before it: a q for each
// Q it has more of than q (and one more), and after it an ET if it ends in a
// text object, an EMC for each open marked-content section, an EX for each
// open BX, and a Q for each q still open. Content that can't be read to its
// end (ops.unreadable) counts at worst: every q, Q, BDC, BMC and BX after
// that point. { head, tail }
function wrapping(s) {
  let depth = 0, low = 0, text = false, marked = 0, compat = 0;
  const ops = contentOps(s);
  for (const o of ops) {
    if (o.op === 'q') depth++;
    else if (o.op === 'Q') low = Math.min(low, --depth);
    else if (o.op === 'BT') text = true;
    else if (o.op === 'ET') text = false;
    else if (o.op === 'BDC' || o.op === 'BMC') marked++;
    else if (o.op === 'EMC') marked = Math.max(0, marked - 1);
    else if (o.op === 'BX') compat++;
    else if (o.op === 'EX') compat = Math.max(0, compat - 1);
  }
  if (ops.unreadable != null) {
    const rest = s.slice(ops.unreadable), count = (re) => (rest.match(re) || []).length;
    const tok = (t) => new RegExp(`(?<![^\\s\\]\\)>/])${t}(?![^\\s\\[\\(<\\/%])`, 'g');
    depth += count(tok('q'));
    low -= count(tok('Q'));
    marked += count(tok('BDC')) + count(tok('BMC'));
    compat += count(tok('BX'));
    text = true; // (an ET outside a text object is harmless)
  }
  const head = 'q\n'.repeat(1 - low);
  // (unreadable: first end whatever image data a viewer may still be reading,
  // hex or ASCII85 data at the ~> in a string, other data at an EI followed by
  // content; read as content, that is a string and an unknown operator)
  const end = ops.unreadable != null ? '\n(~>) EI\n' : '';
  const close = (text ? '\nET' : '') + '\nEMC'.repeat(marked) + '\nEX'.repeat(compat) + '\nQ'.repeat(depth - low + 1) + '\n';
  // (unreadable: also the tail without that end, should a viewer read the
  // page differently with it: settleUnreadable)
  return { head, tail: end + close, ...(end ? { unreadable: true, plainTail: close } : {}) };
}

// A page's content as a viewer reads it: its streams' bytes back to back
// (pdf.js adds nothing between them, so a token split across two streams
// reads as one, and must here too). Throws if a stream can't be decoded.
function pageContent(ctx, pg) {
  const refs = pg.node.get(N('Contents'));
  const list = (refs instanceof PDFArray ? refs.asArray() : refs ? [refs] : []).filter((r) => ctx.lookup(r) instanceof PDFStream);
  return { list, s: list.map((r) => latin1(decodePDFRawStream(ctx.lookup(r)).decode())).join('') };
}
const SHOWS = new Set(['Tj', 'TJ', "'", '"']);

// Operator source `src` with its comments (% to end of line, outside strings)
// turned into spaces, so operands can be read with simple patterns.
function uncomment(src) {
  let out = '';
  for (let i = 0; i < src.length;) {
    const c = src[i];
    let j = i + 1;
    if (c === '(') {
      for (let d = 1; j < src.length && d; j++) {
        if (src[j] === '\\') j++;
        else if (src[j] === '(') d++;
        else if (src[j] === ')') d--;
      }
    } else if (src.startsWith('<<', i) || src.startsWith('>>', i)) j = i + 2;
    else if (c === '<') j = src.indexOf('>', i) + 1 || src.length;
    else if (c === '%') {
      while (j < src.length && src[j] !== '\n' && src[j] !== '\r') j++;
      out += ' ';
      i = j;
      continue;
    }
    out += src.slice(i, j);
    i = j;
  }
  return out;
}

// ---------- the glyph rule ----------
// A glyph is gone when its own ink lies under the user's pixel edits.
// K, the edited area (editedArea): every pixel where the pixel layers' combined
// alpha is at least 0.5, and the soft edge around those (lower alpha within
// 1 px of one); a translucent fill on its own (a highlight) is no erase. M, a glyph's own ink: what it paints (printed text), the scan's ink
// in its box (invisible OCR text; the box itself over blank paper), or its
// outline (typed text, flattened). Untouched, whatever covers it, when the
// page around M (grown by 2 px) looks as before (a piece put back in place).
// Gone when at least GONE_PRINTED of M is in K for printed and typed glyphs,
// and nothing of it that clearly shows lies outside K, GONE_OCR for
// invisible ones.
// The OCR branch tests recognized words with editedArea, scanInk and inkGone.
export const GONE_PRINTED = 0.9, GONE_OCR = 0.6;
const VISIBLE = 32, SAME = 8;
const maxDiff = (a, b, i) => Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
const pixelsOf = (c, W, H) => c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;

// The edited area of unit rect R of `page` at s px/unit: { R, s, W, H, base,
// now, K }: the original render (`base`, rendered here unless given), the
// page with its pixel layers over it, and K (1 = edited) per pixel.
export async function editedArea(page, R, s, { base = null, objects = false } = {}) {
  const W = Math.max(1, Math.round(R.w * s)), H = Math.max(1, Math.round(R.h * s));
  base ??= pixelsOf(await renderWithout(page, { scale: s, rect: R, skip: new Set() }), W, H);
  // (objects: the page's placed objects cover too, over the layers, as a
  // flattened export paints them)
  // (layers and objects drawn as asked onto canvas c)
  const draw = (c, layers = true, objs = objects) => {
    const g = c.getContext('2d', { willReadFrequently: true });
    g.setTransform(1, 0, 0, 1, -R.x * s, -R.y * s);
    if (layers) drawLayers(g, page, s, page.layers, true);
    if (objs) {
      g.scale(s, s);
      for (const o of page.objects) drawObject(g, o, s);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    return g.getImageData(0, 0, W, H).data;
  };
  const withBase = () => {
    const c = makeCanvas(W, H);
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(base), W, H), 0, 0);
    return c;
  };
  const alpha = draw(makeCanvas(W, H));
  const area = { R, s, W, H, base, now: draw(withBase()), K: coverMask(alpha, W, H) };
  // (which sides of the area are the page's own edges)
  area.edges = { left: R.x <= 0, top: R.y <= 0, right: R.x + R.w >= page.width - 1e-6, bottom: R.y + R.h >= page.height - 1e-6 };
  // with objects: whether a glyph looks as before is a question about the
  // pixel edits alone (a Text-tool edit's patch counts, whatever its new text
  // paints over it), and what objects cover goes by their coverage alone
  if (objects) Object.assign(area, { nowLayers: draw(withBase(), true, false), KO: coverMask(draw(makeCanvas(W, H), false, true), W, H) });
  return area;
}
// K from the combined alpha of what covers the page: at least 0.5, or less
// than that but more than nothing within 1 px of such a pixel (a soft edge),
// never on its own (a 40% highlight is no erase).
function coverMask(alpha, W, H) {
  const K = new Uint8Array(W * H);
  for (let p = 0; p < K.length; p++) if (alpha[p * 4 + 3] >= 128) K[p] = 1;
  const edge = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x;
    if (K[p] || !alpha[p * 4 + 3]) continue;
    for (let dy = -1; dy <= 1 && !K[p]; dy++) for (let dx = -1; dx <= 1; dx++) {
      const X = x + dx, Y = y + dy;
      if (X >= 0 && Y >= 0 && X < W && Y < H && K[Y * W + X] === 1) { edge.push(p); break; }
    }
  }
  for (const p of edge) K[p] = 2; // (2: an edge pixel; counts as edited)
  return K;
}

// Is ink M (pixel indices of `area`) gone: at least `share` of it in K, and
// the page around it not as it was (when M is a box with no ink in it, only
// the share counts)? `strong` (per pixel of M: would it
// visibly change if the glyph went): then also no more than 1% of M (or 2
// pixels) of that outside K, so removing it changes nothing that shows (an
// accent left above an erase keeps its letter, at whatever share).
const stamps = new WeakMap();
//
// `d` and `pattern` (paperInk: how much of the paper around the line is
// ink-like, overall and per column, for patterned paper): M from scanInk is
// then taken as holding that much pattern: its real ink |M| less the pattern
// expected in its box, of which |M in K| less the pattern expected in K
// covered; when its real ink comes out near nothing, the box decides.
// `expected` (paperInk's): M is then the pixels differing from the paper
// expected there (scanInk with it), and the glyph is also gone when at least
// 90% of M now looks like that paper.
export function inkGone(area, M, share, strong = null, { d = 0, pattern = null, expected = null } = {}) {
  const { W, H, K, base, now } = area;
  if (!M.length) return false;
  // (`expected`: M is real ink measured against the paper expected at each
  // pixel; it is gone too when 90% of it now looks like that paper)
  if (expected && !M.box) {
    let paperNow = 0;
    for (const p of M) {
      const x = p % W, c = expected(x, (p - x) / W), i = p * 4;
      if (Math.max(Math.abs(now[i] - c[0]), Math.abs(now[i + 1] - c[1]), Math.abs(now[i + 2] - c[2])) <= 24) paperNow++;
    }
    if (paperNow >= 0.9 * M.length) return true;
    d = 0;
  }
  let inK = 0, shows = 0;
  for (let k = 0; k < M.length; k++) {
    const p = M[k];
    if (K[p]) inK++;
    else if (strong?.[k]) shows++;
  }
  if (d >= 0.01 && M.inBox && !M.box) {
    // (the pattern expected in the box, and in its part in K: per column)
    let kBox = 0, eBox = 0, eK = 0;
    for (const p of M.inBox) {
      const f = pattern ? pattern[p % W] : d;
      eBox += f;
      if (K[p]) kBox++, (eK += f);
    }
    const real = M.length - eBox, covered = inK - eK;
    if (real <= Math.max(4, 0.02 * M.inBox.length)) return kBox >= share * M.inBox.length;
    if (covered < share * real) return false;
  } else if (inK < share * M.length || shows > Math.max(2, 0.01 * M.length)) return false;
  if (M.box) return true;
  // under objects (with objects: KO): gone, whatever the pixel edits did
  if (area.KO) {
    let inO = 0;
    for (const p of M) if (area.KO[p]) inO++;
    if (inO >= share * M.length) return true;
  }
  // untouched: over M grown by 2 px, the page (with the pixel edits) is as it was
  const after = area.nowLayers || now;
  let mark = stamps.get(area);
  if (!mark) stamps.set(area, (mark = { a: new Uint32Array(W * H), n: 0 }));
  const id = ++mark.n;
  let n = 0, same = 0;
  for (const p of M) {
    const x = p % W, y = (p - x) / W;
    for (let yy = Math.max(0, y - 2); yy <= Math.min(H - 1, y + 2); yy++) for (let xx = Math.max(0, x - 2); xx <= Math.min(W - 1, x + 2); xx++) {
      const q = yy * W + xx;
      if (mark.a[q] === id) continue;
      mark.a[q] = id;
      n++;
      if (maxDiff(after, base, q * 4) <= SAME) same++;
    }
  }
  return same < 0.98 * n;
}

// The scan's ink of `area` inside quad `q` (pixel corners, in order) or
// pixel rect `r` [x0, x1, y0, y1]: pixels that differ from the paper there
// (the commonest color in and around it) by more than 24; the box itself
// when there are none. `owned(x, y)`: false for pixels that belong to other
// text (a skewed line's box dipping into the next line). `paper`: a color,
// or the paper expected at each pixel, (x, y) -> color (paperInk's expected).
export function scanInk(area, r, q = null, owned = () => true, paper = null) {
  const { W, H, base } = area;
  const x0 = Math.max(0, r[0]), x1 = Math.min(W, r[1]), y0 = Math.max(0, r[2]), y1 = Math.min(H, r[3]);
  if (!paper) {
    const e = Math.max(2, Math.round(0.3 * Math.min(x1 - x0, y1 - y0)));
    paper = paperColor(area, (f) => {
      for (let y = Math.max(0, y0 - e); y < Math.min(H, y1 + e); y++) for (let x = Math.max(0, x0 - e); x < Math.min(W, x1 + e); x++) f(y * W + x);
    });
  }
  const inside = (x, y) => !q || inQuad(q, x + 0.5, y + 0.5);
  const ink = [], box = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    if (!inside(x, y)) continue;
    const p = y * W + x, i = p * 4;
    box.push(p);
    const c = typeof paper === 'function' ? paper(x, y) : paper;
    if (owned(x, y) && Math.max(Math.abs(base[i] - c[0]), Math.abs(base[i + 1] - c[1]), Math.abs(base[i + 2] - c[2])) > 24) ink.push(p);
  }
  // (a straight run of ink through the whole box, a row or a column, that
  // goes on past it on both sides by half the box's height, the page's edge
  // counting as going on, is a rule or a table line: not this glyph's ink,
  // however small the glyph; what is left is its own, maybe nothing, with
  // the rule's rows and columns)
  if (ink.length) {
    const c0 = typeof paper === 'function' ? null : paper;
    const e = area.edges || {};
    const inky = (x, y) => {
      if (x < 0) return !!e.left;
      if (x >= W) return !!e.right;
      if (y < 0) return !!e.top;
      if (y >= H) return !!e.bottom;
      // (darker than the paper: a rule is ink on it, never lighter)
      const i = (y * W + x) * 4, c = c0 || paper(x, y);
      return base[i] * 0.299 + base[i + 1] * 0.587 + base[i + 2] * 0.114 < c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114 - 24;
    };
    const E = Math.max(3, Math.round(0.5 * (y1 - y0)));
    const rows = new Set(), cols = new Set();
    for (let y = y0; y < y1; y++) {
      let all = true;
      for (let x = x0 - E; x < x1 + E && all; x++) all = inky(x, y);
      if (all) rows.add(y);
    }
    for (let x = x0; x < x1; x++) {
      let all = true;
      for (let y = y0 - E; y < y1 + E && all; y++) all = inky(x, y);
      if (all) cols.add(x);
    }
    const kept = rows.size || cols.size ? ink.filter((p) => !rows.has((p / W) | 0) && !cols.has(p % W)) : ink;
    Object.assign(kept, { inBox: box, rows, cols });
    if (kept.length || rows.size || cols.size) return kept;
  }
  box.box = true;
  return box;
}
// the commonest color (16 levels a channel) of the pixels `each` visits
function paperColor({ base }, each) {
  const bins = new Map();
  each((p) => {
    const i = p * 4, k = ((base[i] >> 4) << 8) | ((base[i + 1] >> 4) << 4) | (base[i + 2] >> 4);
    bins.set(k, (bins.get(k) || 0) + 1);
  });
  const mode = [...bins].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0xfff;
  return [((mode >> 8) & 15) * 16 + 8, ((mode >> 4) & 15) * 16 + 8, (mode & 15) * 16 + 8];
}
// The paper around a line of text, from the original render: the bands of
// 0.3 of its height above and below pixel rect `r` [x0, x1, y0, y1], minus
// pixels for which `isText(x, y)` (any glyph's box). { paper, d, pattern }:
// their commonest color, the share of pixels that differ from it by more than
// 24 (ink-like: a stripe or halftone pattern; near 0 on paper), the lower of
// the two bands', that share per pixel column (a Float32Array of the area's
// width), the pattern's vertical period in pixels, expected(x, y): the
// paper expected at a pixel, the bands' mean color at its column and row
// phase (the pattern continued across the line), or null when that model
// isn't trusted (see below), `trusted`, and `mean`, the bands' brightness.
export function paperInk(area, r, isText = () => false) {
  const { W, H, base } = area;
  const h = Math.max(2, Math.round(0.3 * (r[3] - r[2])));
  const x0 = Math.max(0, r[0]), x1 = Math.min(W, r[1]);
  let area0 = 0; // (the bands' pixels, clean or not)
  const bands = [[r[2] - h, r[2]], [r[3], r[3] + h]].map(([ya, yb]) => {
    const px = [];
    for (let y = Math.max(0, ya); y < Math.min(H, yb); y++) for (let x = x0; x < x1; x++) area0++, isText(x, y) || px.push(y * W + x);
    return px;
  });
  const all = bands.flat();
  if (all.length < 20) return { paper: null, d: 0, pattern: null, trusted: false };
  const paper = paperColor(area, (f) => all.forEach(f));
  const inky = (p) => {
    const i = p * 4;
    return Math.max(Math.abs(base[i] - paper[0]), Math.abs(base[i + 1] - paper[1]), Math.abs(base[i + 2] - paper[2])) > 24;
  };
  // (a pattern fills both sides of the line; a rule or the next line's
  // descenders only one: when the two differ much, the cleaner one)
  const ds = bands.map((px) => (px.length >= 10 ? px.filter(inky).length / px.length : null));
  let use = bands.filter((_, k) => ds[k] !== null);
  if (ds[0] !== null && ds[1] !== null && Math.abs(ds[0] - ds[1]) > 0.15) use = [bands[ds[0] < ds[1] ? 0 : 1]];
  const d = Math.min(...ds.filter((v) => v !== null));
  // the pattern's share per column (stripes are columns; dots near enough)
  const n = new Float32Array(W), hit = new Float32Array(W);
  for (const px of use) for (const p of px) {
    const x = p % W;
    n[x]++;
    if (inky(p)) hit[x]++;
  }
  const pattern = new Float32Array(W);
  for (let x = x0; x < x1; x++) pattern[x] = n[x] ? hit[x] / n[x] : d;
  // the paper expected at each pixel: the pattern continued across the line.
  // Its vertical period (1 for stripes, the dot pitch for halftone: the
  // smallest shift at which a band matches itself), then per column and row
  // phase the bands' mean color there
  const rows = use.map((px) => {
    const m = new Map();
    for (const p of px) {
      const y = (p / W) | 0;
      if (!m.has(y)) m.set(y, new Set());
      m.get(y).add(p % W);
    }
    return m;
  });
  const err = (P) => {
    let sum = 0, cnt = 0;
    for (const m of rows) for (const [y, xs] of m) {
      const below = m.get(y + P);
      if (!below) continue;
      for (const x of xs) {
        if (!below.has(x)) continue;
        const i = (y * W + x) * 4, j = ((y + P) * W + x) * 4;
        sum += Math.max(Math.abs(base[i] - base[j]), Math.abs(base[i + 1] - base[j + 1]), Math.abs(base[i + 2] - base[j + 2]));
        cnt++;
      }
    }
    return cnt >= 20 ? sum / cnt : Infinity;
  };
  const errs = [];
  for (let P = 1; P <= 48; P++) errs[P] = err(P);
  const best = Math.min(...errs.slice(1));
  let period = 1;
  if (Number.isFinite(best)) while (period < 48 && !(errs[period] <= best * 1.25 + 1)) period++;
  const sums = new Map();
  for (const px of use) for (const p of px) {
    const x = p % W, y = (p - x) / W, k = x * 64 + (y % period);
    const a = sums.get(k) || [0, 0, 0, 0];
    a[0] += base[p * 4], a[1] += base[p * 4 + 1], a[2] += base[p * 4 + 2], a[3]++;
    sums.set(k, a);
  }
  const expected = (x, y) => {
    const a = sums.get(x * 64 + (((y % period) + period) % period));
    return a ? [a[0] / a[3], a[1] / a[3], a[2] / a[3]] : paper;
  };
  // trusted only as a real, repeating pattern seen clearly: bands mostly
  // free of text, a pattern density of 5% or more, and each band pixel
  // predicted (within 24) by the others at its column and phase, for 90% of
  // them and for 80% of the pattern's own (ink-like) ones.
  // Anything else (plain paper, or bands crowded by the next lines) is
  // judged by the plain rule.
  // (the pattern's own pixels, the ink-like ones, must be predicted too:
  // fragments of the lines next to it aren't)
  let hits = 0, tried = 0, inkHits = 0, inkTried = 0, lum = 0;
  for (const px of use) for (const p of px) {
    const x = p % W, y = (p - x) / W, a = sums.get(x * 64 + (y % period)), i = p * 4;
    lum += base[i] * 0.299 + base[i + 1] * 0.587 + base[i + 2] * 0.114;
    tried++;
    const pat = inky(p);
    if (pat) inkTried++;
    if (a[3] < 2) continue;
    const c = [0, 1, 2].map((k) => (a[k] - base[i + k]) / (a[3] - 1));
    if (Math.max(...[0, 1, 2].map((k) => Math.abs(c[k] - base[i + k]))) <= 24) (hits++, pat && inkHits++);
  }
  const clear = all.length >= 300 && all.length >= 0.5 * area0 && d >= 0.05;
  let trusted = clear && hits >= 0.9 * tried && inkHits >= 0.8 * inkTried, model = expected;
  // a pattern that repeats only with a sideways shift too (diagonal
  // stripes): the shift (dx, dy) under which the bands match themselves
  // best, and the paper expected at a pixel is the band pixel it reaches
  // stepping back by it; trusted the same way, by predicting the bands
  if (clear && !trusted) {
    const inBand = new Set(use.flat());
    const at = (p, q) => Math.max(Math.abs(base[p * 4] - base[q * 4]), Math.abs(base[p * 4 + 1] - base[q * 4 + 1]), Math.abs(base[p * 4 + 2] - base[q * 4 + 2]));
    let best2 = null;
    for (let dy = 1; dy <= Math.min(48, h - 1); dy++) for (let dx = -dy; dx <= dy; dx++) {
      if (!dx) continue;
      let ok = 0, n = 0;
      let ik = 0, ikOk = 0;
      for (const p of inBand) {
        const q = p - dy * W - dx;
        if (!inBand.has(q)) continue;
        n++;
        const good = at(p, q) <= 24;
        if (good) ok++;
        if (inky(p)) ik++, good && ikOk++;
      }
      if (n >= 100 && ik >= 20 && (!best2 || ok / n > best2.r + 0.001)) best2 = { dx, dy, r: ok / n, ri: ikOk / ik };
    }
    if (best2 && best2.r >= 0.9 && best2.ri >= 0.8) {
      trusted = true;
      model = (x, y) => {
        for (let k = 1, X = x, Y = y; k < 400; k++) {
          // (toward the band: up when below it, down when above)
          const up = Y >= r[3];
          X += up ? -best2.dx : best2.dx;
          Y += up ? -best2.dy : best2.dy;
          if (X < 0 || X >= W || Y < 0 || Y >= H) break;
          const q = Y * W + X;
          if (inBand.has(q)) return [base[q * 4], base[q * 4 + 1], base[q * 4 + 2]];
        }
        return paper;
      };
    }
  }
  return { paper, d, pattern, period, expected: trusted ? model : null, trusted, mean: lum / (tried || 1) };
}

// For paper with a pattern that can't be predicted (diagonal, irregular):
// is the glyph in box pixels `box` gone by what the page now shows there,
// which must look like the paper around (`around`: paperInk's paper, d and
// mean: its share of ink-like pixels within 0.03 or a third, its mean
// brightness within 10), with at least 60% of what it had over the paper's
// own share edited?
function looksLikePaper(area, box, around) {
  const { base, now, K } = area, c = around.paper;
  const inky = (d, i) => Math.max(Math.abs(d[i] - c[0]), Math.abs(d[i + 1] - c[1]), Math.abs(d[i + 2] - c[2])) > 24;
  let dark0 = 0, darkNow = 0, darkK = 0, inK = 0, lum = 0;
  for (const p of box) {
    const i = p * 4;
    lum += now[i] * 0.299 + now[i + 1] * 0.587 + now[i + 2] * 0.114;
    if (inky(now, i)) darkNow++;
    if (K[p]) inK++;
    if (inky(base, i)) (dark0++, K[p] && darkK++);
  }
  const n = box.length || 1;
  if (Math.abs(darkNow / n - around.d) > Math.max(0.03, around.d / 3) || Math.abs(lum / n - around.mean) > 10) return false;
  const excess = dark0 - around.d * n, covered = darkK - around.d * inK;
  return excess <= Math.max(4, 0.02 * n) ? inK >= GONE_OCR * n : covered >= GONE_OCR * excess;
}
// inside a convex quad (corners in order)
function inQuad(q, x, y) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = q[i], [bx, by] = q[(i + 1) % 4];
    const c = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (c && sign && Math.sign(c) !== sign) return false;
    if (c) sign = Math.sign(c);
  }
  return true;
}

// Which glyphs of the page's text ops (textOpBoxes) its pixel layers hide
// (with `objects`, its placed objects too, as a flattened export paints
// them): Map op box -> true (all of it) or { keep } (a flag per glyph of it,
// in glyphBoxes order). Only glyphs
// whose ink box touches a layer are looked at; printed ones are taken out in
// a few passes of glyphs whose ink boxes don't overlap, one render of the
// region per pass, so each one's ink is exactly what disappears.
export async function hiddenGlyphs(page, boxes, { objects = false } = {}) {
  const out = new Map();
  const L = [...page.layers, ...(objects ? page.objects.map(paintBounds) : [])].map((l) => [l.x, l.x + l.w, l.y, l.y + l.h]);
  const hit = (g) => L.some(([a, b, c, d]) => a < g.x1 && g.x0 < b && c < g.y1 && g.y0 < d);
  // (with objects, text Save can't rewrite (clipping modes) is judged too,
  // for what a flattened export carries)
  const geom = (b) => (b.parts ? b : objects && b.allParts && !b.annot ? { ...b, parts: b.allParts, glyph: b.allGlyph, adv: 0 } : null);
  const ops = [];
  for (const b of boxes) {
    const v = geom(b);
    if (!v || v.adv == null || v.annot) continue;
    const core = glyphBoxes(v), ink = glyphBoxes(v, 'ink');
    if (!ink.some(hit)) continue;
    ops.push({ b, core, ink, hidden: [3, 7].includes(b.tr), look: ink.map(hit) });
  }
  if (!ops.length) return out;
  // the region: every glyph looked at, at up to ~16 Mpx
  const all = ops.flatMap((o) => o.ink.filter((_, j) => o.look[j]));
  // (with room around for telling a rule from a glyph: scanInk looks half a
  // glyph's height past its box)
  const m = 0.6 * Math.max(...ops.flatMap((o) => o.core.map((g) => g.y1 - g.y0)));
  const x0 = Math.max(0, Math.min(...all.map((g) => g.x0)) - m), y0 = Math.max(0, Math.min(...all.map((g) => g.y0)) - m);
  const R = { x: x0, y: y0, w: Math.min(page.width, Math.max(...all.map((g) => g.x1)) + m) - x0, h: Math.min(page.height, Math.max(...all.map((g) => g.y1)) + m) - y0 };
  if (R.w <= 0 || R.h <= 0) return out;
  const s = Math.min(Math.max(2, page.workScale), Math.sqrt(16e6 / (R.w * R.h)));
  // (on the page's pixel grid at that scale, as layers are: none is resampled)
  const gx0 = Math.floor(R.x * s) / s, gy0 = Math.floor(R.y * s) / s;
  Object.assign(R, { x: gx0, y: gy0, w: Math.ceil((R.x + R.w) * s) / s - gx0, h: Math.ceil((R.y + R.h) * s) / s - gy0 });
  const area = await editedArea(page, R, s, { objects });
  const { W, H, base } = area;
  const px = (g) => [Math.floor((g.x0 - R.x) * s), Math.ceil((g.x1 - R.x) * s), Math.floor((g.y0 - R.y) * s), Math.ceil((g.y1 - R.y) * s)];
  // printed glyphs: passes of non-overlapping ink boxes (greedy, on a grid)
  const printed = [];
  for (const o of ops) {
    o.pm = [];
    if (!o.hidden) o.core.forEach((g, j) => o.look[j] && printed.push((o.pm[j] = { o, j, r: px(o.ink[j]) })));
  }
  const passes = [];
  const CELL = 64;
  for (const g of printed) {
    const cells = [];
    for (let cy = Math.floor(g.r[2] / CELL); cy <= Math.floor((g.r[3] - 1) / CELL); cy++) for (let cx = Math.floor(g.r[0] / CELL); cx <= Math.floor((g.r[1] - 1) / CELL); cx++) cells.push(cy * 1e5 + cx);
    const clash = (P) => cells.some((c) => P.grid.get(c)?.some((h) => h.r[0] < g.r[1] && g.r[0] < h.r[1] && h.r[2] < g.r[3] && g.r[2] < h.r[3]));
    let P = passes.find((P) => !clash(P));
    if (!P) passes.push((P = { list: [], grid: new Map() }));
    P.list.push(g);
    for (const c of cells) (P.grid.get(c) || P.grid.set(c, []).get(c)).push(g);
  }
  for (const P of passes) {
    const skip = new Map();
    for (const g of P.list) (skip.get(g.o.b.op) || skip.set(g.o.b.op, new Set()).get(g.o.b.op)).add(g.o.core[g.j].el);
    const img = pixelsOf(await renderWithout(page, { scale: s, rect: R, skip }), W, H);
    for (const g of P.list) {
      const m = [], strong = [];
      for (let y = Math.max(0, g.r[2]); y < Math.min(H, g.r[3]); y++) for (let x = Math.max(0, g.r[0]); x < Math.min(W, g.r[1]); x++) {
        const p = y * W + x, d = maxDiff(base, img, p * 4);
        if (d > SAME) m.push(p), strong.push(d > VISIBLE);
      }
      g.m = m;
      g.strong = strong;
    }
  }
  // invisible glyphs: the scan's ink in their box; a pixel in several boxes
  // goes to the nearest glyph (of any text there)
  const quads = [], quadsOf = new Map();
  for (const b of boxes) if (geom(b) && [3, 7].includes(b.tr)) quadsOf.set(b, glyphBoxes(geom(b)).map((g) => {
    const r = px(g);
    const u = { r, q: g.quad.map(([x, y]) => [(x - R.x) * s, (y - R.y) * s]), c: [(r[0] + r[1]) / 2, (r[2] + r[3]) / 2] };
    if (r[1] > 0 && r[0] < W && r[3] > 0 && r[2] < H) quads.push(u);
    return u;
  }));
  // (boxes by grid cell: a pixel is checked against the boxes of its cell only)
  const qgrid = new Map();
  for (const u of quads) for (let cy = Math.floor(u.r[2] / CELL); cy <= Math.floor((u.r[3] - 1) / CELL); cy++) for (let cx = Math.floor(u.r[0] / CELL); cx <= Math.floor((u.r[1] - 1) / CELL); cx++) (qgrid.get(cy * 1e5 + cx) || qgrid.set(cy * 1e5 + cx, []).get(cy * 1e5 + cx)).push(u);
  // (any glyph's box, printed or not: never paper)
  const tgrid = new Map();
  for (const b of boxes) if (geom(b)) for (const g of glyphBoxes(geom(b))) {
    const r = px(g);
    if (r[1] <= 0 || r[0] >= W || r[3] <= 0 || r[2] >= H) continue;
    for (let cy = Math.floor(Math.max(0, r[2]) / CELL); cy <= Math.floor((Math.min(H, r[3]) - 1) / CELL); cy++) for (let cx = Math.floor(Math.max(0, r[0]) / CELL); cx <= Math.floor((Math.min(W, r[1]) - 1) / CELL); cx++) (tgrid.get(cy * 1e5 + cx) || tgrid.set(cy * 1e5 + cx, []).get(cy * 1e5 + cx)).push(r);
  }
  const isText = (x, y) => (tgrid.get(Math.floor(y / CELL) * 1e5 + Math.floor(x / CELL)) || []).some((r) => x >= r[0] && x < r[1] && y >= r[2] && y < r[3]);
  const nearestIs = (me) => (x, y) => {
    const d = Math.hypot(x + 0.5 - me.c[0], y + 0.5 - me.c[1]);
    return !(qgrid.get(Math.floor(y / CELL) * 1e5 + Math.floor(x / CELL)) || []).some((o) => o !== me && x >= o.r[0] && x < o.r[1] && y >= o.r[2] && y < o.r[3] && Math.hypot(x + 0.5 - o.c[0], y + 0.5 - o.c[1]) < d && inQuad(o.q, x + 0.5, y + 0.5));
  };
  for (const o of ops) {
    const gone = o.core.map((g, j) => {
      if (!o.look[j]) return false;
      if (o.hidden) {
        const me = quadsOf.get(o.b)[j];
        // (the paper around the word's line, once per word: patterned or plain)
        o.paper ??= (() => {
          const qs = quadsOf.get(o.b);
          const r = [Math.min(...qs.map((u) => u.r[0])), Math.max(...qs.map((u) => u.r[1])), Math.min(...qs.map((u) => u.r[2])), Math.max(...qs.map((u) => u.r[3]))];
          return paperInk(area, r, isText);
        })();
        // (the glyph's real ink: what differs from the paper expected there)
        // (patterned paper: a trusted model, or for an unpredictable pattern
        // the page's look; plain paper, or anything unclear: the plain rule)
        const ex = o.paper.expected;
        const Mx = scanInk(area, me.r, me.q, nearestIs(me), ex || null);
        // (little or no ink of its own in its box: a mark, judged by the ink it has)
        if (Mx.box || Mx.length < 12) return markGone(area, me, nearestIs(me), ex || null);
        if (inkGone(area, Mx, GONE_OCR, null, { expected: ex })) return true;
        if (ex || !(o.paper.d >= 0.03)) return false;
        return looksLikePaper(area, Mx.inBox || Mx, o.paper);
      }
      const m = o.pm[j]?.m;
      return m?.length ? inkGone(area, m, GONE_PRINTED, o.pm[j].strong) : null; // (paints nothing: a space)
    });
    // glyphs that paint nothing go when the inked glyphs on both sides do
    const v = gone.map((x, j) => {
      if (x !== null) return x;
      let l = j - 1, r = j + 1;
      while (l >= 0 && gone[l] === null) l--;
      while (r < gone.length && gone[r] === null) r++;
      return (l >= 0 || r < gone.length) && (l < 0 || !!gone[l]) && (r >= gone.length || !!gone[r]);
    });
    if (v.every(Boolean)) out.set(o.b, true);
    else if (v.some(Boolean)) out.set(o.b, { keep: v.map((x) => !x) });
  }
  return out;
}

// A small recognized mark (punctuation; a glyph whose box holds little or no
// ink once rules are taken out) by the ink it actually has: the connected
// groups of ink (rules taken out, other glyphs' pixels not counted) in its
// box `me` grown sideways and down by about 0.3 em (recognized boxes are
// approximate, and a comma hangs below its box) that touch the box itself
// or meet it through a rule taken out (not the edge of a tinted box below
// it, say). Gone when GONE_OCR of that ink is in K; with no such ink, when
// GONE_OCR of its box is.
function markGone(area, me, owned, paper) {
  const { W, K } = area;
  const [p0, p1, p2, p3] = me.q;
  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const u = [(p1[0] - p0[0]) / dist(p0, p1), (p1[1] - p0[1]) / dist(p0, p1)], v = [(p3[0] - p0[0]) / dist(p0, p3), (p3[1] - p0[1]) / dist(p0, p3)];
  const a = 0.4 * dist(p0, p3); // (the box reaches the ascent, ~0.75 em)
  const mv = (p, su, sv) => [p[0] + a * (su * u[0] + sv * v[0]), p[1] + a * (su * u[1] + sv * v[1])];
  const q = [mv(p0, -1, -1), mv(p1, 1, -1), mv(p2, 1, 0), mv(p3, -1, 0)];
  const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
  const ink = scanInk(area, [Math.floor(Math.min(...xs)), Math.ceil(Math.max(...xs)), Math.floor(Math.min(...ys)), Math.ceil(Math.max(...ys))], q, owned, paper);
  const inBox = (p) => inQuad(me.q, (p % W) + 0.5, Math.floor(p / W) + 0.5);
  let M = [];
  if (!ink.box && ink.length) {
    const left = new Set(ink), groups = [];
    for (const p of ink) {
      if (!left.delete(p)) continue;
      const g = [p];
      for (let k = 0; k < g.length; k++) {
        const x = g[k] % W;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const n = g[k] + dy * W + dx;
          if (x + dx >= 0 && x + dx < W && left.delete(n)) g.push(n);
        }
      }
      groups.push(g);
    }
    // (touching it, or meeting it through the rule taken out: a comma whose
    // head is all on the rule)
    const rule = (n) => ink.rows?.has(Math.floor(n / W)) || ink.cols?.has(n % W);
    const meets = (p) => {
      if (inBox(p)) return true;
      const x = p % W;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const n = p + dy * W + dx;
        if (x + dx >= 0 && x + dx < W && n >= 0 && n < W * area.H && rule(n) && inBox(n)) return true;
      }
      return false;
    };
    M = groups.filter((g) => g.some(meets)).flat();
  }
  if (!M.length) {
    for (let y = Math.max(0, me.r[2]); y < Math.min(area.H, me.r[3]); y++) for (let x = Math.max(0, me.r[0]); x < Math.min(W, me.r[1]); x++) if (inBox(y * W + x)) M.push(y * W + x);
  }
  let n = 0;
  for (const p of M) if (K[p]) n++;
  return M.length > 0 && n >= GONE_OCR * M.length;
}

// Page-unit boxes of the glyphs of text op `b`, through the op's text space:
// 'core', each glyph's advance from the baseline to the font's ascent (where
// OCR text lies; descender space is mostly empty), or 'ink', everything the
// glyph could paint (its FontBBox, joined with its advance, plus how far a
// stroked outline reaches past it), or 'painted', what it paints (its own width, from
// descent to ascent; null for a space), or 'own', the core box to its own width.
// Each with `em`: one em of its font, in page units.
export function glyphBoxes(b, kind = 'core') { // (exported: ocrpage.js reads the page's own words where Save sees their glyphs; integ)
  const { m, x, y, fs, th, asc, desc = -0.2, bbox, reach = 0 } = b.geo;
  const at = (u, v) => [u * m[0] + v * m[2] + m[4], u * m[1] + v * m[3] + m[5]];
  const out = [];
  let pen = 0;
  b.parts.forEach((p, k) => {
    const u0 = x + (pen / 1000) * fs * th;
    pen -= p;
    if (!b.glyph[k]) return;
    let u1 = x + (pen / 1000) * fs * th;
    // ('painted': the glyph's own width, not its advance (character and word spacing,
    // a TJ gap paint nothing), from textOpBoxes' gl, the list the bounds come from;
    // a space has no width and paints nothing)
    // ('own': the core box, to the glyph's own width)
    if (kind === 'painted' || kind === 'own') {
      const wd = b.gl?.widths?.[k], ch = (b.uni || b.allUni)?.[k];
      if (kind === 'painted' && ((b.gl?.widths && wd == null) || (ch != null && !ch.trim()) || b.gl?.chars?.[k] === ' ')) return void out.push(null);
      if (wd != null) u1 = u0 + (wd / 1000) * fs * th;
    }
    // ('full', 'painted': from the font's descent to its ascent, descenders included)
    const lo = kind === 'full' || kind === 'painted' ? y + desc * fs : y;
    let pts = [at(u0, lo), at(u1, lo), at(u0, y + asc * fs), at(u1, y + asc * fs)];
    if (kind === 'ink') {
      // the FontBBox from the glyph's origin (or, when the font has none, a generous
      // em box), joined with its advance
      const [bx0, by0, bx1, by1] = bbox || [-0.3, -0.35, (u1 - u0) / (fs * th || 1) + 0.3, 1.05];
      const ix0 = Math.min(u0 + bx0 * fs * th, u0, u1), ix1 = Math.max(u0 + bx1 * fs * th, u0, u1);
      const iy0 = Math.min(y + by0 * fs, y), iy1 = Math.max(y + by1 * fs, y + asc * fs);
      pts = [at(ix0, iy0), at(ix1, iy0), at(ix0, iy1), at(ix1, iy1)];
    }
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const r = kind === 'ink' ? reach : 0;
    out.push({ x0: Math.min(...xs) - r, x1: Math.max(...xs) + r, y0: Math.min(...ys) - r, y1: Math.max(...ys) + r, el: k, em: Math.hypot(m[2] * fs, m[3] * fs), ...(kind === 'ink' ? {} : { quad: [pts[0], pts[1], pts[3], pts[2]] }) });
  });
  return out;
}

// Words from glyphs in content order: the one word-break rule (ocrpage.js ownWords,
// the kept layer's words for pairing and Find, and Export Flattened's carried text).
// A glyph is { ch, quad: [baseline start, baseline end (its advance: character spacing
// stays inside a word), top end, top start], em, inv } or { brk: true }. A word runs on
// while the next glyph starts where the last one's advance ended on its baseline (a TJ
// gap or a move between operators): ahead by at most 0.102 em (pdf.js's own word
// break, so a reader of the saved file sees the same words), back by under 0.3 em,
// across by under 0.3 em, in the same direction and render mode (invisible or not). A
// space, a break, or anything else ends it; a combining mark joins the letter before
// it (and the next letter may follow on from the mark's own advance). Text is NFC.
// [{ text, quad, c, h, inv, first, last, glyphs }] (first, last: its glyphs; glyphs: all
// of them, combining marks included, in order).
export function glyphWords(glyphs) {
  const out = [];
  let cur = null;
  const flush = () => {
    if (cur?.text.trim()) {
      // (to its last glyph's end: a combining mark that ends it with an advance of its own too)
      const m = cur.m, z = m && Math.hypot(m.quad[1][0] - m.quad[0][0], m.quad[1][1] - m.quad[0][1]) > 0 ? m : cur.z;
      const q = [cur.a.quad[0], z.quad[1], z.quad[2], cur.a.quad[3]];
      out.push({ text: cur.text.normalize('NFC'), quad: q, c: [(q[0][0] + q[2][0]) / 2, (q[0][1] + q[2][1]) / 2], h: Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]), inv: cur.inv, first: cur.a, last: cur.z, glyphs: cur.gs });
    }
    cur = null;
  };
  const follows = (z, g) => {
    const [b0, b1, , t0] = z.quad, ux = b1[0] - b0[0], uy = b1[1] - b0[1], L = Math.hypot(ux, uy);
    const h = Math.hypot(t0[0] - b0[0], t0[1] - b0[1]) || 1, em = z.em || h / 0.72;
    // (direction: the last glyph's baseline; a zero-width one, its up vector turned)
    const [dx, dy] = L ? [ux / L, uy / L] : [-(t0[1] - b0[1]) / h, (t0[0] - b0[0]) / h];
    const gx = g.quad[0][0] - b1[0], gy = g.quad[0][1] - b1[1];
    const along = gx * dx + gy * dy, across = -gx * dy + gy * dx;
    const [g0, g1] = g.quad, gl = Math.hypot(g1[0] - g0[0], g1[1] - g0[1]);
    const same = !gl || ((g1[0] - g0[0]) * dx + (g1[1] - g0[1]) * dy) / gl > 0.98;
    return same && Math.abs(across) < 0.3 * em && along > -0.3 * em && along <= 0.102 * em;
  };
  for (const g of glyphs) {
    if (!g || g.brk || !g.ch || !g.ch.trim()) { flush(); continue; }
    if (cur && cur.inv === g.inv && /^\p{M}+$/u.test(g.ch)) { cur.text += g.ch; cur.gs.push(g); cur.m = g; continue; }
    // (after a combining mark that has an advance of its own, the word goes on from its end
    // too: a decomposed é is one letter, as pdf.js reads it)
    if (cur && (cur.inv !== g.inv || !(follows(cur.z, g) || (cur.m && follows(cur.m, g))))) flush();
    if (!cur) cur = { text: '', a: g, z: g, inv: g.inv, gs: [] };
    cur.text += g.ch;
    cur.gs.push(g);
    cur.z = g;
    cur.m = null;
  }
  flush();
  return out;
}

// Replace the text-show operators at positions `remove` (ordinal -> TJ
// advance) by plain pen advances, or keep only some of their glyphs
// ({keep, blanks}), if the stream has `expect` of them.
function showEdits(s, ops, remove, expect) {
  if (!remove?.size) return [];
  if (ops.filter((o) => SHOWS.has(o.op)).length !== expect) return null; // pdf.js read it differently
  const edits = [];
  let k = 0;
  for (const o of ops) {
    if (!SHOWS.has(o.op)) continue;
    const adv = remove.get(k++);
    if (adv === undefined) continue;
    const src = uncomment(s.slice(o.start, o.end));
    let rep = typeof adv === 'number' ? `[${num(adv)}] TJ` : keepGlyphs(src, o.op, adv);
    if (!rep) continue; // couldn't match the glyphs to the string's codes: leave it
    if (o.op === "'") rep = 'T* ' + rep;
    else if (o.op === '"') {
      const [aw, ac] = src.match(/[+\-]?(\d+\.?\d*|\.\d+)/g);
      rep = `${aw} Tw ${ac} Tc T* ${rep}`;
    }
    edits.push({ start: o.start, end: o.end, text: rep, k: k - 1, whole: typeof adv === 'number' });
  }
  return edits;
}

// `s` with each edit's span replaced by its text (spans don't overlap).
function applyEdits(s, edits) {
  let out = '', last = 0;
  for (const e of [...edits].sort((a, b) => a.start - b.start)) {
    out += s.slice(last, e.start) + e.text;
    last = e.end;
  }
  return out + s.slice(last);
}

// The operand tokens of operator `o` in `s` with their spans (comments and
// white-space skipped; strings, names, numbers and brackets as tokens).
function operandSpans(s, o) {
  const toks = [];
  const ws = (c) => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0;
  for (let i = o.start, end = o.end - o.op.length; i < end;) {
    const c = s.charCodeAt(i);
    if (ws(c)) { i++; continue; }
    if (s[i] === '%') { while (i < end && s[i] !== '\n' && s[i] !== '\r') i++; continue; }
    let j = i + 1;
    if (s[i] === '(') {
      for (let d = 0, k = i; k < end; k++) {
        if (s[k] === '\\') k++;
        else if (s[k] === '(') d++;
        else if (s[k] === ')' && --d === 0) { j = k + 1; break; }
      }
    } else if (s.startsWith('<<', i) || s.startsWith('>>', i)) j = i + 2;
    else if (s[i] === '<') j = s.indexOf('>', i) + 1 || end;
    else if ('[]{}'.includes(s[i])) j = i + 1;
    else while (j < end && !ws(s.charCodeAt(j)) && !DELIMS.includes(s[j])) j++;
    toks.push({ start: i, end: j, text: s.slice(i, j) });
    i = j;
  }
  return toks;
}
// The name a Do paints (decoded #xx escapes) and its token's span, or null.
function doName(s, o) {
  const t = operandSpans(s, o).filter((x) => x.text[0] === '/').pop();
  return t ? { start: t.start, end: t.end, name: t.text.slice(1).replace(/#([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))) } : null;
}

// A TJ for text-show operator `src` (operands and operator `op`) that paints
// only the glyphs `keep` marks; the others become their pen advance `blanks`.
// Glyphs are matched to the string's codes (1 or 2 bytes each); null when
// they don't line up.
function keepGlyphs(src, op, { keep, blanks }) {
  const els = [];
  for (let i = 0, depth = 0; i < src.length - op.length;) {
    const c = src[i];
    if (c === '(') {
      const bytes = [];
      let d = 0;
      for (i++; i < src.length; i++) {
        const ch = src[i];
        if (ch === '\\') {
          const e = src[++i];
          if (/[0-7]/.test(e)) {
            let o = e;
            while (o.length < 3 && /[0-7]/.test(src[i + 1])) o += src[++i];
            bytes.push(parseInt(o, 8) & 255);
          } else if (e === '\r' || e === '\n') {
            if (e === '\r' && src[i + 1] === '\n') i++;
          } else bytes.push({ n: 10, r: 13, t: 9, b: 8, f: 12 }[e] ?? e.charCodeAt(0));
        } else if (ch === '(') d++, bytes.push(40);
        else if (ch === ')') {
          if (d-- === 0) { i++; break; }
          bytes.push(41);
        } else bytes.push(ch.charCodeAt(0));
      }
      els.push(bytes);
    } else if (c === '<') {
      const j = src.indexOf('>', i);
      let hex = src.slice(i + 1, j).replace(/\s/g, '');
      if (hex.length % 2) hex += '0';
      els.push(hex.match(/../g)?.map((h) => parseInt(h, 16)) ?? []);
      i = j + 1;
    } else if (/[\d.+-]/.test(c)) {
      const m = /^[+\-]?(\d+\.?\d*|\.\d+)/.exec(src.slice(i));
      if (depth) els.push(+m[0]); // (outside [ ] only the spacing operands of ")
      i += m[0].length;
    } else {
      if (c === '[') depth++;
      if (c === ']') depth--;
      i++;
    }
  }
  const bytes = els.filter(Array.isArray).reduce((n, b) => n + b.length, 0);
  const len = bytes / keep.length;
  if (len !== 1 && len !== 2) return null;
  // runs of kept codes as hex strings; removed glyphs (and TJ numbers next to
  // them) merged into one adjustment, as few steps as possible to add up
  const out = [];
  let cur = '', gap = null, g = 0;
  const flush = () => {
    if (cur) out.push(`<${cur}>`), (cur = '');
    if (gap != null) out.push(num(gap)), (gap = null);
  };
  for (const el of els) {
    if (!Array.isArray(el)) {
      if (cur) flush();
      gap = (gap ?? 0) + el;
      continue;
    }
    if (el.length % len) return null;
    for (let k = 0; k < el.length; k += len, g++) {
      if (keep[g]) {
        if (gap != null) flush();
        cur += el.slice(k, k + len).map((v) => v.toString(16).padStart(2, '0')).join('');
      } else {
        if (cur) flush();
        gap = (gap ?? 0) + blanks[g];
      }
    }
  }
  flush();
  return `[${out.join(' ')}] TJ`; // the caller adds what ' and " do before showing
}

// Rewrite the copied page's content so additions start from a clean graphics
// state, and text-show operators the patches hide completely are replaced by a
// plain pen advance: what can't be seen can't be found or copied either. That
// includes text in form XObjects the page paints directly (OCR layers often
// live there); those forms get a copy private to this page.
// Returns the operator indices (as textOpBoxes numbers them) of the text-show
// operators it removed whole.
// (the count rewriteContent's warning gives: what a save will leave in a page's text)
export const LEFT_IN_TEXT = /(\d+) erased characters? (?:is|are) in content Save couldn't rewrite/;
async function rewriteContent(out, pg, page, st, superseded) {
  const ctx = out.context;
  const remove = new Map(); // form index (-1 = page) -> Map(ordinal -> advance or {keep, blanks})
  const removed = new Set(), applied = new Set();
  const opAt = new Map(); // `${form}|${ordinal}` -> op index
  const goneIn = (f) => ({
    add: (k, whole) => {
      applied.add(`${f}|${k}`);
      if (whole && opAt.has(`${f}|${k}`)) removed.add(opAt.get(`${f}|${k}`));
    },
  });
  const glyphsOf = (v, b) => (typeof v === 'number' ? b.glyph.filter(Boolean).length : v.keep.filter((x) => !x).length);
  const boxOf = new Map();
  let lost = 0; // hidden glyphs Save can't take out of the file's text
  let boxes = null;
  if (page.layers.length || superseded.size) {
    boxes = await textOpBoxes(page);
    await st.breathe?.();
    const gone = await hiddenGlyphs(page, boxes);
    await st.breathe?.();
    for (const b of boxes) {
      const hidden = superseded.has(b.op) ? true : gone.get(b);
      if (!hidden) continue;
      const v = hidden === true ? b.adv : { keep: hidden.keep, blanks: b.parts.filter((_, k) => b.glyph[k]) };
      if (b.ord < 0) { lost += glyphsOf(v, b); continue; } // (forms nested deeper than FORM_DEPTH)
      if (!remove.has(b.form)) remove.set(b.form, new Map());
      // all of it: one pen advance; some glyphs: which to keep, and each one's advance
      remove.get(b.form).set(b.ord, v);
      opAt.set(`${b.form}|${b.ord}`, b.op);
      boxOf.set(`${b.form}|${b.ord}`, b);
    }
  }
  const tell = () => {
    // what couldn't be taken out is said, never kept silently
    for (const [f, rm] of remove) for (const [k, v] of rm) if (!applied.has(`${f}|${k}`)) lost += glyphsOf(v, boxOf.get(`${f}|${k}`));
    if (lost) st?.warnings.push(`${lost} erased character${lost === 1 ? ' is' : 's are'} in content Save couldn't rewrite (deeply nested, split between streams, or unreadable); hidden on the page, but still in its text.`);
  };
  // The page's content streams, each kept as it is unless an operator in it
  // changes (then only that stream is written again, in its place): every
  // viewer goes on reading the page as it did. pdf.js reads them back to
  // back, so operators are found in that joined text; an edit is made only
  // inside the one stream that holds its whole span.
  const refs = pg.node.get(N('Contents'));
  const all = refs instanceof PDFArray ? refs.asArray() : refs ? [refs] : [];
  let streams;
  try {
    streams = all.filter((r) => ctx.lookup(r) instanceof PDFStream).map((r) => ({ ref: r, s: latin1(decodePDFRawStream(ctx.lookup(r)).decode()) }));
  } catch {
    // unsupported filter: leave the content alone, isolate it with q/Q
    pg.node.set(N('Contents'), ctx.obj([ctx.register(ctx.flateStream('q\n')), ...all, ctx.register(ctx.flateStream('\nQ\n'))]));
    tell();
    return removed;
  }
  const s = streams.map((x) => x.s).join('');
  const at = [];
  for (let i = 0, o = 0; i < streams.length; o += streams[i].s.length, i++) at.push(o);
  const streamOf = (pos) => {
    let i = 0;
    while (i + 1 < at.length && at[i + 1] <= pos) i++;
    return i;
  };
  const ops = contentOps(s);
  if (ops.unreadable != null) {
    // image data that can't be read to its end: nothing after it can be
    // placed, so nothing on the page is rewritten (said once per save)
    const w = wrapping(s), tailRef = ctx.register(ctx.stream(w.tail));
    pg.node.set(N('Contents'), ctx.obj([ctx.register(ctx.stream(w.head)), ...streams.map((x) => x.ref), tailRef]));
    unreadableTails.set(pg.node, { ref: tailRef, tails: [w.tail, w.plainTail], original: streams.map((x) => x.ref) });
    balancedPages.add(pg.node);
    st?.unreadable.add(page);
    return removed;
  }
  // forms painted by the page and by those forms, in pdf.js's painting order
  const pageRes = pg.node.Resources();
  const tree = [];
  formTree(ctx, s, ops, pageRes, 1, -1, tree);
  // (when they don't line up with what pdf.js painted, no form is rewritten,
  // and what they lose is reported)
  const formsOk = !boxes || tree.length === boxes.forms;
  const need = new Set(formsOk ? [...remove.keys()].filter((f) => f >= 0) : []);
  for (const k of [...need]) for (let p = tree[k]?.parent; p >= 0; p = tree[p].parent) need.add(p);
  // a private copy of each form that loses text (and of each form on the way
  // to it), so other uses of it, here or on other pages, stay as they are;
  // its edits count only once the copy is really painted (installed below)
  const clones = new Map(), pending = new Map(), kidsIn = new Map();
  for (const e of [...tree].reverse()) {
    if (!need.has(e.k) || e.content == null) continue;
    if (e.ops.unreadable != null) { st?.unreadable.add(page); continue; } // (its edits are reported)
    const edits = showEdits(e.content, e.ops, remove.get(e.k), boxes.shows[e.k + 1]) || [];
    pending.set(e.k, edits);
    const kids = tree.filter((c) => c.parent === e.k && clones.has(c.k));
    let res2 = null;
    const ok = new Set();
    if (kids.length) {
      const res = e.stream.dict.lookupMaybe(N('Resources'), PDFDict) || e.res;
      res2 = res.clone(ctx);
      const xo2 = res.lookupMaybe(N('XObject'), PDFDict).clone(ctx);
      res2.set(N('XObject'), xo2);
      for (const c of kids) {
        const t = doName(e.content, c.op);
        if (!t) continue;
        edits.push({ start: t.start, end: t.end, text: '/' + freshName(xo2, t.name, clones.get(c.k)) });
        ok.add(c.k);
      }
    }
    kidsIn.set(e.k, ok);
    const copy = ctx.flateStream(bytesOf(applyEdits(e.content, edits)));
    for (const [k, v] of e.stream.dict.entries()) if (!['/Filter', '/DecodeParms', '/Length'].includes(String(k))) copy.dict.set(k, v);
    if (res2) copy.dict.set(N('Resources'), res2);
    clones.set(e.k, ctx.register(copy));
  }
  // the page's own edits: its shows, and the Do of each copied form
  const pageEdits = showEdits(s, ops, remove.get(-1), boxes?.shows[0]) || [];
  const top = tree.filter((e) => e.depth === 1 && clones.has(e.k));
  if (top.length) {
    let xo = pageRes.lookupMaybe(N('XObject'), PDFDict);
    if (!xo) pageRes.set(N('XObject'), (xo = ctx.obj({})));
    for (const e of top) {
      const t = doName(s, e.op);
      if (t) pageEdits.push({ start: t.start, end: t.end, text: '/' + freshName(xo, t.name, clones.get(e.k)), form: e.k, op: e.op });
    }
  }
  const per = streams.map(() => []);
  const done = [];
  for (const ed of pageEdits) {
    // (an operator split between streams, operands included: not rewritten, reported)
    const i = streamOf(ed.op ? ed.op.start : ed.start);
    if (streamOf(ed.end - 1) !== i || (ed.op && streamOf(ed.op.end - 1) !== i)) continue;
    per[i].push({ ...ed, start: ed.start - at[i], end: ed.end - at[i] });
    done.push(ed);
  }
  const { head, tail } = wrapping(s);
  pg.node.set(N('Contents'), ctx.obj([
    ctx.register(ctx.flateStream(head)),
    ...streams.map((x, i) => (per[i].length ? ctx.register(ctx.flateStream(bytesOf(applyEdits(x.s, per[i])))) : x.ref)),
    ctx.register(ctx.flateStream(tail)),
  ]));
  balancedPages.add(pg.node);
  // what is now really gone: the page's applied edits, and those of each copy
  // that is painted (its Do renamed in its parent, all the way up)
  const mark = (f, ed) => {
    applied.add(`${f}|${ed.k}`);
    if (ed.whole && opAt.has(`${f}|${ed.k}`)) removed.add(opAt.get(`${f}|${ed.k}`));
  };
  const installed = new Set();
  for (const ed of done) {
    if (ed.form != null) installed.add(ed.form);
    else if (ed.k != null) mark(-1, ed);
  }
  for (const e of tree) {
    if (e.depth > 1 && installed.has(e.parent) && kidsIn.get(e.parent)?.has(e.k)) installed.add(e.k);
    if (installed.has(e.k)) for (const ed of pending.get(e.k) || []) if (ed.k != null) mark(e.k, ed);
  }
  tell();
  return removed;
}

// The form XObjects content `s` paints (with Do, operators `ops`), and those
// they paint, down to FORM_DEPTH, depth first, as pdf.js paints and numbers
// them: { k, parent, depth, name, op (the Do), res (where the name lives),
// stream, content, ops } (content and ops null if unreadable).
function formTree(ctx, s, ops, res, depth, parent, out) {
  const xo = res?.lookupMaybe(N('XObject'), PDFDict);
  for (const o of ops) {
    if (o.op !== 'Do') continue;
    const name = doName(s, o)?.name;
    const stream = name && ctx.lookup(xo?.get(N(name)));
    if (!(stream instanceof PDFStream) || stream.dict.get(N('Subtype')) !== N('Form')) continue;
    const e = { k: out.length, parent, depth, name, op: o, res, stream, content: null, ops: null };
    out.push(e);
    try {
      e.content = latin1(decodePDFRawStream(stream).decode());
      e.ops = contentOps(e.content);
    } catch {}
    if (depth < FORM_DEPTH && e.ops) formTree(ctx, e.content, e.ops, stream.dict.lookupMaybe(N('Resources'), PDFDict) || res, depth + 1, e.k, out);
  }
}

// A new name in XObject dictionary `xo` for `ref` (based on `base`).
function freshName(xo, base, ref) {
  const safe = base.replace(/[^A-Za-z0-9_.-]/g, '_');
  let i = 1;
  while (xo.get(N(`${safe}_ls${i}`))) i++;
  xo.set(N(`${safe}_ls${i}`), ref);
  return `${safe}_ls${i}`;
}




// A patch from a text edit adds nothing but bytes when nothing at all is under
// it once its glyphs are removed from the content: no annotation or form field
// over it, no optional content in the document (a layer that is off now can
// be turned on), and the page there renders as blank paper the patch's color
// (earlier layers drawn in between, as the patch has them). Only then: true.
async function redundantPatch(page, l, removed, pg, toPdf, src) {
  if (!l.srcLines || !removed.size || page.source.type !== 'pdf') return false;
  if (src.pdf.catalog.get(N('OCProperties'))) return false;
  const pts = [[l.x, l.y], [l.x + l.w, l.y], [l.x, l.y + l.h], [l.x + l.w, l.y + l.h]].map(([x, y]) => toPdf(x, y));
  const box = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
  for (const ref of pg.node.Annots()?.asArray() || []) {
    const r = numbers(pg.doc.context.lookup(ref)?.lookup?.(N('Rect')));
    if (r?.length >= 4 && overlaps(box, [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])])) return false;
  }
  const s = l.canvas.width / l.w;
  const c = await renderWithout(page, { scale: s, rect: { x: l.x, y: l.y, w: l.w, h: l.h }, skip: removed });
  if (c.width !== l.canvas.width || c.height !== l.canvas.height) return false;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.save();
  g.translate(-l.x * s, -l.y * s);
  drawLayers(g, page, s, page.layers.slice(0, page.layers.indexOf(l)));
  g.restore();
  const a = g.getImageData(0, 0, c.width, c.height).data;
  const b = l.canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 8 || Math.abs(a[i] - a[i & 3]) > 8) return false;
  return true;
}

function addContent(out, pg, ops) {
  if (ops) pg.node.addContentStream(out.context.register(out.context.flateStream(ops)));
}

// ---------- page export hooks ----------
// Functions that add to every output page once the whole document is final
// (the OCR text layer, page numbers). After the pages, the fonts and the
// catalog are written, each hook is awaited once per output page, in page
// order, as fn({ out, pg, page, doc, fontCache, toPdf, sourceTextKept }):
//   out       the pdf-lib PDFDocument being written (a hook may also change
//             its catalog or Info dictionary)
//   pg        the output PDFPage; its rotation is already set, coordinates are
//             its default user space, and its content leaves a clean graphics
//             state (content added after it starts from the defaults)
//   page, doc the model Page it was made from, and the Doc
//   fontCache one Map for this whole export, for fonts or other objects a hook
//             embeds once (key them with the hook's own prefix)
//   toPdf     (x, y) in page units (as page.width/height and objects use,
//             y down, before the user's rotation) -> [x, y] in pg's default
//             user space
//   sourceTextKept  true when the source page's own text operators are in pg's
//             content (a copied PDF page); false for flattened pages, the
//             raster fallback of an encrypted source, and image/blank pages
//   sourceRefs  the refs of pg's own content streams (copied, or rewritten for
//             the edits) before Save added anything, null for other pages; a hook
//             that checks or strips the source's text looks at these only (integ)
//   sourceText  for a flattened page (and the raster fallback): the words of
//             the page's own text Save wrote into its invisible layer, those
//             still showing in its picture, [{ text, quad }] with quad the
//             four corners [x, y] in pg's PDF space (baseline start, baseline
//             end, then the top corners); null for other pages
// pg has its own /Contents array and /Resources dictionary (not shared with
// another page, even a second copy of the same source page), so adding to them
// touches only this page. Returns a function that unregisters the hook.
const pageHooks = [];
export function registerPageExportHook(fn) {
  pageHooks.push(fn);
  return () => pageHooks.splice(pageHooks.indexOf(fn) >>> 0, 1);
}

// Pages whose content is known to leave the graphics state as it found it.
const balancedPages = new WeakSet();

// Make pg's content end in the graphics state it started with (wrapping):
// `before`, the streams it had before hooks added theirs, between a head and
// a tail stream, then the added ones. The source streams are kept as they
// are (only read, to count); nothing read is kept.
const contentRefs = (pg) => {
  const refs = pg.node.get(N('Contents'));
  return refs instanceof PDFArray ? refs.asArray() : refs ? [refs] : [];
};
function balanceContent(out, pg, before = contentRefs(pg)) {
  if (balancedPages.has(pg.node)) return;
  const ctx = out.context;
  const added = contentRefs(pg).filter((r) => !before.includes(r));
  let w = { head: 'q\n', tail: '\nQ\n' }, list = before;
  try {
    list = before.filter((r) => ctx.lookup(r) instanceof PDFStream);
    const bytes = list.map((r) => ctx.lookup(r).contents);
    const hit = bytes[0] && wrappings.get(bytes[0]);
    if (hit && hit.bytes.length === bytes.length && hit.bytes.every((b, i) => b === bytes[i])) w = hit.w;
    else {
      w = wrapping(list.map((r) => contentText(ctx.lookup(r))).join(''));
      if (bytes[0]) wrappings.set(bytes[0], { bytes, w });
    }
  } catch {} // unreadable: the q ... Q wrap alone
  // (a few bytes each: not compressed, which would cost a deflate state per page)
  const tailRef = ctx.register(ctx.stream(w.tail));
  pg.node.set(N('Contents'), ctx.obj([ctx.register(ctx.stream(w.head)), ...list, tailRef, ...added]));
  if (w.unreadable) unreadableTails.set(pg.node, { ref: tailRef, tails: [w.tail, w.plainTail], original: before });
  balancedPages.add(pg.node);
}
// Pages whose content has image data that can't be read: the tail stream
// that closes it, the tails to try (with and without the end for a viewer
// still reading image data), and the page's own streams.
const unreadableTails = new WeakMap();
// Such a page must look in pdf.js as the app shows it (outside `ignore`'s
// tiles): the first tail with which it does is kept (true); with neither,
// false.
async function settleUnreadable(out, pg, page, ignore = null) {
  const u = unreadableTails.get(pg.node);
  if (!u) return true;
  for (const text of u.tails) {
    out.context.assign(u.ref, out.context.stream(text));
    if (await looksAsShown(out, pg, page, ignore)) return true;
  }
  return false;
}
// pg alone (its page copied into a one-page file) as pdf.js renders it at
// 1 px per unit, optionally with only content streams `only`
const TILE = 32;
async function pdfjsPicture(out, pg, only = null) {
  const mini = await PDFDocument.create();
  const [cp] = await mini.copyPages(out, [out.getPages().indexOf(pg)]);
  if (only) {
    const c = mini.context;
    const bytes = (st) => (!(st instanceof PDFStream) ? new Uint8Array() : st instanceof PDFRawStream ? decodePDFRawStream(st).decode() : st.getUnencodedContents());
    cp.node.set(N('Contents'), c.obj(only.map((r) => c.register(c.stream(bytes(out.context.lookup(r)))))));
  }
  mini.addPage(cp);
  const pdf = await openPdf(await mini.save());
  try {
    return await renderRegion(await pdf.getPage(1), { scale: 1 });
  } finally {
    // (its worker goes with it)
    await (pdf.loadingTask?.destroy?.() ?? pdf.destroy?.());
  }
}
// The tiles (TILE px squares at 1 px per unit) where content streams `refs`
// of pg paint, drawn alone: a hook's own output, left out of the comparison
async function inkTiles(out, pg, refs) {
  const c = await pdfjsPicture(out, pg, refs);
  const d = pixelsOf(c, c.width, c.height), tw = Math.ceil(c.width / TILE);
  const t = new Uint8Array(tw * Math.ceil(c.height / TILE));
  for (let p = 0; p < c.width * c.height; p++) if (d[p * 4] < 250 || d[p * 4 + 1] < 250 || d[p * 4 + 2] < 250) t[Math.floor(p / c.width / TILE) * tw + Math.floor((p % c.width) / TILE)] = 1;
  return t;
}
// pg, as pdf.js renders it alone, against the app's own picture of page,
// tile by tile (a tile with more than 1% of its pixels clearly off fails),
// leaving out the tiles marked in `ignore` (a rotated or scaled page isn't
// compared: false)
async function looksAsShown(out, pg, page, ignore = null) {
  if (page.userRotation || page.ptPerUnit !== 1) return false;
  const a = await pdfjsPicture(out, pg);
  const b = await renderComposite(page, 1);
  if (a.width !== b.width || a.height !== b.height) return false;
  const A = pixelsOf(a, a.width, a.height), B = pixelsOf(b, b.width, b.height);
  const W = a.width, H = a.height, tw = Math.ceil(W / TILE);
  const off = new Uint32Array(tw * Math.ceil(H / TILE));
  for (let p = 0; p < W * H; p++) if (maxDiff(A, B, p * 4) > 64) off[Math.floor(p / W / TILE) * tw + Math.floor((p % W) / TILE)]++;
  return off.every((n, k) => ignore?.[k] || n <= 0.01 * TILE * TILE);
}
// (a page's wrapping is worked out once per set of source streams, kept by
// the first one's bytes, which saves share: a second save decodes nothing)
const wrappings = new WeakMap();
// A content stream's text, a Flate one inflated into one reused buffer (so
// reading hundreds of pages doesn't leave the allocator holding their
// buffers), others through pdf-lib.
let inflated = new Uint8Array(1 << 20);
function contentText(st) {
  const f = st.dict.get(N('Filter')), b = st.contents;
  const flate = f === N('FlateDecode') || (f instanceof PDFArray && f.size() === 1 && f.get(0) === N('FlateDecode'));
  if (flate && !st.dict.get(N('DecodeParms')) && b?.length > 2 && (b[0] & 15) === 8) {
    for (;;) {
      const r = inflateRaw(b.subarray(2), inflated);
      if (r.length < inflated.length) return latin1(r);
      inflated = new Uint8Array(inflated.length * 4); // (it may not have fit)
    }
  }
  return latin1(decodePDFRawStream(st).decode());
}

// A copied page's /Contents array and /Resources (and the resource
// subdictionaries anything adds names to) become its own: a source shares them
// between pages, and two copies of one page share everything.
const RES_SUBDICTS = ['Font', 'XObject', 'ExtGState', 'Properties', 'ColorSpace', 'Pattern', 'Shading'];
function unshare(out, pg) {
  const ctx = out.context, node = pg.node;
  const c = ctx.lookup(node.get(N('Contents')));
  if (c instanceof PDFArray) node.set(N('Contents'), ctx.obj(c.asArray()));
  const res = node.lookupMaybe(N('Resources'), PDFDict);
  if (!res) return;
  const own = res.clone(ctx);
  for (const k of RES_SUBDICTS) {
    const sub = res.lookupMaybe(N(k), PDFDict);
    if (sub) own.set(N(k), sub.clone(ctx));
  }
  node.set(N('Resources'), own);
}

const overlaps = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

// Content that paints annotation `a` the way a viewer shows it on screen:
// its appearance stream mapped from /BBox + /Matrix onto /Rect, inside the
// annotation's own optional content (/OC: a layer or membership dictionary)
// and, unless it prints, a screen-only layer. '' for hidden annotations,
// null when there is no appearance to paint.
function bakeAnnot(out, pg, a, st, src) {
  const ctx = out.context;
  const flags = a.lookup(N('F'))?.asNumber?.() ?? 0;
  if (flags & (2 | 32)) return ''; // Hidden, NoView
  const r = numbers(a.lookup(N('Rect')));
  let apRef = a.lookupMaybe(N('AP'), PDFDict)?.get(N('N'));
  const states = ctx.lookup(apRef);
  if (states instanceof PDFDict) {
    const v = a.lookup(N('V')) ?? a.lookupMaybe(N('Parent'), PDFDict)?.lookup(N('V'));
    apRef = states.get(a.lookup(N('AS')) || (v instanceof PDFName && states.get(v) ? v : N('Off')));
  }
  const ap = ctx.lookup(apRef);
  if (!(ap instanceof PDFStream) || !r || r.length < 4) return null;
  const rect = [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];
  const d = ap.dict;
  d.set(N('Type'), N('XObject'));
  d.set(N('Subtype'), N('Form'));
  if (!d.get(N('Resources')) && src.dr()) d.set(N('Resources'), src.dr());
  const bb = numbers(d.lookup(N('BBox'))) || [0, 0, 0, 0];
  const m = numbers(d.lookup(N('Matrix'))) || [1, 0, 0, 1, 0, 0];
  const pts = [[bb[0], bb[1]], [bb[2], bb[1]], [bb[0], bb[3]], [bb[2], bb[3]]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const tx = Math.min(...xs), ty = Math.min(...ys), tw = Math.max(...xs) - tx, th = Math.max(...ys) - ty;
  if (!(tw > 0 && th > 0)) return '';
  const sx = (rect[2] - rect[0]) / tw, sy = (rect[3] - rect[1]) / th;
  const name = String(pg.node.newXObject('LsAnnot', apRef)); // '/LsAnnot-…'
  let draw = `q ${num(sx)} 0 0 ${num(sy)} ${num(rect[0] - tx * sx)} ${num(rect[1] - ty * sy)} cm ${name} Do Q\n`;
  if (!(flags & 4)) draw = `/OC ${ocName(out, pg, screenOnly(out, st))} BDC ${draw}EMC\n`; // not printable
  const oc = a.get(N('OC'));
  if (oc) draw = `/OC ${ocName(out, pg, oc)} BDC ${draw}EMC\n`;
  return draw;
}

// Annotations a viewer would paint over an edit get painted into the page
// instead, under the overlays (as the app shows them), and are removed. So
// are all widgets of a radio group one of whose buttons is under an edit.
async function flattenAnnots(out, pg, hits, st, src) {
  const annots = pg.node.Annots();
  if (!annots || (!hits.length && !st.bakeFields.size)) return;
  const ctx = out.context;
  const keep = [];
  const drop = new Set();
  let ops = '';
  for (const ref of annots.asArray()) {
    const a = ctx.lookup(ref);
    const r = a instanceof PDFDict && numbers(a.lookup(N('Rect')));
    const sub = a instanceof PDFDict && a.lookup(N('Subtype'))?.asString();
    if (!r || r.length < 4 || sub === '/Popup' || drop.has(ref)) { keep.push(ref); continue; }
    const rect = [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];
    if (!hits.some((h) => overlaps(h, rect)) && !st.bakeFields.has(String(a.get(N('Parent'))))) { keep.push(ref); continue; }
    // a link that paints nothing (no appearance, or one without a mark in it) has nothing to bake
    if (sub === '/Link' && !annotPaints(ctx, a)) { keep.push(ref); continue; }
    let draw = bakeAnnot(out, pg, a, st, src);
    if (draw == null && sub === '/Widget') {
      const w = await widgetAppearance(out, a, ref, st, src);
      if (w) draw = bakeAnnot(out, pg, w, st, src);
    }
    if (draw == null) { keep.push(ref); continue; } // no appearance to bake: stays interactive
    ops += draw;
    drop.add(ref);
    const popup = a.get(N('Popup'));
    if (popup) drop.add(popup);
    if (sub === '/Widget') st.removed.add(ref);
  }
  if (!drop.size) return;
  pg.node.set(N('Annots'), ctx.obj(keep.filter((r) => !drop.has(r))));
  addContent(out, pg, ops);
}

// Does annotation `a`'s normal appearance (any of its states) paint anything:
// fill, stroke, shading, image, form or text? Unreadable content counts as
// painting.
const MARKS = new Set(['f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'S', 's', 'sh', 'Do', 'BI', 'EI', 'Tj', 'TJ', "'", '"']);
function annotPaints(ctx, a) {
  const n = ctx.lookup(a.lookupMaybe(N('AP'), PDFDict)?.get(N('N')));
  const forms = n instanceof PDFStream ? [n] : n instanceof PDFDict ? [...n.entries()].map(([, v]) => ctx.lookup(v)).filter((v) => v instanceof PDFStream) : [];
  return forms.some((f) => {
    try {
      return contentOps(latin1(decodePDFRawStream(f).decode())).some((o) => MARKS.has(o.op));
    } catch {
      return true;
    }
  });
}

// Optional content group that is on for viewing and off for printing.
function screenOnly(out, st) {
  return (st.screenOnly ||= out.context.register(out.context.obj({
    Type: 'OCG', Name: PDFString.of('Screen-only annotations'),
    Usage: { Print: { PrintState: 'OFF' }, View: { ViewState: 'ON' } },
  })));
}

// Name of optional content `ref` in the page's /Properties, added if needed.
function ocName(out, pg, ref) {
  const res = pg.node.Resources();
  let props = res.lookupMaybe(N('Properties'), PDFDict);
  if (!props) res.set(N('Properties'), (props = out.context.obj({})));
  for (const [k, v] of props.entries()) if (v === ref) return String(k);
  let i = 1;
  while (props.get(N('LsOC' + i))) i++;
  props.set(N('LsOC' + i), ref);
  return '/LsOC' + i;
}

// Invisible (Tr 3) text over each text object saved as a picture, in the
// glyphless font (glyphless.js: any Unicode text), so Find, copy and
// pdftotext see what the page shows: textLayer gathers an object's words
// into `words` (for one page, every object's), textLayerOps writes them.
// `keep` (showingChars): only these characters, each stretch where the page
// shows it.
// Each word (each stretch of kept characters of it) goes on its own, from
// where the layout puts its first character to where its last one ends
// (without the letter spacing after it), whatever the glyphless font's own
// advances; a right-to-left run is written whole. Words in PDF space: { text,
// s, e (baseline start and end), ux, vy (one unit along the baseline and
// up), size (units), first (of its line), left (the word before it in its
// line), ws (only whitespace between them, in whichever runs) }.
function textLayer(page, o, toPdf, keep = null, words = []) {
  if (o.kind !== 'text') return words;
  const lay = layoutText(o);
  const a = ((o.rot || 0) * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  const U = (x, y) => toPdf(cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos);
  // (a line under three degrees off level: level words in steps, each at its own middle, as the
  // recognized words are written, ocrlayer.js: readers and the saved scan's lines go by baselines)
  const steps = a && Math.abs(sin) < Math.sin(Math.PI / 60) && cos > 0;
  lay.lines.forEach((ln, li) => {
    let between = '', left = null; // (the text since the last word, and that word)
    const unit = []; // (the line's words: placed as one)
    const word = (text, x0, x1, size, ids) => {
      const y = ln.baseline, m = (x0 + x1) / 2;
      const [mx, my] = [cx + (m - cx) * cos - (y - cy) * sin, cy + (m - cx) * sin + (y - cy) * cos];
      const at = steps ? (u, v) => toPdf(mx + u - m, my + v - y) : U;
      const [ox, oy] = at(x0, y), [ax, ay] = at(x0 + 1, y), [bx, by] = at(x0, y - 1);
      words.push((left = { text, ids, s: [ox, oy], e: at(x1, y), ux: [ax - ox, ay - oy], vy: [bx - ox, by - oy], size, first: !left, left, unit, ws: !!left && /^\s+$/.test(between) }));
      unit.push(left);
      between = '';
    };
    ln.runs.forEach((r, ri) => {
      if (!r.text) return;
      if (!r.text.trim()) return void (between += r.text);
      const k = keep?.get(`${li}|${ri}`);
      const X = ln.x + r.x, sp = r.style.spacing || 0, by = shiftsOf(o, li, ri, r.text.length); // (by: a scan's word, where it is drawn)
      const ids = (i, j) => Array.from({ length: j - i }, (_, c) => typedCharId(o, li, ri, i + c)); // (for Find, the glyphs log)
      if (/[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/.test(r.text)) {
        if (!k || k.every(Boolean)) word(r.text, X, X + r.w - sp, r.style.size, ids(0, r.text.length));
        else between += 'x'; // (not carried: no space across it)
        return;
      }
      const at = (i) => (i <= 0 ? 0 : i >= r.text.length ? r.w : runWidth({ ...r, text: r.text.slice(0, i) }));
      for (let i = 0; i < r.text.length;) {
        if (/\s/.test(r.text[i]) || (k && !k[i])) {
          between += r.text[i++];
          continue;
        }
        let j = i;
        while (j < r.text.length && !/\s/.test(r.text[j]) && (!k || k[j])) j++;
        word(r.text.slice(i, j), X + at(i) + (by?.[i] ?? 0), X + at(j) - sp + (by?.[j - 1] ?? 0), r.style.size, ids(i, j));
        i = j;
      }
    });
  });
  return words;
}
// Writes `words` (textLayer's, any order) and, on a flattened page, the
// page's own words `own` (in the page's order, written as they are: { text,
// s, e, ux, vy } with unit ux, vy, and size in points, src: true), as one
// text in reading order: each typed line (an object's line) whole, by its
// start among the page's own words (below). A space
// glyph goes over the gap between two words of a line: within an object's
// line where only whitespace stands between them; between objects, or a
// typed word and the page's own, whenever the next goes on along the same
// baseline (by any gap, or overlapping it by less than the two words can
// give back, below: two objects are two words); between the page's own
// words when the next starts after the last ends. An extractor sees a real
// space, however wide the gap. Poppler ignores spaces and breaks words by
// their gap alone (over 0.2 of the larger size: a 22 pt word, then a 14 pt
// space, is one word to it): a narrower gap is widened to WORD_GAP of the
// larger size, by pulling back the two facing ends, each by at most a fifth
// of a typed word (half each, or what one can't give the other does; the
// page's own words don't move); a gap they can't widen enough is left as it
// is.
// (log: the glyphs written, in order, for Find: { t, ids, word } per word, { t: ' ' } per space)
function textLayerOps(words, font, fontName, own = [], log = null) {
  const len = (v) => Math.hypot(v[0], v[1]) || 1;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
  for (const w of [...own, ...words]) {
    w.dir = [w.ux[0] / len(w.ux), w.ux[1] / len(w.ux)];
    w.pt = w.size * len(w.vy);
    w.len = Math.hypot(w.e[0] - w.s[0], w.e[1] - w.s[1]);
    w.cap = w.src ? 0 : 0.2 * w.len;
    w.b = -w.s[0] * w.dir[1] + w.s[1] * w.dir[0]; // (its baseline, across its direction)
    w.a = dot(w.s, w.dir); // (where it starts along it)
  }
  const sameLine = (A, B) => dot(A.dir, B.dir) > 0.999 && Math.abs(A.b - B.b) < 0.1 * Math.max(A.pt, B.pt);
  // each typed line (an object's line, whatever its sizes) whole, placed by
  // its start among the page's own words, which keep their order: on a
  // baseline of theirs (within 0.1 of the smaller size, measured at the
  // line's own place) beside the nearest of them by facing edges: before
  // the one starting after its end when that gap is the smaller, else after
  // the one ending before its start (or before their first on it); off
  // their baselines after the last
  // word of their nearest line above, or before all; none that way up: last.
  // Lines at one place go by baseline, then start.
  const rel = (p, w) => -(w.s[0] - p.s[0]) * p.dir[1] + (w.s[1] - p.s[1]) * p.dir[0];
  const units = [...new Set(words.map((w) => w.unit || [w]))];
  const slots = new Map(); // (place: before own[k]) -> lines
  for (const U of units) {
    const w0 = U[0], z = Math.min(...U.map((w) => w.pt)), up = own.filter((p) => dot(p.dir, w0.dir) > 0.999);
    const on = up.filter((p) => Math.abs(rel(p, w0)) < 0.1 * Math.min(z, p.pt));
    let k = own.length;
    if (on.length) {
      const end = dot(U.at(-1).e, w0.dir);
      const L = on.filter((p) => dot(p.e, w0.dir) <= w0.a + 1e-6).reduce((m, q) => (!m || dot(q.e, w0.dir) > dot(m.e, w0.dir) ? q : m), null);
      const R = on.filter((p) => p.a >= end - 1e-6).reduce((m, q) => (!m || q.a < m.a ? q : m), null);
      k = R && (!L || R.a - end < w0.a - dot(L.e, w0.dir)) ? own.indexOf(R) : L ? own.indexOf(L) + 1 : own.indexOf(on[0]);
    } else if (up.length) {
      const near = up.filter((p) => rel(p, w0) < 0).reduce((m, p) => (!m || rel(p, w0) > rel(m, w0) ? p : m), null);
      k = near ? Math.max(...own.map((q, i) => (sameLine(q, near) ? i : -1))) + 1 : 0;
    }
    (slots.get(k) || slots.set(k, []).get(k)).push(U);
  }
  const seq = [];
  for (let k = 0; k <= own.length; k++) {
    for (const U of (slots.get(k) || []).sort((P, Q) => (sameLine(P[0], Q[0]) ? P[0].a - Q[0].a : Q[0].b - P[0].b))) seq.push(...U);
    if (k < own.length) seq.push(own[k]);
  }
  // the word before each spaced one
  for (let i = 0; i < seq.length; i++) {
    const A = seq[i - 1], B = seq[i];
    B.prev = null;
    if (!A || !sameLine(A, B)) continue;
    const gap = dot([B.s[0] - A.e[0], B.s[1] - A.e[1]], B.dir);
    // (within one object's line: its whitespace decides; the page's own
    // words: the next must start after the last ends)
    const spaced = !B.src && !B.first && A === B.left ? B.ws : A.src && B.src ? gap > 0 : B.a > A.a && gap > -(A.cap + B.cap);
    if (spaced) B.prev = A;
  }
  // gaps too narrow for Poppler widened, from the words' own extents
  for (const w of seq) {
    const A = w.prev;
    if (!A) continue;
    const need = WORD_GAP * Math.max(A.pt, w.pt) - dot([w.s[0] - A.e[0], w.s[1] - A.e[1]], w.dir);
    if (need <= 0) continue;
    if (A.cap + w.cap < need) continue; // ponytail: left as is; such a pair stays one word to Poppler
    const db = Math.min(w.cap, Math.max(need / 2, need - A.cap)), da = need - db;
    A.e = [A.e[0] - A.dir[0] * da, A.e[1] - A.dir[1] * da];
    w.s = [w.s[0] + w.dir[0] * db, w.s[1] + w.dir[1] * db];
  }
  // (every glyph of the glyphless font is 1 em wide: Tz fits the run)
  const put = (text, w, from, to) => {
    const { hex, n } = font.encode(text);
    if (!n || !w.size) return '';
    const units = Math.max(0.01, Math.hypot(to[0] - from[0], to[1] - from[1]) / len(w.ux));
    const tm = [w.ux[0] * w.size, w.ux[1] * w.size, w.vy[0] * w.size, w.vy[1] * w.size, from[0], from[1]].map(num).join(' ');
    return `BT 3 Tr ${fontName} 1 Tf ${num((100 * units) / (n * w.size))} Tz ${tm} Tm ${hex} Tj ET\n`;
  };
  let ops = '';
  for (const w of seq) {
    if (w.prev) {
      const sp = put(' ', w, w.prev.e, w.s);
      if (sp) (ops += sp), log?.push({ t: ' ' });
    }
    // (glyphs in the order the page shows them: right-to-left runs reversed)
    const text = w.src ? w.text : visualOrder(w.text.replace(/[\t\n\f\r]/g, ' '));
    if (text.trim()) {
      const put1 = put(text, w, w.s, w.e);
      ops += put1;
      if (put1) log?.push({ t: text, ids: text === w.text ? w.ids : null, word: true });
    }
  }
  return ops;
}
const WORD_GAP = 0.25;

// Embedded ICC profile of a PNG (iCCP) or JPEG (APP2 ICC_PROFILE), or null.
async function iccProfile(b, mime) {
  try {
    if (mime === 'image/png') {
      for (let i = 8; i + 8 <= b.length;) {
        const len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
        const type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
        if (type === 'iCCP') {
          const data = b.subarray(i + 8, i + 8 + len);
          const z = data.subarray(data.indexOf(0) + 2);
          return new Uint8Array(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
        }
        if (type === 'IDAT' || type === 'IEND') return null;
        i += 12 + len;
      }
    } else if (mime === 'image/jpeg') {
      const parts = [];
      for (let i = 2; i + 4 < b.length && b[i] === 0xff;) {
        const marker = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
        if (marker === 0xe2 && String.fromCharCode(...b.subarray(i + 4, i + 15)) === 'ICC_PROFILE') parts[b[i + 16]] = b.subarray(i + 18, i + 2 + len);
        if (marker === 0xda) break;
        i += 2 + len;
      }
      const got = parts.filter(Boolean);
      if (got.length) {
        const out = new Uint8Array(got.reduce((n, p) => n + p.length, 0));
        let o = 0;
        for (const p of got) { out.set(p, o); o += p.length; }
        return out;
      }
    }
  } catch {}
  return null;
}

// Color channels an ICC profile describes (0 if unusable).
const iccChannels = (icc) => (icc?.length >= 20 && { 'RGB ': 3, GRAY: 1, CMYK: 4 }[String.fromCharCode(...icc.subarray(16, 20))]) || 0;

// Components of a JPEG frame (SOFn header).
function jpegComponents(b) {
  for (let i = 2; i + 9 < b.length && b[i] === 0xff;) {
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return b[i + 9];
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  return 0;
}

// Tag an embedded image with its source ICC profile, so viewers convert its
// colors the way the app (Chromium) did when it decoded the file.
async function tagProfile(out, img, icc) {
  await img.embed();
  const prof = out.context.register(out.context.flateStream(icc, { N: iccChannels(icc) }));
  out.context.lookup(img.ref).dict.set(N('ColorSpace'), out.context.obj([N('ICCBased'), prof]));
}

// Memory while saving: pdf-lib copies every stream when it parses a file and
// again when it copies a page, so a big file would be held three times over.
// Here a source's streams are views into the file's bytes (which the document
// keeps anyway; nothing writes stream bytes in place) and copies share them.
const copyClone = PDFRawStream.prototype.clone;
let sharing = 0; // exports running (they may overlap across tabs)
function shareStreams(on) {
  sharing += on ? 1 : -1;
  PDFRawStream.prototype.clone = sharing ? function (ctx) { return PDFRawStream.of(this.dict.clone(ctx), this.contents); } : copyClone;
}

// One pdf-lib document + object copier per source PDF. A single copier keeps
// shared objects (fonts, layers, form fields) shared, and every source page is
// mapped to its output page up front so /P, /Dest and the like point at the
// right page (or null for pages left out) instead of dragging in copies.
async function sourceFor(st, doc, key) {
  if (!st.srcs.has(key)) {
    const s = doc.sources.find((x) => x.key === key);
    const bytes = await sourceBytes(s);
    let pdf = await loadShared(bytes).catch(() => null);
    let plain = bytes; // (unlocked, for pdf.js to fill)
    // a protected source the user unlocked: built from decrypt.js's unlocked copy, like any
    // other source (its vector content, text, links and fields kept); the file is saved
    // without its password. Failing that, its pages are flattened as before. (Only for an
    // encrypted source: nothing else changes.)
    if (pdf?.isEncrypted) {
      const name = s.path?.split('/').pop() || 'the protected file';
      const open = await decryptPdf(bytes, s.pdf?._lsPassword ?? '').then((b) => loadShared((plain = b))).catch(() => null);
      pdf = open && !open.isEncrypted ? open : null;
      st.warnings.push(pdf ? `Saved without the file's password (${name}).` : `${name} is password protected and couldn't be unlocked for saving: its pages were saved as pictures.`);
    }
    const edits = Object.assign(Object.create(null), ...doc.pages.filter(p => p.source.key === key && p.formEdits).map(p => p.formEdits));
    // filled fields: written into the source by pdf.js (a flattened export, or a source that can't
    // be read, has its pages painted, the values with them)
    if (pdf && !st.flatten && Object.keys(edits).length) {
      const native = await openPdf(plain);
      try {
        // the form's fields, and the widgets of the edited pages its field list may leave out
        const { widgets, group } = indexFields(await native.getFieldObjects()), ids = new Set(widgets.map((w) => w.id));
        for (const i of new Set(doc.pages.filter((p) => p.source.key === key && p.formEdits).map((p) => p.index))) {
          for (const a of await (await native.getPage(i + 1)).getAnnotations()) if (a.subtype === 'Widget' && !ids.has(a.id)) widgets.push(a);
        }
        formStorage(widgets, edits, native.annotationStorage, group);
        pdf = await loadShared(await native.saveDocument());
      } finally {
        await native.loadingTask.destroy();
      }
    }
    let src = null;
    if (pdf) {
      const copier = PDFObjectCopier.for(pdf.context, st.out.context);
      const pages = pdf.getPages();
      for (const p of pages) copier.traversedObjects.set(p.ref, PDFNull);
      const af = pdf.catalog.lookupMaybe(N('AcroForm'), PDFDict);
      let dr;
      src = { key, pdf, copier, pages, out: new Map(), copied: new Set(), af, dr: () => (dr ??= af?.get(N('DR')) ? copier.copy(af.get(N('DR'))) : null) };
    }
    st.srcs.set(key, src);
  }
  return st.srcs.get(key);
}

// Radio groups with a button under an edit are baked whole, on every page:
// a group that lost some of its buttons would keep states (/Opt, /V) that no
// longer exist. Collects their output field refs in st.bakeFields.
async function radioGroupsToBake(st, doc) {
  for (const page of doc.pages) {
    if (page.source.type !== 'pdf' || (!page.layers.length && !page.objects.length)) continue;
    const s = st.srcs.get(page.source.key);
    if (!s) continue;
    const vp = baseViewport(page.pdfPage);
    const hits = [...page.layers, ...page.objects.map(paintBounds)].map((r) => {
      const pts = [[r.x, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h], [r.x + r.w, r.y]].map(([x, y]) => vp.convertToPdfPoint(x, y));
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    });
    const sctx = s.pdf.context;
    for (const r of items(s.pages[page.index].node.Annots())) {
      const a = sctx.lookup(r);
      if (!(a instanceof PDFDict) || a.lookup(N('Subtype')) !== N('Widget') || a.get(N('T'))) continue;
      const f = a.lookupMaybe(N('Parent'), PDFDict);
      const radio = f?.lookup(N('FT')) === N('Btn') && (f.lookup(N('Ff'))?.asNumber?.() ?? 0) & (1 << 15);
      const q = numbers(a.lookup(N('Rect')));
      if (!radio || !q) continue;
      const rect = [Math.min(q[0], q[2]), Math.min(q[1], q[3]), Math.max(q[0], q[2]), Math.max(q[1], q[3])];
      if (hits.some((h) => overlaps(h, rect))) st.bakeFields.add(String(s.copier.copy(a.get(N('Parent')))));
    }
  }
}

// An appearance for widget `a` (ref `ref`) that has none, drawn the way a
// viewer would from /V and /DA. Only this widget changes, never one that has
// an appearance. Buttons keep their state names: /AS, or a check box's /V.
// When the name can't be known (an unselected radio button) the appearance
// goes on a copy that is only used for painting. Returns the widget dict to
// paint, or null.
const FIELD_KINDS = [[PDFAcroPushButton, PDFButton], [PDFAcroCheckBox, PDFCheckBox], [PDFAcroComboBox, PDFDropdown], [PDFAcroListBox, PDFOptionList], [PDFAcroText, PDFTextField], [PDFAcroRadioButton, PDFRadioGroup]];
async function widgetAppearance(out, a, ref, st, src) {
  try {
    const ctx = out.context;
    const fref = !a.get(N('T')) && a.get(N('Parent')) ? a.get(N('Parent')) : ref;
    const acro = createPDFAcroField(ctx.lookup(fref), fref);
    const Kind = FIELD_KINDS.find(([A]) => acro instanceof A)?.[1];
    if (!Kind) return null;
    const field = Kind.of(acro, fref, out);
    let target = a;
    if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) {
      const off = N('Off'), as = a.get(N('AS')), v = ctx.lookup(fref).lookup(N('V'));
      let on = as instanceof PDFName && as !== off ? as : field instanceof PDFCheckBox && v instanceof PDFName && v !== off ? v : null;
      if (!on) {
        target = a.clone(ctx);
        on = N(v === N('Yes') ? 'On' : 'Yes');
      }
      field.updateWidgetAppearance(PDFWidgetAnnotation.fromDict(target), on);
    } else {
      // pdf-lib rewrites /DA to the font it draws with; viewers redraw every
      // widget of the field from /DA, so put the original back afterwards
      const fd = ctx.lookup(fref);
      const da = [[a, a.get(N('DA'))], [fd, fd.get(N('DA'))]];
      const name = /\/([^\s/]+)\s+[\d.]+\s+Tf/.exec((a.lookup(N('DA')) ?? fd.lookup(N('DA')) ?? src.af?.lookup(N('DA')))?.decodeText?.() ?? '')?.[1];
      const base = src.dr()?.lookupMaybe?.(N('Font'), PDFDict)?.lookupMaybe?.(N(name || '-'), PDFDict)?.get(N('BaseFont'))?.decodeText?.() ?? name;
      const std = Object.values(StandardFonts).includes(base) ? base : StandardFonts.Helvetica;
      st.fonts ||= {};
      st.fonts[std] ||= await out.embedFont(std);
      field.updateWidgetAppearance(PDFWidgetAnnotation.fromDict(target), st.fonts[std]);
      for (const [d, v] of da) v ? d.set(N('DA'), v) : d.delete(N('DA'));
    }
    return target;
  } catch {
    return null;
  }
}

// Last resort for a widget on a repeated page that can't be painted: the copy
// becomes a second widget of the same field, so it stays visible and in sync.
// A merged field/widget is split into a field with two widget kids first.
const FIELD_KEYS = ['FT', 'T', 'TU', 'TM', 'Ff', 'V', 'DV', 'DA', 'Q', 'DS', 'RV', 'Opt', 'TI', 'I', 'MaxLen', 'Lock', 'SV', 'Parent'];
function addWidgetCopy(out, st, wref, pageRef) {
  const ctx = out.context;
  const w = ctx.lookup(wref);
  if (w.get(N('T'))) {
    const f = ctx.obj({});
    for (const k of FIELD_KEYS) if (w.get(N(k))) f.set(N(k), w.get(N(k)));
    const aa = w.lookupMaybe(N('AA'), PDFDict);
    if (aa) {
      // field triggers (keystroke, format, validate, calculate) go with the field
      const fa = ctx.obj({}), wa = ctx.obj({});
      for (const [k, v] of aa.entries()) (['/K', '/F', '/V', '/C'].includes(String(k)) ? fa : wa).set(k, v);
      f.set(N('AA'), fa);
      w.set(N('AA'), wa);
    }
    for (const k of FIELD_KEYS) if (k !== 'DA') w.delete(N(k));
    const fref = ctx.register(f);
    f.set(N('Kids'), ctx.obj([wref]));
    w.set(N('Parent'), fref);
    const up = f.lookup(N('Parent'));
    if (up instanceof PDFDict) up.set(N('Kids'), ctx.obj(items(up.lookup(N('Kids'))).map((r) => (r === wref ? fref : r))));
    st.split.set(String(wref), fref);
  }
  const c = w.clone(ctx);
  c.delete(N('Popup'));
  c.set(N('P'), pageRef);
  const cref = ctx.register(c);
  w.lookup(N('Parent')).lookup(N('Kids')).push(cref);
  return cref;
}

// A second appearance of the same source page gets its own annotation
// objects (an annotation belongs to one page). Form widgets stay interactive
// on the first copy only; later copies get their appearance painted in
// (generated first if the widget has none, as with /NeedAppearances); one
// that still can't be painted becomes a second widget of its field.
// Returns that content, to add once the page content is final.
async function separateAnnots(out, pg, st, src) {
  const annots = pg.node.Annots();
  if (!annots) return '';
  const own = [];
  let ops = '';
  for (const r of annots.asArray()) {
    const a = out.context.lookup(r);
    if (!(a instanceof PDFDict)) continue;
    const sub = a.lookup(N('Subtype'))?.asString();
    if (sub === '/Popup') continue;
    if (sub === '/Widget') {
      let draw = bakeAnnot(out, pg, a, st, src);
      if (draw == null) {
        const w = await widgetAppearance(out, a, r, st, src);
        if (w) draw = bakeAnnot(out, pg, w, st, src);
      }
      if (draw == null) own.push(addWidgetCopy(out, st, r, pg.ref));
      else ops += draw;
      continue;
    }
    const c = a.clone(out.context);
    c.delete(N('Popup'));
    c.set(N('P'), pg.ref);
    own.push(out.context.register(c));
  }
  pg.node.set(N('Annots'), out.context.obj(own));
  return ops;
}

// Catalog entries: layers, forms and document-level settings of the sources.
async function finishCatalog(st, doc, flatten) {
  const { out } = st;
  const ctx = out.context;
  const cat = out.catalog;
  const used = [...st.srcs.values()].filter((s) => s?.copied.size);
  // document settings come from the first source PDF
  const firstKey = doc.pages.find((p) => p.source.type === 'pdf')?.source.key;
  const main = firstKey && (await sourceFor(st, doc, firstKey));
  if (main) {
    const mc = main.pdf.catalog;
    for (const k of ['Lang', 'ViewerPreferences', 'OutputIntents']) if (mc.get(N(k))) cat.set(N(k), main.copier.copy(mc.get(N(k))));
    const meta = mc.lookup(N('Metadata'));
    // an XMP PDF/A claim wouldn't hold for the edited file
    if (meta instanceof PDFStream && !/pdfaid:part/.test(latin1(decodePDFRawStream(meta).decode()))) cat.set(N('Metadata'), main.copier.copy(mc.get(N('Metadata'))));
    const same = doc.pages.length === main.pages.length && doc.pages.every((p, i) => p.source.key === main.key && p.index === i);
    if (same && mc.get(N('PageLabels'))) cat.set(N('PageLabels'), main.copier.copy(mc.get(N('PageLabels'))));
    // document info (title, author, creator, dates, custom keys); /Producer and /ModDate describe this save
    const info = main.pdf.context.lookup(main.pdf.context.trailerInfo.Info);
    if (info instanceof PDFDict) {
      const oi = out.getInfoDict();
      for (const [k, v] of info.entries()) if (!['/Producer', '/ModDate'].includes(String(k))) oi.set(k, main.copier.copy(v));
    }
    // /MarkInfo is left out: it promises a structure tree the output doesn't carry
    if (!flatten) {
      // bookmarks, open and document actions (page refs already point at output
      // pages; ones whose page was left out are cleared below); name trees
      // of all sources are merged further down
      for (const k of ['Outlines', 'OpenAction', 'AA']) if (mc.get(N(k))) cat.set(N(k), main.copier.copy(mc.get(N(k))));
    }
  }

  // optional content: union of every source's groups, each keeping its default state
  const ocgs = [], off = [], order = [], as = [], rb = [], locked = [];
  for (const s of used) {
    const oc = s.pdf.catalog.lookupMaybe(N('OCProperties'), PDFDict);
    if (!oc) continue;
    const c = s.copier.copy(oc);
    const mine = items(c.lookup(N('OCGs')));
    const D = c.lookupMaybe(N('D'), PDFDict);
    ocgs.push(...mine);
    if (!D) continue;
    if (D.lookup(N('BaseState'))?.asString() === '/OFF') {
      const on = new Set(items(D.lookup(N('ON'))).map(String));
      off.push(...mine.filter((g) => !on.has(String(g))));
    } else off.push(...items(D.lookup(N('OFF'))));
    order.push(...items(D.lookup(N('Order'))));
    as.push(...items(D.lookup(N('AS'))));
    rb.push(...items(D.lookup(N('RBGroups'))));
    locked.push(...items(D.lookup(N('Locked'))));
  }
  if (st.screenOnly) {
    ocgs.push(st.screenOnly);
    as.push(ctx.obj({ Event: 'Print', OCGs: [st.screenOnly], Category: ['Print'] }));
  }
  if (ocgs.length) {
    const D = ctx.obj({ Name: PDFString.of('Default') });
    for (const [k, v] of [['OFF', off], ['Order', order], ['AS', as], ['RBGroups', rb], ['Locked', locked]]) if (v.length) D.set(N(k), ctx.obj(v));
    cat.set(N('OCProperties'), ctx.obj({ OCGs: ocgs, D }));
  }

  // document JavaScript shares one namespace in a viewer: a global name a
  // later source declares again, in any script it brings (see scriptsOf),
  // or that an earlier source reads without declaring it, gets a suffix in
  // that source's scripts (one reading a name an earlier source declares
  // keeps its names, with a warning) (only
  // where it resolves to the global, see scripts.js), one no script of any
  // source uses yet. A source whose scripts can't be renamed safely (one that
  // doesn't parse or leaves the plain subset scripts.js handles, a property or
  // string with a clashing name, or declaring a name the viewer itself
  // provides anywhere) keeps its global names as they are, with a warning
  // rather than a guess; field names in its scripts still follow its renamed
  // fields (renameInScripts below).
  const sources = [main, ...used.filter((s) => s !== main)].filter(Boolean);
  const reserved = new Set();
  for (const s of sources) for (const js of scriptsOf(s, s === main)) for (const id of jsIdentifiers(js)) reserved.add(id);
  // names earlier sources declare, and read without declaring them
  const declared = new Set(), freeRead = new Set();
  const conflicts = [];
  const scripts = new Map(sources.map((s) => {
    const texts = scriptsOf(s, s === main);
    return [s, { texts, all: texts.map(jsAnalyze) }];
  }));
  // any source's document-level script that can start calculations, or any
  // form with NeedAppearances (formatting may run as it opens), can run a
  // field's script before any other source's var is set: no var is renamed
  const unsettled = [...scripts.values()].some(({ texts, all }) => all.some((x, i) => texts.kinds[i] !== 'event' && x?.triggers)) || sources.some((s) => !!s.af?.lookup(N('NeedAppearances'))?.asBoolean?.());
  for (const s of sources) {
    // the globals it declares, in any script it brings (a field's calculation
    // or an open action shares the document's namespace too), and the ones it
    // reads that none of its scripts declare
    const { texts, all } = scripts.get(s);
    const mine = new Set(all.flatMap((x) => [...(x?.declared ?? [])]));
    const free = new Set(all.flatMap((x) => [...(x?.globalReads ?? [])]).filter((f) => !mine.has(f)));
    s.fnRenamed = new Map();
    s.scriptWhy = '';
    s.warned = false;
    // a name it declares that an earlier source declares or reads (that one
    // would start seeing it) gets a new name; a name it reads without
    // declaring that an earlier source declares can't be helped (renaming
    // the read could hide a global the viewer provides): no renames, and Save
    // warns
    const shadowed = [...free].filter((f) => declared.has(f));
    const renaming = [...mine].filter((f) => declared.has(f) || freeRead.has(f));
    const clash = [...renaming, ...shadowed];
    // a declaration renamed must give the name its value before anything
    // reads it, as the viewer's own (a host property a var would keep) can't
    // follow, whatever order the viewer runs scripts in: see unsafeDecl in
    // scripts.js; a var only in a document script, which no other document
    // script or document/page action mentions (and with nothing unsettled,
    // above); fields' scripts may read it, they run once document scripts
    // are loaded
    const docLevel = (i) => texts.kinds[i] !== 'event';
    const mentions = (x, f) => !!x && (x.globalReads.has(f) || x.declared.has(f));
    const risky = renaming.filter((f) => all.some((x) => x?.unsafeDecl.has(f)) || all.some((x, i) => x?.varDecl.has(f) && (texts.kinds[i] !== 'named' || unsettled || all.some((y, k) => k !== i && docLevel(k) && mentions(y, f)))));
    // a later source's scripts are checked whether its names clash or not:
    // its fields may be renamed too (forms below), and what a script can
    // observe of a renamed name is the same either way; the first source's
    // too when another brings a form (its scripts then act on a combined form)
    if (s !== main || used.some((x) => x !== s && x.af)) {
      s.scriptWhy = all.some((x) => !x) ? 'a script that does not parse'
        : all.find((x) => x.unsafe)?.unsafe
        || (all.some((x) => [...x.declared].some((f) => VIEWER_NAMES.has(f))) ? 'it redefines a name the viewer provides'
        : jsDocUnsafe(all, clash) || '');
      if (shadowed.length && !s.scriptWhy) s.scriptWhy = 'it reads a name another document declares';
      if (risky.length && !s.scriptWhy) s.scriptWhy = `${risky.join(', ')} may keep a value the viewer gives it until set`;
      if (clash.length && s.scriptWhy) {
        s.warned = true;
        conflicts.push(`${clash.join(', ')} (${s.scriptWhy})`);
        for (const f of mine) declared.add(f);
        for (const f of free) freeRead.add(f);
        continue;
      }
    }
    for (const f of mine) {
      let name = f;
      for (let n = 2; declared.has(name) || freeRead.has(name) || (name !== f && reserved.has(name)); n++) name = `${f}_${n}`;
      if (name !== f) s.fnRenamed.set(f, name), reserved.add(name);
      declared.add(name);
    }
    for (const f of free) freeRead.add(f);
  }
  if (conflicts.length) {
    const msg = `Combined form scripts may conflict: ${conflicts.join('; ')}`;
    console.warn(msg);
    st.warnings.push(msg);
  }

  // forms: fields with a widget on an output page, minus flattened widgets
  let form = null;
  const names = new Set();
  const co = [];
  let hadCO = false;
  // several sources, a form among them: resetForm() with no list would reset
  // every source's fields, so each gets its own list (see renameInScripts)
  const combined = used.length > 1 && used.some((s) => s.af);
  const warnScripts = (s, issues) => {
    if (!issues.length || s.formWarned) return;
    s.formWarned = true;
    const msg = `Combined form scripts may not follow the combined form: ${[...new Set(issues)].join('; ')}`;
    console.warn(msg);
    st.warnings.push(msg);
  };
  for (const s of used) {
    s.formWarned = false;
    s.fields = [];
    if (!s.af) continue;
    const onPages = new Set();
    for (const i of s.copied) for (const r of items(s.pages[i].node.Annots())) onPages.add(String(r));
    const seen = new Map();
    const live = (r) => {
      if (!seen.has(String(r))) {
        seen.set(String(r), false);
        const kids = s.pdf.context.lookup(r)?.lookup?.(N('Kids'));
        seen.set(String(r), kids instanceof PDFArray ? kids.asArray().map(live).some(Boolean) : onPages.has(String(r)));
      }
      return seen.get(String(r));
    };
    // (a merged field/widget split for a repeated page is now its new parent)
    const copy = (r) => { const c = s.copier.copy(r); return st.split.get(String(c)) ?? c; };
    const fields = items(s.af.lookup(N('Fields'))).filter(live).map(copy);
    // calculation order, in source order
    if (s.af.get(N('CO'))) hadCO = true;
    co.push(...items(s.af.lookup(N('CO'))).filter(live).map(copy));
    // a field name taken by an earlier source gets a suffix, so both fields
    // keep their own values; that source's scripts are told the new names
    const renamed = new Map(), own = new Set();
    for (const r of fields) {
      const f = ctx.lookup(r);
      const t = f?.lookup?.(N('T'))?.decodeText?.();
      if (t == null) continue;
      own.add(t);
      let name = t;
      for (let n = 2; names.has(name); n++) name = `${t}_${n}`;
      if (name !== t) f.set(N('T'), PDFHexString.fromText(name)), renamed.set(t, name);
      names.add(name);
    }
    s.renamed = renamed;
    s.own = own;
    s.fields = fields;
    if (!form) {
      const af = s.af.clone();
      for (const k of ['Fields', 'CO', 'XFA']) af.delete(N(k)); // an XFA form would replace the edited pages in Acrobat
      form = s.copier.copy(af);
      form.set(N('Fields'), ctx.obj(fields));
    } else {
      for (const f of fields) form.lookup(N('Fields')).push(f);
      if (s.af.lookup(N('NeedAppearances'))?.asBoolean?.()) form.set(N('NeedAppearances'), s.af.get(N('NeedAppearances')));
      const fonts = s.dr()?.lookupMaybe?.(N('Font'), PDFDict);
      let dr = form.lookupMaybe(N('DR'), PDFDict);
      if (fonts && !dr) form.set(N('DR'), (dr = ctx.obj({})));
      if (fonts) {
        let mf = dr.lookupMaybe(N('Font'), PDFDict);
        if (!mf) dr.set(N('Font'), (mf = ctx.obj({})));
        for (const [k, v] of fonts.entries()) if (!mf.get(k)) mf.set(k, v);
      }
    }
  }
  const kept = new Set();
  if (form) {
    // widgets must sit on an output page: flattened ones and ones on pages left out go
    const onOut = new Set(out.getPages().flatMap((p) => items(p.node.Annots()).map(String)));
    const prune = (r) => {
      const f = ctx.lookup(r);
      const kids = f?.lookup?.(N('Kids'));
      let keep;
      if (kids instanceof PDFArray) {
        const left = kids.asArray().filter(prune);
        f.set(N('Kids'), ctx.obj(left));
        keep = left.length > 0;
      } else keep = f?.lookup?.(N('Subtype')) === N('Widget') ? onOut.has(String(r)) : !st.removed.has(r);
      if (keep) kept.add(String(r));
      return keep;
    };
    const fields = form.lookup(N('Fields')).asArray().filter(prune);
    form.set(N('Fields'), ctx.obj(fields));
    const order = co.filter((r) => kept.has(String(r)));
    if (hadCO) form.set(N('CO'), ctx.obj(order));
    cat.set(N('AcroForm'), ctx.register(form));
  }

  // every source's scripts, wherever they are (fields and widgets, page
  // actions, annotations and links, the first source's open and document
  // actions and bookmarks; named scripts below; see eachJsAction): renamed fields and globals followed, and
  // resetForm() kept to the source's own fields (those left after pruning);
  // Save says what can't follow
  const pagesOf = new Map();
  for (const p of out.getPages()) {
    const s = st.pageSrc.get(String(p.ref));
    if (s) pagesOf.set(s, [...(pagesOf.get(s) || []), p.node]);
  }
  for (const s of used) {
    s.seen = new Set();
    s.resetAll = combined ? s.fields.filter((r) => kept.has(String(r))).map((r) => ctx.lookup(r).lookup(N('T')).decodeText()) : null;
    const refs = [...s.fields, ...(pagesOf.get(s) || [])];
    if (s === main) refs.push(cat);
    if (s.renamed?.size || s.fnRenamed?.size || combined) warnScripts(s, renameInScripts(ctx, refs, s.renamed || new Map(), s.own || new Set(), s.fnRenamed, s.resetAll, s.seen));
    // scripts outside the subset (one that builds a field name at run time,
    // reads event.targetName, resets through eval, ...)
    const msg = !s.scriptWhy || s.warned ? null
      : s.renamed?.size ? `Combined form fields were renamed (${[...s.renamed.keys()].join(', ')}), but a script may not follow: ${s.scriptWhy}`
      : combined && used.some((x) => x !== s && x.af) ? `Combined form scripts may affect the other combined forms: ${s.scriptWhy}`
      : null;
    if (msg) console.warn(msg), st.warnings.push(msg), (s.warned = true);
  }

  // name trees of every source in one (destinations, document JavaScript,
  // attachments, appearances, templates...), and the old /Dests dictionaries
  // likewise: later sources' keys made unique (and that source's links and
  // actions follow renamed destinations), their scripts told about renamed
  // fields and names; entries pointing at a page that was left out are
  // dropped. Associated files (/AF) are joined.
  if (!flatten && main) {
    const trees = new Map();
    const dict = new Map();
    const af = [];
    for (const s of sources) {
      af.push(...items(s.pdf.catalog.lookup(N('AF'))).map((r) => s.copier.copy(r)));
      s.destRenamed = { str: new Map(), name: new Map() };
      // every key takes its (possibly renamed) place first, dead or not, so a
      // link to a dead key never lands on another document's live one
      const add = (list, k, v, renames) => {
        let key = k;
        for (let n = 2; list.has(key); n++) key = `${k} (${n})`;
        if (key !== k && renames) renames.set(k, key);
        list.set(key, deadDest(ctx, v) ? null : v);
      };
      for (const [k, v] of s.pdf.catalog.lookupMaybe(N('Dests'), PDFDict)?.entries() ?? []) add(dict, k.decodeText(), s.copier.copy(v), s.destRenamed.name);
      const names = s.pdf.catalog.lookupMaybe(N('Names'), PDFDict);
      if (!names) continue;
      for (const [tk, tree] of names.entries()) {
        const kind = String(tk).slice(1);
        if (!trees.has(kind)) trees.set(kind, new Map());
        for (const [k, v] of nameTree(s.pdf.context, tree)) {
          const val = s.copier.copy(v);
          if (kind === 'JavaScript' && (s.renamed?.size || s.fnRenamed?.size || s.resetAll)) warnScripts(s, renameInScripts(ctx, [val], s.renamed || new Map(), s.own || new Set(), s.fnRenamed, s.resetAll, s.seen));
          add(trees.get(kind), k, val, kind === 'Dests' ? s.destRenamed.str : null);
        }
      }
    }
    const live = (list) => [...list].filter(([, v]) => v);
    const names = ctx.obj({});
    for (const [kind, list] of trees) {
      if (!live(list).length) continue;
      const sorted = live(list).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      names.set(N(kind), ctx.obj({ Names: sorted.flatMap(([k, r]) => [PDFHexString.fromText(k), r]) }));
    }
    if (names.entries().length) cat.set(N('Names'), names);
    if (live(dict).length) cat.set(N('Dests'), ctx.obj(Object.fromEntries(live(dict))));
    if (af.length) cat.set(N('AF'), ctx.obj(af));
    // a later source's links and actions follow its renamed destinations
    for (const p of out.getPages()) {
      const s = st.pageSrc.get(String(p.ref));
      if (s?.destRenamed?.str.size || s?.destRenamed?.name.size) for (const r of items(p.node.Annots())) retarget(ctx, r, s.destRenamed);
    }
  }

  // nothing may point at a page that was left out, or at a named destination
  // that is gone: such open actions, destinations and bookmark targets are
  // dropped, links to them removed
  const named = {
    str: new Map(nameTree(ctx, cat.lookupMaybe(N('Names'), PDFDict)?.get(N('Dests')))),
    name: new Map((cat.lookupMaybe(N('Dests'), PDFDict)?.entries() ?? []).map(([k, v]) => [k.decodeText(), v])),
  };
  const dead = (d) => deadDest(ctx, d, named);
  if (dead(cat.get(N('OpenAction')))) cat.delete(N('OpenAction'));
  const seen = new Set();
  const outline = (ref) => {
    const o = ctx.lookup(ref);
    if (!(o instanceof PDFDict) || seen.has(o)) return;
    seen.add(o);
    for (const k of ['Dest', 'A']) if (o.get(N(k)) && dead(o.get(N(k)))) o.delete(N(k));
    outline(o.get(N('First')));
    outline(o.get(N('Next')));
  };
  outline(cat.lookupMaybe(N('Outlines'), PDFDict)?.get(N('First')));
  for (const p of out.getPages()) {
    const annots = p.node.Annots();
    if (!annots) continue;
    const keep = annots.asArray().filter((r) => {
      const a = ctx.lookup(r);
      return !(a instanceof PDFDict && a.lookup(N('Subtype')) === N('Link') && ['Dest', 'A'].some((k) => a.get(N(k)) && dead(a.get(N(k)))));
    });
    if (keep.length !== annots.size()) p.node.set(N('Annots'), ctx.obj(keep));
  }
}

// Point /Dest and GoTo /D of annotation `ref` (its actions, triggers and
// their /Next chains) at renamed destinations ({str, name}: old -> new).
function retarget(ctx, ref, renamed) {
  const seen = new Set();
  const fix = (holder, key) => {
    const v = ctx.lookup(holder.get(N(key)));
    if (v instanceof PDFName && renamed.name.has(v.decodeText())) holder.set(N(key), N(renamed.name.get(v.decodeText())));
    else if ((v instanceof PDFString || v instanceof PDFHexString) && renamed.str.has(v.decodeText())) holder.set(N(key), PDFHexString.fromText(renamed.str.get(v.decodeText())));
  };
  const action = (r) => {
    const a = ctx.lookup(r);
    if (!(a instanceof PDFDict) || seen.has(a)) return;
    seen.add(a);
    if (a.get(N('S')) === N('GoTo')) fix(a, 'D');
    const next = ctx.lookup(a.get(N('Next')));
    if (next instanceof PDFArray) next.asArray().forEach(action);
    else if (next) action(next);
  };
  const a = ctx.lookup(ref);
  if (!(a instanceof PDFDict)) return;
  fix(a, 'Dest');
  if (a.get(N('A'))) action(a.get(N('A')));
  for (const [, v] of a.lookupMaybe(N('AA'), PDFDict)?.entries() ?? []) action(v);
}

// Globals an Acrobat-style viewer provides (and `arguments`, `eval`): a
// document that declares one of these can't have it renamed.
const VIEWER_NAMES = new Set(['arguments', 'eval', 'event', 'app', 'console', 'global', 'util', 'color', 'display', 'font', 'identity', 'security', 'search', 'spell', 'style', 'this', 'undefined', 'NaN', 'Infinity']);

// Script text of every JavaScript action of a source: document scripts,
// field and widget actions, other annotation actions.
// Every JavaScript action under `roots`, each once, to `visit` (one traversal
// for reserving names, checking scripts and rewriting them, on a source or on
// its copy in the output): fields and their kids, pages' /AA and annotations,
// annotations' /A and /AA, a catalog's /OpenAction, /AA and outline items
// (their /A, children and siblings), named scripts, and every action's /Next.
function eachJsAction(ctx, roots, visit, seen = new Set()) {
  const action = (r) => {
    const a = ctx.lookup(r);
    if (!(a instanceof PDFDict) || seen.has(a)) return;
    seen.add(a);
    if (a.get(N('S')) === N('JavaScript')) visit(a);
    const next = ctx.lookup(a.get(N('Next')));
    if (next instanceof PDFArray) next.asArray().forEach(action);
    else if (next) action(next);
  };
  const holder = (r) => {
    const f = ctx.lookup(r);
    if (!(f instanceof PDFDict) || seen.has(f)) return;
    if (f.get(N('S'))) return action(r);
    seen.add(f);
    for (const [, v] of f.lookupMaybe(N('AA'), PDFDict)?.entries() ?? []) action(v);
    for (const k of ['A', 'OpenAction']) if (f.lookup(N(k)) instanceof PDFDict) action(f.get(N(k)));
    for (const k of ['Kids', 'Annots']) items(f.lookup(N(k))).forEach(holder);
    for (const k of ['Outlines', 'First']) if (f.get(N(k))) holder(f.get(N(k)));
    if (f.get(N('Title')) && f.get(N('Next'))) holder(f.get(N('Next'))); // an outline item's sibling
  };
  roots.forEach(holder);
}

// The scripts a source brings into the output: its named scripts, fields,
// copied pages and (the first source's) catalog.
// The scripts a source brings into the output: its named scripts, fields,
// copied pages and (the first source's) catalog. `kinds`, for each: 'named'
// (a document script), 'open' (the open action, document actions), 'page'
// (a page's open/close actions) or 'event' (fields, widgets, links,
// bookmarks: they run on events, once document scripts are loaded).
function scriptsOf(s, withCatalog = false) {
  const ctx = s.pdf.context, out = [], seen = new Set();
  out.kinds = [];
  const add = (kind, roots) => eachJsAction(ctx, roots, (a) => out.push(jsText(ctx, a)) && out.kinds.push(kind), seen);
  const cat = s.pdf.catalog, pages = [...s.copied].map((i) => s.pages[i].node);
  add('named', nameTree(ctx, cat.lookupMaybe(N('Names'), PDFDict)?.get(N('JavaScript'))).map(([, v]) => v));
  if (withCatalog) add('open', [...(cat.lookup(N('OpenAction')) instanceof PDFDict ? [cat.get(N('OpenAction'))] : []), ...(cat.lookupMaybe(N('AA'), PDFDict)?.entries() ?? []).map(([, v]) => v)]);
  add('page', pages.flatMap((p) => (p.lookupMaybe(N('AA'), PDFDict)?.entries() ?? []).map(([, v]) => v)));
  add('event', [...items(s.af?.lookup(N('Fields'))), ...pages.flatMap((p) => items(p.lookup(N('Annots')))), ...(withCatalog && cat.get(N('Outlines')) ? [cat.get(N('Outlines'))] : [])]);
  return out;
}

// Is `d` a destination (array, a dictionary / GoTo action with /D, or a name
// looked up in `named` {str, name}) whose page was left out of the output, or
// that page itself, or a name that no longer exists?
function deadDest(ctx, d, named) {
  d = ctx.lookup(d);
  if (d === PDFNull) return true;
  if (d instanceof PDFArray) return d.size() > 0 && ctx.lookup(d.get(0)) === PDFNull;
  // only local destinations: GoToR / GoToE / Launch / URI targets aren't ours to judge
  if (d instanceof PDFDict && d.get(N('S')) && d.get(N('S')) !== N('GoTo')) return false;
  if (d instanceof PDFDict && d.get(N('D'))) return deadDest(ctx, d.get(N('D')), named);
  if (named && (d instanceof PDFString || d instanceof PDFHexString || d instanceof PDFName)) {
    const v = (d instanceof PDFName ? named.name : named.str).get(d.decodeText());
    return v === undefined || deadDest(ctx, v);
  }
  return false;
}

// Script of a JavaScript action (string or stream), '' otherwise.
function jsText(ctx, ref) {
  const js = ctx.lookup(ctx.lookup(ref)?.get?.(N('JS')));
  try {
    return js instanceof PDFStream ? latin1(decodePDFRawStream(js).decode()) : js?.decodeText?.() ?? '';
  } catch {
    return '';
  }
}

// [key, value] pairs of a name tree.
function nameTree(ctx, node, out = [], seen = new Set()) {
  node = ctx.lookup(node);
  if (!(node instanceof PDFDict) || seen.has(node)) return out;
  seen.add(node);
  const kv = items(node.lookup(N('Names')));
  for (let i = 0; i + 1 < kv.length; i += 2) out.push([ctx.lookup(kv[i])?.decodeText?.() ?? '', kv[i + 1]]);
  for (const k of items(node.lookup(N('Kids')))) nameTree(ctx, k, out, seen);
  return out;
}

// After fields of a later source were renamed (`renamed`: old -> new name),
// rewrite that source's JavaScript (field actions and document scripts) on
// its syntax tree (scripts.js): string arguments of getField(...) and the
// field lists of AFSimple_Calculate(...) whose every comma-separated part is
// a field of the source (`own`, by original name, or a dotted path below one)
// get the new names, and top-level names in `fns` (old -> new) are renamed as
// identifier references.
// Rewrite the scripts of fields / actions `refs` of a source for its renamed
// fields (`renamed`, its own field names `own`) and globals (`fns`). In a
// combined form `resetAll` lists the source's own fields (renamed) for its
// resetForm() with no list; `seen`, shared by a source's calls, keeps an
// action from being rewritten twice. Returns what scripts may not follow.
function renameInScripts(ctx, refs, renamed, own, fns = new Map(), resetAll = null, seen = new Set()) {
  const issues = [];
  const swap = (body, kind) => {
    if (kind === 'all') {
      if (!resetAll) return null;
      if (!resetAll.length) return issues.push('resetForm() with no list would reset the other forms'), null;
      return '[' + resetAll.map((n) => JSON.stringify(n)).join(', ') + ']';
    }
    if (kind === 'one') {
      // one name, commas and all (a.b: a renamed parent)
      const top = body.split('.')[0];
      return own.has(top) && renamed.has(top) ? renamed.get(top) + body.slice(top.length) : null;
    }
    // a comma-separated list can't name a renamed field whose name has a comma
    if (renamed.size && [...own].some((n) => n.includes(','))) return issues.push('AFSimple_Calculate with a field list string and a field whose name has a comma'), null;
    const parts = body.split(',');
    const tops = parts.map((p) => p.trim().split('.')[0]);
    if (!tops.every((t) => own.has(t)) || !tops.some((t) => renamed.has(t))) return null;
    return parts.map((p) => {
      const t = p.trim(), top = t.split('.')[0];
      return renamed.has(top) ? p.replace(t, renamed.get(top) + t.slice(top.length)) : p;
    }).join(',');
  };
  const fix = (js) => jsRewrite(js, fns, swap);
  eachJsAction(ctx, refs, (a) => {
    const js = ctx.lookup(a.get(N('JS')));
    if (js instanceof PDFStream) {
      try {
        a.set(N('JS'), ctx.register(ctx.flateStream(bytesOf(fix(latin1(decodePDFRawStream(js).decode()))))));
      } catch {}
    } else if (js?.decodeText) a.set(N('JS'), PDFHexString.fromText(fix(js.decodeText())));
  }, seen);
  return issues;
}

// Could output page pg paint raster content (image XObjects, here or in the
// forms it paints, or inline images)? false only when surely not, so the text
// writer can skip surveying a plain vector page.
function mayHaveRaster(out, pg) {
  const ctx = out.context;
  const seen = new Set();
  const inRes = (res, depth) => {
    const xo = res?.lookupMaybe?.(N('XObject'), PDFDict);
    if (!xo) return false;
    for (const [, ref] of xo.entries()) {
      const x = ctx.lookup(ref);
      if (!(x instanceof PDFStream) || seen.has(x)) continue;
      seen.add(x);
      const sub = x.dict.get(N('Subtype'));
      if (sub === N('Image')) return true;
      if (sub === N('Form') && (depth > 3 || inRes(x.dict.lookupMaybe(N('Resources'), PDFDict), depth + 1))) return true;
    }
    return false;
  };
  if (inRes(pg.node.Resources(), 0)) return true;
  try {
    return /(^|\s)BI(\s|$)/.test(pageContent(ctx, pg).s);
  } catch {
    return true;
  }
}

// An overlay picture as an image XObject: through PNG when it is opaque;
// with transparency, as RGB plus a soft mask, the colour under transparent
// pixels carried 2 px out from the opaque ones (a canvas keeps black there,
// and viewers that smooth the image and its mask apart, Poppler among them,
// would darken the edges with it). Alpha that is only clear or opaque goes
// as a 1-bit mask: hard edges, nothing for a viewer to smooth. No pixel is
// made more opaque than the edit made it.
async function embedOverlay(out, canvas) {
  const w = canvas.width, h = canvas.height;
  // (read through a copy made for reading)
  const copy = makeCanvas(w, h);
  ctxOf(copy).drawImage(canvas, 0, 0);
  const d = ctxOf(copy).getImageData(0, 0, w, h).data;
  let clear = false;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 255) { clear = true; break; }
  if (!clear) return (await out.embedPng(await canvasBytes(canvas))).ref;
  const rgb = new Uint8Array(w * h * 3), a = new Uint8Array(w * h);
  let known = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) {
    a[p] = d[p * 4 + 3];
    if (a[p]) (known[p] = 1), rgb.set(d.subarray(p * 4, p * 4 + 3), p * 3);
  }
  for (let pass = 0; pass < 2; pass++) {
    const next = known.slice();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (known[p]) continue;
      let r = 0, g = 0, b = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy, q = Y * w + X;
        if (X < 0 || Y < 0 || X >= w || Y >= h || !known[q]) continue;
        r += rgb[q * 3], g += rgb[q * 3 + 1], b += rgb[q * 3 + 2], n++;
      }
      if (n) rgb.set([r / n, g / n, b / n], p * 3), (next[p] = 1);
    }
    known = next;
  }
  // the colour as an opaque PNG, then the alpha as its soft mask
  const im = new ImageData(w, h);
  for (let p = 0; p < w * h; p++) im.data.set([rgb[p * 3], rgb[p * 3 + 1], rgb[p * 3 + 2], 255], p * 4);
  ctxOf(copy).putImageData(im, 0, 0);
  const img = await out.embedPng(await canvasBytes(copy));
  await img.embed();
  const ctx = out.context;
  if (a.every((v) => v === 0 || v === 255)) {
    // (a stencil: 1 where the image isn't painted)
    const row = Math.ceil(w / 8), bits = new Uint8Array(row * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!a[y * w + x]) bits[y * row + (x >> 3)] |= 0x80 >> (x & 7);
    ctx.lookup(img.ref).dict.set(N('Mask'), ctx.register(ctx.flateStream(bits, { Type: 'XObject', Subtype: 'Image', Width: w, Height: h, ImageMask: true, BitsPerComponent: 1 })));
  } else ctx.lookup(img.ref).dict.set(N('SMask'), ctx.register(ctx.flateStream(a, { Type: 'XObject', Subtype: 'Image', Width: w, Height: h, ColorSpace: 'DeviceGray', BitsPerComponent: 8 })));
  return img.ref;
}

// A pixel layer as saved over a page with pictures in it (a scan): what
// covers (alpha of at least 0.5) and a ring of 2 pt of paper around it, in the
// colour the app shows there (the page and the layers up to this one). A
// viewer samples the page and the layer a little apart (Poppler, by up to
// half a pixel at any size; any viewer below the layer's resolution, where
// its filter spreads the covered ink a pixel or two): the ring makes what it
// shows around the layer the page itself, never the ink the layer covers.
// Only paper is ringed: anything else (a rule, a letter, a photo), with 1 pt
// of room around it, and what the page paints as vectors (with the ring's
// width around it), stay the page's own, drawn where each viewer draws them;
// paper within 1 pt of what covers is ringed regardless (erased ink peeking
// out beats a neighbour's edge half a pixel off). Pixels that only tint (a
// highlight) stay as they are. The canvas grows by the ring (within the
// page). { canvas, rect, clip }: clip, when nothing only tints, the shown
// pixels as rectangles (pixelRuns) cutting out the canvas, then opaque; else
// null, the canvas keeping its alpha.
const PICTURE_OPS = new Set(['paintImageXObject', 'paintInlineImageXObject', 'paintInlineImageXObjectGroup', 'paintImageXObjectRepeat', 'paintImageMaskXObject', 'paintImageMaskXObjectGroup', 'paintImageMaskXObjectRepeat', 'paintSolidColorImageMask'].map((k) => OPS[k]).filter((v) => v != null));
async function ringed(page, l) {
  const c0 = layerCanvas(page, l), w0 = c0.width, h0 = c0.height, s = w0 / l.w;
  const k = 2 * Math.max(1, Math.ceil(s / (page.ptPerUnit || 1) - 1e-6)), K = k;
  // (the ring on the layer's own pixel grid, up to the page's edges)
  const room = (u) => Math.max(0, Math.min(k, Math.floor(u * s + 1e-6)));
  const ox = room(l.x), oy = room(l.y), w = w0 + ox + room(page.width - l.x - l.w), h = h0 + oy + room(page.height - l.y - l.h);
  const rect = { x: l.x - ox / s, y: l.y - oy / s, w: w / s, h: h / s };
  const own = makeCanvas(w, h);
  ctxOf(own).drawImage(c0, ox, oy);
  const d = ctxOf(own).getImageData(0, 0, w, h).data;
  // (what covers, grown by the ring: a box filter on row and column runs)
  const cov = new Uint8Array(w * h);
  let any = false;
  for (let p = 0; p < w * h; p++) if (d[p * 4 + 3] >= 128) (cov[p] = 1), (any = true);
  if (!any) return { canvas: c0, rect: l };
  const grow = (src, along, k = K) => {
    const out = new Uint8Array(w * h), n = along ? w : h, m = along ? h : w;
    for (let j = 0; j < m; j++) {
      let last = -1e9;
      const at = (i) => (along ? j * w + i : i * w + j);
      for (let i = 0; i < n; i++) if (src[at(i)]) last = i; else if (i - last <= k) out[at(i)] = 1;
      last = 1e9;
      for (let i = n - 1; i >= 0; i--) if (src[at(i)]) (last = i), (out[at(i)] = 1); else if (last - i <= k) out[at(i)] = 1;
    }
    return out;
  };
  const ring = grow(grow(cov, true), false);
  // the app's picture there: the page and the layers up to this one
  const upto = page.layers.slice(0, page.layers.indexOf(l) + 1);
  const view = Object.create(page, { layers: { value: upto.length ? upto : [l] }, objects: { value: page.objects } });
  let comp, vector = null;
  if (page.source.type === 'pdf') {
    comp = await renderRegion(page.pdfPage, { scale: s, rect, page });
    // (what the page paints as vectors, not under a picture, stays its own:
    // where the page without its pictures looks the same and isn't blank)
    const v = await renderRegion(page.pdfPage, { scale: s, rect, filter: (i, list) => !PICTURE_OPS.has(list.fnArray[i]) });
    // (and the ring's width around that: another viewer edges a vector
    // shape its own way, and opaque paper beside it would trim that edge)
    const a = ctxOf(comp).getImageData(0, 0, comp.width, comp.height).data, b = ctxOf(v).getImageData(0, 0, v.width, v.height).data;
    const vec = new Uint8Array(w * h);
    for (let y = 0; y < Math.min(h, comp.height); y++) for (let x = 0; x < Math.min(w, comp.width); x++) {
      const i = (y * comp.width + x) * 4;
      if (maxDiff(a, b, i) <= SAME && Math.min(b[i], b[i + 1], b[i + 2]) < 255 - SAME) vec[y * w + x] = 1;
    }
    const near = grow(grow(vec, true), false);
    vector = (x, y) => near[y * w + x] === 1;
    const g = ctxOf(comp);
    g.save();
    g.translate(-rect.x * s, -rect.y * s);
    drawLayers(g, view, s);
    g.restore();
  } else comp = await areaRegion(view, rect, s);
  const cd = ctxOf(comp).getImageData(0, 0, Math.min(w, comp.width), Math.min(h, comp.height));
  // what shows: what covers, and of the ring only paper (its commonest
  // colour, within 24): a rule, a letter or a photo in it stays the page's
  // own, as do the vectors' room
  const inRing = (x, y) => ring[y * w + x] && !cov[y * w + x] && x < cd.width && y < cd.height;
  const paper = paperColor({ base: cd.data }, (f) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inRing(x, y)) f(y * cd.width + x);
  });
  // (and half the ring's width of room around anything that isn't paper:
  // a viewer that draws a picture half a pixel off sees that edge as itself)
  const ink = new Uint8Array(w * h);
  for (let y = 0; y < Math.min(h, cd.height); y++) for (let x = 0; x < Math.min(w, cd.width); x++) {
    const p = y * w + x, j = (y * cd.width + x) * 4;
    if (!cov[p] && Math.max(Math.abs(cd.data[j] - paper[0]), Math.abs(cd.data[j + 1] - paper[1]), Math.abs(cd.data[j + 2] - paper[2])) > 24) ink[p] = 1;
  }
  // (but paper right by what covers, within that half width, is always
  // covered: erased ink peeking out beats a neighbour's edge half a pixel off)
  const clear = grow(grow(ink, true, k >> 1), false, k >> 1), close = grow(grow(cov, true, k >> 1), false, k >> 1);
  const shown = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x;
    if (cov[p] && x < cd.width && y < cd.height) shown[p] = 1;
    else if (inRing(x, y) && !vector?.(x, y) && !ink[p] && (close[p] || !clear[p])) shown[p] = 1;
  }
  // no pixel left that only tints: an opaque picture of what the app shows,
  // the whole canvas, cut out by a clip of the shown pixels' runs (no mask:
  // PDFKit resamples a mask with a filter that overshoots past full
  // coverage, which on tinted paper shows the covered ink, lighter, through
  // the edge of a masked patch)
  let tints = false;
  for (let p = 0; p < w * h && !tints; p++) if (d[p * 4 + 3] && !shown[p]) tints = true;
  const im = new ImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x, i = p * 4, j = (y * cd.width + x) * 4;
    const own = x < cd.width && y < cd.height;
    if (shown[p] || (!tints && own)) im.data.set([cd.data[j], cd.data[j + 1], cd.data[j + 2], 255], i);
    else im.data.set(d.subarray(i, i + 4), i);
  }
  const out = makeCanvas(w, h);
  ctxOf(out).putImageData(im, 0, 0);
  return { canvas: out, rect, clip: tints ? null : pixelRuns(shown, w, h) };
}
// What Save writes for a pixel layer `l` of a page with pictures in it (a
// scan), ring included: { rect, w, h, shown } (shown: 1 for each pixel of the
// w x h picture over `rect` that it paints). `page.layers` holds `l` and
// those under it, as Save will have them.
export async function savedPatch(page, l) {
  const { canvas, rect, clip } = await ringed(page, l);
  const w = canvas.width, h = canvas.height, shown = new Uint8Array(w * h);
  if (clip) for (const [x, y, cw, ch] of clip) for (let j = y; j < y + ch; j++) shown.fill(1, j * w + x, j * w + x + cw);
  else {
    const a = ctxOf(canvas).getImageData(0, 0, w, h).data;
    for (let p = 0; p < w * h; p++) if (a[p * 4 + 3]) shown[p] = 1;
  }
  return { rect, w, h, shown };
}
// The set pixels of a w x h mask as rectangles [x, y, w, h] (pixels, y down):
// each row's runs, a run that repeats on the next rows one taller rectangle.
function pixelRuns(m, w, h) {
  const out = [], open = new Map(); // 'x0,x1' -> its rectangle
  for (let y = 0; y <= h; y++) {
    const runs = new Set();
    for (let x = 0; y < h && x < w;) {
      if (!m[y * w + x]) { x++; continue; }
      let e = x;
      while (e < w && m[y * w + e]) e++;
      const key = x + ',' + e;
      runs.add(key);
      const r = open.get(key);
      if (r) r[3]++;
      else open.set(key, [x, y, e - x, 1]);
      x = e;
    }
    for (const [key, r] of open) if (!runs.has(key)) out.push(r), open.delete(key);
  }
  return out;
}

// The page's edits in stacking order, in one content stream: real text as its
// operators (unless one of its fonts failed), everything else as images, and
// an invisible Helvetica text layer over text drawn as a picture.
async function drawOverlays(out, st, { pg, page, toPdf, rot0, overlays }, failed) {
  let draw = '';
  const pictured = [];
  // (a vector page needs no ring: what an erase covers is taken out of it,
  // and a ring would only redraw its neighbours as pictures)
  const scan = overlays.some((ov) => ov.layer) && mayHaveRaster(out, pg);
  for (const ov of overlays) {
    if (ov.real && ![...ov.real.entries].some((e) => failed?.has(e))) { draw += ov.real.ops; st.glyphs?.push(...ov.real.glyphs); continue; }
    const { canvas, rect: r, clip } = ov.real ? objectRaster(ov.obj, page) : ov.layer && scan ? await ringed(page, ov.layer) : ov;
    if (ov.obj?.kind === 'text') pictured.push(ov.obj);
    const name = String(pg.node.newXObject('LsImg', await embedOverlay(out, canvas)));
    // size from transformed corners too, so /UserUnit and rotation scale right
    const [px, py] = toPdf(r.x, r.y + r.h);
    const [qx, qy] = toPdf(r.x + r.w, r.y + r.h);
    const [tx, ty] = toPdf(r.x, r.y);
    const a = (rot0 * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    // (a clip in the picture's pixels: into them, the clip, and back)
    const cw = canvas.width, ch = canvas.height, fine = (v) => String(+v.toPrecision(12));
    const cut = clip ? `${fine(1 / cw)} 0 0 ${fine(-1 / ch)} 0 1 cm ${clip.map((q) => q.join(' ') + ' re').join(' ')} W n ${cw} 0 0 ${-ch} 0 ${ch} cm ` : '';
    draw += `q 1 0 0 1 ${num(px)} ${num(py)} cm ${[c, s, -s, c].map(num).join(' ')} 0 0 cm ${num(Math.hypot(qx - px, qy - py))} 0 0 ${num(Math.hypot(tx - px, ty - py))} 0 0 cm ${cut}${name} Do Q\n`;
  }
  if (pictured.length) {
    const font = glyphlessFont(out, st.fontCache);
    const name = String(pg.node.newFontDictionary('LsText', font.ref)); // '/LsText-…'
    // (in q/Q: its 3 Tr and Tz are text state, which outlives ET)
    const words = [];
    for (const o of pictured) textLayer(page, o, toPdf, null, words);
    draw += 'q\n' + textLayerOps(words, font, name, [], st.glyphs) + 'Q\n';
  }
  addContent(out, pg, draw);
}

export async function exportPdf(doc, opts = {}) {
  shareStreams(true); // (counted: exports may overlap, Find's in-memory page saves with a Save)
  // edit copies this export opens (to find the glyphs edits hide) are closed after it
  const had = new Set(doc.sources.filter((s) => s.pdf && hasEditDoc(s.pdf)).map((s) => s.pdf));
  try {
    return await writePdfNow(doc, opts);
  } finally {
    shareStreams(false);
    for (const s of doc.sources) {
      if (s.pdf && !had.has(s.pdf)) await dropIdleEditDoc(s.pdf);
    }
  }
}
// Each export's progress callback: every step of it calls it (pdf-lib writing the
// file's objects too, by the export's own document context; its text writer), so a
// save that stops moving can be told from a slow one (app.js's watchdog). Exports
// overlap (Find's in-memory page saves with a Save): each has its own.
const ticks = new WeakMap(); // pdf-lib context -> its export's onProgress
for (const W of [PDFWriter, PDFStreamWriter]) {
  const make = W.forContext;
  W.forContext = function (...a) {
    const w = make.apply(this, a), tick = ticks.get(a[0]);
    const wait = w.shouldWaitForTick;
    if (tick) w.shouldWaitForTick = (n) => (tick(), wait(n));
    return w;
  };
}
// glyphs (Find's in-memory save of one page): every glyph written after the page's own
// content, in the order written, { t: its text, ids: each character's typed source } or
// { t, id } (a recognized word's, the OCR layer); glyphs.stripped: the old layer was taken out
async function writePdfNow(doc, { flatten = false, dpi = 220, onProgress, sink = null, warnings = [], glyphs = null } = {}) {
  const out = await PDFDocument.create();
  if (onProgress) ticks.set(out.context, onProgress);
  const st = { flatten, glyphs, out, srcs: new Map(), removed: new Set(), split: new Map(), bakeFields: new Set(), pageSrc: new Map(), screenOnly: null, warnings, fontCache: new Map(), outPages: [], deferred: [], breath: performance.now(), unreadable: new Set() };
  // (yields so a task never runs over ~25 ms, and says the save is moving)
  st.breathe = async () => {
    onProgress?.();
    if (performance.now() - st.breath > 25) await new Promise((r) => setTimeout(r, 0)), (st.breath = performance.now());
  };
  // output page refs for every source page, before anything is copied
  if (!flatten) {
    for (const page of doc.pages) {
      if (page.source.type !== 'pdf') continue;
      const s = await sourceFor(st, doc, page.source.key);
      if (s && !s.out.has(page.index)) {
        const ref = out.context.nextRef();
        s.out.set(page.index, ref);
        s.copier.traversedObjects.set(s.pages[page.index].ref, ref);
      }
    }
    await radioGroupsToBake(st, doc);
  }
  for (let i = 0; i < doc.pages.length; i++) {
    const page = doc.pages[i];
    // (cached work resolves without ever yielding: give the page its turn)
    await st.breathe();
    // an unedited image page already is one image: keep its own bytes
    if (flatten && !(page.source.type === 'image' && !page.layers.length && !page.objects.length)) {
      const f = await flatTextLayer(out, st, await flatPage(out, page, dpi), page);
      st.outPages.push({ pg: f.pg, page, kept: false, toPdf: flatToPdf(page), sourceText: f.words, superseded: f.superseded });
      continue;
    }
    let pg, toPdf, rot0 = 0, k = 1, src = null, baked = '';
    if (page.source.type === 'pdf') {
      src = await sourceFor(st, doc, page.source.key);
      if (!src) {
        // encrypted or unparseable for pdf-lib: keep the look by flattening this page
        const f = await flatTextLayer(out, st, await flatPage(out, page, 300), page);
        st.outPages.push({ pg: f.pg, page, kept: false, toPdf: flatToPdf(page), sourceText: f.words, superseded: f.superseded });
        continue;
      }
      const node = src.copier.copy(src.pages[page.index].node);
      const repeat = src.copied.has(page.index);
      const ref = repeat ? out.context.nextRef() : src.out.get(page.index);
      out.context.assign(ref, node);
      src.copied.add(page.index);
      pg = PDFPage.of(node, ref, out);
      unshare(out, pg);
      out.addPage(pg);
      st.pageSrc.set(String(ref), src);
      if (repeat) baked = await separateAnnots(out, pg, st, src);
      const vp = baseViewport(page.pdfPage);
      toPdf = (x, y) => vp.convertToPdfPoint(x, y);
      rot0 = page.pdfPage.rotate || 0;
    } else {
      k = page.ptPerUnit;
      pg = out.addPage([page.width * k, page.height * k]);
      balancedPages.add(pg.node); // (all ours)
      toPdf = (x, y) => [x * k, (page.height - y) * k];
      if (page.source.type === 'image') {
        const { bytes, mime } = page.source;
        let img;
        // Original bytes keep full quality, unless EXIF says the pixels are
        // rotated or their ICC profile can't travel with them (pdf-lib always
        // expands PNGs to RGB, so a gray profile can't): then the app's own
        // decoded pixels, already converted to sRGB the way it shows them.
        const icc = await iccProfile(bytes, mime);
        const n = iccChannels(icc);
        const jpg = mime === 'image/jpeg' && jpegOrientation(bytes) === 1 && (!icc || n === jpegComponents(bytes));
        const png = mime === 'image/png' && (!icc || (n === 3 && ![0, 4].includes(bytes[25]))); // not gray (+alpha)
        if (jpg) img = await out.embedJpg(bytes.slice());
        else if (png) img = await out.embedPng(bytes.slice());
        else if (mime === 'image/jpeg') img = await out.embedJpg(await canvasBytes(page.source.canvas, 'image/jpeg', 0.95));
        else img = await out.embedPng(await canvasBytes(page.source.canvas));
        if (icc && (jpg || png)) await tagProfile(out, img, icc);
        pg.drawImage(img, { x: 0, y: 0, width: page.width * k, height: page.height * k });
      }
    }
    // (the page's own content streams, before anything is added: hooks that
    // check or rewrite the source's text look at these only; integ)
    let sourceRefs = src ? contentRefs(pg) : null;
    const obsolete = src ? await supersededOcrOps(page) : new Set();
    const superseded = new Set();
    const hasEdits = page.layers.length || page.objects.length;
    // The raster survey sets the scale glyph removal and pictures use.
    if (page.layers.length) await rasterInfo(page);
    let removed;
    if (src && (hasEdits || obsolete.size)) {
      removed = await rewriteContent(out, pg, page, st, obsolete);
      for (const op of obsolete) if (removed.has(op)) superseded.add(op);
      sourceRefs = contentRefs(pg);
    }
    if (!hasEdits) {
      if (src && st.bakeFields.size) await flattenAnnots(out, pg, [], st, src);
      addContent(out, pg, baked);
      pg.setRotation(degrees((rot0 + page.userRotation) % 360));
      st.outPages.push({ pg, page, kept: !!src, toPdf, sourceRefs, superseded });
      continue;
    }
    let layers = page.layers;
    if (src) {
      addContent(out, pg, baked);
      const keep = [];
      for (const l of layers) if (!(await redundantPatch(page, l, removed, pg, toPdf, src))) keep.push(l);
      layers = keep;
    }
    // text on vector content becomes real text (textpdf.js); the rest, and
    // text that can't be, is drawn as pictures
    st.text ||= textWriter(out, onProgress);
    const texts = new Map();
    // (anything going wrong there, the shaper not loading included, only
    // makes that object a picture: Save always succeeds)
    for (const o of page.objects) {
      if (o.kind !== 'text') continue;
      st.raster ??= new WeakMap();
      if (!st.raster.has(pg.node)) st.raster.set(pg.node, mayHaveRaster(out, pg));
      texts.set(o, await st.text.textObjectOps(pg, page, o, toPdf, { raster: st.raster.get(pg.node) }).catch((e) => (console.debug('text saved as a picture:', e), null)));
    }
    if (page.objects.some((o) => !texts.get(o))) await rasterInfo(page);
    const overlays = [
      ...layers.map((l) => ({ rect: l, canvas: layerCanvas(page, l), layer: l })),
      ...page.objects.map((o) => (texts.get(o) ? { rect: paintBounds(o), obj: o, real: texts.get(o) } : { ...objectRaster(o, page), obj: o })),
    ];
    if (src) {
      const hits = overlays.map(({ rect: r }) => {
        const pts = [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]].map(([x, y]) => toPdf(x, y));
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      });
      await flattenAnnots(out, pg, hits, st, src);
    }
    // a page with real text is drawn once its fonts have been built and
    // checked (a font that fails turns its objects into pictures)
    const job = { pg, page, toPdf, rot0, overlays };
    if (overlays.some((ov) => ov.real)) st.deferred.push(job);
    else await drawOverlays(out, st, job, null);
    pg.setRotation(degrees((rot0 + page.userRotation) % 360));
    st.outPages.push({ pg, page, kept: !!src, toPdf, sourceRefs, superseded });
  }
  let failed = new Set();
  try {
    failed = st.text?.finish() || failed;
  } catch (e) {
    console.debug('text fonts failed:', e);
    failed = st.text.allEntries();
  }
  for (const job of st.deferred) {
    await drawOverlays(out, st, job, failed);
    await st.breathe();
  }
  await finishCatalog(st, doc, flatten);
  // the one place hooks run: everything else about the file is final
  // pages with image data that can't be read, rewritten for their edits:
  // they must still look as the app shows them in pdf.js, else they are
  // saved flattened (picture and text layer), which keeps their edits
  const flattened = new Set(), untouched = new Set();
  for (const e of st.outPages) {
    if (!unreadableTails.has(e.pg.node) || (await settleUnreadable(out, e.pg, e.page))) continue;
    const i = out.getPages().indexOf(e.pg);
    const f = await flatTextLayer(out, st, await flatPage(out, e.page, 300), e.page);
    out.removePage(out.getPageCount() - 1);
    out.removePage(i);
    out.insertPage(i, f.pg);
    Object.assign(e, { pg: f.pg, kept: false, toPdf: flatToPdf(e.page), sourceText: f.words, superseded: f.superseded });
    flattened.add(e.page);
  }
  if (pageHooks.length) {
    for (const e of st.outPages) {
      const { pg, page, kept, toPdf, sourceText = null, sourceRefs = null, superseded } = e;
      await st.breathe();
      // (balanced only when a hook writes to it: its output then starts from
      // the page's own starting state)
      const before = contentRefs(pg);
      for (const fn of [...pageHooks]) await fn({ out, pg, page, doc, fontCache: st.fontCache, toPdf, sourceTextKept: kept, sourceText, sourceRefs, superseded, glyphs: st.glyphs }), onProgress?.();
      const after = contentRefs(pg);
      // (a hook that replaced the page's own streams has its own reasons: left as it made it)
      if (before.every((r) => after.includes(r)) && (after.length !== before.length || after.some((r, i) => r !== before[i]))) {
        balanceContent(out, pg, before);
        // (image data that can't be read: if with the hooks' output it no
        // longer looks the same in pdf.js, that output is left out: the page
        // is as before the hooks, its own content if they were all it had)
        if (unreadableTails.has(pg.node) && !(await settleUnreadable(out, pg, page, await inkTiles(out, pg, after.filter((r) => !before.includes(r)))))) {
          const u = unreadableTails.get(pg.node);
          const own = before.every((r) => u.original.includes(r));
          pg.node.set(N('Contents'), out.context.obj(own ? u.original : before));
          if (!own) await settleUnreadable(out, pg, page);
          untouched.add(page);
        }
      }
    }
  }
  if (st.unreadable.size) st.warnings.push(`${st.unreadable.size} page${st.unreadable.size === 1 ? ' has' : 's have'} image data that couldn't be read; ${st.unreadable.size === 1 ? 'its' : 'their'} original text was left unchanged.`);
  if (flattened.size) st.warnings.push(`${flattened.size} page${flattened.size === 1 ? '' : 's'} with image data that couldn't be read ${flattened.size === 1 ? 'was' : 'were'} saved as ${flattened.size === 1 ? 'a picture' : 'pictures'} to keep ${flattened.size === 1 ? 'its' : 'their'} edits.`);
  if (untouched.size) st.warnings.push(`Page numbers and other additions were left out of ${untouched.size} page${untouched.size === 1 ? '' : 's'} with image data that couldn't be read, so ${untouched.size === 1 ? 'it looks' : 'they look'} as before.`);
  finishGlyphless(out, st.fontCache);
  // the source documents aren't needed any more: let them go before the
  // file's bytes are made
  st.srcs.clear();
  st.pageSrc.clear();
  st.deferred.length = 0;
  // the file (streamed into opts.sink, or as bytes), plus what the user
  // should know about it (warnings)
  if (sink) {
    await writeOut(out, sink);
    return { warnings: st.warnings };
  }
  const bytes = await out.save();
  bytes.warnings = st.warnings;
  return bytes;
}

// The bytes out.save() makes (same preparation, same object-stream writer,
// byte for byte), handed to `sink` a piece at a time instead of as one buffer
// the size of the file: sink.begin(size), sink.put(bytes) per piece of up to
// PIECE (one object's worth when an object is bigger), sink.end(); on a
// failure sink.abort().
export async function writeOut(out, sink) {
  if (out.getPageCount() === 0) out.addPage();
  out.formCache.getValue()?.updateFieldAppearances();
  await out.flush();
  const w = PDFStreamWriter.forContext(out.context, 500); // (a pause every 500 objects: each is a timer, 4 ms at least; pdfsource.js)
  const { size, header, indirectObjects, xref, trailerDict, trailer } = await w.computeBufferSize();
  try {
    await sink.begin(size);
    let buf = new Uint8Array(Math.min(size, PIECE)), at = 0, total = 0;
    const flush = async () => {
      if (!at) return;
      await sink.put(buf.subarray(0, at));
      total += at;
      buf = new Uint8Array(Math.min(size - total, PIECE));
      at = 0;
    };
    // room for n more bytes at buf[at]
    const room = async (n) => {
      if (at + n <= buf.length) return;
      await flush();
      if (n > buf.length) buf = new Uint8Array(n);
    };
    const text = (t) => {
      for (let i = 0; i < t.length; i++) buf[at++] = t.charCodeAt(i);
    };
    await room(header.sizeInBytes() + 2);
    at += header.copyBytesInto(buf, at);
    text('\n\n');
    for (const [ref, obj] of indirectObjects) {
      await room(w.computeIndirectObjectSize([ref, obj]));
      text(`${ref.objectNumber} ${ref.generationNumber} obj\n`);
      at += obj.copyBytesInto(buf, at);
      text('\nendobj\n\n');
      if (w.shouldWaitForTick(obj.getObjectsCount ? obj.getObjectsCount() : 1)) await new Promise((r) => setTimeout(r, 0));
    }
    if (xref) {
      await room(xref.sizeInBytes() + 1);
      at += xref.copyBytesInto(buf, at);
      text('\n');
    }
    if (trailerDict) {
      await room(trailerDict.sizeInBytes() + 2);
      at += trailerDict.copyBytesInto(buf, at);
      text('\n\n');
    }
    await room(trailer.sizeInBytes());
    at += trailer.copyBytesInto(buf, at);
    await flush();
    if (total !== size) throw new Error(`wrote ${total} of ${size} bytes`);
    await sink.end();
  } catch (e) {
    await sink.abort();
    throw e;
  }
}

// Writing to `path` atomically: a big file through main/savefile.js, 8 MB
// at a time, so it isn't copied whole through IPC (IPC carries a view's whole
// buffer: each piece has its own); a small one in one call. `job`:
// { cancelled, tick() } from the save's watchdog (app.js): a cancelled save
// writes nothing more and doesn't replace the file.
const PIECE = 8 * 1024 * 1024;
export function fileSink(path, job = null) {
  const go = () => {
    if (job?.cancelled) throw new Error('cancelled');
    job?.tick?.();
  };
  const id = job?.id ?? null; // (main checks it: a write its watchdog gave up on never replaces the file)
  let token = null, small = null, at = 0;
  return {
    async begin(size) {
      go();
      if (size <= 2 * PIECE) small = new Uint8Array(size);
      else token = await window.host.feat('save-open', path, id);
    },
    async put(piece) {
      go();
      if (small) small.set(piece, at), (at += piece.length);
      else await window.host.feat('save-chunk', token, piece.byteOffset || piece.length !== piece.buffer.byteLength ? piece.slice() : piece);
    },
    async end() {
      go();
      if (small) await window.host.writeFile(path, small, id);
      else {
        const t = token;
        token = null;
        await window.host.feat('save-close', t, true);
      }
    },
    // (after anything: a closed or unknown token is no error here)
    async abort() {
      const t = token;
      token = null;
      if (t) await window.host.feat('save-close', t, false).catch(() => {});
    },
  };
}
export async function writeFileInPieces(path, bytes, job = null) {
  const sink = fileSink(path, job);
  try {
    await sink.begin(bytes.length);
    for (let i = 0; i < bytes.length; i += PIECE) await sink.put(bytes.subarray(i, i + PIECE));
    await sink.end();
  } catch (e) {
    await sink.abort();
    throw e;
  }
}

// One page as PNG/JPEG: image pages and scans at their native resolution,
// vector pages at `dpi`; the file says its resolution, so it prints at page size.
export async function exportImage(page, type = 'image/png', dpi = 300) {
  const fit = await pageScale(page, dpi);
  const scale = page.source.type === 'image' ? 1 : Math.min(fit, 8000 / Math.max(page.width, page.height));
  const c = rotateCanvas(await renderComposite(page, scale), page.userRotation);
  const density = (scale * 72) / page.ptPerUnit;
  if (type === 'image/jpeg') {
    const flat = makeCanvas(c.width, c.height);
    const ctx = flat.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(c, 0, 0);
    return canvasBytes(flat, type, page.scanScale ? await sourceQuality(page) : 0.93, density);
  }
  return canvasBytes(c, type, 0.92, density);
}
