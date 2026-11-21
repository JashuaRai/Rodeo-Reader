// Search text: normalization with exact source spans, case/accent folding,
// matching. Pure (no imports, no DOM), so it runs in node for fuzzing.
//
// A page's text is a list of blocks (a paragraph or column of the PDF's own
// text, one text object, one OCR paragraph). Blocks are joined by BOUND, which
// no query can contain, so a match never runs from one block into another.
// Inside a block, line wraps are a space, a hyphen at a line end before a
// letter becomes HYPH (optional when matching), runs of whitespace are one
// space, ligatures and compatibility forms are expanded (NFKC), curly quotes
// are straight, control and zero-width characters vanish, and combining marks
// merge into the letter before them.
//
// Every normalized UTF-16 unit k carries the exact source characters it came
// from: segment seg[k] (-1: a separator we made up), characters
// [off[k], off[k] + len[k]) of that segment's string. A ligature's letters all
// carry the ligature's span; a letter with combining marks carries the marks.
export const HYPH = '\x01';
export const BOUND = '\x00';

const FOLD = {
  '‘': "'", '’': "'", '‚': "'", '‛': "'", '′': "'", 'ʼ': "'",
  '“': '"', '”': '"', '„': '"', '‟': '"', '″': '"',
  '‐': '-', '‑': '-',
};
const MARK = /^\p{M}$/u;
const SPACE = /^\s$/u;
const FORMAT = /^\p{Cf}$/u; // soft hyphen, zero-width characters, BOM (which \s counts as a space)
const GONE = /^[\p{Cc}\p{Cf}]$/u; // control and format characters
const LETTER = /^\p{L}/u;
const memo = new Map();
// one source code point -> its normalized text ('' = nothing, ' ' = whitespace)
function normChar(ch) {
  let n = memo.get(ch);
  if (n !== undefined) return n;
  if (FORMAT.test(ch)) n = '';
  else if (SPACE.test(ch)) n = ' ';
  else if (GONE.test(ch)) n = '';
  else {
    n = FOLD[ch] ?? ch.normalize('NFKC');
    let out = '';
    for (const c of n) out += FORMAT.test(c) ? '' : SPACE.test(c) ? ' ' : GONE.test(c) ? '' : FOLD[c] ?? c;
    n = out;
  }
  memo.set(ch, n);
  return n;
}

export class Builder {
  constructor() {
    this.out = []; // UTF-16 units
    this.seg = [];
    this.off = [];
    this.len = [];
    this.last = -1; // index of the first unit of the last letter-like char (for marks)
    this.hyph = -1; // a line-end hyphen waiting to see what follows
    this.marker = false;
  }
  push(c, seg, off, len) {
    this.out.push(c);
    this.seg.push(seg);
    this.off.push(off);
    this.len.push(len);
  }
  // text of segment `seg`; skip(off) true for characters no longer on the page
  add(text, seg, skip) {
    for (let i = 0; i < text.length; ) {
      const cp = text.codePointAt(i);
      const ch = String.fromCodePoint(cp);
      const off = i, n0 = ch.length;
      i += n0;
      if (skip?.(off)) {
        this.space(-1, 0, 0);
        continue;
      }
      if (MARK.test(ch)) {
        // into the char before it, when that char is this segment's, right before it
        const k = this.last;
        if (k >= 0 && this.seg[k] === seg && this.off[k] + this.len[k] === off) {
          const units = this.out.length - k;
          const base = this.out.slice(k).join('');
          const m = (base + ch).normalize('NFC');
          if (m.length === units) for (let u = 0; u < units; u++) this.out[k + u] = m[u];
          for (let u = k; u < this.out.length; u++) this.len[u] += n0;
        }
        continue;
      }
      const n = normChar(ch);
      if (!n) continue;
      if (n === ' ') {
        this.space(seg, off, n0);
        continue;
      }
      if (this.hyph >= 0) {
        if (LETTER.test(n)) {
          this.out[this.hyph] = HYPH;
          this.marker = true;
        } else this.push(' ', -1, 0, 0);
        this.hyph = -1;
      }
      this.last = this.out.length;
      for (let u = 0; u < n.length; u++) this.push(n[u], seg, off, n0);
    }
  }
  space(seg, off, n) {
    if (this.hyph >= 0) return; // layout space after a line-end hyphen
    const k = this.out.length - 1;
    if (k < 0 || this.out[k] === BOUND) return;
    this.last = -1;
    if (this.out[k] === ' ') {
      // a run of whitespace: one space that covers the whole run of this segment
      if (seg >= 0 && this.seg[k] === seg && this.off[k] + this.len[k] === off) this.len[k] += n;
      else if (seg >= 0 && this.seg[k] < 0) (this.seg[k] = seg), (this.off[k] = off), (this.len[k] = n);
      return;
    }
    this.push(' ', seg, off, n);
  }
  // a line wrap inside a block
  eol() {
    if (this.hyph >= 0) return;
    const k = this.out.length - 1;
    if (k >= 0 && this.out[k] === '-') this.hyph = k;
    else this.space(-1, 0, 0);
  }
  // the end of a block: nothing matches across it
  bound() {
    this.hyph = -1;
    this.last = -1;
    while (this.out.length && this.out[this.out.length - 1] === ' ') this.pop();
    if (this.out.length && this.out[this.out.length - 1] !== BOUND) this.push(BOUND, -1, 0, 0);
  }
  pop() {
    this.out.pop();
    this.seg.pop();
    this.off.pop();
    this.len.pop();
  }
  done() {
    this.bound();
    while (this.out.length && this.out[this.out.length - 1] === BOUND) this.pop();
    return { text: this.out.join(''), seg: Int32Array.from(this.seg), off: Int32Array.from(this.off), len: Int32Array.from(this.len), marker: this.marker };
  }
}

