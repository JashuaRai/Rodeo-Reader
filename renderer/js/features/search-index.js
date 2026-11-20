// Search index: per page, the text a reader sees there, normalized for
// matching, with a map from every normalized character back to where it is
// drawn. Sources, in order of truth: the page's text objects (edited or new
// text), the original PDF text that edits haven't consumed or erased, and OCR
// results on page.ocr (lines of words, page units, top-left origin).
//
// Built from pdf.js text and the page model only (never the DOM), so pages
// without a view are indexed too.
import { Util, glyphMaps } from '../pdfengine.js';
import { layoutText } from '../render.js';
import { measure, fontMetrics } from '../fonts.js';

// ---------- normalization ----------
// Each source character becomes zero or more normalized characters (UTF-16
// units), each tagged with `code + offset`: code = segment * 4096, offset =
// the character's index in the segment's own string (capped). -1 = a
// separator we made up (line breaks, joins).
// Matching ignores what a reader can't see: runs of whitespace and line
// breaks are one space, a hyphen at a line end before a letter becomes
// HYPH (optional when matching), soft hyphens vanish, ligatures and other
// compatibility forms are expanded (NFKC), curly quotes are straight, and
// combining accents merge into their letter (so stripping accents later
// keeps the length).
export const HYPH = '\x01';
const OFF = 4096;
const FOLD = {
  '‘': "'", '’': "'", '‚': "'", '‛': "'", '′': "'", 'ʼ': "'",
  '“': '"', '”': '"', '„': '"', '‟': '"', '″': '"',
  '‐': '-', '‑': '-', '­': '',
};
const MARK = /^\p{M}$/u;
const SPACE = /^\s+$/u;
const LETTER = /\p{L}/u;
const memo = new Map();
function normChar(ch) {
  let n = memo.get(ch);
  if (n === undefined) {
    n = FOLD[ch] ?? ch.normalize('NFKC');
    if (n && SPACE.test(n)) n = ' ';
    // NFKC can bring back a curly quote or a hyphen variant (fullwidth forms)
    else if (n.length > 1 || n !== ch) n = [...n].map((c) => FOLD[c] ?? c).join('');
    memo.set(ch, n);
  }
  return n;
}

class Builder {
  constructor() {
    this.out = [];
    this.pos = [];
    this.hyph = -1; // index of a line-end hyphen waiting to see what follows
    this.marker = false;
  }
  push(c, p) {
    this.out.push(c);
    this.pos.push(p);
  }
  // `skip(off)`: true for characters that are not on the page any more
  add(text, code, skip) {
    for (let i = 0; i < text.length; ) {
      const ch = String.fromCodePoint(text.codePointAt(i));
      const p = code + Math.min(i, OFF - 1);
      if (skip?.(i)) {
        i += ch.length;
        this.space();
        continue;
      }
      i += ch.length;
      if (MARK.test(ch)) {
        // a combining accent: into the letter before it when they compose
        const k = this.out.length - 1;
        if (k >= 0 && this.out[k] !== ' ') {
          const m = (this.out[k] + ch).normalize('NFC');
          if (m.length === 1) this.out[k] = m;
        }
        continue;
      }
      const n = normChar(ch);
      if (!n) continue;
      if (n === ' ') {
        this.space();
        continue;
      }
      if (this.hyph >= 0) {
        if (LETTER.test(n)) {
          this.out[this.hyph] = HYPH;
          this.marker = true;
        } else this.push(' ', -1);
        this.hyph = -1;
      }
      for (let k = 0; k < n.length; k++) this.push(n[k], p);
    }
  }
  space() {
    if (this.hyph >= 0) return; // layout space after a line-end hyphen
    if (this.out.length && this.out[this.out.length - 1] !== ' ') this.push(' ', -1);
  }
  eol() {
    if (this.hyph >= 0) return;
    if (this.out[this.out.length - 1] === '-') this.hyph = this.out.length - 1;
    else this.space();
  }
  done() {
    while (this.out[this.out.length - 1] === ' ') this.out.pop(), this.pos.pop();
    return { text: this.out.join(''), pos: Int32Array.from(this.pos), marker: this.marker };
  }
}

