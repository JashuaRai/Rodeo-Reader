// Search text: normalization with exact source spans, case/accent folding,
// matching. Pure (no imports, no DOM), so it runs in node for fuzzing.
//
// A page's text is a list of blocks (a paragraph of the PDF's own text, one
// text object, one OCR paragraph). Blocks are joined by BOUND, which no query
// can contain, so a match never runs from one block into another. Inside a
// block, line wraps are a space; a hyphen ending a word (or a soft hyphen) at a line end,
// spaces after it aside, before a letter becomes HYPH, which matching treats as optional,
// before a digit stays (10-12); runs of
// whitespace are one space; text is decomposed (NFKD: ligatures and other
// compatibility forms expanded, accents as combining marks; Hangul syllables
// stay whole); curly quotes are straight; control and format characters
// (zero-width, BOM, soft hyphens inside a line) vanish.
//
// Every normalized UTF-16 unit k carries the exact source characters it came
// from: segment seg[k] (-1: a separator we made up), characters
// [off[k], off[k] + len[k]) of that segment's string. The units of one source
// character (a ligature's letters, a letter and its decomposed accent) share
// its span. SKIP units carry a span but match nothing: whitespace that
// continues in another segment, and (in an accent-folded variant) folded
// accents. Matching steps over them.
export const BOUND = '\x00';
export const HYPH = '\x01';
export const SKIP = '\x02';
const JUNK = /[\x01\x02]/;

const FOLD = {
  '‘': "'", '’': "'", '‚': "'", '‛': "'", '′': "'", 'ʼ': "'",
  '“': '"', '”': '"', '„': '"', '‟': '"', '″': '"',
  '‐': '-', '‑': '-',
};
const SHY = '­';
const SPACE = /^\s$/u;
const FORMAT = /^\p{Cf}$/u; // zero-width characters, BOM (which \s counts as a space), soft hyphen
const GONE = /^[\p{Cc}\p{Cf}]$/u;
const LETTER = /^\p{L}/u;
const WORDCH = /^[\p{L}\p{M}\p{N}]$/u; // (a unit a word's hyphen follows)
const MARK = /^\p{M}$/u;
const HANGUL = /^[가-힣]$/;
const memo = new Map();
// one source code point -> its normalized units ('' = nothing, ' ' = whitespace)
function normChar(ch) {
  let n = memo.get(ch);
  if (n !== undefined) return n;
  if (FORMAT.test(ch)) n = '';
  else if (SPACE.test(ch)) n = ' ';
  else if (GONE.test(ch)) n = '';
  else {
    n = FOLD[ch] ?? (HANGUL.test(ch) ? ch : ch.normalize('NFKD'));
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
    this.hyph = -1; // a line-end hyphen waiting to see what follows
    this.shy = null; // a soft hyphen: a hyphen if the line ends right after it
    this.junk = false; // any HYPH or SKIP
  }
  push(c, seg, off, len) {
    this.out.push(c);
    this.seg.push(seg);
    this.off.push(off);
    this.len.push(len);
  }
  // text of segment `seg`; skip(off) true for characters no longer on the page
  // (they leave a word break), drop(off) true for characters to leave out entirely
  add(text, seg, skip, drop) {
    for (let i = 0; i < text.length; ) {
      const ch = String.fromCodePoint(text.codePointAt(i));
      const off = i, n0 = ch.length;
      i += n0;
      if (drop?.(off)) continue;
      if (skip?.(off)) {
        this.space(-1, 0, 0);
        continue;
      }
      if (ch === SHY) {
        this.shy = { seg, off, n0, at: this.out.length };
        continue;
      }
      const n = normChar(ch);
      if (!n) continue;
      if (n === ' ') {
        this.space(seg, off, n0);
        continue;
      }
      this.shy = null; // a soft hyphen inside a line is invisible (p174)
      if (this.hyph >= 0) {
        // (a line-end hyphen before a letter is optional; before a digit, after a letter or
        // digit, it stays and the halves join: 10-12; else the wrap is a space)
        if (LETTER.test(n)) {
          this.out[this.hyph] = HYPH;
          this.junk = true;
        } else if (!/^\p{N}/u.test(n)) this.push(' ', -1, 0, 0);
        this.hyph = -1;
      }
      for (let u = 0; u < n.length; u++) this.push(n[u], seg, off, n0);
    }
  }
  space(seg, off, n) {
    // (a soft hyphen stays pending through spaces: a wrap after them makes it a hyphen, eol)
    if (this.hyph >= 0) return; // layout space after a line-end hyphen
    const k = this.out.length - 1;
    if (k < 0 || this.out[k] === BOUND) return;
    const last = this.out[k];
    // in a whitespace run when the last unit that isn't a SKIP is a space
    let j = k;
    while (j > 0 && this.out[j] === SKIP) j--;
    if (this.out[j] === ' ') {
      // a run of whitespace is one space; its characters in other segments ride along as SKIPs
      if (seg < 0) return;
      if (this.seg[k] === seg && this.off[k] + this.len[k] === off) this.len[k] += n;
      else if (last === ' ' && this.seg[k] < 0) (this.seg[k] = seg), (this.off[k] = off), (this.len[k] = n);
      else this.push(SKIP, seg, off, n), (this.junk = true);
      return;
    }
    this.push(' ', seg, off, n);
  }
  // a line wrap inside a block
  eol() {
    if (this.shy) {
      // a soft hyphen before the wrap, but for layout spaces after it (an editor's wrap space),
      // is a hyphen there
      const { seg, off, n0, at } = this.shy;
      this.shy = null;
      if (this.hyph < 0) {
        this.cut(at);
        this.push('-', seg, off, n0);
        this.hyph = this.out.length - 1;
        return;
      }
    }
    if (this.hyph >= 0) return;
    // a hyphen ending a word (after a letter or digit), but for spaces after it: a line-end
    // hyphen; a dash standing alone is a word of its own
    let k = this.out.length - 1;
    while (k >= 0 && (this.out[k] === ' ' || this.out[k] === SKIP)) k--;
    if (k >= 1 && this.out[k] === '-' && WORDCH.test(this.out[k - 1])) {
      this.cut(k + 1);
      this.hyph = k;
    } else this.space(-1, 0, 0);
  }
  // drop the units from k on (spaces after a line-end hyphen)
  cut(k) {
    for (const a of [this.out, this.seg, this.off, this.len]) a.length = Math.min(a.length, k);
  }
  // the end of a block: nothing matches across it
  bound() {
    this.hyph = -1;
    this.shy = null;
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
    // compact: offsets fit 16 bits on ordinary pages; a span is at most 255 characters
    // (ponytail: a longer whitespace run's span is cut short there, which only
    // shortens a highlight over blank space)
    const maxOff = this.off.reduce((a, b) => (b > a ? b : a), 0);
    const len = Uint8Array.from(this.len, (n) => Math.min(255, n));
    return { text: this.out.join(''), seg: Int32Array.from(this.seg), off: maxOff < 65536 ? Uint16Array.from(this.off) : Int32Array.from(this.off), len, marker: this.junk };
  }
}

