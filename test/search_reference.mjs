// A slow, separately written reference for search matching (p174 compares the
// fast implementation in renderer/js/features/search-text.js with it).
// Input: blocks, each a list of lines, each a list of segment strings.
// Output per block: the matched text, in order (HYPH markers removed).
// It works on whole strings with plain replacements and matches by brute force;
// it shares no code with the fast one.
const NL = ''; // a line wrap (private use: not in the fuzz alphabet)
const H = '\u0001'; // a line-end hyphen: optional when matching
const SH = '\uE001'; // a soft hyphen kept at a wrap (private use: not in the fuzz alphabet)
const QUOTE = { '‘': "'", '’': "'", '‚': "'", '‛': "'", '′': "'", 'ʼ': "'", '“': '"', '”': '"', '„': '"', '‟': '"', '″': '"', '‐': '-', '‑': '-' };
const isFormat = (c) => /\p{Cf}/u.test(c);
const isGone = (c) => /[\p{Cc}\p{Cf}]/u.test(c) && !(/\s/u.test(c) && !isFormat(c));
const isSpace = (c) => /\s/u.test(c) && !isFormat(c);
const isMark = (c) => /^\p{M}$/u.test(c);
const isLetter = (c) => /^\p{L}$/u.test(c);
const latinish = (c) => /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]$/u.test(c);
const STROKES = { ø: 'o', Ø: 'O', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ħ: 'h', Ħ: 'H', ŧ: 't', Ŧ: 'T', ƀ: 'b', ɨ: 'i' };

function decompose(c) {
  if (/[가-힣]/.test(c)) return c;
  let d = '';
  for (const x of QUOTE[c] ?? c.normalize('NFKD')) d += isFormat(x) ? '' : isSpace(x) ? ' ' : isGone(x) ? '' : QUOTE[x] ?? x;
  return d;
}

export function normalizeBlock(lines) {
  let s = lines.map((l) => l.join('')).join(NL);
  // soft hyphens: a hyphen when nothing visible but more soft hyphens and spaces stands before
  // the wrap (the spaces go: an editor's wrap space), else nothing
  let t = '';
  const cps = [...s];
  for (let i = 0; i < cps.length; i++) {
    const c = cps[i];
    if (c === '­') {
      let j = i + 1;
      while (j < cps.length && cps[j] !== NL && (isGone(cps[j]) || isSpace(cps[j])) && cps[j] !== '­') j++;
      if (cps[j] === NL) (t += SH), (i = j - 1);
      continue;
    }
    if (c === NL) t += NL;
    else if (isSpace(c)) t += ' ';
    else if (isGone(c)) continue;
    else t += decompose(c);
  }
  // line-end hyphens, spaces before the wrap aside: a soft one, or a hyphen after a letter, mark
  // or digit (a dash standing alone is a word); before a letter (after any spaces and wraps)
  // optional, before a digit kept (10-12), else a hyphen and a space
  const end = `(?:${SH}|(?<=[\\p{L}\\p{M}\\p{N}])-) *${NL}[ ${NL}]*`;
  t = t.replace(new RegExp(end + '(?=\\p{L})', 'gu'), H);
  t = t.replace(new RegExp(end + '(?=\\p{N})', 'gu'), '-');
  t = t.replace(new RegExp(end, 'gu'), '- ');
  t = t.replaceAll(NL, ' ').replace(/ +/g, ' ').trim();
  return t;
}

// case and accent folding; folded accents are deleted (the reference keeps no positions)
export function foldRef(s, ignoreCase, ignoreAccents) {
  let out = '', base = '';
  for (const c of s) {
    if (isMark(c)) {
      if (ignoreAccents && latinish(base)) continue;
      out += c;
      continue;
    }
    if (c !== H) base = c;
    let v = ignoreAccents && STROKES[c] ? STROKES[c] : c;
    if (ignoreCase && v !== 'ı') {
      const a = v.toUpperCase().toLowerCase(), b = v.toLowerCase();
      v = a.length === v.length ? a : b.length === v.length ? b : v;
    }
    out += v;
  }
  return out;
}

export function queryRef(q) {
  const t = normalizeBlock([[String(q).replace(/\p{Cs}/gu, '').trim()]]).replaceAll(H, '-');
  let base = '', accents = /[øØłŁđĐħĦŧŦƀɨ]/.test(t);
  for (const c of t.normalize('NFKD')) {
    if (isMark(c)) accents ||= latinish(base);
    else base = c;
  }
  return { text: t, accents };
}

const wordChar = (cps, i) => {
  if (i < 0 || i >= cps.length) return false;
  const c = cps[i];
  if (c === "'") {
    let a = i - 1, b = i + 1;
    while (a >= 0 && cps[a] === H) a--;
    while (b < cps.length && cps[b] === H) b++;
    return a >= 0 && isLetter(cps[a]) && b < cps.length && isLetter(cps[b]);
  }
  return /^[\p{L}\p{M}\p{N}_]$/u.test(c);
};

// all matches of query q in each block, leftmost first, not overlapping
export function searchRef(blocks, q, { matchCase = false, wholeWord = false } = {}) {
  const nq = queryRef(q);
  const query = [...foldRef(nq.text, !matchCase, !nq.accents)];
  return blocks.map((lines) => {
    const cps = [...foldRef(normalizeBlock(lines), !matchCase, !nq.accents)];
    const found = [];
    if (!query.length) return found;
    for (let i = 0; i < cps.length; ) {
      let j = i, k = 0;
      // a wrap hyphen can only start a match for a typed hyphen (it is visible on the page)
      if ((cps[i] === H && query[0] !== '-') || isMark(cps[i])) {
        i++;
        continue;
      }
      while (k < query.length && j < cps.length) {
        if (k > 0) while (j < cps.length && cps[j] === H && !(query[k] === '-')) j++;
        const c = cps[j], want = query[k];
        if (c === want || (want === '-' && c === H)) j++, k++;
        else if (k > 0 && c === H) j++; // an optional hyphen before a typed '-' that didn't match it
        else break;
      }
      let ok = k === query.length;
      if (ok && j < cps.length && isMark(cps[j])) ok = false;
      if (ok && wholeWord) {
        let a = i - 1, b = j;
        while (a >= 0 && cps[a] === H) a--;
        while (b < cps.length && cps[b] === H) b++;
        if (wordChar(cps, a) || wordChar(cps, b)) ok = false;
      }
      if (ok) {
        found.push(cps.slice(i, j).join('').replaceAll(H, ''));
        i = j;
      } else i++;
    }
    return found;
  });
}
