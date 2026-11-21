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

// ---------- layout: items -> visual lines -> segments -> paragraphs ----------
// Independent of drawing order (a PDF can draw two columns row by row):
// 1. visual lines: items of one direction on the same baseline;
// 2. segments: a line splits at gaps much wider than its own word spacing
//    (column gutters, table cells): wider than 2.5 times it and than 0.6 em.
//    Word spacing is about 0.3 em when the items carry their own spaces, else
//    the usual gap between its items (justified words placed one by one);
// 3. paragraphs: a segment continues on the segment below it when that one is
//    at normal leading (0.75 to 2.2 em), of a similar size, overlapping it, not
//    starting more than an em right of it (an indented first line is fine), the paragraph's
//    leading stays the same, and the next line's first word would not have
//    fit on this line (a short line ends a paragraph or a cell). When the line
//    below starts a new row of the same columns (a table), only prose (four
//    words or more) continues.
const emOf = (raw, i) => Math.hypot(raw.geo[i * G + 2], raw.geo[i * G + 3]) || 1;
function frameOf(raw, i) {
  const g = raw.geo, o = i * G;
  const sx = Math.hypot(g[o], g[o + 1]) || 1, size = emOf(raw, i);
  return { ux: g[o] / sx, uy: g[o + 1] / sx, nx: -g[o + 2] / size, ny: -g[o + 3] / size, size };
}
// gap along the baseline between the end of item p and the start of item i
function gapAfter(raw, p, i) {
  const g = raw.geo, f = frameOf(raw, p);
  const ep = (g[p * G + 4] * f.ux + g[p * G + 5] * f.uy) + g[p * G + 6];
  return g[i * G + 4] * f.ux + g[i * G + 5] * f.uy - ep;
}
export function paragraphs(raw) {
  const groups = new Map(); // direction -> items
  const out = [];
  // whitespace items stay out: pdf.js also fills gutters with made-up ones.
  // ponytail: so a run of several literal spaces (wider than 2.5 word spaces)
  // separates phrases like a narrow table gutter does; telling them apart needs
  // the content stream's own spaces
  for (let i = 0; i < raw.n; i++) {
    if (!raw.str[i].trim()) continue;
    if (raw.flags[i] & 1) {
      out.push({ first: i, lines: [[i]] }); // vertical text: one item, one paragraph
      continue;
    }
    const f = frameOf(raw, i), key = Math.round((Math.atan2(f.uy, f.ux) * 180) / Math.PI / 2);
    if (!groups.has(key)) groups.set(key, { f, items: [] });
    groups.get(key).items.push(i);
  }
  for (const { f, items } of groups.values()) out.push(...groupParagraphs(raw, f, items));
  out.sort((x, y) => x.first - y.first);
  return out.map((p) => p.lines);
}
function groupParagraphs(raw, f, idx) {
  const g = raw.geo;
  const it = idx.map((i) => {
    const o = i * G, a = g[o + 4] * f.ux + g[o + 5] * f.uy;
    return { i, a, e: a + g[o + 6], c: g[o + 4] * f.nx + g[o + 5] * f.ny, size: emOf(raw, i) };
  });
  // 1. visual lines
  it.sort((x, y) => x.c - y.c || x.a - y.a);
  const lines = [];
  for (const x of it) {
    const L = lines[lines.length - 1];
    if (L && Math.abs(x.c - L.c) <= 0.4 * Math.min(x.size, L.size)) L.items.push(x);
    else lines.push({ c: x.c, size: x.size, items: [x] });
  }
  // 2. segments: split where a gap is much wider than the line's own word spacing
  const median = (v) => (v.length ? [...v].sort((x, y) => x - y)[Math.floor(v.length / 2)] : 0);
  for (const L of lines) {
    L.items.sort((x, y) => x.a - y.a);
    L.size = Math.max(...L.items.map((x) => x.size));
    const gaps = [];
    let end = -Infinity;
    for (const [k, x] of L.items.entries()) {
      if (k) gaps.push(x.a - end);
      end = Math.max(end, x.e);
    }
    // items that carry their own spaces: about 0.3 em; words placed one by one: their usual gap
    const spaced = L.items.some((x) => /\S\s+\S/.test(raw.str[x.i]) || !raw.str[x.i].trim());
    const pos = gaps.filter((gp) => gp > 0);
    const ws = Math.max(0.2 * L.size, spaced || pos.length < 2 ? 0.3 * L.size : median(pos));
    const cut = Math.max(0.6 * L.size, 2.5 * ws);
    L.segs = [];
    let cur = null;
    L.items.forEach((x, k) => {
      if (!cur || gaps[k - 1] > cut) L.segs.push((cur = { line: L, items: [], a0: Infinity, a1: -Infinity, size: 0, first: Infinity }));
      cur.items.push(x);
      if (!raw.str[x.i].trim()) return; // spaces fill a gap but don't place a segment
      cur.a0 = Math.min(cur.a0, x.a);
      cur.a1 = Math.max(cur.a1, x.e);
      cur.size = Math.max(cur.size, x.size);
      cur.first = Math.min(cur.first, x.i);
    });
    L.segs = L.segs.filter((sg) => sg.first < Infinity);
  }
  // 3. paragraphs
  const words = (sg) => sg.items.reduce((n, x) => n + raw.str[x.i].split(/\s+/).filter(Boolean).length, 0);
  const firstWordW = (sg) => {
    const x = sg.items.find((y) => raw.str[y.i].trim()), s = raw.str[x.i], m = /^\s*\S+/.exec(s);
    return ((x.e - x.a) * (m ? m[0].length : s.length)) / Math.max(1, s.length);
  };
  // the column's right edge: the 90th percentile of where nearby parts overlapping it end
  // (left of the next part on its line, if there is one)
  const rightBound = (S) => {
    const L = S.line, nxt = L.segs[L.segs.indexOf(S) + 1];
    const limit = nxt ? nxt.a0 - 0.3 * S.size : Infinity;
    const ends = [];
    for (const M of lines) {
      if (Math.abs(M.c - L.c) > 12 * L.size) continue;
      for (const sg of M.segs) if (sg.a0 < S.a1 && sg.a1 > S.a0 && sg.a1 <= limit) ends.push(sg.a1);
    }
    ends.sort((x, y) => x - y);
    return Math.min(limit, ends[Math.floor(0.9 * (ends.length - 1))] ?? S.a1);
  };
  const newRow = (L, M, S) => {
    // the parts of L after S start again on M: the next row of a table (or of columns)
    const k = L.segs.indexOf(S), right = L.segs.slice(k + 1);
    return right.length > 0 && right.every((sg) => M.segs.some((t) => Math.abs(t.a0 - sg.a0) < 0.5 * S.size));
  };
  const next = new Map(), prev = new Map();
  lines.forEach((L, li) => {
    for (const S of L.segs) {
      let best = null;
      for (let mj = li + 1; mj < lines.length && !best; mj++) {
        const M = lines[mj], dc = M.c - L.c;
        if (dc > 2.2 * S.size) break;
        for (const T of M.segs) {
          if (prev.has(T) || T.a0 >= S.a1 || T.a1 <= S.a0) continue; // must overlap
          best = { T, dc, M };
          break;
        }
      }
      if (!best) continue;
      const { T, dc, M } = best;
      const before = prev.get(S);
      if (dc < 0.75 * S.size || Math.abs(T.size - S.size) > 0.25 * S.size) continue;
      if (T.a0 > S.a0 + S.size) continue; // the line below starts right of this one: a new (indented) paragraph
      if (before && Math.abs(dc - before.dc) > 0.35 * S.size) continue; // the leading changed
      if (S.a1 + 0.25 * S.size + firstWordW(T) <= rightBound(S)) continue; // it would have fit: S ends here
      if (newRow(L, M, S) && words(S) < 4) continue; // a table row below: cells don't run on
      next.set(S, T);
      prev.set(T, { S, dc });
    }
  });
  const out = [];
  for (const L of lines) for (const S of L.segs) {
    if (prev.has(S)) continue;
    const chain = [S];
    while (next.has(chain[chain.length - 1])) chain.push(next.get(chain[chain.length - 1]));
    out.push({ first: Math.min(...chain.map((x) => x.first)), lines: chain.map((x) => x.items.map((y) => y.i)) });
  }
  return out;
}