// ---------- folding ----------
// Accents are folded only on Latin, Greek and Cyrillic letters (their
// combining marks become SKIP, and a few letters with built-in strokes map to
// their base). In other scripts marks are letters' parts (Devanagari vowel
// signs, Arabic harakat, Hebrew points) and always count.
const ACCENTED = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]$/u;
const STROKES = { ø: 'o', Ø: 'O', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ħ: 'h', Ħ: 'H', ŧ: 't', Ŧ: 'T', ƀ: 'b', ɨ: 'i' };
// Case folding: lower(upper(c)) folds the letters that have several lower
// forms (final sigma, long s, Greek symbol forms); kept only when the length
// doesn't change. Dotless ı stays itself.
const caseMemo = new Map();
function caseFold(c) {
  let v = caseMemo.get(c);
  if (v === undefined) {
    v = c;
    if (c !== 'ı') {
      const a = c.toUpperCase().toLowerCase(), b = c.toLowerCase();
      v = a.length === c.length ? a : b.length === c.length ? b : c;
    }
    caseMemo.set(c, v);
  }
  return v;
}
// The query has accents (marks on Latin/Greek/Cyrillic letters): then accents count.
export function hasAccents(text) {
  let base = '';
  for (const c of text.normalize('NFKD')) {
    if (MARK.test(c)) {
      if (ACCENTED.test(base)) return true;
    } else base = c;
  }
  return /[øØłŁđĐħĦŧŦƀɨ]/.test(text);
}
// key: bit 1 = ignore case, bit 2 = ignore accents. Keeps the length, unit for unit.
export function fold(s, key) {
  if (!key) return s;
  let out = '', base = '';
  for (let i = 0; i < s.length; ) {
    const c = String.fromCodePoint(s.codePointAt(i));
    i += c.length;
    let v = c;
    if (MARK.test(c)) {
      if (key & 2 && ACCENTED.test(base)) v = SKIP.repeat(c.length);
    } else {
      if (c !== SKIP && c !== HYPH) base = c;
      if (key & 2 && STROKES[c]) v = STROKES[c];
      if (key & 1) v = caseFold(v);
    }
    out += v;
  }
  return out;
}

// The query, normalized the same way (lone surrogates in it mean nothing and go).
export function normalizeQuery(q) {
  const b = new Builder();
  b.add(String(q).replace(/\p{Cs}/gu, '').trim(), 0);
  const text = b.done().text.replace(/[\x00\x02]/g, '').replaceAll(HYPH, '-');
  return { text, accents: hasAccents(text) };
}
export const foldKey = (opts, q) => (opts.matchCase ? 0 : 1) | (q.accents ? 0 : 2);
export function variant(entry, key) {
  entry.v ||= {};
  entry.vj ||= {};
  if (entry.v[key] === undefined) {
    entry.v[key] = fold(entry.text, key);
    entry.vj[key] = entry.marker || JUNK.test(entry.v[key]);
  }
  return entry.v[key];
}