// The query, normalized the same way (and whether it has accents).
export function normalizeQuery(q) {
  const b = new Builder();
  b.add(q.trim(), 0);
  const text = b.done().text.replaceAll(HYPH, '-');
  return { text, accents: /\p{M}/u.test(text.normalize('NFD')) };
}

// Case and accent folding that keeps the length (UTF-16 unit for unit).
const foldMemo = [new Map(), new Map(), new Map(), new Map()];
export function fold(s, key) {
  if (!key) return s;
  const memo = foldMemo[key];
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    let v = memo.get(c);
    if (v === undefined) {
      v = c;
      if (key & 2) {
        const d = c.normalize('NFD').replace(/\p{M}/gu, '');
        if (d.length === 1) v = d;
      }
      if (key & 1) {
        const l = v.toLowerCase();
        if (l.length === 1) v = l;
      }
      memo.set(c, v);
    }
    out += v;
  }
  return out;
}

// key: bit 1 = ignore case, bit 2 = ignore accents
export const foldKey = (opts, q) => (opts.matchCase ? 0 : 1) | (q.accents ? 0 : 2);
function variant(entry, key) {
  entry.v ||= {};
  return (entry.v[key] ??= fold(entry.text, key));
}

const WORD = /[\p{L}\p{N}_]/u;
const escapeRe = (c) => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
// Compiled once per query: a pattern that allows a line-end hyphen between
// any two characters (and lets a typed hyphen match one).
export function compileQuery(qtext, key) {
  const f = fold(qtext, key);
  const parts = [];
  for (const c of f) parts.push(c === '-' ? '[-\\x01]' : c === ' ' ? ' ' : escapeRe(c));
  return { f, re: new RegExp(parts.join('\\x01?'), 'gu') };
}

// Matches on one page: Int32Array [start, end, start, end, ...] in entry.text.
export function matchEntry(entry, cq, key, wholeWord) {
  const t = variant(entry, key);
  const out = [];
  const okWord = (s, e) => !wholeWord || ((s === 0 || !WORD.test(t[s - 1])) && (e >= t.length || !WORD.test(t[e])));
  if (!cq.f) return new Int32Array(0);
  if (!entry.marker) {
    const n = cq.f.length;
    for (let i = t.indexOf(cq.f); i >= 0; i = t.indexOf(cq.f, i + n)) {
      if (okWord(i, i + n)) out.push(i, i + n);
      else {
        // a whole-word miss can still be followed by an overlapping hit
        i = i + 1 - n;
      }
    }
  } else {
    cq.re.lastIndex = 0;
    for (let m; (m = cq.re.exec(t)); ) {
      const s = m.index, e = s + m[0].length;
      if (okWord(s, e)) out.push(s, e);
      else cq.re.lastIndex = s + 1;
    }
  }
  return Int32Array.from(out);
}

// A short excerpt around a match: [before, match, after].
export function snippet(entry, s, e, n = 32) {
  const clean = (x) => x.replaceAll(HYPH, '');
  let a = Math.max(0, s - n), b = Math.min(entry.text.length, e + n);
  if (a > 0) a = entry.text.indexOf(' ', a) + 1 || a;
  if (b < entry.text.length) b = entry.text.lastIndexOf(' ', b) > e ? entry.text.lastIndexOf(' ', b) : b;
  return [(a > 0 ? '…' : '') + clean(entry.text.slice(a, s)), clean(entry.text.slice(s, e)), clean(entry.text.slice(e, b)) + (b < entry.text.length ? '…' : '')];
}

