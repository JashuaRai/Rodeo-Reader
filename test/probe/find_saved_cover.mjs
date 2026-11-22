// probe: Find over a recognized 60-page scan (post/kept-layer): each recognized page's
// text is its saved form (search-index savedText). Prints the time per page, the time
// for Find to cover all 60 after recognition, and main-thread long tasks meanwhile.
//   env -u ELECTRON_RUN_AS_NODE node test/probe/find_saved_cover.mjs
import { PDFDocument } from 'pdf-lib';
import { readFileSync, writeFileSync } from 'node:fs';
import { launch } from '../driver.mjs';
import { TMP } from '../tmp.mjs';

const src = await PDFDocument.load(readFileSync(new URL('../fixtures/post_rotations.pdf', import.meta.url)));
const d = await PDFDocument.create();
for (let i = 0; i < 60; i++) d.addPage((await d.copyPages(src, [0]))[0]);
const f = TMP + 'find_saved_cover.pdf';
writeFileSync(f, await d.save());
const t = await launch(f, { timeout: 120000 });
const r = await t.eval(async () => {
  const a = window.__ls;
  const t0 = performance.now();
  const j = window.__lsOcr.start(a.doc.pages);
  await j.promise;
  const ocrS = (performance.now() - t0) / 1000;
  let long = 0, longest = 0;
  const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) (long++, (longest = Math.max(longest, e.duration))); });
  po.observe({ entryTypes: ['longtask'] });
  const t1 = performance.now();
  a.run('search.find');
  while (!document.getElementById('find-q')) await new Promise((r) => setTimeout(r, 20));
  const input = document.getElementById('find-q');
  input.value = 'schedule';
  input.dispatchEvent(new Event('input'));
  while (!(a.search.state().done && a.search.state().total >= 60)) {
    if (performance.now() - t1 > 180000) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  const coverS = (performance.now() - t1) / 1000;
  po.disconnect();
  // one page's saved form, timed alone
  const I = await import('./js/features/search-index.js');
  const ms = [];
  for (const p of a.doc.pages.slice(0, 5)) { const s = performance.now(); await I.savedText(a.doc, p); ms.push(performance.now() - s); }
  return { pages: a.doc.pages.length, ocred: j.ocred, ocrS: +ocrS.toFixed(1), coverS: +coverS.toFixed(1), hits: a.search.state().total, longTasks: long, longestMs: Math.round(longest), perPageMs: ms.map((v) => Math.round(v)) };
});
console.log('COVER ' + JSON.stringify(r));
await t.close();
process.exit(0);