// ---------- one page's entry ----------
// Blocks: one paragraph of the PDF's own text (see paragraphs()), one text
// object, one object's textSpans, one paragraph of OCR lines. Synchronous
// given the PDF text, so edits re-index right away.
export function buildEntry(page, raw) {
  const b = new Builder();
  const extra = []; // segments after the pdf items
  const nItems = raw?.n || 0;
  const seg = (s) => nItems + extra.push(s) - 1;
  const test = consumedTest(page);
  const itemBoxes = [];
  // 1. the page's own text, minus what edits consumed, paragraph by paragraph
  for (const para of nItems ? paragraphs(raw) : []) {
    para.forEach((line, li) => {
      if (li) b.eol();
      let prev = -1;
      for (const i of line) {
        const s = raw.str[i];
        // within a line: a space where the glyphs leave one, or where pdf.js ended a line
        if (prev >= 0 && (gapAfter(raw, prev, i) > 0.15 * emOf(raw, i) || raw.flags[prev] & 4)) b.space(-1, 0, 0);
        const ranges = test ? consumedRanges(raw, i, test) : null;
        const skip = ranges && ((k) => {
          for (let j = 0; j < ranges.length; j += 2) if (k >= ranges[j] && k < ranges[j + 1]) return true;
          return false;
        });
        b.add(s, i, skip);
        if (page.ocr && !ranges) itemBoxes.push(bboxOf(itemQuad(raw, i)));
        prev = i;
      }
    });
    b.bound();
  }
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
  return { ...out, extra, nItems, raw, layers: page.layers, objects: page.objects, ocr: page.ocr };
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
// the operator list gives each glyph's character. The glyphs are then lined
// up with pdf.js's text items character by character, and an item counts as
// placed only when every glyph it got sits on the item's own baseline, within
// its length. Anything else (clipping text modes, vertical fonts, characters
// that don't line up) stays unverified, and its matches highlight the whole
// item.
const glyphCache = new WeakMap(); // page -> { raw, promise, value }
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
export const dropPositions = (page) => glyphCache.delete(page);

async function placeGlyphs(page, raw) {
  const boxes = await textOpBoxes(page);
  const p2 = await editPage(page);
  let list = null;
  await renderRegion(p2, { scale: 1, rect: { x: 0, y: 0, w: 1, h: 1 }, filter: (i, l) => ((list = l), false) });
  // every glyph: its text (NFKC, as pdf.js gives item text) and quad
  const gu = [], gq = [];
  for (const b of boxes) {
    const args = list?.fnArray[b.op] === OPS.showText ? list.argsArray[b.op]?.[0] : null;
    if (!b.parts || !b.glyph || !Array.isArray(args) || args.length !== b.parts.length) continue;
    const { m, x, y, fs, th, asc, desc } = b.geo, afs = Math.abs(fs);
    const P = (u, v) => [m[0] * u + m[2] * v + m[4], m[1] * u + m[3] * v + m[5]];
    let pen = x;
    for (let k = 0; k < args.length; k++) {
      const adv = (-b.parts[k] / 1000) * fs * th;
      if (b.glyph[k]) {
        const top = y + asc * afs, bot = y + desc * afs;
        gu.push((args[k].unicode || '').normalize('NFKC'));
        gq.push([...P(pen, top), ...P(pen + adv, top), ...P(pen + adv, bot), ...P(pen, bot)]);
      }
      pen += adv;
    }
  }
  const items = new Array(raw.n).fill(null); // per item: Int32Array char -> glyph (-1: none), or null
  let next = 0;
  for (let i = 0; i < raw.n; i++) {
    const s = raw.str[i];
    if (!s.trim()) continue;
    let r = align(raw, i, gu, gq, next);
    if (!r) {
      // out of step (text pdf.js leaves out, annotations): find where this item's glyphs are
      const first = s.trim()[0];
      for (let k = 0; k < gu.length && !r; k++) if (gu[k].startsWith(first) && onItem(raw, i, gq[k])) r = align(raw, i, gu, gq, k);
    }
    if (r) (items[i] = r.map), (next = r.next);
  }
  return { items, quads: gq };
}
// glyph quad's middle on item i's baseline, within its length (half an em of slack)?
function onItem(raw, i, q) {
  const g = raw.geo, o = i * G, f = frameOf(raw, i);
  const cx = (q[0] + q[2] + q[4] + q[6]) / 4 - g[o + 4], cy = (q[1] + q[3] + q[5] + q[7]) / 4 - g[o + 5];
  const along = cx * f.ux + cy * f.uy, across = cx * f.nx + cy * f.ny;
  return along > -0.5 * f.size && along < g[o + 6] + 0.5 * f.size && across > -1.2 * f.size && across < 0.6 * f.size;
}
// item i's characters against glyphs from k: each non-space character (or a
// ligature's letters) to one glyph with that text; spaces may or may not be glyphs
function align(raw, i, gu, gq, k) {
  const s = raw.str[i], map = new Int32Array(s.length).fill(-1);
  const blank = (u) => !u.trim();
  for (let c = 0; c < s.length; ) {
    const ch = String.fromCodePoint(s.codePointAt(c));
    if (!ch.trim()) {
      if (k < gu.length && blank(gu[k]) && gu[k] !== '') k++;
      c += ch.length;
      continue;
    }
    while (k < gu.length && blank(gu[k]) && gu[k] !== '') k++; // a space glyph that isn't in the text
    if (k >= gu.length || !gu[k] || !s.startsWith(gu[k], c) || !onItem(raw, i, gq[k])) return null;
    for (let j = c; j < c + gu[k].length; j++) map[j] = k;
    c += gu[k].length;
    k++;
  }
  return { map, next: k };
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
