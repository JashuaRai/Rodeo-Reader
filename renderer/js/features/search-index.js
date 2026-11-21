// Search index: per page, the text a reader sees there (search-text.js
// normalizes it), with exact source spans back to where it is drawn. Sources:
// the PDF's own text that edits haven't consumed or erased, the page's text
// objects (edited or new text), `textSpans` carried by objects of any kind,
// and OCR results on page.ocr (lines of words, page units, top-left origin).
//
// Built from pdf.js text and the page model only (never the DOM), so pages
// without a view are indexed too.
import { Util, glyphMaps, fontObject } from '../pdfengine.js';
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

// Cumulative advance fractions per character of item i, or null when they
// can't be exact: vertical or right-to-left text, a Type3 font, a character
// with no glyph width (a space pdf.js made up for a gap, a ligature pdf.js
// split into letters), or spacing beyond the glyph widths (character or word
// spacing, TJ kerning: the item is more than 0.5% wider or narrower than its
// glyphs). ponytail: such items highlight whole; positioned glyphs from the
// operator list would make them exact.
export function itemAdvances(raw, i, maps, pdfPage) {
  if (raw.flags[i] & 3) return null;
  if (raw._advMaps !== maps) (raw._adv = new Map()), (raw._advMaps = maps);
  if (raw._adv.has(i)) return raw._adv.get(i);
  let out = null;
  const name = raw.fonts[raw.font[i]];
  const m = maps?.get(name), s = raw.str[i];
  if (m?.size && s.length && !fontObject(pdfPage, name)?.isType3Font) {
    const ws = new Float64Array(s.length);
    let sum = 0, ok = true;
    for (let k = 0; k < s.length && ok; ) {
      const ch = String.fromCodePoint(s.codePointAt(k));
      const w = m.get(ch)?.width;
      if (!(w > 0)) ok = false;
      else (ws[k] = w), (sum += w);
      k += ch.length;
    }
    const g = raw.geo, o = i * G, sx = Math.hypot(g[o], g[o + 1]);
    if (ok && sum > 0 && Math.abs(g[o + 6] / ((sum / 1000) * sx) - 1) < 0.005) {
      out = new Float32Array(s.length + 1);
      let acc = 0;
      for (let k = 0; k < s.length; k++) (out[k] = acc / sum), (acc += ws[k]);
      out[s.length] = 1;
    }
  }
  raw._adv.set(i, out);
  return out;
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

// Is anything on top of, or taken out of, text-model line `ln`? An edit
// already made from it (srcLines), any opaque patch pixel over it (erase,
// remove brush, a lifted piece's hole), or any object over it (a moved
// piece, another text box). Replace refuses such a block: rebuilding it from
// the PDF's text would bring back what is gone or slide under what is there.
export function lineTouched(page, ln) {
  if (page.layers.some((l) => l.srcLines?.includes(ln.id))) return true;
  const r = ln.angle ? null : { x: ln.x, y: ln.top, w: ln.w, h: ln.bottom - ln.top };
  const box = r || (() => {
    const c = [[ln.x, ln.top], [ln.x + ln.w, ln.top], [ln.x, ln.bottom], [ln.x + ln.w, ln.bottom]].map(([u, v]) => deskew(u, v, -ln.angle));
    const xs = c.map((p) => p.x), ys = c.map((p) => p.y), x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  })();
  const { lines, rects } = srcLinesOf(page);
  if (lines.includes(ln) || rects.some((l) => l.x < box.x + box.w && box.x < l.x + l.w && l.y < box.y + box.h && box.y < l.y + l.h)) return true;
  if (page.layers.some((l) => !l.srcLines && opaqueIn(l, box) > 0)) return true;
  return page.objects.some((o) => o.w > 0 && o.h > 0 && o.x < box.x + box.w && box.x < o.x + o.w && o.y < box.y + box.h && box.y < o.y + o.h);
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

// ---------- one page's entry ----------
// Blocks: a run of PDF items that continue each other (the same line, or the
// next line of the same column: one to two and a half lines down, starting
// within the previous line's span), one text object, one object's textSpans,
// one paragraph of OCR lines. Synchronous given the PDF text, so edits
// re-index right away.
export function buildEntry(page, raw) {
  const b = new Builder();
  const extra = []; // segments after the pdf items
  const nItems = raw?.n || 0;
  const seg = (s) => nItems + extra.push(s) - 1;
  const test = consumedTest(page);
  const itemBoxes = [];
  // 1. the page's own text, minus what edits consumed
  let blk = null, eolBefore = false;
  for (let i = 0; i < nItems; i++) {
    const s = raw.str[i];
    const eolHere = !!(raw.flags[i] & 4);
    if (!s) {
      eolBefore ||= eolHere;
      continue;
    }
    const g = raw.geo, o = i * G;
    if (!s.trim()) {
      eolBefore ||= eolHere;
      if (blk) b.add(s, i);
      continue;
    }
    const sx = Math.hypot(g[o], g[o + 1]) || 1, size = Math.hypot(g[o + 2], g[o + 3]) || 1;
    const ux = g[o] / sx, uy = g[o + 1] / sx, nx = -g[o + 2] / size, ny = -g[o + 3] / size;
    const w = g[o + 6], vertical = raw.flags[i] & 1;
    let rel = 'break';
    if (blk && !vertical && ux * blk.ux + uy * blk.uy > 0.999) {
      const a = g[o + 4] * blk.ux + g[o + 5] * blk.uy, dc = g[o + 4] * blk.nx + g[o + 5] * blk.ny - blk.across;
      const big = Math.max(size, blk.size);
      if (Math.abs(dc) < 0.4 * big) {
        const gap = a - blk.end;
        rel = gap > 1.6 * big || gap < -0.5 * big ? 'break' : gap > 0.3 * size || eolBefore ? 'space' : 'same';
      } else if (dc > 0.7 * blk.size && dc < 2.5 * blk.size && Math.abs(size - blk.size) < 0.3 * blk.size && a > blk.lineMin - 2 * blk.size && a < blk.lineMax) rel = 'wrap';
    }
    if (rel === 'break') {
      b.bound();
      blk = vertical ? null : { ux, uy, nx, ny, size, across: 0, lineMin: 0, lineMax: 0, end: 0 };
    }
    if (blk) {
      const a = g[o + 4] * blk.ux + g[o + 5] * blk.uy;
      if (rel === 'break' || rel === 'wrap') (blk.across = g[o + 4] * blk.nx + g[o + 5] * blk.ny), (blk.lineMin = a), (blk.lineMax = a + w), (blk.size = size);
      if (rel === 'wrap') b.eol();
      if (rel === 'space') b.space(-1, 0, 0);
      blk.end = a + w;
      blk.lineMax = Math.max(blk.lineMax, a + w);
    }
    const ranges = test ? consumedRanges(raw, i, test) : null;
    const skip = ranges && ((k) => {
      for (let j = 0; j < ranges.length; j += 2) if (k >= ranges[j] && k < ranges[j + 1]) return true;
      return false;
    });
    b.add(s, i, skip);
    eolBefore = eolHere; // pdf.js ended the line here: at least a word break before what follows
    if (vertical) b.bound();
    if (page.ocr && !ranges) itemBoxes.push(bboxOf(itemQuad(raw, i)));
  }
  b.bound();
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

// ---------- geometry of a match ----------
// Quads (page units) for normalized characters [s, e) of an entry, one per
// source segment, and whether they are exact. A part of a PDF item that
// can't be positioned exactly (itemAdvances) highlights the whole item; a
// part of an OCR word or text span highlights the whole word. `editable`:
// Replace may be offered (PDF text or a text object, whole source glyphs,
// exact positions).
export function matchGeometry(entry, s, e, maps, pdfPage) {
  const quads = [];
  let exact = wholeSpans(entry, s, e), editable = exact;
  const raw = entry.raw;
  for (const { seg: sg, a, b } of sourceRanges(entry, s, e)) {
    if (sg < entry.nItems) {
      const len = raw.str[sg].length;
      const adv = a === 0 && b === len ? null : itemAdvances(raw, sg, maps, pdfPage);
      if (adv) quads.push(itemQuad(raw, sg, adv[a], adv[b]));
      else {
        quads.push(itemQuad(raw, sg));
        if (!(a === 0 && b === len) || raw.flags[sg] & 1) exact = editable = false;
      }
      if (raw.flags[sg] & 3) editable = false; // vertical and right-to-left runs: not for Replace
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
      editable = false; // recognized text isn't the text tool's to edit yet
    }
  }
  return { quads, exact, editable };
}

// Glyph widths for a page's highlight boxes: cached by pdfengine, loaded on demand.
export function pageGlyphs(page) {
  if (page.source.type !== 'pdf' || !page.pdfPage) return null;
  if (page.pdfPage._lsGlyphs) return page.pdfPage._lsGlyphs;
  return glyphMaps(page.pdfPage).catch(() => new Map());
}
