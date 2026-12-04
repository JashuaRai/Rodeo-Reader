// Search index: per page, the text a reader sees there (search-text.js
// normalizes it), with exact source spans back to where it is drawn. Sources:
// the PDF's own text that edits haven't consumed or erased, the page's text
// objects (edited or new text), `textSpans` carried by objects of any kind,
// and OCR results on page.ocr (lines of words, page units, top-left origin).
//
// Built from pdf.js text and the page model only (never the DOM), so pages
// without a view are indexed too.
import { shiftsOf } from '../scanwords.js';
import { Util, textOpBoxes, acquireEdit, renderRegion, OPS, openPdf, baseViewport } from '../pdfengine.js';
import { layoutText, textWidth, typedCharId, objectBounds, rasterAt } from '../render.js';
export { typedCharId };
import { fontMetrics } from '../fonts.js';
import { Builder, sourceRanges, wholeSpans } from './search-text.js';
import { findLines, findOwn, settleFindLines, leftOut, glyphWidth, current as currentOcr, liftedText } from '../ocrpage.js';
import { exportPdf, hiddenGlyphs, glyphBoxes } from '../exporter.js';
export { normalizeQuery, foldKey, compileQuery, matchEntry, snippet, sourceRanges, wholeSpans, fold, HYPH, BOUND } from './search-text.js';

// ---------- PDF text of a page ----------
// Kept per page for the life of the index: what pdf.js says is drawn, in page
// units (the page's /Rotate applied, top-left origin). geo per item: the
// text-space-to-page matrix (6), advance (width; height for vertical text),
// ascent, descent. flags: 1 vertical, 2 right-to-left, 4 pdf.js ends a line after it.
const G = 9;
export async function pdfText(page) {
  if (page.source.type !== 'pdf') return null;
  return textOf(page.pdfPage || (await page.source.pdf.getPage(page.index + 1)));
}
// A recognized page's text as a normal Save writes it, read back the way a reopened file
// is (post/kept-layer): the page alone with its text objects (typed text reads in the
// saved file's order, beside the recognized words; other objects carry no text Save
// writes, and their textSpans are indexed as before), saved in memory, opened with
// pdf.js, its text content. Tagged with the recognition result, layers and objects it
// was made for; with the saved form's glyphs in order (seq, log: savedPositions).
export async function savedText(doc, page) {
  const R = currentOcr(page), layers = page.layers, objects = page.objects;
  // (the recognized lines Save writes, worked out first: where their words go, savedPositions)
  await settleFindLines(page).catch(() => {});
  const lines = findLines(page) || [], own = findOwn(page) || [];
  const typed = objects.filter((o) => o.kind === 'text');
  // (a moved recognized block: for its words, its picture no larger than a dot)
  const dot = objects.some((o) => o.scanText) && document.createElement('canvas');
  if (dot) dot.width = dot.height = 1;
  const view = Object.create(page, { objects: { value: objects.filter((o) => o.kind === 'text' || o.scanText).map((o) => (o.scanText ? { ...o, canvas: dot } : o)) }, layers: { value: layers } }); // (layers: an accessor of the page itself)
  // (log: what the exporter wrote after the page's own content, in order; seq: the page's own
  // glyphs it kept, in order: together, the saved form's glyphs as pdf.js reads them)
  const log = [];
  const bytes = await exportPdf(Object.create(doc, { pages: { value: [view] } }), { warnings: [], glyphs: log });
  const seq = await ownSequence(page, !!log.stripped, log.superseded);
  const pdf = await openPdf(bytes);
  try {
    // (into the page's own units, as the exporter placed it: a PDF page by its source's
    // base viewport, whatever rotation the app added; an image or blank page by its scale)
    const k = page.ptPerUnit || 1;
    const M = page.source.type === 'pdf' ? baseViewport(page.pdfPage).transform : [1 / k, 0, 0, -1 / k, 0, page.height];
    return Object.assign(await textOf(await pdf.getPage(1), M), { saved: true, forR: R, forLayers: layers, forObjects: objects, lines, own, typed, seq, log, leftOut: leftOut(page) });
  } finally {
    pdf.loadingTask?.destroy?.();
  }
}
// (M: PDF space -> page units; the page's own viewport when not given)
async function textOf(pp, M = null) {
  const tc = await pp.getTextContent();
  const vp = M ? { transform: M } : pp.getViewport({ scale: 1 });
  // (an item's advance is in PDF points: into the same units as its matrix, M's scale)
  const k = M ? Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2])) : 1;
  const items = tc.items.filter((it) => 'str' in it);
  const n = items.length;
  const str = new Array(n), font = new Uint16Array(n), flags = new Uint8Array(n), geo = new Float32Array(n * G);
  const fonts = [];
  items.forEach((it, i) => {
    const m = Util.transform(vp.transform, it.transform);
    const st = tc.styles[it.fontName] || {};
    str[i] = it.str;
    flags[i] = (st.vertical ? 1 : 0) | (it.dir === 'rtl' ? 2 : 0) | (it.hasEOL ? 4 : 0);
    let f = fonts.indexOf(it.fontName);
    if (f < 0) f = fonts.push(it.fontName) - 1;
    font[i] = f;
    geo.set([m[0], m[1], m[2], m[3], m[4], m[5], (st.vertical ? it.height : it.width) * k, st.ascent > 0.3 && st.ascent < 1.3 ? st.ascent : 0.85, st.descent < 0 && st.descent > -0.6 ? -st.descent : 0.22], i * G);
  });
  return { str, font, fonts, flags, geo, n };
}

// Page-space quad of item i between advance fractions fa and fb: (start top,
// end top, end bottom, start bottom). Vertical text: the item's whole column.
function itemQuad(raw, i, fa = 0, fb = 1) {
  const g = raw.geo, o = i * G;
  const sx = Math.hypot(g[o], g[o + 1]) || 1, size = Math.hypot(g[o + 2], g[o + 3]) || 1;
  const ux = g[o] / sx, uy = g[o + 1] / sx; // along the baseline
  const vx = g[o + 2], vy = g[o + 3]; // text "up", one em long
  const w = g[o + 6], asc = g[o + 7], desc = g[o + 8], X = g[o + 4], Y = g[o + 5];
  if (raw.flags[i] & 1) {
    // glyphs go down the column (-up) from the origin, centered on it
    const dx = (-vx / size) * w, dy = (-vy / size) * w, hx = ux * size * 0.5, hy = uy * size * 0.5;
    return [X - hx, Y - hy, X + hx, Y + hy, X + hx + dx, Y + hy + dy, X - hx + dx, Y - hy + dy];
  }
  const x0 = X + ux * w * fa, y0 = Y + uy * w * fa;
  const x1 = X + ux * w * fb, y1 = Y + uy * w * fb;
  return [x0 + vx * asc, y0 + vy * asc, x1 + vx * asc, y1 + vy * asc, x1 - vx * desc, y1 - vy * desc, x0 - vx * desc, y0 - vy * desc];
}

const bboxOf = (q) => {
  const xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]];
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};
// a word's box from evenly spread characters: only for "is it under a patch"
const roughQuad = (raw, i, a, b) => {
  const n = raw.str[i].length || 1;
  return itemQuad(raw, i, a / n, b / n);
};