// ---------- PDF text of a page ----------
// Kept per page for the life of the index: what pdf.js says is drawn, in page
// units (the page's /Rotate applied, top-left origin). geo per item: the
// text-space-to-page matrix (6), width along the baseline, ascent, descent.
const G = 9;
export async function pdfText(page) {
  if (page.source.type !== 'pdf') return null;
  const pp = page.pdfPage || (await page.source.pdf.getPage(page.index + 1));
  const tc = await pp.getTextContent();
  const vp = pp.getViewport({ scale: 1 });
  const items = tc.items.filter((it) => 'str' in it);
  const n = items.length;
  const str = new Array(n), font = new Uint16Array(n), eol = new Uint8Array(n), geo = new Float32Array(n * G);
  const fonts = [];
  items.forEach((it, i) => {
    const m = Util.transform(vp.transform, it.transform);
    const st = tc.styles[it.fontName] || {};
    str[i] = it.str;
    eol[i] = it.hasEOL ? 1 : 0;
    let f = fonts.indexOf(it.fontName);
    if (f < 0) f = fonts.push(it.fontName) - 1;
    font[i] = f;
    geo.set([m[0], m[1], m[2], m[3], m[4], m[5], st.vertical ? it.height : it.width, st.ascent > 0.3 && st.ascent < 1.3 ? st.ascent : 0.85, st.descent < 0 && st.descent > -0.6 ? -st.descent : 0.22], i * G);
  });
  return { str, font, fonts, eol, geo, n };
}

// Page-space quad of characters [a, b) of pdf item i: four points, in order
// (start top, end top, end bottom, start bottom). `adv` gives per-character
// advances when the font's glyph widths are known, else characters are even.
function itemQuad(raw, i, a, b, adv) {
  const g = raw.geo, o = i * G;
  const len = raw.str[i].length || 1;
  const fa = adv ? adv[a] : a / len, fb = adv ? adv[b] : b / len;
  const sx = Math.hypot(g[o], g[o + 1]) || 1;
  const ux = g[o] / sx, uy = g[o + 1] / sx; // along the baseline
  const vx = g[o + 2], vy = g[o + 3]; // text "up", one em long
  const w = g[o + 6], asc = g[o + 7], desc = g[o + 8];
  const x0 = g[o + 4] + ux * w * fa, y0 = g[o + 5] + uy * w * fa;
  const x1 = g[o + 4] + ux * w * fb, y1 = g[o + 5] + uy * w * fb;
  return [x0 + vx * asc, y0 + vy * asc, x1 + vx * asc, y1 + vy * asc, x1 - vx * desc, y1 - vy * desc, x0 - vx * desc, y0 - vy * desc];
}

// Cumulative advance fractions [0..1] per character of item i, from the
// glyph widths the content stream uses (pdfengine.glyphMaps).
function itemAdvances(raw, i, maps) {
  const m = maps?.get(raw.fonts[raw.font[i]]);
  const s = raw.str[i];
  if (!m || !m.size || !s.length) return null;
  const ws = [];
  let known = 0, nk = 0;
  for (let k = 0; k < s.length; k++) {
    const w = m.get(s[k])?.width;
    ws.push(w > 0 ? w : null);
    if (w > 0) known += w, nk++;
  }
  if (!nk) return null;
  const avg = known / nk;
  const out = new Float32Array(s.length + 1);
  let acc = 0;
  for (let k = 0; k < s.length; k++) out[k] = acc, (acc += ws[k] ?? (s[k] === ' ' ? avg * 0.5 : avg));
  out[s.length] = acc;
  for (let k = 0; k <= s.length; k++) out[k] /= acc;
  return out;
}

const bboxOf = (q) => {
  const xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]];
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

