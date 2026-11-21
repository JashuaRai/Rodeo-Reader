// probe: search index on the corpus. node test/probe/search_corpus.mjs <file.pdf> [word]
// Prints numbers only (time to full index, memory, match counts), never text.
import { launch } from '../driver.mjs';
const file = process.argv[2], word = process.argv[3] || 'the';
const t = await launch(file, { timeout: 300000 });
await t.idle(1500);
// retained heap: precise, after a full GC (CDP)
const cdp = await t.win.context().newCDPSession(t.win);
const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); return (await cdp.send('Runtime.getHeapUsage')).usedSize; };
const before = await heap();
const r = await t.eval(async (word) => {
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
  // letters placed exactly: PDF text items (with 2+ letters) on 30 sample pages
  const I = await import('./js/features/search-index.js');
  let items = 0, exact = 0;
  for (let k = 0; k < 30; k++) {
    const p = ls.doc.pages[Math.floor((k * ls.doc.pages.length) / 30)], e = ls.search.entry(ls.doc.pages.indexOf(p));
    if (!e?.raw) continue;
    const maps = await I.pageGlyphs(p);
    for (let i = 0; i < e.raw.n; i++) if (e.raw.str[i].trim().length > 1) (items++, I.itemAdvances(e.raw, i, maps, p.pdfPage) && exact++);
  }
  return { exactItems: items ? +(exact / items).toFixed(3) : null, sampleItems: items, entryMs: s.entryMs, pages: ls.doc.pages.length, full, buildMs: s.buildMs, lag, bytes: ls.search.bytes(), total: s.total, perPage: s.pages };
}, word);
const after = await heap();
const mem = await t.app.evaluate(({ app }) => app.getAppMetrics().filter((m) => m.type === 'Tab' || m.type === 'Renderer').map((m) => Math.round(m.memory.workingSetSize / 1024)));
console.log(JSON.stringify({ file: file.split('/').pop(), pages: r.pages, fullMs: Math.round(r.full), entryMs: Math.round(r.entryMs), lagMs: Math.round(r.lag), indexMB: +(r.bytes / 2 ** 20).toFixed(1), heapDeltaMB: +((after - before) / 2 ** 20).toFixed(1), rendererMB: mem, word, total: r.total, exactItems: r.exactItems, sampleItems: r.sampleItems }));
const { writeFileSync } = await import('node:fs');
writeFileSync(new URL('../out/search_counts_' + file.split('/').pop() + '.json', import.meta.url), JSON.stringify(r.perPage));
await t.close();
process.exit();