// ---------- what edits have consumed ----------
// Text under an edit's patch (`srcLines`: the text-model lines it replaced,
// as textmodel.isConsumed) is gone. Other patches (erase, remove brush, moved
// pieces) are transparent outside what they painted, so text is gone where
// more than half of its box is opaque patch.
const deskew = (x, y, a) => (a ? { x: x * Math.cos(a) + y * Math.sin(a), y: -x * Math.sin(a) + y * Math.cos(a) } : { x, y });
const alphaCache = new WeakMap(); // patch canvas -> { a: Uint8Array (1 cell per unit), w, h }
function patchAlpha(l) {
  let m = alphaCache.get(l.canvas);
  if (m) return m;
  const w = Math.max(1, Math.ceil(l.w)), h = Math.max(1, Math.ceil(l.h));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(l.canvas, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, a = new Uint8Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
  alphaCache.set(l.canvas, (m = { a, w, h }));
  return m;
}
// fraction of box b that patch l paints opaquely (about one sample per unit)
function opaqueIn(l, b) {
  if (!l.canvas || b.x >= l.x + l.w || b.x + b.w <= l.x || b.y >= l.y + l.h || b.y + b.h <= l.y) return 0;
  const m = patchAlpha(l), kx = m.w / l.w, ky = m.h / l.h;
  let on = 0, n = 0;
  const nx = Math.max(2, Math.ceil(b.w)), ny = Math.max(2, Math.ceil(b.h));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const px = Math.floor((b.x + ((i + 0.5) * b.w) / nx - l.x) * kx), py = Math.floor((b.y + ((j + 0.5) * b.h) / ny - l.y) * ky);
    n++;
    if (px >= 0 && py >= 0 && px < m.w && py < m.h && m.a[py * m.w + px] > 128) on++;
  }
  return on / n;
}
const srcLinesOf = (page) => {
  const model = page._textModel, lines = [], rects = [];
  for (const l of page.layers) {
    if (!l.srcLines) continue;
    const ls = model?.lines.filter((ln) => l.srcLines.includes(ln.id)) || [];
    if (ls.length) lines.push(...ls);
    else rects.push(l); // the model was dropped: the patch's own rectangle
  }
  return { lines, rects };
};
const inLine = (ln, cx, cy) => {
  const p = deskew(cx, cy, ln.angle), pad = ln.size * 0.15;
  return p.x >= ln.x - pad && p.x <= ln.x + ln.w + pad && p.y >= ln.top - pad && p.y <= ln.bottom + pad;
};
function consumedTest(page) {
  if (!page.layers.length) return null;
  const { lines, rects } = srcLinesOf(page);
  const covers = page.layers.filter((l) => !l.srcLines);
  return (b) => {
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    if (lines.some((ln) => inLine(ln, cx, cy))) return true;
    if (rects.some((l) => cx >= l.x && cx <= l.x + l.w && cy >= l.y && cy <= l.y + l.h)) return true;
    return covers.some((l) => opaqueIn(l, b) > 0.5);
  };
}

// Text printed twice in one place (a double strike, a label made bold by printing it again a
// little off) is one text: the characters of the copy are left out, item -> [from, to). A copy can
// go on into the text after it ("Room:", then "Room: 2718") or have text before it: then the shorter
// one is left out. Only within a fraction of a point: text laid over other text stays two.
const STRUCK = 0.6; // page units
function doubleStruck(raw) {
  const out = new Map(), rows = new Map();
  for (let i = 0; i < raw.n; i++) {
    if (!raw.str[i].trim() || raw.flags[i] & 1) continue;
    const o = i * G, g = raw.geo, size = Math.hypot(g[o + 2], g[o + 3]), a = Math.atan2(g[o + 1], g[o]), c = Math.cos(a), s = Math.sin(a);
    const it = { i, size, x: g[o + 4] * c + g[o + 5] * s, y: g[o + 5] * c - g[o + 4] * s, w: g[o + 6], str: raw.str[i].replace(/\s+$/, '') };
    const key = Math.round(a * 50);
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key).push(it);
  }
  for (const list of rows.values()) {
    list.sort((p, q) => p.y - q.y);
    for (let j = 0; j < list.length; j++) for (let k = j + 1; k < list.length; k++) {
      const p = list[j], q = list[k], size = Math.max(p.size, q.size);
      if (q.y - p.y > STRUCK) break;
      if (Math.abs(p.size - q.size) > 0.02 * size) continue;
      const [a, b] = p.str.length <= q.str.length ? [p, q] : [q, p]; // (a: the shorter, left out)
      if (out.has(a.i) || out.has(b.i)) continue;
      const left = Math.abs(a.x - b.x) <= STRUCK && b.str.startsWith(a.str), right = Math.abs(a.x + a.w - b.x - b.w) <= STRUCK && b.str.endsWith(a.str);
      if (raw.str[a.i].length === raw.str[b.i].length ? left && right : left || right) out.set(a.i, [0, a.str.length]);
    }
  }
  return out;
}

// Character ranges [a, b) of item i that are consumed, word by word.
function consumedRanges(raw, i, test) {
  const s = raw.str[i];
  const out = [];
  for (const m of s.matchAll(/\S+/gu)) if (test(bboxOf(roughQuad(raw, i, m.index, m.index + m[0].length)))) out.push(m.index, m.index + m[0].length);
  return out.length ? out : null;
}

// Page text in visual order, with a box for each run the selection layer can show.
export async function selectableLines(page) {
  const raw = page.ocrReplacesLayer ? null : await pdfText(page);
  const lines = [];
  if (raw?.n) {
    const test = consumedTest(page), struck = doubleStruck(raw);
    for (const line of readingOrders(raw).rows.flat()) {
      const runs = [];
      for (const { i, space } of line) {
        const text = raw.str[i], gone = [];
        const duplicate = struck.get(i);
        if (duplicate) gone.push(duplicate);
        const consumed = test && consumedRanges(raw, i, test);
        for (let k = 0; k < consumed?.length; k += 2) gone.push(consumed.slice(k, k + 2));
        gone.sort((a, b) => a[0] - b[0]);
        let at = 0;
        let gap = space;
        for (const [start, end] of [...gone, [text.length, text.length]]) {
          if (start > at) {
            runs.push({ text: text.slice(at, start), quad: roughQuad(raw, i, at, start), space: gap });
            gap = true;
          }
          at = Math.max(at, end);
        }
      }
      if (runs.length) lines.push(runs);
    }
  }
  const recognized = findLines(page) || [];
  for (const line of recognized) {
    if (!line.words.length) continue;
    lines.push(line.words.map(({ text, x, y, w, h }) => ({
      text, quad: [x, y, x + w, y, x + w, y + h, x, y + h], space: true,
    })));
  }
  if (recognized.length) lines.sort((a, b) => a[0].quad[1] - b[0].quad[1]);
  return lines;
}

