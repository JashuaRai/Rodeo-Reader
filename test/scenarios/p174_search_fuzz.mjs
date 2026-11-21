// Search text (renderer/js/features/search-text.js, pure): exact source spans,
// block boundaries, code-point-aware matching, and a fuzz run (random text and
// queries with surrogates, combining marks, soft hyphens, ligatures, control
// and zero-width characters) in a worker with a time limit, so a match loop
// that never ends fails the test instead of hanging it. Runs in node only.
import { Worker } from 'node:worker_threads';
const assert = (c, m) => { if (!c) throw new Error(m); };
const MOD = new URL('../../renderer/js/features/search-text.js', import.meta.url).href;

// the worker: unit checks, then the fuzz loop; posts { ok, n, ms } or { err }
const WORKER = `
const { parentPort, workerData } = require('node:worker_threads');
(async () => {
  const T = await import(workerData.mod);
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

  // 4. fuzz
  const ALPHA = ['a', 'b', 'e', 'f', 'i', 'A', 'É', '\\u00e9', 'e\\u0301', 'i\\u0308', '\\u0301', '\\u0308', 'İ', 'ß', '\\u{10400}', '\\u{10428}', '\\u{1F600}', '\\uD800', '\\uDC00',
    '\\uFB01', '\\uFB00', '\\uFB03', ' ', '  ', '\\u00A0', '\\t', '\\n', '-', '\\u2010', '\\u00AD', '\\u200B', '\\u200D', '\\u200E', '\\uFEFF', '\\x00', '\\x01', '\\x07', '\\u2019', '\\u201C', '_', '1', '.'];
  let seed = workerData.seed;
  const rnd = (n) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
  const str = (n) => { let s = ''; for (let i = 0; i < n; i++) s += ALPHA[rnd(ALPHA.length)]; return s; };
  const t0 = Date.now(); let n = 0, worst = 0;
  while (Date.now() - t0 < workerData.ms) {
    const parts = [];
    for (let k = rnd(6) + 1; k > 0; k--) parts.push(str(rnd(40) + 1), ['\\n', '|', '\\n'][rnd(3)]);
    const b = new T.Builder(); const segs = [];
    for (const p of parts) { if (p === '\\n') b.eol(); else if (p === '|') b.bound(); else b.add(p, segs.push(p) - 1); }
    const e = b.done();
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
      const w = new Worker(WORKER, { eval: true, workerData: { mod: MOD, seed, ms: 3000 } });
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
