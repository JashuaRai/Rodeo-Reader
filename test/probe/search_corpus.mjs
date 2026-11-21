// probe: search index on the corpus. node test/probe/search_corpus.mjs <file.pdf> [word]
// Prints numbers only (time to full index, memory, match counts), never text.
import { launch } from '../driver.mjs';
const file = process.argv[2], word = process.argv[3] || 'the';
const t = await launch(file, { timeout: 300000 });
await t.idle(1500);
// retained heap: precise, after a full GC (CDP)
const cdp = await t.win.context().newCDPSession(t.win);
const parts = async () => { await cdp.send('HeapProfiler.collectGarbage'); await cdp.send('HeapProfiler.collectGarbage'); const h = await cdp.send('Runtime.getHeapUsage'); return [h.usedSize, h.backingStorageSize || 0, h.embedderHeapUsedSize || 0]; };
const heap = async () => (await parts()).reduce((a, b) => a + b, 0); // V8 + backing stores + embedder
const mbs = (a, b) => a.map((x, i) => +((b[i] - x) / 2 ** 20).toFixed(1));
const P0 = await parts();
const before = await heap();
await t.eval(async (word) => {
  const ls = window.__ls;
  ls.run('search.find');
  await new Promise((r) => setTimeout(r, 0));
  const t0 = performance.now();
  let lag = 0, last = t0, stop = false;
  const tick = () => { const n = performance.now(); lag = Math.max(lag, n - last); last = n; if (!stop) setTimeout(tick, 4); };
  tick();
  await new Promise((r) => { const c = () => (ls.search.state().done ? r() : setTimeout(c, 10)); c(); });
  stop = true;
  const full = performance.now() - t0;
  ls.search.setOptions({ wholeWord: true, matchCase: false });
  const input = document.getElementById('find-q');
  input.value = word;
  input.dispatchEvent(new Event('input'));
  await new Promise((r) => setTimeout(r, 1500));
  const s = ls.search.state();
  window.__mid = { entryMs: s.entryMs, full, lag, s };
  return null;
}, word);
const P1 = await parts();
const r = await t.eval(async () => {
  const ls = window.__ls, { entryMs, full, lag, s } = window.__mid;
  // highlights for this word on 30 sample pages with matches: exact (placed glyphs) or the whole item
  const withMatches = ls.search.state().pages.map(([p]) => p);
  let exact = 0, whole = 0;
  for (let k = 0; k < Math.min(30, withMatches.length); k++) {
    const pi = withMatches[Math.floor((k * withMatches.length) / Math.min(30, withMatches.length))];
    for (const g of await ls.search.geometry(pi)) g.exact ? exact++ : whole++;
    ls.search.drop(pi); // as scrolling it out of view would
  }
  const items = exact + whole;
  return { exactShare: items ? +(exact / items).toFixed(3) : null, sampleMatches: items, wholeItem: whole, entryMs, pages: ls.doc.pages.length, full, buildMs: s.buildMs, lag, bytes: ls.search.bytes(), total: s.total, perPage: s.pages };
});
const P2 = await parts();
console.log(JSON.stringify({ heapMB_indexAndSearch: mbs(P0, P1), heapMB_afterGlyphSampling: mbs(P0, P2), parts: ['v8', 'backing', 'embedder'] }));
const after = await heap();
const mem = await t.app.evaluate(({ app }) => app.getAppMetrics().filter((m) => m.type === 'Tab' || m.type === 'Renderer').map((m) => Math.round(m.memory.workingSetSize / 1024)));
console.log(JSON.stringify({ file: file.split('/').pop(), pages: r.pages, fullMs: Math.round(r.full), entryMs: Math.round(r.entryMs), lagMs: Math.round(r.lag), indexMB: +(r.bytes / 2 ** 20).toFixed(1), heapDeltaMB: +((after - before) / 2 ** 20).toFixed(1), rendererMB: mem, word, total: r.total, exactShare: r.exactShare, sampleMatches: r.sampleMatches, wholeItem: r.wholeItem }));
const { writeFileSync } = await import('node:fs');
writeFileSync(new URL('../out/search_counts_' + file.split('/').pop() + '.json', import.meta.url), JSON.stringify(r.perPage));
await t.close();
process.exit();