// ---------- text objects ----------
// Character x offsets within run ri of line li, as drawObject lays them out.
function runOffsets(lay, li, ri, text) {
  const r = lay.lines[li].runs[ri], st = r.style;
  const xs = new Float32Array(text.length + 1);
  let spaces = 0, cps = 0;
  for (let k = 0; k <= text.length; k++) {
    if (k > 0) {
      const c = text.charCodeAt(k - 1);
      if (!(c >= 0xdc00 && c <= 0xdfff)) cps++; // letter spacing counts code points
      if (text[k - 1] === ' ') spaces++;
    }
    xs[k] = (k ? textWidth(text.slice(0, k), st) : 0) + (st.spacing || 0) * cps + (st.wordSpacing || 0) * spaces; // (the layout's own measure: no kerning; integ)
  }
  return xs;
}
function objQuad(o, lay, li, ri, xa, xb) {
  const ln = lay.lines[li], r = ln.runs[ri], st = r.style;
  const fm = fontMetrics(st);
  const base = ln.baseline - (st.rise || 0); // (a raised or lowered run: drawObject)
  const x0 = ln.x + r.x + xa, x1 = ln.x + r.x + xb, top = base - fm.ascent, bot = base + fm.descent;
  let q = [x0, top, x1, top, x1, bot, x0, bot];
  if (o.rot) {
    const cx = o.x + o.w / 2, cy = o.y + o.h / 2, a = (o.rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    q = q.map((v, k) => (k % 2 ? cy + (q[k - 1] - cx) * s + (v - cy) * c : cx + (v - cx) * c - (q[k + 1] - cy) * s));
  }
  return q;
}

// The characters of a text object that lie off the page: Save writes them, but no reader of
// the saved file has them (ocrpage.js leftOut, pdf.js's own test), so Find hasn't either.
// null when the whole object is on the page; else (line, run) -> (character) -> is it off.
function offPage(page, o, lay) {
  const b = objectBounds(o), m = 2; // (glyphs start inside the box, or a hair outside it)
  if (b.x >= m && b.y >= m && b.x + b.w <= page.width - m && b.y + b.h <= page.height - m) return null;
  const out = leftOut(page);
  // (saved as a picture under invisible words, in a font whose glyphs have no width: textpdf.js)
  const picture = o.rasterScale || o.texture || o.bilevel || o.softness > 0 || (page._infoDone && rasterAt(page, b));
  return (li, ri) => {
    const text = o.lines[li].runs[ri].text, xs = runOffsets(lay, li, ri, text), fm = fontMetrics(lay.lines[li].runs[ri].style), f = fm.ascent / (fm.ascent + fm.descent || 1);
    return (k) => {
      const low = text.charCodeAt(k) >= 0xdc00 && text.charCodeAt(k) <= 0xdfff ? k - 1 : k; // (a pair is one glyph)
      const q = objQuad(o, lay, li, ri, xs[low], xs[Math.max(k + 1, low + 1)] ?? xs[text.length]);
      return out([q[0] + (q[6] - q[0]) * f, q[1] + (q[7] - q[1]) * f], picture ? 1 : Math.hypot(q[2] - q[0], q[3] - q[1]));
    };
  };
}

// ---------- layout: two reading orders ----------
// Finding beats precision: a phrase the reader sees must be found, and a match
// that also joins two neighbouring cells is harmless. So the page's own text
// is read twice, and both are searched (matches covering the same glyphs
// count once):
// 1. row order: visual lines top to bottom, each left to right, every line
//    continuing the one above (one block per text direction). This finds
//    everything on one line and every wrap of single-column text (indents,
//    hanging indents, justified text, lists, signature blocks);
// 2. column order (only on pages that have columns): lines split at column
//    boundaries; each part continues on the nearest part below it that
//    overlaps it (a column or a table cell, read top to bottom). Column boundaries come from
//    the page: x positions where parts of two or more lines start after white
//    space, and gaps much wider than the line's word spacing. This finds the
//    wraps inside a column of a multi-column page and inside a table cell;
// 3. content order (only where it differs from row order): items in the
//    order the PDF draws them, which is how pdftotext-style tools read a page
//    (form values drawn before their labels, fields drawn out of place).
// Visual lines are items whose heights overlap (by 40% of the smaller), so
// raised and lowered runs (superscripts, subscripts, mixed sizes) join the
// line they sit on. Between two items of a line goes a space when the gap is
// wider than the line's typical letter gap plus 0.15 em (letter-spaced words
// stay whole).
const emOf = (raw, i) => Math.hypot(raw.geo[i * G + 2], raw.geo[i * G + 3]) || 1;
function frameOf(raw, i) {
  const g = raw.geo, o = i * G;
  const sx = Math.hypot(g[o], g[o + 1]) || 1, size = emOf(raw, i);
  return { ux: g[o] / sx, uy: g[o + 1] / sx, nx: -g[o + 2] / size, ny: -g[o + 3] / size, size };
}
const median = (v) => (v.length ? [...v].sort((x, y) => x - y)[Math.floor(v.length / 2)] : 0);

// { rows: [lines], cols: [[segments]], rank } where a line or segment is
// [{ i, space }] (space: a word break before item i)
export function readingOrders(raw) {
  // (a whitespace item pdf.js puts between two words is a word break after the one
  // before it: marked as an end of line there, as the items themselves are left out)
  const brk = new Uint8Array(raw.flags);
  for (let i = 0, last = -1; i < raw.n; i++) if (!raw.str[i].trim()) { if (last >= 0 && raw.str[i].length) brk[last] |= 4; } else last = i;
  raw = { ...raw, flags: brk };
  const groups = new Map(); // direction -> items
  const rows = [], cols = [], vertical = [];
  // whitespace items stay out: pdf.js also fills gutters with made-up ones
  for (let i = 0; i < raw.n; i++) {
    if (!raw.str[i].trim()) continue;
    if (raw.flags[i] & 1) {
      vertical.push([[{ i, space: false }]]);
      continue;
    }
    // (one direction: within a degree of a group's first item; not by rounding the angle,
    // which put 4.998 and 5.003 degrees in two groups, review r8)
    const f = frameOf(raw, i), deg = (Math.atan2(f.uy, f.ux) * 180) / Math.PI;
    let key = null;
    for (const [k, g] of groups) if (Math.abs(((deg - g.deg + 540) % 360) - 180) < 1) { key = k; break; }
    if (key == null) groups.set((key = groups.size), { f, deg, items: [] });
    groups.get(key).items.push(i);
  }
  const rank = new Int32Array(raw.n).fill(raw.n);
  let r = 0;
  const lineOf = new Int32Array(raw.n).fill(-1);
  let ln = 0;
  for (const { f, items } of groups.values()) {
    const { lines, columns } = layoutGroup(raw, f, items);
    rows.push(lines);
    for (const L of lines) {
      for (const x of L) (rank[x.i] = r++), (lineOf[x.i] = ln);
      ln++;
    }
    cols.push(...columns);
  }
  for (const v of vertical) (rows.push(v), (rank[v[0][0].i] = r++));
  // the alternate orders are kept whole, so a query of any length can run
  // through their joins (most of their text repeats row order's; matches on
  // the same glyphs count once)
  const extra = [...cols];
  // 3. content order: the PDF's own drawing order (what pdftotext-style tools
  // read); a new visual line is a wrap, but a step back to an earlier line starts a
  // block of its own (a phrase never runs from a later line into an earlier one)
  const blocks = [];
  let content = null;
  let prev = -1, line = null, sameOrder = true;
  for (let i = 0; i < raw.n; i++) {
    if (lineOf[i] < 0) continue;
    if (prev >= 0 && rank[i] !== rank[prev] + 1) sameOrder = false;
    if (!content || (prev >= 0 && lineOf[i] < lineOf[prev])) blocks.push((content = [])), (line = null);
    if (!line || lineOf[i] !== lineOf[prev]) content.push((line = []));
    const gap = line.length ? gapAlong(raw, prev, i) : 0;
    line.push({ i, space: line.length > 0 && (gap > 0.15 * emOf(raw, i) || gap < -0.3 * emOf(raw, i) || (!!(raw.flags[prev] & 4) && Math.abs(gap) >= 0.05 * emOf(raw, i))) });
    prev = i;
  }
  if (!sameOrder) extra.push(...blocks);
  return { rows, extra, rank, ncols: cols.length };
}
// gap along the baseline from the end of item p to the start of item i
function gapAlong(raw, p, i) {
  const g = raw.geo, f = frameOf(raw, p);
  return g[i * G + 4] * f.ux + g[i * G + 5] * f.uy - (g[p * G + 4] * f.ux + g[p * G + 5] * f.uy + g[p * G + 6]);
}

function layoutGroup(raw, f, idx) {
  const g = raw.geo;
  const it = idx.map((i) => {
    const o = i * G, a = g[o + 4] * f.ux + g[o + 5] * f.uy, c = g[o + 4] * f.nx + g[o + 5] * f.ny, size = emOf(raw, i);
    return { i, a, e: a + g[o + 6], c, size, top: c - g[o + 7] * size, bot: c + g[o + 8] * size };
  });
  // visual lines by vertical overlap; a line's band is its largest item's
  it.sort((x, y) => x.c - y.c || x.a - y.a);
  const lines = [];
  for (const x of it) {
    let L = null;
    for (let k = lines.length - 1; k >= 0 && k >= lines.length - 3; k--) {
      const M = lines[k], ov = Math.min(M.bot, x.bot) - Math.max(M.top, x.top);
      if (ov >= 0.4 * Math.min(M.bot - M.top, x.bot - x.top)) {
        L = M;
        break;
      }
    }
    if (!L) lines.push((L = { top: x.top, bot: x.bot, size: x.size, items: [] }));
    else if (x.size > L.size) Object.assign(L, { top: x.top, bot: x.bot, size: x.size });
    L.items.push(x);
  }
  lines.sort((x, y) => x.top + x.bot - y.top - y.bot);
  for (const L of lines) {
    L.items.sort((x, y) => x.a - y.a);
    // gaps, and the line's own letter gap (single-letter items placed one by one) and word spacing
    L.gaps = [];
    let end = -Infinity;
    for (const [k, x] of L.items.entries()) {
      if (k) L.gaps.push(x.a - end);
      end = Math.max(end, x.e);
    }
    const singles = L.gaps.filter((gp, k) => raw.str[L.items[k].i].trim().length === 1 && raw.str[L.items[k + 1].i].trim().length === 1);
    L.letter = singles.length >= 3 ? Math.max(0, median(singles)) : 0;
    const spaced = L.items.some((x) => /\S\s+\S/.test(raw.str[x.i]));
    const pos = L.gaps.filter((gp) => gp > 0);
    L.ws = Math.max(0.2 * L.size, spaced || pos.length < 2 ? 0.3 * L.size : median(pos));
  }
  // (an item that starts well back inside the one before, by over 0.3 em, is another word: overlapping text, a stale word under its replacement)
  const spaceBefore = (L, k) => k > 0 && (L.gaps[k - 1] > L.letter + 0.15 * L.items[k].size || L.gaps[k - 1] < -0.3 * L.items[k].size);
  // (and where pdf.js ended a line after the previous item: at least a word break, unless the
  // item goes on exactly where the last one ended, a styled word's next piece on a turned
  // line, which pdf.js can flag; review r8)
  const goesOn = (L, k) => k > 0 && Math.abs(L.gaps[k - 1]) < 0.05 * L.items[k].size;
  const asRow = (L, from = 0, to = L.items.length) => L.items.slice(from, to).map((x, j) => ({ i: x.i, space: j > 0 && (spaceBefore(L, from + j) || (!!(raw.flags[L.items[from + j - 1].i] & 4) && !goesOn(L, from + j))) }));
  // column gutters: vertical bands of white space that two or more lines share
  // (inside a gap wider than the line's own word spacing). Left-, right- and
  // centre-aligned columns all leave one, whatever their edges look like.
  const wide = (L, k) => L.gaps[k - 1] > Math.max(0.5 * L.size, 1.8 * L.ws);
  const ev = [];
  for (const L of lines) {
    let end = -Infinity;
    L.items.forEach((x, k) => {
      if (k && wide(L, k)) ev.push([end, 1], [x.a, -1]);
      end = Math.max(end, x.e);
    });
  }
  ev.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const gutters = [];
  let depth = 0, from = 0;
  for (const [x, d] of ev) {
    if (d > 0 && ++depth === 2) from = x;
    if (d < 0 && depth-- === 2 && x > from) gutters.push([from, x]);
  }
  const inGutter = (g0, g1) => gutters.some(([u, v]) => g0 < v && g1 > u);
  // segments: cut at a gap that crosses a gutter, or one much wider than the word spacing
  const segs = [];
  let cut = false;
  lines.forEach((L, li) => {
    let at = 0, end = -Infinity;
    L.items.forEach((x, k) => {
      if (k) {
        const gp = L.gaps[k - 1];
        if ((wide(L, k) && inGutter(end, x.a)) || gp > Math.max(0.6 * L.size, 2.5 * L.ws)) {
          segs.push({ li, a0: L.items[at].a, a1: end, size: L.size, items: asRow(L, at, k) });
          at = k;
          cut = true;
        }
      }
      end = Math.max(end, x.e);
    });
    segs.push({ li, a0: L.items[at].a, a1: end, size: L.size, items: asRow(L, at) });
  });
  const columns = [];
  if (cut) {
    // a column: each segment continues on the nearest segment below it (within
    // twelve lines' height: tall table cells too) that overlaps it, read top to bottom
    // (only the next lines within reach are looked at: near-linear on dense tables)
    const below = new Map(), above = new Set(), byLine = lines.map(() => []);
    for (const S of segs) byLine[S.li].push(S);
    for (const S of segs) {
      let best = null;
      for (let lj = S.li + 1; lj < lines.length && !best && lines[lj].top - lines[S.li].top <= 12 * S.size; lj++) {
        best = byLine[lj].find((T) => !above.has(T) && T.a0 < S.a1 && T.a1 > S.a0) || null;
      }
      if (best) below.set(S, best), above.add(best);
    }
    for (const S of segs) {
      if (above.has(S)) continue;
      const chain = [S.items];
      for (let T = below.get(S); T; T = below.get(T)) chain.push(T.items);
      columns.push(chain);
    }
  }
  return { lines: lines.map((L) => asRow(L)), columns };
}

// Runs of four or more single letters with spaces between ("R E S P I R A T O
// R Y": letter spacing pdf.js read as words), also indexed joined up, within
// their own run only (it starts and ends at a word boundary) and in their
// line's context ("Check RESPIRATORY status").
const SPACED = /(?<![\p{L}\p{M}])(?:\p{L}\p{M}* ){3,}\p{L}\p{M}*(?![\p{L}\p{M}])/gu;

// ---------- one page's entry ----------
// Blocks: the PDF's own text in its two reading orders (readingOrders()), one
// text object, one object's textSpans, one paragraph of OCR lines. Sources
// never run into each other. Synchronous given the PDF text, so edits
// re-index right away.
export function buildEntry(page, raw) {
  const b = new Builder();
  const extra = []; // segments after the pdf items
  const nItems = raw?.n || 0;
  const seg = (s) => nItems + extra.push(s) - 1;
  // (a recognized page's text is its saved form, savedText: Save has already left out
  // what edits consumed)
  const test = raw?.saved ? null : consumedTest(page);
  // 1. the page's own text, minus what edits consumed, in both reading orders
  const orders = nItems ? readingOrders(raw) : { rows: [], extra: [], rank: new Int32Array(0) };
  const skips = new Map(); // item -> skip(off) for its consumed characters
  const skipOf = (i) => {
    if (!test) return null;
    if (!skips.has(i)) {
      const ranges = consumedRanges(raw, i, test);
      skips.set(i, ranges && ((k) => {
        for (let j = 0; j < ranges.length; j += 2) if (k >= ranges[j] && k < ranges[j + 1]) return true;
        return false;
      }));
    }
    return skips.get(i);
  };
  const struck = nItems ? (raw.struck ||= doubleStruck(raw)) : null;
  const dropOf = (i) => { const r = struck.get(i); return r && ((k) => k >= r[0] && k < r[1]); };
  const emit = (lines) => {
    lines.forEach((line, li) => {
      if (li) b.eol();
      for (const { i, space } of line) {
        if (space) b.space(-1, 0, 0);
        b.add(raw.str[i], i, skipOf(i), dropOf(i));
      }
    });
    b.bound();
  };
  for (const lines of orders.rows) emit(lines);
  for (const lines of orders.extra) emit(lines);
  // letter-spaced runs, joined, with the rest of their row line around them
  for (const lines of orders.rows) for (const line of lines) {
    const runs = new Map(); // item -> [a0, a1, ...] spans of spaced runs
    for (const { i } of line) for (const m of raw.str[i].matchAll(SPACED)) {
      if (!runs.has(i)) runs.set(i, []);
      runs.get(i).push(m.index, m.index + m[0].length);
    }
    if (!runs.size) continue;
    for (const { i, space } of line) {
      if (space) b.space(-1, 0, 0);
      const r = runs.get(i);
      const d = dropOf(i);
      b.add(raw.str[i], i, skipOf(i), (r || d) && ((k) => d?.(k) || (r && raw.str[i][k] === ' ' && r.some((_, j) => j % 2 === 0 && k > r[j] && k < r[j + 1]))));
    }
    b.bound();
  }
  // 2. text objects (a saved form has them already, in the saved file's order); any object's textSpans
  for (const o of page.objects) {
    if (o.kind === 'text' && !raw?.saved) {
      const lay = layoutText(o), off = offPage(page, o, lay);
      o.lines.forEach((ln, li) => {
        if (li) b.eol();
        ln.runs.forEach((r, ri) => r.text && b.add(r.text, seg({ kind: 'obj', o, lay, li, ri }), off && off(li, ri)));
      });
      b.bound();
    }
    // (a recognized block moved here: its words; a saved form has them already)
    if (o.scanText && !raw?.saved) {
      for (const l of liftedText(o)) {
        for (const w of l.words) b.add(w.text, seg({ kind: 'span', text: w.text, quad: w.quad })), b.space(-1, 0, 0);
        b.eol();
      }
      b.bound();
    }
    // Extension point: objects of any kind may carry textSpans: [{ text, quad }]
    // (page units, quad = start top, end top, end bottom, start bottom), for
    // example a lifted piece that took text with it. Indexed like OCR words.
    if (Array.isArray(o.textSpans)) {
      for (const sp of o.textSpans) {
        if (!sp?.text || sp.quad?.length !== 8) continue;
        b.add(String(sp.text), seg({ kind: 'span', text: String(sp.text), quad: sp.quad }));
        b.space(-1, 0, 0);
      }
      b.bound();
    }
  }
  const rec = findLines(page);
  const out = b.done();
  // the order matches are listed in: row order of the PDF's text, then objects, then OCR
  const rank = new Int32Array(nItems + extra.length);
  rank.set(orders.rank);
  for (let k = 0; k < extra.length; k++) rank[nItems + k] = nItems + k;
  return { ...out, extra, nItems, raw, rank, layers: page.layers, objects: page.objects, ocr: page.ocr, rec };
}

// Where a normalized character is shown: { x, y, h } of its glyph's middle
// (page units, as displayed; items spread their characters evenly here, which
// is enough to order matches).
// bl / size: its baseline's height and its font size, for horizontal text
// (PDF text, unrotated text objects); null for OCR words and turned text.
export function charPoint(entry, k) {
  const sg = entry.seg[k], off = entry.off[k];
  let q, bl = null, size = null;
  if (sg < 0) return null;
  if (sg < entry.nItems) {
    // (a saved form's character on its glyph, as it is drawn and listed; else its item's share)
    const P = entry.raw.saved ? savedPositions(entry.raw) : null, qi = P?.items[sg]?.[off] ?? -1;
    q = qi >= 0 ? P.quads[qi] : roughQuad(entry.raw, sg, off, off + 1);
    const f = frameOf(entry.raw, sg), o = P?.lines.get(qi);
    // (a typed character: its object's line, or none when the box is turned, as below)
    if (o) ({ bl, size } = o);
    else if (Math.abs(f.uy) < 0.05 && f.ux > 0) (bl = entry.raw.geo[sg * G + 5]), (size = f.size);
  } else {
    const x = entry.extra[sg - entry.nItems];
    if (x.kind === 'obj') {
      const xs = (x.xs ||= runOffsets(x.lay, x.li, x.ri, x.o.lines[x.li].runs[x.ri].text));
      const by = shiftsOf(x.o, x.li, x.ri, xs.length - 1)?.[off] || 0;
      q = objQuad(x.o, x.lay, x.li, x.ri, xs[off] + by, xs[Math.min(off + 1, xs.length - 1)] + by);
      if (!x.o.rot) (bl = x.lay.lines[x.li].baseline), (size = x.lay.lines[x.li].runs[x.ri].style.size);
    } else q = x.kind === 'ocr' ? [x.x, x.y, x.x + x.w, x.y, x.x + x.w, x.y + x.h, x.x, x.y + x.h] : x.quad;
  }
  return { x: (q[0] + q[2] + q[4] + q[6]) / 4, y: (q[1] + q[3] + q[5] + q[7]) / 4, h: Math.max(1, Math.hypot(q[6] - q[0], q[7] - q[1])), bl, size };
}

// Matches of one entry, once per set of glyphs (the reading orders find the
// same phrase twice), in displayed order across all sources: top to bottom
// by visual line, then left to right. Returns { m: Int32Array [s, e, ...],
// keys: Float32Array [y, x, ...] } (keys: each match's first glyph, as listed).
export function uniqueMatches(entry, m) {
  const seen = new Set(), keep = [];
  const first = (s, e) => {
    for (let k = s; k < e; k++) if (entry.seg[k] >= 0) return k;
    return s;
  };
  const last = (s, e) => {
    for (let k = e - 1; k >= s; k--) if (entry.seg[k] >= 0) return k;
    return e - 1;
  };
  for (let j = 0; j < m.length; j += 2) {
    const a = first(m[j], m[j + 1]), z = last(m[j], m[j + 1]);
    const key = entry.seg[a] + ':' + entry.off[a] + ':' + entry.seg[z] + ':' + (entry.off[z] + entry.len[z]);
    if (seen.has(key)) continue;
    seen.add(key);
    const p = charPoint(entry, a) || { x: 0, y: 0, h: 1 };
    keep.push({ s: m[j], e: m[j + 1], ...p });
  }
  // visual lines: by baseline where the hit has one (within half the smaller
  // font size: one line whatever the sizes, two baselines never merge); hits
  // without one (OCR words, turned text) by overlapping height (40% of the
  // smaller; the line's band is its tallest hit's)
  // (every member with a baseline is checked: a big hit can't widen the tolerance)
  keep.sort((u, v) => (u.bl ?? u.y) - (v.bl ?? v.y) || u.x - v.x);
  let line = 0, b0 = Infinity, b1 = -Infinity, members = [];
  for (const k of keep) {
    const t0 = k.y - k.h / 2, t1 = k.y + k.h / 2;
    const based = members.filter((m) => m.bl != null);
    const same = k.bl != null && based.length ? based.every((m) => Math.abs(k.bl - m.bl) <= 0.5 * Math.min(k.size, m.size)) : members.length > 0 && Math.min(b1, t1) - Math.max(b0, t0) >= 0.4 * Math.min(b1 - b0, k.h);
    if (!same) (line++, (b0 = t0), (b1 = t1), (members = []));
    else if (k.h > b1 - b0) (b0 = t0), (b1 = t1);
    members.push(k);
    k.line = line;
  }
  keep.sort((u, v) => u.line - v.line || u.x - v.x);
  const out = new Int32Array(keep.length * 2), keys = new Float32Array(keep.length * 2);
  keep.forEach((k, j) => ((out[j * 2] = k.s), (out[j * 2 + 1] = k.e), (keys[j * 2] = k.y), (keys[j * 2 + 1] = k.x)));
  return { m: out, keys };
}

// A glyph's identity while its source is unchanged: a PDF item and character
// of the same PDF text, a character of a text object's run in the same
// `lines` array (an edit replaces the array; undo brings the old one back), an
// OCR word or span by its values. Find keeps the selection on the hit made of
// the same glyphs (search.js). null for separators.
const ids = new WeakMap();
let nextId = 1;
const idOf = (o) => ids.get(o) || (ids.set(o, nextId), nextId++);
// (a saved form is read again after every edit of its page: its characters are known by
// their source's identity, savedPositions; one no source word matched, by its item's text,
// origin and which such item)
const savedKeys = new WeakMap();
function savedItem(raw, i) {
  let keys = savedKeys.get(raw);
  if (!keys) {
    const seen = new Map();
    keys = raw.str.map((t, j) => {
      const k = t + '@' + Math.round(raw.geo[j * G + 4] * 10) + ',' + Math.round(raw.geo[j * G + 5] * 10);
      seen.set(k, (seen.get(k) || 0) + 1);
      return k + '#' + seen.get(k);
    });
    savedKeys.set(raw, keys);
  }
  return keys[i];
}
export function glyphKey(entry, k) {
  const sg = entry.seg[k], off = entry.off[k];
  if (sg < 0) return null;
  if (sg < entry.nItems) {
    // (its source's identity: a saved form's, or a page's own glyph once placed; else by its read)
    const P = positionsOf(entry.raw), id = P?.ids?.[sg]?.[off];
    if (id) return id;
    return entry.raw.saved ? 'q' + savedItem(entry.raw, sg) + ':' + off : 'p' + idOf(entry.raw) + ':' + sg + ':' + off;
  }
  const x = entry.extra[sg - entry.nItems];
  if (x.kind === 'obj') return typedCharId(x.o, x.li, x.ri, off);
  if (x.kind === 'ocr') return 'w' + [x.text, x.x, x.y, x.w, x.h].join(',') + ':' + off;
  return 's' + x.text + ',' + x.quad.join(',') + ':' + off;
}
// Match [s, e) by its glyphs: its first and last glyph's keys (as uniqueMatches tells hits apart).
export function hitKey(entry, s, e) {
  let a = s, z = e - 1;
  while (a < e && entry.seg[a] < 0) a++;
  while (z > a && entry.seg[z] < 0) z--;
  return a < e ? glyphKey(entry, a) + '|' + glyphKey(entry, z) + ':' + entry.len[z] : null;
}
// The text of the glyphs `keep(k)` accepts, as their sources have it, each
// glyph once (the reading orders repeat the PDF's text), in entry order;
// separators between them as one space. { text: [chars], at: glyphKey -> index }.
export function sourceText(entry, keep) {
  const text = [], at = new Map();
  let gap = false;
  for (let k = 0; k < entry.seg.length; k++) {
    const sg = entry.seg[k];
    if (sg < 0) {
      gap = text.length > 0;
      continue;
    }
    if (!keep(k)) continue;
    const g = glyphKey(entry, k);
    // (another reading order's copy, or the same source character again: one that
    // normalizes to several units, É to E and its accent, gives each unit its key)
    if (at.has(g)) continue;
    if (gap) (text.push(' '), (gap = false));
    if (!at.has(g)) at.set(g, text.length);
    const x = sg < entry.nItems ? null : entry.extra[sg - entry.nItems];
    const src = !x ? entry.raw.str[sg] : x.kind === 'obj' ? x.o.lines[x.li].runs[x.ri].text : x.text;
    text.push(src[entry.off[k]] ?? '');
  }
  return { text, at };
}

export const isStale = (e, page) => !e || e.layers !== page.layers || e.objects !== page.objects || e.ocr !== page.ocr || e.rec !== findLines(page);

// Approximate bytes held by an entry (for the memory budget).
export function entryBytes(e) {
  let n = e.text.length * 2 + e.seg.byteLength + e.off.byteLength + e.len.byteLength + Object.values(e.v || {}).reduce((a, s) => a + s.length * 2, 0);
  if (e.raw && !e.raw._counted) {
    e.raw._counted = true;
    n += e.raw.geo.byteLength + e.raw.font.byteLength + e.raw.flags.byteLength + e.raw.str.reduce((a, s) => a + 24 + s.length * 2, 0) + e.raw.n * 8;
  }
  return n;
}

// ---------- positioned glyphs ----------
// Where each glyph of a page is drawn, from its content stream: for every
// text-showing operator, textOpBoxes gives the text matrix, the pen start and
// each element's advance (glyph widths with TJ numbers, Tc, Tw and Tz), and
// the operator list gives each glyph's character. Operators it can't place
// (clipping text modes, vertical fonts, nothing recorded) stay in the sequence
// as unplaced glyphs, so lining up never skips them and borrows the next
// line's glyphs. pdf.js's text items are lined up with the glyphs character by
// character; an item counts as placed only when every glyph it got is placed
// and starts on the item's own baseline (within a quarter em), within its
// length. When an item's glyphs have to be searched for (out of step), only
// glyphs near the item are tried, and two possible owners mean unplaced.
// Unplaced items highlight whole.
const glyphCache = new WeakMap(); // page -> { raw, promise, value }
const made = new WeakMap(); // page -> the edit page whose text-op data Find had computed
// A saved form's characters on the page, and what each is (post/kept-layer, review r8).
// Nothing is looked up by spelling or by nearness: pdf.js reads a content stream in order,
// and the saved form's glyphs are known in that same order (raw.seq, savedText): the page's
// own glyphs (textOpBoxes, content order, less what the exporter took out), then what the
// exporter wrote after them, as it wrote it (raw.log: typed glyphs, the text layer, the
// recognized words). The characters of pdf.js's items, one after another, and those glyphs,
// one after another, are one sequence: one walk pairs them, comparing each glyph's text as
// is or compatibility-normalized (a ligature glyph is two letters in pdf.js's text), past the
// spaces pdf.js makes up and the glyphs it leaves out (below). Each character then has its
// glyph, and with it its box and its source: a page glyph by operator and element, a
// recognized word, a typed character (typedCharId). Position only checks the walk: an
// item whose first glyph lies off its start, or text that stops agreeing, starts it again
// at the next glyph that spells the item and lies on it. Counted, with every visible
// character left without a glyph's box: raw.walk { resync, lost } (geomStats too).
// What pdf.js leaves out (p363 holds it to this): whitespace glyphs (a space it makes up, or
// none) and format characters (all but the soft hyphen, vendored), which the walk steps past,
// and glyphs off the page (leftOut), which are no part of the sequence.
// { items: [Int32Array char -> quad], quads, ids: [[id]], lines }.
const NFKC = (t) => t.normalize('NFKC');
const boxQuad = (b) => [b.x, b.y, b.x + b.w, b.y, b.x + b.w, b.y + b.h, b.x, b.y + b.h];
// The page's own glyphs in a saved form, in content order: each { t, q (quad), pt (baseline
// start), id } (t null: an operator whose glyphs can't be read). `stripped`: the old layer
// went (every text-show of such a page is invisible: none is left).
export async function ownSequence(page, stripped, superseded = null) {
  if (page.source.type !== 'pdf' || stripped) return [];
  const boxes = await textOpBoxes(page);
  const gone = page.layers.length ? await hiddenGlyphs(page, boxes) : new Map();
  const out = [], off = leftOut(page);
  for (const b of boxes) {
    const h = gone.get(b);
    if (b.annot || h === true || superseded?.has(b.op)) continue;
    const uni = b.uni || b.allUni;
    if (!b.parts || !b.glyph || !uni || !b.geo) { out.push({ t: null }); continue; }
    // (its full box, descent to ascent: as a page read from the file draws it, placeGlyphs)
    const starts = glyphBoxes(b); // (the same glyphs from their baselines: where pdf.js has them start)
    glyphBoxes(b, 'full').forEach((g, j) => {
      if (h?.keep && !h.keep[j]) return;
      const [gs, ge, gt, gu] = g.quad;
      if (off(starts[j].quad[0], glyphWidth(b, g.el))) return;
      out.push({ t: uni[g.el] ?? '', q: [...gu, ...gt, ...ge, ...gs], pt: starts[j].quad[0], id: 'g' + b.op + '.' + g.el });
    });
  }
  return out;
}
const rawPositions = new WeakMap(); // saved form -> its positions
function savedPositions(raw) {
  let v = rawPositions.get(raw);
  if (v) return v;
  const quads = [], items = new Array(raw.n), ids = new Array(raw.n), lines = new Map(); // (lines: a typed quad -> its line's baseline and size)
  // where each typed character is drawn, by its identity
  const typed = new Map();
  for (const o of raw.typed || []) {
    const lay = layoutText(o);
    o.lines.forEach((ln, li) => ln.runs.forEach((r, ri) => {
      if (!r.text) return;
      const xs = runOffsets(lay, li, ri, r.text), by = shiftsOf(o, li, ri, r.text.length), fm = fontMetrics(lay.lines[li].runs[ri].style), f = fm.ascent / (fm.ascent + fm.descent || 1);
      for (let c = 0; c < r.text.length; c++) {
        const q = objQuad(o, lay, li, ri, xs[c] + (by?.[c] || 0), xs[c + 1] + (by?.[c] || 0));
        typed.set(typedCharId(o, li, ri, c), { q, pt: [q[0] + (q[6] - q[0]) * f, q[1] + (q[7] - q[1]) * f], line: o.rot ? { bl: null, size: null } : { bl: lay.lines[li].baseline, size: lay.lines[li].runs[ri].style.size } });
      }
    }));
  }
  // a kept invisible word that a recognized word pairs with: drawn on that word (the print)
  const at = new Map();
  for (const w of raw.own || []) if (w.inv && w.at) for (const g of w.glyphs || []) at.set('g' + g.id, boxQuad(w.at));
  // the glyph sequence: { t, q (quad index), pt, id(k) }
  const seq = [];
  for (const g of raw.seq || []) seq.push(g.t == null ? { t: null } : { t: g.t, q: quads.push(at.get(g.id) || g.q) - 1, pt: g.pt, id: (k) => g.id + ':' + k });
  for (const g of raw.log || []) {
    if (g.box) {
      const q = quads.push(boxQuad(g.box)) - 1;
      seq.push({ t: g.t, q, pt: g.pt, id: (k) => g.id + ':' + k });
    } else if (g.ids) {
      // (a typed glyph, or the text layer's word, a glyph a character: each on its own box;
      // one off the page is no part of the text, one within a point of its edge may not be)
      const put = (t, ids, w) => {
        const u = ids.map((x) => typed.get(x));
        if (!u.every(Boolean)) return void seq.push({ t, q: -1, id: () => undefined });
        const wide = w ?? Math.hypot(u.at(-1).q[2] - u[0].q[0], u.at(-1).q[3] - u[0].q[1]);
        if (raw.leftOut?.(u[0].pt, wide, 1)) return;
        const qs = u.map((x) => (lines.set(quads.length, x.line), quads.push(x.q) - 1));
        seq.push({ t, q: qs[0], qs, pt: u[0].pt, id: (k) => ids[k], edge: !!raw.leftOut?.(u[0].pt, wide, -1) });
      };
      if (!g.word) put(g.t, g.ids);
      else for (let c = 0; c < g.t.length; ) {
        const n = String.fromCodePoint(g.t.codePointAt(c)).length;
        put(g.t.slice(c, c + n), g.ids.slice(c, c + n), 1);
        c += n;
      }
    } else seq.push({ t: g.t, q: -1, id: () => undefined }); // (a space between words)
  }
  const blank = (g) => g.t != null && !g.t.trim();
  // how glyph g spells s at c: its length there, or 0
  const spell = (g, s, c) => {
    if (g?.t == null || !g.t) return 0;
    if (s.startsWith(g.t, c)) return g.t.length;
    const n = NFKC(g.t);
    return n !== g.t && s.startsWith(n, c) ? n.length : 0;
  };
  // glyphs the text may be without: format characters, a typed one at the page's edge, an
  // operator whose glyphs can't be read
  const droppable = (k) => {
    const g = seq[k];
    return !g || !g.t || g.edge || /^\p{Cf}+$/u.test(g.t);
  };
  let j = 0, resync = 0, lost = 0;
  for (let i = 0; i < raw.n; i++) {
    const s = raw.str[i], map = (items[i] = new Int32Array(s.length).fill(-1)), id = (ids[i] = new Array(s.length));
    if (!s.trim()) continue;
    const o = i * G, ox = raw.geo[o + 4], oy = raw.geo[o + 5], sx = Math.hypot(raw.geo[o], raw.geo[o + 1]) || 1, ux = raw.geo[o] / sx, uy = raw.geo[o + 1] / sx, size = emOf(raw, i), W = raw.geo[o + 6];
    const marks = s.match(/\p{M}/gu)?.length || 0;
    // (glyph g lies on this item, at its character c: the cross-check)
    const on = (g, c) => {
      if (!g.pt) return true;
      const dx = g.pt[0] - ox, dy = g.pt[1] - oy, a = dx * ux + dy * uy, n = -dx * uy + dy * ux;
      return Math.abs(n) < 0.6 * size && a > -0.6 * size && a < W + (0.6 + 0.6 * marks) * size && (c > 0 || a < 0.6 * size + 0.3 * W);
    };
    let first = true;
    for (let c = 0; c < s.length; ) {
      if (!s[c].trim()) {
        if (j < seq.length && blank(seq[j])) j++;
        c++;
        continue;
      }
      while (j < seq.length && blank(seq[j])) j++;
      let n = j < seq.length ? spell(seq[j], s, c) : 0;
      if (n && first && !on(seq[j], c)) n = 0; // (the item doesn't start where this glyph is)
      if (!n) {
        // (glyphs pdf.js leaves out, a few)
        let k = j;
        while (k < seq.length && k < j + 4 && (droppable(k) || blank(seq[k])) && !spell(seq[k], s, c)) k++;
        if (k > j && k < seq.length && spell(seq[k], s, c) && on(seq[k], c)) (j = k), (n = spell(seq[k], s, c));
      }
      if (!n) {
        // out of step: again at the next glyph that spells this and the next characters and lies here
        let k = -1;
        for (let x = j; x < seq.length && x < j + 4000; x++) {
          if (!spell(seq[x], s, c) || !on(seq[x], c)) continue;
          const m = spell(seq[x], s, c), y = x + 1, nx = c + m;
          if (nx < s.length && s[nx].trim() && y < seq.length && !blank(seq[y]) && !spell(seq[y], s, nx)) continue;
          k = x;
          break;
        }
        if (k < 0) { lost++; c++; continue; } // (this character is placed by its share)
        resync++;
        j = k;
        n = spell(seq[j], s, c);
      }
      const g = seq[j];
      for (let k = 0; k < n; k++) {
        map[c + k] = g.qs ? g.qs[Math.min(k, g.qs.length - 1)] : g.q;
        id[c + k] = g.id(k);
      }
      if (g.q < 0) (lost += n), map.fill(-1, c, c + n);
      c += n;
      j++;
      first = false;
    }
  }
  raw.walk = { resync, lost };
  geomStats.resync += resync;
  geomStats.lost += lost;
  rawPositions.set(raw, (v = { items, quads, ids, lines }));
  return v;
}
// a page text's placed glyphs, when known: a saved form's at once, a file text's once placed
const placedOf = new WeakMap(); // file text -> its placed glyphs
export const positionsOf = (raw) => (raw?.saved ? savedPositions(raw) : (raw && placedOf.get(raw)) || null);
export function pagePositions(page, raw) {
  if (raw?.saved) {
    // (a saved form: its recognized words placed on their own boxes, worked out at once)
    let c = glyphCache.get(page);
    if (!(c && c.raw === raw)) glyphCache.set(page, (c = { raw, value: savedPositions(raw), promise: null }));
    return c.value;
  }
  if (page.source.type !== 'pdf' || !raw?.n) return null;
  let c = glyphCache.get(page);
  if (c && c.raw === raw) return c.value || c.promise;
  c = { raw, value: null, promise: null };
  c.promise = placeGlyphs(page, raw, c).catch(() => ({ items: [] })).then((v) => (v.items.length && placedOf.set(raw, v), (c.value = v)));
  glyphCache.set(page, c);
  return c.promise;
}
export const cachedPositions = (page, raw) => {
  if (raw?.saved) return pagePositions(page, raw); // (a saved form's: worked out at once)
  const c = glyphCache.get(page);
  return c && c.raw === raw ? c.value : null;
};
// Forget a page's placed glyphs, and the PDF-side data Find made for them
// (pdfengine's text-op boxes and pdf.js's operator lists of the edit copy);
// they come back on demand.
export function dropPositions(page) {
  const c0 = glyphCache.get(page);
  if (c0?.raw && !c0.raw.saved) placedOf.delete(c0.raw);
  glyphCache.delete(page);
  const p2 = made.get(page);
  if (!p2) return;
  made.delete(page);
  delete p2._lsTextOps;
  try {
    p2.cleanup();
  } catch {
    // still rendering: pdf.js keeps it
  }
}

// A placing that settles after its page's entry was replaced (the page left
// the view, or Find closed) gives back the PDF-side data it made right away.
// (the edit copy is held while it reads: an export's clean-up waits for it)
async function placeGlyphs(page, raw, c) {
  const { p2, release } = await acquireEdit(page);
  try {
    return await placeGlyphsOn(page, raw, c, p2);
  } finally {
    release();
  }
}
async function placeGlyphsOn(page, raw, c, p2) {
  const mine = !p2._lsTextOps;
  if (mine) made.set(page, p2);
  const stale = () => {
    if (glyphCache.get(page) === c) return false;
    if (mine && made.get(page) !== p2) {
      delete p2._lsTextOps;
      try {
        p2.cleanup();
      } catch {
        // still rendering: pdf.js keeps it
      }
    }
    return true;
  };
  const boxes = await textOpBoxes(page);
  if (stale()) return { items: [] };
  let list = null;
  await renderRegion(p2, { scale: 1, rect: { x: 0, y: 0, w: 1, h: 1 }, filter: (i, l) => ((list = l), false) });
  if (stale()) return { items: [] };
  const byOp = new Map(boxes.map((b) => [b.op, b]));
  // every glyph in drawing order: its text (NFKC, as pdf.js gives item text),
  // quad and baseline start, or null for both when its operator can't be placed
  const gu = [], gq = [], gb = [], gid = []; // (gid: operator.element, as ownWords has it)
  for (let op = 0; list && op < list.fnArray.length; op++) {
    if (list.fnArray[op] !== OPS.showText) continue;
    const args = list.argsArray[op]?.[0];
    if (!Array.isArray(args)) continue;
    const b = byOp.get(op);
    const ok = b?.parts && b.glyph && b.parts.length === args.length;
    let pen = ok ? b.geo.x : 0;
    for (let k = 0; k < args.length; k++) {
      const el = args[k];
      const adv = ok ? (-b.parts[k] / 1000) * b.geo.fs * b.geo.th : 0;
      if (el && typeof el === 'object') {
        gu.push((el.unicode || '').normalize('NFKC'));
        gid.push(op + '.' + k);
        if (ok) {
          const { m, y, fs, asc, desc } = b.geo, afs = Math.abs(fs);
          const P = (u, v) => [m[0] * u + m[2] * v + m[4], m[1] * u + m[3] * v + m[5]];
          const top = y + asc * afs, bot = y + desc * afs;
          gq.push([...P(pen, top), ...P(pen + adv, top), ...P(pen + adv, bot), ...P(pen, bot)]);
          gb.push(P(pen, y));
        } else gq.push(null), gb.push(null);
      }
      pen += adv;
    }
  }
  // a grid of glyph baseline starts, for looking near an item
  const CELL = 24, grid = new Map();
  gb.forEach((p, k) => {
    if (!p) return;
    const key = Math.floor(p[0] / CELL) + ',' + Math.floor(p[1] / CELL);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(k);
  });
  const near = (i) => {
    const o = i * G, cx = Math.floor(raw.geo[o + 4] / CELL), cy = Math.floor(raw.geo[o + 5] / CELL), out = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) out.push(...(grid.get(cx + dx + ',' + (cy + dy)) || []));
    return out.sort((x, y) => x - y);
  };
  const items = new Array(raw.n).fill(null); // per item: Int32Array char -> glyph (-1: none), or null (unplaced)
  let next = 0;
  for (let i = 0; i < raw.n; i++) {
    const s = raw.str[i];
    if (!s.trim()) continue;
    let r = align(raw, i, gu, gq, gb, next);
    if (!r) {
      // out of step (text pdf.js leaves out, annotations): the glyphs near this item that line up with it
      const first = s.trim()[0];
      const found = [];
      for (const k of near(i)) {
        if (!gu[k].startsWith(first) || !onBaseline(raw, i, gb[k])) continue;
        const t = align(raw, i, gu, gq, gb, k);
        if (t) found.push(t);
        if (found.length > 1) break;
      }
      r = found.length === 1 ? found[0] : null; // two possible owners: don't guess
    }
    if (r) {
      next = r.next;
      if (r.placed) items[i] = r.map;
    }
  }
  // each placed character's identity: its glyph (and its place in the glyph's text), the
  // same as a recognized page's saved form gives the page's own glyphs (savedPositions)
  const ids = items.map((map) => {
    if (!map) return null;
    let last = -1, from = 0;
    return Array.from(map, (g, c) => (g < 0 ? undefined : (g !== last && ((last = g), (from = c)), 'g' + gid[g] + ':' + (c - from))));
  });
  return { items, quads: gq, ids };
}
// does a glyph start (baseline point) sit on item i's baseline, within its length? (pdf.js
// leaves combining marks' advances out of an item's width: each may add up to 0.6 em)
function onBaseline(raw, i, p) {
  if (!p) return false;
  const g = raw.geo, o = i * G, f = frameOf(raw, i);
  const dx = p[0] - g[o + 4], dy = p[1] - g[o + 5];
  const along = dx * f.ux + dy * f.uy, across = dx * f.nx + dy * f.ny;
  const marks = raw.str[i].match(/\p{M}/gu)?.length || 0;
  return Math.abs(across) < 0.25 * f.size && along > -0.3 * f.size && along < g[o + 6] + (0.3 + 0.6 * marks) * f.size;
}
// item i's characters against glyphs from k: each non-space character (or a
// ligature's letters) to one glyph with that text; spaces may or may not be
// glyphs. Returns { map, next, placed } (placed: every glyph has a position),
// or null when the characters or positions don't line up.
function align(raw, i, gu, gq, gb, k) {
  const s = raw.str[i], map = new Int32Array(s.length).fill(-1);
  const blank = (u) => u !== '' && !u.trim();
  let placed = true;
  for (let c = 0; c < s.length; ) {
    const ch = String.fromCodePoint(s.codePointAt(c));
    if (!ch.trim()) {
      if (k < gu.length && blank(gu[k])) k++;
      c += ch.length;
      continue;
    }
    // (a space glyph that isn't in the text, or a format character, which pdf.js leaves out)
    while (k < gu.length && (blank(gu[k]) || (/^\p{Cf}+$/u.test(gu[k]) && !s.startsWith(gu[k], c)))) k++;
    if (k >= gu.length || !gu[k]) return null;
    // (one glyph's text, or several that pdf.js composes into the text's characters: a
    // letter and its combining marks, e and ◌́ read as é; the first glyph places them)
    let n = 1, t = gu[k];
    while (!s.startsWith(t, c) && n < 4 && k + n < gu.length && /^\p{M}/u.test(gu[k + n])) t = (gu[k] + gu.slice(k + 1, k + ++n).join('')).normalize('NFKC');
    if (!s.startsWith(t, c)) return null;
    if (!gq[k]) placed = false; // its operator can't be placed: keep in step, highlight the whole item
    else if (!onBaseline(raw, i, gb[k])) return null; // someone else's glyph: out of step
    for (let j = c; j < c + t.length; j++) map[j] = k;
    c += t.length;
    k += n;
  }
  return { map, next: k, placed };
}

