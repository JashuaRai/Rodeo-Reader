// Search text (renderer/js/features/search-text.js, pure): exact source spans,
// block boundaries, code-point-aware matching, normalization that keeps what a
// query means (scripts, case folding, soft hyphens, word boundaries, grapheme
// clusters), and a fuzz run (random text and queries with surrogates,
// combining marks, soft hyphens, ligatures, control and zero-width characters)
// in a worker with a time limit, checked against a reference implementation
// written separately (string-level normalization, brute-force matching).
// Runs in node only.
import { Worker } from 'node:worker_threads';
const assert = (c, m) => { if (!c) throw new Error(m); };
// SEARCH_TEXT_MOD: another copy of the module (fail-first checks against older code)
const MOD = process.env.SEARCH_TEXT_MOD ? new URL(process.env.SEARCH_TEXT_MOD, 'file://' + process.cwd() + '/').href : new URL('../../renderer/js/features/search-text.js', import.meta.url).href;
const REF = new URL('../search_reference.mjs', import.meta.url).href;

// the worker: unit checks, then the fuzz loop; posts { ok, n, ms } or { err }
const WORKER = `
const { parentPort, workerData } = require('node:worker_threads');
(async () => {
  const T = await import(workerData.mod);
  const R = await import(workerData.ref);
  const assert = (c, m) => { if (!c) throw new Error(m); };
  const entryOf = (parts) => { // parts: strings (segments), '\\n' = line wrap, '|' = block boundary
    const b = new T.Builder(); const segs = [];
    for (const p of parts) { if (p === '\\n') b.eol(); else if (p === '|') b.bound(); else b.add(p, segs.push(p) - 1); }
    return { ...b.done(), segs };
  };
  const find = (e, q, opts = {}) => { const nq = T.normalizeQuery(q), key = T.foldKey(opts, nq); return [...T.matchEntry(e, T.compileQuery(nq.text, key), key, !!opts.wholeWord)]; };
  const src = (e, s, x) => T.sourceRanges(e, s, x).map((r) => e.segs[r.seg].slice(r.a, r.b));

  // 1. the reviewer's hang: a rejected whole-word match next to a surrogate pair, in text with a line-end hyphen
  let e = entryOf(['A\\u{10400} inter-', '\\n', 'national']);
  assert(e.marker, 'no hyphen marker');
  assert(find(e, '\\u{10400}', { wholeWord: true }).length === 0, 'whole word inside A𐐀');
  assert(find(e, '\\u{10400}').length === 2, 'substring 𐐀');
  assert(find(e, 'international').length === 2, 'hyphenated');
  // astral case folding: Deseret capital and small letters
  assert(find(entryOf(['x\\u{10400}y']), '\\u{10428}').length === 2, 'astral fold');
  assert(find(entryOf(['x\\u{10400}y']), '\\u{10428}', { matchCase: true }).length === 0, 'astral match case');

  // 2. exact source spans: a ligature, a combining sequence, offsets past 4095
  e = entryOf(['o\\uFB00ce']); // oﬀce
  let m = find(e, 'f');
  assert(m.length === 4, 'f in ﬀ: ' + m);
  assert(!T.wholeSpans(e, m[0], m[1]), 'one f of ﬀ is not a whole source glyph');
  m = find(e, 'ff');
  assert(T.wholeSpans(e, m[0], m[1]) && src(e, m[0], m[1]).join() === '\\uFB00', 'ff covers ﬀ exactly');
  e = entryOf(['nai\\u0308ve']); // decomposed ï
  m = find(e, 'i');
  assert(m.length === 2 && T.wholeSpans(e, m[0], m[1]) && src(e, m[0], m[1]).join() === 'i\\u0308', 'i carries its mark: ' + JSON.stringify(src(e, m[0], m[1])));
  const long = 'x'.repeat(5000) + 'needle' + 'y'.repeat(10);
  e = entryOf([long]);
  m = find(e, 'needle');
  assert(m.length === 2 && src(e, m[0], m[1]).join() === 'needle' && T.sourceRanges(e, m[0], m[1])[0].a === 5000, 'offset past 4095');
  e = entryOf(['a  \\u00A0 b']);
  m = find(e, 'a b');
  assert(m.length === 2 && src(e, m[0], m[1]).join() === 'a  \\u00A0 b', 'whitespace run spans its source');
  // soft hyphen and zero-width inside a word; a control char is not a boundary or a marker
  assert(find(entryOf(['co\\u00ADop\\u200Bera\\uFEFFtive']), 'cooperative').length === 2, 'invisible chars');
  e = entryOf(['ab\\x00cd\\x01ef']);
  assert(!e.text.includes('\\x00') && !e.text.includes('\\x01'), 'control chars from the source leaked into the text');

  // 3. blocks: wraps join, boundaries don't
  e = entryOf(['the end of one', '|', 'block starts here', '\\n', 'and wraps on']);
  assert(find(e, 'one block').length === 0, 'matched across a block boundary');
  assert(find(e, 'here and wraps').length === 2, 'line wrap inside a block');

  // 3b. what a query means
  e = entryOf(['\\u0915\\u0948 \\u0915\\u093E']); // कै का
  assert(find(e, '\\u0915\\u0948', { matchCase: true }).length === 2 && find(e, '\\u0915\\u0948').length === 2, 'Devanagari vowel signs are not accents');
  assert(find(e, '\\u0915').length === 0, 'a match must not cut a grapheme cluster');
  e = entryOf(['\\u03BB\\u03BF\\u03B3\\u03BF\\u03C2']); // λογος (final sigma)
  assert(find(e, '\\u039B\\u039F\\u0393\\u039F\\u03A3').length === 2, 'ΛΟΓΟΣ vs λογος');
  assert(find(entryOf(['\\u039B\\u039F\\u0393\\u039F\\u03A3']), '\\u03BB\\u03BF\\u03B3\\u03BF\\u03C2').length === 2, 'λογος vs ΛΟΓΟΣ');
  e = entryOf(['inter\\u00AD', '\\n', 'national']);
  assert(find(e, 'international').length === 2 && find(e, 'inter-national').length === 2, 'soft hyphen at a wrap');
  assert(find(entryOf(['co\\u00ADop']), 'co-op').length === 0, 'a soft hyphen inside a line is invisible');
  e = entryOf(['inter-', '\\n', 'national']);
  assert(find(e, 'national', { wholeWord: true }).length === 0 && find(e, 'inter', { wholeWord: true }).length === 0, 'whole word inside a wrapped word');
  assert(find(e, 'international', { wholeWord: true }).length === 2, 'the wrapped word is one word');
  e = entryOf(["the patient\\u2019s chart, 'quoted' abc123 abc_x pre-audit"]);
  assert(find(e, 'patient', { wholeWord: true }).length === 0 && find(e, "patient's", { wholeWord: true }).length === 2, 'an apostrophe between letters is inside the word');
  assert(find(e, 'quoted', { wholeWord: true }).length === 2, 'quote marks are not part of the word');
  assert(find(e, 'abc', { wholeWord: true }).length === 0, 'digits and underscores are word characters');
  assert(find(e, 'audit', { wholeWord: true }).length === 2, 'a hyphen inside a line separates words');
  e = entryOf(['r\\u00E9sum\\u00E9 resume']);
  assert(find(e, 'resume').length === 4 && find(e, 'r\\u00E9sum\\u00E9').length === 2 && find(e, 're\\u0301sume\\u0301').length === 2, 'accents: ignored only when the query has none');
  e = entryOf(['cafe', '\\u0301 noir']); // a letter and its accent in two runs
  m = find(e, 'caf\\u00E9');
  assert(m.length === 2 && src(e, m[0], m[1]).join('|') === 'cafe|\\u0301', 'grapheme across runs: ' + JSON.stringify(src(e, m[0], m[1])));
  assert(find(entryOf(['red ', ' ', ' ', ' blue']), 'red blue').length === 2, 'whitespace over four runs');
  e = entryOf(['a ', ' b']); // whitespace split across runs
  m = find(e, 'a b');
  assert(m.length === 2 && src(e, m[0], m[1]).join('|') === 'a |' + ' b', 'whitespace across runs keeps both parts: ' + JSON.stringify(src(e, m[0], m[1])));
  assert(find(entryOf(['\\u00F8 sl\\u00F8r']), 'slor').length === 2, 'stroked letters fold');

  // 4. fuzz
  const ALPHA = ['a', 'b', 'e', 'f', 'i', 'A', 'É', '\\u00e9', 'e\\u0301', 'i\\u0308', '\\u0301', '\\u0308', 'İ', 'ß', '\\u{10400}', '\\u{10428}', '\\u{1F600}', '\\uD800', '\\uDC00',
    '\\uFB01', '\\uFB00', '\\uFB03', ' ', '  ', '\\u00A0', '\\t', '\\n', '-', '\\u2010', '\\u00AD', '\\u200B', '\\u200D', '\\u200E', '\\uFEFF', '\\x00', '\\x01', '\\x07', '\\u2019', '\\u201C', '_', '1', '.'];
  let seed = workerData.seed;
  const rnd = (n) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
  const str = (n) => { let s = ''; for (let i = 0; i < n; i++) s += ALPHA[rnd(ALPHA.length)]; return s; };
  const t0 = Date.now(); let n = 0, worst = 0;
  while (Date.now() - t0 < workerData.ms) {
    const parts = [];
    // lines of one to several runs ('' = the next run continues the line), wraps and block ends
    for (let k = rnd(10) + 1; k > 0; k--) parts.push(str(rnd(30) + 1), ['\\n', '|', '\\n', '', '', ''][rnd(6)]);
    const b = new T.Builder(); const segs = [];
    for (const p of parts) { if (p === '\\n') b.eol(); else if (p === '|') b.bound(); else if (p) b.add(p, segs.push(p) - 1); }
    const e = b.done();
    // the same text as blocks of lines of segments, for the reference
    const blocks = [[[]]];
    for (const p of parts) { if (p === '\\n') blocks[blocks.length - 1].push([]); else if (p === '|') blocks.push([[]]); else if (p) blocks[blocks.length - 1].at(-1).push(p); }
    assert(e.seg.length === e.text.length && e.off.length === e.text.length && e.len.length === e.text.length, 'span arrays');
    for (let k = 0; k < e.text.length; k++) if (e.seg[k] >= 0) assert(e.off[k] >= 0 && e.off[k] + e.len[k] <= segs[e.seg[k]].length, 'span out of its segment');
    const all = e.text.replace(/[\\x00\\x01]/g, '');
    for (let q = 0; q < 6; q++) {
      // a piece of the text itself, or random
      const query = q % 2 && all.length ? all.slice(rnd(all.length), rnd(all.length) + 4) : str(rnd(4) + 1);
      for (const opts of [{}, { matchCase: true }, { wholeWord: true }, { matchCase: true, wholeWord: true }]) {
        const t1 = Date.now();
        const nq = T.normalizeQuery(query), key = T.foldKey(opts, nq);
        assert(!nq.text.includes('\\x00') && !nq.text.includes('\\x01'), 'query has a sentinel');
        assert(T.fold(e.text, key).length === e.text.length, 'folding changed the length');
        const m = T.matchEntry(e, T.compileQuery(nq.text, key), key, !!opts.wholeWord);
        worst = Math.max(worst, Date.now() - t1);
        // the reference finds exactly the same matches
        const v = T.fold(e.text, key);
        const got = [];
        for (let j = 0; j < m.length; j += 2) got.push(v.slice(m[j], m[j + 1]).replace(/[\\x01\\x02]/g, ''));
        const want = R.searchRef(blocks, query, opts).flat();
        if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error('differs from the reference: ' + JSON.stringify({ blocks, query, opts, got, want }));
        for (let j = 0; j < m.length; j += 2) {
          assert(m[j] < m[j + 1] && m[j + 1] <= e.text.length && (j === 0 || m[j] >= m[j - 1]), 'bad match range');
          assert(!e.text.slice(m[j], m[j + 1]).includes('\\x00'), 'match crosses a block boundary');
          for (const r of T.sourceRanges(e, m[j], m[j + 1])) assert(r.a >= 0 && r.b <= segs[r.seg].length && r.a < r.b, 'source range');
          T.wholeSpans(e, m[j], m[j + 1]);
          T.snippet(e, m[j], m[j + 1]);
        }
        n++;
      }
    }
  }
  parentPort.postMessage({ ok: true, n, worst });
})().catch((e) => parentPort.postMessage({ err: e.stack || String(e) }));
`;

export default async () => {
  for (const seed of [1, 7, 4242]) {
    const r = await new Promise((resolve) => {
      const w = new Worker(WORKER, { eval: true, workerData: { mod: MOD, ref: REF, seed, ms: 3000 } });
      const timer = setTimeout(() => { w.terminate(); resolve({ err: 'timed out: a search loop did not finish' }); }, 20000);
      w.on('message', (m) => { clearTimeout(timer); w.terminate(); resolve(m); });
      w.on('error', (e) => { clearTimeout(timer); resolve({ err: e.stack || String(e) }); });
    });
    console.log('seed', seed, JSON.stringify(r).slice(0, 400));
    assert(r.ok, r.err);
    assert(r.worst < 200, 'one search took ' + r.worst + ' ms');
  }
  console.log('p174 ok');
};
