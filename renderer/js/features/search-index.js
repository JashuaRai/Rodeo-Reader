// Search index: per page, the text a reader sees there (search-text.js
// normalizes it), with exact source spans back to where it is drawn. Sources:
// the PDF's own text that edits haven't consumed or erased, the page's text
// objects (edited or new text), `textSpans` carried by objects of any kind,
// and OCR results on page.ocr (lines of words, page units, top-left origin).
//
// Built from pdf.js text and the page model only (never the DOM), so pages
// without a view are indexed too.
import { Util, textOpBoxes, editPage, renderRegion, OPS } from '../pdfengine.js';
import { layoutText } from '../render.js';
import { measure, fontMetrics } from '../fonts.js';
import { Builder, sourceRanges, wholeSpans } from './search-text.js';
export { normalizeQuery, foldKey, compileQuery, matchEntry, snippet, sourceRanges, wholeSpans, fold, HYPH, BOUND } from './search-text.js';

// ---------- PDF text of a page ----------
// Kept per page for the life of the index: what pdf.js says is drawn, in page
// units (the page's /Rotate applied, top-left origin). geo per item: the
// text-space-to-page matrix (6), advance (width; height for vertical text),
// ascent, descent. flags: 1 vertical, 2 right-to-left, 4 pdf.js ends a line after it.
const G = 9;
export async function pdfText(page) {
  if (page.source.type !== 'pdf') return null;
  const pp = page.pdfPage || (await page.source.pdf.getPage(page.index + 1));
  const tc = await pp.getTextContent();
  const vp = pp.getViewport({ scale: 1 });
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
    geo.set([m[0], m[1], m[2], m[3], m[4], m[5], st.vertical ? it.height : it.width, st.ascent > 0.3 && st.ascent < 1.3 ? st.ascent : 0.85, st.descent < 0 && st.descent > -0.6 ? -st.descent : 0.22], i * G);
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

// Character ranges [a, b) of item i that are consumed, word by word.
function consumedRanges(raw, i, test) {
  const s = raw.str[i];
  const out = [];
  for (const m of s.matchAll(/\S+/gu)) if (test(bboxOf(roughQuad(raw, i, m.index, m.index + m[0].length)))) out.push(m.index, m.index + m[0].length);
  return out.length ? out : null;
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
    xs[k] = (k ? measure(text.slice(0, k), st) : 0) + (st.spacing || 0) * cps + (st.wordSpacing || 0) * spaces;
  }
  return xs;
}
function objQuad(o, lay, li, ri, xa, xb) {
  const ln = lay.lines[li], r = ln.runs[ri], st = r.style;
  const fm = fontMetrics(st);
  const x0 = ln.x + r.x + xa, x1 = ln.x + r.x + xb, top = ln.baseline - fm.ascent, bot = ln.baseline + fm.descent;
  let q = [x0, top, x1, top, x1, bot, x0, bot];
  if (o.rot) {
    const cx = o.x + o.w / 2, cy = o.y + o.h / 2, a = (o.rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    q = q.map((v, k) => (k % 2 ? cy + (q[k - 1] - cx) * s + (v - cy) * c : cx + (v - cx) * c - (q[k + 1] - cy) * s));
  }
  return q;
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
//    boundaries, each column read top to bottom. Column boundaries come from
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
  const groups = new Map(); // direction -> items
  const rows = [], cols = [], vertical = [];
  // whitespace items stay out: pdf.js also fills gutters with made-up ones
  for (let i = 0; i < raw.n; i++) {
    if (!raw.str[i].trim()) continue;
    if (raw.flags[i] & 1) {
      vertical.push([[{ i, space: false }]]);
      continue;
    }
    const f = frameOf(raw, i), key = Math.round((Math.atan2(f.uy, f.ux) * 180) / Math.PI / 2);
    if (!groups.has(key)) groups.set(key, { f, items: [] });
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
  // Column order and content order repeat row order's text inside every run
  // they share with it; what they add is where they join text row order
  // doesn't. So only a window around each such join is kept (about 30
  // characters of whole items on each side), or the whole order when that's
  // smaller.
  const len = (x) => raw.str[x.i].length;
  const windowed = (seq) => {
    // seq: lines of { i, space }; joins: between consecutive entries not adjacent in row order
    const flat = [];
    seq.forEach((line, li) => line.forEach((x, k) => flat.push({ ...x, wrap: li > 0 && k === 0 })));
    const blocks = [];
    let full = 0, win = 0;
    for (const x of flat) full += len(x);
    for (let k = 1; k < flat.length; k++) {
      if (rank[flat[k].i] === rank[flat[k - 1].i] + 1) continue;
      let a = k - 1, b = k, ca = len(flat[a]), cb = len(flat[b]);
      while (a > 0 && ca < 30) ca += len(flat[--a]);
      while (b < flat.length - 1 && cb < 30) cb += len(flat[++b]);
      const lines = [];
      for (let j = a; j <= b; j++) {
        const x = flat[j];
        if (j === a || x.wrap || (j === k && lineOf[x.i] !== lineOf[flat[j - 1].i])) lines.push([{ i: x.i, space: false }]);
        else lines[lines.length - 1].push({ i: x.i, space: x.space });
      }
      blocks.push(lines);
      win += ca + cb;
    }
    return win < full ? blocks : [seq];
  };
  const extra = [];
  for (const col of cols) extra.push(...windowed(col));
  // 3. content order: the PDF's own drawing order (what pdftotext-style tools
  // read); a new visual line is a wrap
  const content = [];
  let prev = -1, line = null;
  for (let i = 0; i < raw.n; i++) {
    if (lineOf[i] < 0) continue;
    if (!line || lineOf[i] !== lineOf[prev]) content.push((line = []));
    const gap = line.length ? gapAlong(raw, prev, i) : 0;
    line.push({ i, space: line.length > 0 && (gap > 0.15 * emOf(raw, i) || !!(raw.flags[prev] & 4)) });
    prev = i;
  }
  extra.push(...windowed(content));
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
  const spaceBefore = (L, k) => k > 0 && L.gaps[k - 1] > L.letter + 0.15 * L.items[k].size;
  // (and where pdf.js ended a line after the previous item: at least a word break)
  const asRow = (L, from = 0, to = L.items.length) => L.items.slice(from, to).map((x, j) => ({ i: x.i, space: j > 0 && (spaceBefore(L, from + j) || !!(raw.flags[L.items[from + j - 1].i] & 4)) }));
  // column boundaries: starts after white space recurring on two or more lines
  const starts = [];
  // (white space wider than the line's own word spacing: a word placed after an ordinary space is no column)
  const wide = (L, k) => L.gaps[k - 1] > Math.max(0.5 * L.size, 1.8 * L.ws);
  for (const L of lines) L.items.forEach((x, k) => k && wide(L, k) && starts.push({ a: x.a, size: x.size, L }));
  starts.sort((x, y) => x.a - y.a);
  const bounds = [];
  for (let k = 0; k < starts.length; ) {
    let j = k;
    const ls = new Set([starts[k].L]);
    while (j + 1 < starts.length && starts[j + 1].a - starts[k].a < 0.3 * starts[k].size) ls.add(starts[++j].L);
    if (ls.size >= 2) bounds.push(median(starts.slice(k, j + 1).map((x) => x.a)));
    k = j + 1;
  }
  const isBound = (x) => bounds.some((b) => Math.abs(b - x.a) < 0.3 * x.size);
  // segments: cut at a boundary (with white space before it) or a gap much wider than the word spacing
  const segs = [];
  let cut = false;
  for (const L of lines) {
    let from = 0;
    L.items.forEach((x, k) => {
      if (!k) return;
      const gp = L.gaps[k - 1];
      if ((wide(L, k) && isBound(x)) || gp > Math.max(0.6 * L.size, 2.5 * L.ws)) {
        segs.push({ L, a0: L.items[from].a, items: asRow(L, from, k) });
        from = k;
        cut = true;
      }
    });
    segs.push({ L, a0: L.items[from].a, items: asRow(L, from) });
  }
  const columns = [];
  if (cut) {
    // a segment belongs to the column whose boundary it starts at (or right of); read top to bottom
    const edges = [-Infinity, ...bounds];
    const colOf = (sg) => {
      let c = 0;
      for (let k = 1; k < edges.length; k++) if (sg.a0 >= edges[k] - 0.3 * sg.L.size) c = k;
      return c;
    };
    const byCol = new Map();
    for (const sg of segs) {
      const c = colOf(sg);
      if (!byCol.has(c)) byCol.set(c, []);
      byCol.get(c).push(sg.items);
    }
    for (const c of [...byCol.keys()].sort((x, y) => x - y)) columns.push(byCol.get(c));
  }
  return { lines: lines.map((L) => asRow(L)), columns };
}

// Runs of four or more single letters with spaces between ("R E S P I R A T O
// R Y": letter spacing pdf.js read as words), also indexed joined up.
const SPACED = /(?:\p{L}\p{M}* ){3,}\p{L}\p{M}*/gu;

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
  const test = consumedTest(page);
  const itemBoxes = [];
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
  const emit = (lines) => {
    lines.forEach((line, li) => {
      if (li) b.eol();
      for (const { i, space } of line) {
        if (space) b.space(-1, 0, 0);
        b.add(raw.str[i], i, skipOf(i));
      }
    });
    b.bound();
  };
  for (const lines of orders.rows) emit(lines);
  for (const lines of orders.extra) emit(lines);
  // letter-spaced runs, joined
  for (let i = 0; i < nItems; i++) {
    for (const m of raw.str[i].matchAll(SPACED)) {
      const a0 = m.index, a1 = m.index + m[0].length;
      b.add(raw.str[i], i, skipOf(i), (k) => k < a0 || k >= a1 || raw.str[i][k] === ' ');
      b.bound();
    }
  }
  if (page.ocr) for (let i = 0; i < nItems; i++) if (raw.str[i].trim() && !skipOf(i)) itemBoxes.push(bboxOf(itemQuad(raw, i)));
  // 2. text objects; any object's textSpans
  const objBoxes = [];
  for (const o of page.objects) {
    if (o.kind === 'text') {
      const lay = layoutText(o);
      o.lines.forEach((ln, li) => {
        if (li) b.eol();
        ln.runs.forEach((r, ri) => r.text && b.add(r.text, seg({ kind: 'obj', o, lay, li, ri })));
      });
      b.bound();
      objBoxes.push({ x: o.x, y: o.y, w: o.w, h: o.h });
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
  // 3. OCR words that aren't already text on the page; lines that follow
  // each other closely (one paragraph) are one block
  const inside = (cx, cy, r) => cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h;
  let prev = null;
  for (const ln of page.ocr?.lines || []) {
    const h = ln.h || 1;
    if (prev && !(ln.y - prev.y > 0.7 * prev.h && ln.y - prev.y < 2.5 * prev.h && ln.x < prev.x + prev.w && ln.x + ln.w > prev.x - 2 * h)) b.bound();
    else if (prev) b.eol();
    prev = ln;
    for (const w of ln.words?.length ? ln.words : [ln]) {
      if (!w.text?.trim()) continue;
      const cx = w.x + w.w / 2, cy = w.y + w.h / 2;
      if (itemBoxes.some((r) => inside(cx, cy, r)) || objBoxes.some((r) => inside(cx, cy, r)) || test?.(w)) continue;
      b.add(w.text, seg({ kind: 'ocr', text: w.text, x: w.x, y: w.y, w: w.w, h: w.h }));
      b.space(-1, 0, 0);
    }
  }
  const out = b.done();
  // the order matches are listed in: row order of the PDF's text, then objects, then OCR
  const rank = new Int32Array(nItems + extra.length);
  rank.set(orders.rank);
  for (let k = 0; k < extra.length; k++) rank[nItems + k] = nItems + k;
  return { ...out, extra, nItems, raw, rank, layers: page.layers, objects: page.objects, ocr: page.ocr };
}

// Matches of one entry, once per set of glyphs (the reading orders find the
// same phrase twice), in row order: Int32Array [s, e, ...].
export function uniqueMatches(entry, m) {
  if (m.length <= 2) return m;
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
    keep.push([entry.seg[a] >= 0 ? entry.rank[entry.seg[a]] : 0, entry.off[a], m[j], m[j + 1]]);
  }
  keep.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out = new Int32Array(keep.length * 2);
  keep.forEach((k, j) => ((out[j * 2] = k[2]), (out[j * 2 + 1] = k[3])));
  return out;
}

export const isStale = (e, page) => !e || e.layers !== page.layers || e.objects !== page.objects || e.ocr !== page.ocr;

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
export function pagePositions(page, raw) {
  if (page.source.type !== 'pdf' || !raw?.n) return null;
  let c = glyphCache.get(page);
  if (c && c.raw === raw) return c.value || c.promise;
  c = { raw, value: null, promise: null };
  c.promise = placeGlyphs(page, raw).catch(() => ({ items: [] })).then((v) => (c.value = v));
  glyphCache.set(page, c);
  return c.promise;
}
export const cachedPositions = (page, raw) => {
  const c = glyphCache.get(page);
  return c && c.raw === raw ? c.value : null;
};
// Forget a page's placed glyphs, and the PDF-side data Find made for them
// (pdfengine's text-op boxes and pdf.js's operator lists of the edit copy);
// they come back on demand.
export function dropPositions(page) {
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

async function placeGlyphs(page, raw) {
  const p2 = await editPage(page);
  if (!p2._lsTextOps) made.set(page, p2);
  const boxes = await textOpBoxes(page);
  let list = null;
  await renderRegion(p2, { scale: 1, rect: { x: 0, y: 0, w: 1, h: 1 }, filter: (i, l) => ((list = l), false) });
  const byOp = new Map(boxes.map((b) => [b.op, b]));
  // every glyph in drawing order: its text (NFKC, as pdf.js gives item text),
  // quad and baseline start, or null for both when its operator can't be placed
  const gu = [], gq = [], gb = [];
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
  return { items, quads: gq };
}
// does a glyph start (baseline point) sit on item i's baseline, within its length?
function onBaseline(raw, i, p) {
  if (!p) return false;
  const g = raw.geo, o = i * G, f = frameOf(raw, i);
  const dx = p[0] - g[o + 4], dy = p[1] - g[o + 5];
  const along = dx * f.ux + dy * f.uy, across = dx * f.nx + dy * f.ny;
  return Math.abs(across) < 0.25 * f.size && along > -0.3 * f.size && along < g[o + 6] + 0.3 * f.size;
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
    while (k < gu.length && blank(gu[k])) k++; // a space glyph that isn't in the text
    if (k >= gu.length || !gu[k] || !s.startsWith(gu[k], c)) return null;
    if (!gq[k]) placed = false; // its operator can't be placed: keep in step, highlight the whole item
    else if (!onBaseline(raw, i, gb[k])) return null; // someone else's glyph: out of step
    for (let j = c; j < c + gu[k].length; j++) map[j] = k;
    c += gu[k].length;
    k++;
  }
  return { map, next: k, placed };
}

// ---------- geometry of a match ----------
// Quads (page units) for normalized characters [s, e) of an entry, and
// whether they are exact. PDF text uses the page's placed glyphs (`pos`, from
// pagePositions; one quad per run of glyphs of one operator); a part of an
// item without placed glyphs highlights the whole item, and so does a part of
// an OCR word or text span.
export function matchGeometry(entry, s, e, pos) {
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
          if (q && ks[j] === ks[j - 1] + 1 && Math.hypot(q[0] - q1[2], q[1] - q1[3]) < h / 3) q1 = q;
          else {
            quads.push([q0[0], q0[1], q1[2], q1[3], q1[4], q1[5], q0[6], q0[7]]);
            if (q) q0 = q1 = q;
          }
        }
      } else {
        quads.push(itemQuad(raw, sg));
        if (!(a === 0 && b === len) || raw.flags[sg] & 1) exact = false;
      }
      continue;
    }
    const x = entry.extra[sg - entry.nItems];
    if (x.kind === 'obj') {
      const text = x.o.lines[x.li].runs[x.ri].text;
      const xs = (x.xs ||= runOffsets(x.lay, x.li, x.ri, text));
      quads.push(objQuad(x.o, x.lay, x.li, x.ri, xs[a], xs[b]));
    } else {
      quads.push(x.kind === 'ocr' ? [x.x, x.y, x.x + x.w, x.y, x.x + x.w, x.y + x.h, x.x, x.y + x.h] : x.quad);
      if (!(a === 0 && b === x.text.length)) exact = false;
    }
  }
  return { quads, exact };
}