// ---------- geometry of a match ----------
// (test hook, search.geomStats: how often a match had to be placed without its glyphs, and
// how often a saved form's walk started again or left a visible character without one)
export const geomStats = { share: 0, whole: 0, resync: 0, lost: 0 };
// Quads (page units) for normalized characters [s, e) of an entry, and
// whether they are exact. PDF text uses the page's placed glyphs (`pos`, from
// pagePositions; one quad per run of glyphs of one operator); a part of an
// item without placed glyphs highlights the whole item, and so does a part of
// an OCR word or text span.
// (count: false, not counted in geomStats: for hitBox)
export function matchGeometry(entry, s, e, pos, count = true) {
  const quads = [];
  let exact = wholeSpans(entry, s, e);
  const raw = entry.raw;
  for (const { seg: sg, a, b } of sourceRanges(entry, s, e)) {
    if (sg < entry.nItems) {
      const len = raw.str[sg].length, map = pos?.items[sg];
      const ks = [];
      let placed = !!map;
      if (map) for (let c = a; c < b; c++) {
        if (map[c] >= 0) ks[ks.length - 1] !== map[c] && ks.push(map[c]);
        else if (raw.str[sg][c].trim()) placed = false;
      }
      if (placed && ks.length) {
        // consecutive glyphs on one line make one quad (kerning or TJ gaps under
        // a third of the glyph height between them)
        let q0 = pos.quads[ks[0]], q1 = q0;
        for (let j = 1; j <= ks.length; j++) {
          const q = j < ks.length ? pos.quads[ks[j]] : null;
          const h = Math.hypot(q1[6] - q1[0], q1[7] - q1[1]);
          // (and the same top and bottom: a taller glyph between two others would be cut)
          if (q && ks[j] === ks[j - 1] + 1 && Math.hypot(q[0] - q1[2], q[1] - q1[3]) < h / 3 && Math.hypot(q[6] - q1[4], q[7] - q1[5]) < h / 3 && Math.abs(Math.hypot(q[6] - q[0], q[7] - q[1]) - h) < 0.02 * h) q1 = q;
          else {
            quads.push([q0[0], q0[1], q1[2], q1[3], q1[4], q1[5], q0[6], q0[7]]);
            if (q) q0 = q1 = q;
          }
        }
      } else if (raw.flags[sg] & 3 || (a === 0 && b === len)) {
        // (vertical or right-to-left text, or all of an item: the whole item)
        quads.push(itemQuad(raw, sg));
        if (count) geomStats.whole++;
        if (!(a === 0 && b === len) || raw.flags[sg] & 1) exact = false;
      } else {
        // (part of an item whose glyphs can't be placed: its share of the item, never the whole)
        quads.push(itemQuad(raw, sg, a / len, b / len));
        if (count) geomStats.share++;
        exact = false;
      }
      continue;
    }
    const x = entry.extra[sg - entry.nItems];
    if (x.kind === 'obj') {
      const text = x.o.lines[x.li].runs[x.ri].text;
      const xs = (x.xs ||= runOffsets(x.lay, x.li, x.ri, text));
      const by = shiftsOf(x.o, x.li, x.ri, text.length); // (a scan's word, where it is drawn)
      quads.push(objQuad(x.o, x.lay, x.li, x.ri, xs[a] + (by?.[a] || 0), xs[b] + (by?.[b - 1] || 0)));
    } else {
      quads.push(x.kind === 'ocr' ? [x.x, x.y, x.x + x.w, x.y, x.x + x.w, x.y + x.h, x.x, x.y + x.h] : x.quad);
      if (!(a === 0 && b === x.text.length)) exact = false;
    }
  }
  return { quads, exact };
}
// The box around match [s, e) of an entry, as it is drawn (or as near as its glyphs are known).
export function hitBox(entry, s, e) {
  const qs = matchGeometry(entry, s, e, positionsOf(entry.raw), false).quads;
  if (!qs.length) return null;
  const xs = qs.flatMap((q) => [q[0], q[2], q[4], q[6]]), ys = qs.flatMap((q) => [q[1], q[3], q[5], q[7]]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}