// ---------- what edits have consumed ----------
// Text under an edit's patch (`srcLines`: the text-model lines it replaced,
// as textmodel.isConsumed) is gone. Other patches (erase, remove brush, moved
// pieces) are transparent outside what they painted, so text is gone where
// more than half of its box is opaque patch. Returns test(box) or null when
// the page has no layers.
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
function consumedTest(page) {
  if (!page.layers.length) return null;
  const model = page._textModel;
  const lines = [], centers = [], covers = [];
  for (const l of page.layers) {
    if (!l.srcLines) {
      if (l.canvas) covers.push(l);
      continue;
    }
    const ls = model?.lines.filter((ln) => l.srcLines.includes(ln.id)) || [];
    if (ls.length) lines.push(...ls);
    else centers.push(l); // the model was dropped: the patch's own rectangle
  }
  return (b) => {
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    for (const ln of lines) {
      const p = deskew(cx, cy, ln.angle), pad = ln.size * 0.15;
      if (p.x >= ln.x - pad && p.x <= ln.x + ln.w + pad && p.y >= ln.top - pad && p.y <= ln.bottom + pad) return true;
    }
    for (const l of centers) if (cx >= l.x && cx <= l.x + l.w && cy >= l.y && cy <= l.y + l.h) return true;
    for (const l of covers) {
      if (b.x >= l.x + l.w || b.x + b.w <= l.x || b.y >= l.y + l.h || b.y + b.h <= l.y) continue;
      const m = patchAlpha(l), kx = m.w / l.w, ky = m.h / l.h;
      let on = 0, n = 0;
      // sample the box on a grid of about one cell per unit
      const nx = Math.max(2, Math.ceil(b.w)), ny = Math.max(2, Math.ceil(b.h));
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const px = Math.floor((b.x + ((i + 0.5) * b.w) / nx - l.x) * kx), py = Math.floor((b.y + ((j + 0.5) * b.h) / ny - l.y) * ky);
        n++;
        if (px >= 0 && py >= 0 && px < m.w && py < m.h && m.a[py * m.w + px] > 128) on++;
      }
      if (on / n > 0.5) return true;
    }
    return false;
  };
}

// Character ranges [a, b) of item i that are consumed, word by word.
function consumedRanges(raw, i, test) {
  const s = raw.str[i];
  const out = [];
  for (const m of s.matchAll(/\S+/g)) {
    if (test(bboxOf(itemQuad(raw, i, m.index, m.index + m[0].length, null)))) out.push(m.index, m.index + m[0].length);
  }
  return out.length ? out : null;
}

// ---------- text objects ----------
// Character x offsets within run ri of line li, as drawRun lays them out.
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
// Synchronous given the page's PDF text, so edits re-index right away.
export function buildEntry(page, raw) {
  const b = new Builder();
  const extra = []; // segments after the pdf items: { kind: 'obj', o, li, ri } | { kind: 'ocr', x, y, w, h }
  const nItems = raw?.n || 0;
  const seg = (s) => (nItems + extra.push(s) - 1) * OFF;
  const objBoxes = [];
  // 1. text objects
  for (const o of page.objects) {
    if (o.kind !== 'text') continue;
    const lay = layoutText(o);
    o.lines.forEach((ln, li) => {
      ln.runs.forEach((r, ri) => r.text && b.add(r.text, seg({ kind: 'obj', o, lay, li, ri })));
      b.eol();
    });
    b.eol();
    objBoxes.push({ x: o.x, y: o.y, w: o.w, h: o.h });
  }
  // 2. the page's own text, minus what edits consumed
  const test = consumedTest(page);
  const itemBoxes = [];
  let end = null; // where the previous item's pen stopped: [x, y, ux, uy, size]
  for (let i = 0; i < nItems; i++) {
    const s = raw.str[i];
    if (s) {
      // items from different text blocks with no line break between them
      const g = raw.geo, o = i * G;
      if (end) {
        const dx = g[o + 4] - end[0], dy = g[o + 5] - end[1];
        const along = dx * end[2] + dy * end[3], across = Math.abs(dx * end[3] - dy * end[2]);
        if (across > 0.5 * end[4] || along > 0.3 * end[4] || along < -0.5 * end[4]) b.space();
      }
      const sx = Math.hypot(g[o], g[o + 1]) || 1;
      end = [g[o + 4] + (g[o] / sx) * g[o + 6], g[o + 5] + (g[o + 1] / sx) * g[o + 6], g[o] / sx, g[o + 1] / sx, Math.hypot(g[o + 2], g[o + 3]) || 1];
      const ranges = test && s.trim() ? consumedRanges(raw, i, test) : null;
      const skip = ranges && ((k) => {
        for (let j = 0; j < ranges.length; j += 2) if (k >= ranges[j] && k < ranges[j + 1]) return true;
        return false;
      });
      b.add(s, i * OFF, skip);
      if (page.ocr && s.trim() && !ranges) itemBoxes.push(bboxOf(itemQuad(raw, i, 0, s.length, null)));
    }
    if (raw.eol[i]) b.eol();
  }
  b.eol();
  // 3. OCR words that aren't already text on the page
  const inside = (cx, cy, r) => cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h;
  for (const ln of page.ocr?.lines || []) {
    const words = ln.words?.length ? ln.words : [ln];
    for (const w of words) {
      if (!w.text?.trim()) continue;
      const cx = w.x + w.w / 2, cy = w.y + w.h / 2;
      if (itemBoxes.some((r) => inside(cx, cy, r)) || objBoxes.some((r) => inside(cx, cy, r)) || test?.(w)) continue;
      b.add(w.text, seg({ kind: 'ocr', text: w.text, x: w.x, y: w.y, w: w.w, h: w.h }));
      b.space();
    }
    b.eol();
  }
  const { text, pos, marker } = b.done();
  return { text, pos, marker, extra, nItems, raw, layers: page.layers, objects: page.objects, ocr: page.ocr };
}