const escapeRe = (c) => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
// Compiled once per query: HYPH and SKIP may sit between any two characters,
// and a typed hyphen matches a line-end hyphen too.
export function compileQuery(qtext, key) {
  const f = fold(qtext, key).replace(/\x02/g, '');
  const parts = [];
  for (const c of f) parts.push(c === '-' ? '[-\\x01]' : escapeRe(c));
  return { f, re: f ? new RegExp(parts.join('[\\x01\\x02]*'), 'gu') : null };
}

// Accepted limits (for now): case folding never changes length, so 'Straße'
// doesn't match 'STRASSE'; combining marks must come in the same order in the
// text and the query (no canonical reordering); emoji sequences (flags, ZWJ
// families) aren't treated as one grapheme, so part of one can match; an
// apostrophe right after a combining accent doesn't count as between letters,
// so 'café' is a whole word inside "café's".

// ---------- words ----------
// Word characters: letters, combining marks, digits, underscore, and an
// apostrophe between two letters (so "patient's" is one word). Line-end
// hyphens (HYPH) join the two halves of a word, and SKIPs are looked through.
const WORDISH = /^[\p{L}\p{M}\p{N}_]$/u;
const cpAt = (t, i) => String.fromCodePoint(t.codePointAt(i));
const isHigh = (c) => c >= 0xd800 && c <= 0xdbff, isLow = (c) => c >= 0xdc00 && c <= 0xdfff;
const cpBefore = (t, i) => (i >= 2 && isLow(t.charCodeAt(i - 1)) && isHigh(t.charCodeAt(i - 2)) ? i - 2 : i - 1);
const cpLen = (t, i) => (t.codePointAt(i) > 0xffff ? 2 : 1);
// index of the code point before i / at-or-after i, looking through HYPH and SKIP (-1 / t.length: none)
function prevReal(t, i) {
  while (i > 0) {
    const j = cpBefore(t, i);
    if (t[j] !== HYPH && t[j] !== SKIP) return j;
    i = j;
  }
  return -1;
}
function nextReal(t, i) {
  while (i < t.length && (t[i] === HYPH || t[i] === SKIP)) i++;
  return i;
}
const letterAt = (t, i) => i >= 0 && i < t.length && LETTER.test(cpAt(t, i));
// is the code point at i part of a word?
function wordAt(t, i) {
  if (i < 0 || i >= t.length) return false;
  const c = cpAt(t, i);
  if (c === "'") return letterAt(t, prevReal(t, i)) && letterAt(t, nextReal(t, i + 1));
  return WORDISH.test(c);
}

// Matches in one entry: Int32Array [start, end, start, end, ...] in entry.text.
// A match never cuts a code point or a grapheme cluster (it can't start on a
// combining mark or end before one); folded accents (SKIP) right after it
// belong to it.
// Every loop is bounded by the text's length, whatever the text and query.
export function matchEntry(entry, cq, key, wholeWord) {
  const out = [];
  if (!cq?.f) return new Int32Array(0);
  const t = variant(entry, key);
  const midPair = (i) => i > 0 && i < t.length && isLow(t.charCodeAt(i)) && isHigh(t.charCodeAt(i - 1));
  const accept = (s, e) => {
    if (midPair(s) || midPair(e) || MARK.test(cpAt(t, s))) return -1;
    while (e < t.length && t[e] === SKIP) e++;
    if (e < t.length && MARK.test(cpAt(t, e))) return -1;
    if (wholeWord && (wordAt(t, prevReal(t, s)) || wordAt(t, nextReal(t, e)))) return -1;
    return e;
  };
  let guard = t.length + 2;
  if (!entry.vj[key]) {
    const n = cq.f.length;
    for (let from = 0; guard-- > 0; ) {
      const i = t.indexOf(cq.f, from);
      if (i < 0) break;
      const e = accept(i, i + n);
      if (e >= 0) out.push(i, e), (from = e);
      else from = i + cpLen(t, i);
    }
  } else {
    const re = cq.re;
    re.lastIndex = 0;
    while (guard-- > 0) {
      const m = re.exec(t);
      if (!m) break;
      const s = m.index;
      const e = m[0].length ? accept(s, s + m[0].length) : -1;
      if (e >= 0) out.push(s, e), (re.lastIndex = e);
      else re.lastIndex = s + cpLen(t, s);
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
// True when [s, e) covers whole source characters: no ligature, decomposed
// letter or whitespace run is cut at either end.
export function wholeSpans(entry, s, e) {
  const same = (i, j) => entry.seg[i] >= 0 && entry.seg[i] === entry.seg[j] && entry.off[i] === entry.off[j];
  return e > s && !(s > 0 && same(s - 1, s)) && !(e < entry.text.length && same(e - 1, e));
}

// A short excerpt around a match, within its block: [before, match, after].
export function snippet(entry, s, e, n = 32) {
  const t = entry.text;
  const clean = (x) => x.replace(/[\x01\x02]/g, '').normalize('NFC');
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