// The query, normalized the same way, and whether it has accents.
export function normalizeQuery(q) {
  const b = new Builder();
  b.add(String(q).trim(), 0);
  const text = b.done().text.replaceAll(HYPH, '-');
  return { text, accents: /\p{M}/u.test(text.normalize('NFD')) };
}

// key: bit 1 = ignore case, bit 2 = ignore accents
export const foldKey = (opts, q) => (opts.matchCase ? 0 : 1) | (q.accents ? 0 : 2);
const foldMemo = [null, new Map(), new Map(), new Map()];
// Case and accent folding, code point by code point, keeping the length.
export function fold(s, key) {
  if (!key) return s;
  const memo = foldMemo[key];
  let out = '';
  for (let i = 0; i < s.length; ) {
    const cp = s.codePointAt(i);
    const c = String.fromCodePoint(cp);
    i += c.length;
    let v = memo.get(c);
    if (v === undefined) {
      v = c;
      if (key & 2) {
        const d = c.normalize('NFD').replace(/\p{M}/gu, '');
        if (d.length === c.length) v = d;
      }
      if (key & 1) {
        const l = v.toLowerCase();
        if (l.length === v.length) v = l;
      }
      memo.set(c, v);
    }
    out += v;
  }
  return out;
}
export function variant(entry, key) {
  entry.v ||= {};
  return (entry.v[key] ??= fold(entry.text, key));
}

const escapeRe = (c) => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
// Compiled once per query: allows a line-end hyphen between any two
// characters, and lets a typed hyphen match one.
export function compileQuery(qtext, key) {
  const f = fold(qtext, key);
  const parts = [];
  for (const c of f) parts.push(c === '-' ? '[-\\x01]' : escapeRe(c));
  return { f, re: f ? new RegExp(parts.join('\\x01?'), 'gu') : null };
}

const WORD = /^[\p{L}\p{N}\p{M}_]$/u;
const cpLen = (t, i) => (t.codePointAt(i) > 0xffff ? 2 : 1);
function wordAt(t, i) {
  if (i < 0 || i >= t.length) return false;
  return WORD.test(String.fromCodePoint(t.codePointAt(i)));
}
function wordBefore(t, s) {
  if (s <= 0) return false;
  const c = t.charCodeAt(s - 1);
  const i = c >= 0xdc00 && c <= 0xdfff && s >= 2 ? s - 2 : s - 1;
  return WORD.test(String.fromCodePoint(t.codePointAt(i)));
}

// Matches in one entry: Int32Array [start, end, start, end, ...] in entry.text.
// Every loop is bounded by the text's length, whatever the text and query.
export function matchEntry(entry, cq, key, wholeWord) {
  const out = [];
  if (!cq?.f) return new Int32Array(0);
  const t = variant(entry, key);
  const ok = (s, e) => !wholeWord || (!wordBefore(t, s) && !wordAt(t, e));
  let guard = t.length + 2;
  if (!entry.marker) {
    const n = cq.f.length;
    for (let from = 0; guard-- > 0; ) {
      const i = t.indexOf(cq.f, from);
      if (i < 0) break;
      if (ok(i, i + n)) out.push(i, i + n), (from = i + n);
      else from = i + cpLen(t, i);
    }
  } else {
    const re = cq.re;
    re.lastIndex = 0;
    while (guard-- > 0) {
      const m = re.exec(t);
      if (!m) break;
      const s = m.index, e = s + m[0].length;
      if (e > s && ok(s, e)) {
        out.push(s, e);
        re.lastIndex = e;
      } else re.lastIndex = s + cpLen(t, s);
    }
  }
  return Int32Array.from(out);
}

// The source characters of normalized range [s, e): [{ seg, a, b }] in order.
export function sourceRanges(entry, s, e) {
  const out = [];
  for (let k = s; k < e; k++) {
    const sg = entry.seg[k];
    if (sg < 0) continue;
    const a = entry.off[k], b = a + entry.len[k];
    const r = out[out.length - 1];
    if (r && r.seg === sg) (r.a = Math.min(r.a, a)), (r.b = Math.max(r.b, b));
    else out.push({ seg: sg, a, b });
  }
  return out;
}
// True when [s, e) covers whole source characters: no ligature, combining
// sequence or whitespace run is cut at either end.
export function wholeSpans(entry, s, e) {
  const same = (i, j) => entry.seg[i] >= 0 && entry.seg[i] === entry.seg[j] && entry.off[i] === entry.off[j];
  return e > s && !(s > 0 && same(s - 1, s)) && !(e < entry.text.length && same(e - 1, e));
}

// A short excerpt around a match, within its block: [before, match, after].
export function snippet(entry, s, e, n = 32) {
  const t = entry.text;
  const clean = (x) => x.replaceAll(HYPH, '');
  const lo = t.lastIndexOf(BOUND, s - 1) + 1;
  let hi = t.indexOf(BOUND, e);
  if (hi < 0) hi = t.length;
  let a = Math.max(lo, s - n), b = Math.min(hi, e + n);
  if (a > lo) a = Math.min(s, t.indexOf(' ', a) + 1 || a);
  if (b < hi) {
    const sp = t.lastIndexOf(' ', b);
    if (sp > e) b = sp;
  }
  return [(a > lo ? '…' : '') + clean(t.slice(a, s)), clean(t.slice(s, e)), clean(t.slice(e, b)) + (b < hi ? '…' : '')];
}