export const isStale = (e, page) => !e || e.layers !== page.layers || e.objects !== page.objects || e.ocr !== page.ocr;

// Approximate bytes held by an entry (for the memory budget).
export function entryBytes(e) {
  let n = e.text.length * 2 + e.pos.byteLength + Object.values(e.v || {}).reduce((a, s) => a + s.length * 2, 0);
  if (e.raw && !e.raw._counted) {
    e.raw._counted = true;
    n += e.raw.geo.byteLength + e.raw.font.byteLength + e.raw.eol.byteLength + e.raw.str.reduce((a, s) => a + 24 + s.length * 2, 0) + e.raw.n * 8;
  }
  return n;
}

// ---------- geometry of a match ----------
// Quads (page units) covering normalized characters [s, e) of an entry, one
// per segment touched. `maps`: glyph widths of the page (or null).
export function matchQuads(entry, s, e, maps) {
  const runs = []; // [seg, minOff, maxOff]
  for (let k = s; k < e; k++) {
    const p = entry.pos[k];
    if (p < 0) continue;
    const sg = Math.floor(p / OFF), off = p % OFF;
    const r = runs[runs.length - 1];
    if (r && r[0] === sg) r[1] = Math.min(r[1], off), (r[2] = Math.max(r[2], off));
    else runs.push([sg, off, off]);
  }
  const out = [];
  const raw = entry.raw;
  for (const [sg, a, z] of runs) {
    if (sg < entry.nItems) {
      const str = raw.str[sg];
      const b = Math.min(str.length, z + (str.codePointAt(z) > 0xffff ? 2 : 1));
      out.push(itemQuad(raw, sg, a, b, itemAdvances(raw, sg, maps)));
      continue;
    }
    const x = entry.extra[sg - entry.nItems];
    if (x.kind === 'ocr') {
      // ponytail: characters spread evenly over the word box
      const len = Math.max(1, x.text.length), x0 = x.x + (x.w * a) / len, x1 = x.x + (x.w * Math.min(len, z + 1)) / len;
      out.push([x0, x.y, x1, x.y, x1, x.y + x.h, x0, x.y + x.h]);
    } else {
      const text = x.o.lines[x.li].runs[x.ri].text;
      const xs = (x.xs ||= runOffsets(x.lay, x.li, x.ri, text));
      const b = Math.min(text.length, z + (text.codePointAt(z) > 0xffff ? 2 : 1));
      out.push(objQuad(x.o, x.lay, x.li, x.ri, xs[a], xs[b]));
    }
  }
  return out;
}

// Glyph widths for a page's highlight boxes: cached by pdfengine, loaded on demand.
export function pageGlyphs(page) {
  if (page.source.type !== 'pdf' || !page.pdfPage) return null;
  if (page.pdfPage._lsGlyphs) return page.pdfPage._lsGlyphs;
  return glyphMaps(page.pdfPage).catch(() => new Map());
}
