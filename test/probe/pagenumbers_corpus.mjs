// probe: Remove Page Numbers detection on a big document. Prints numbers and
// structure only (slot, format, counts, page ranges), never the text: Bates
// prefixes are reduced to their length. node test/probe/pagenumbers_corpus.mjs <pdf>
import { launch } from '../driver.mjs';
const file = process.argv[2];
const t = await launch(file, { timeout: 300000 });
await t.idle(1000);
const r = await t.win.evaluate(async () => {
  const m = await import('./js/features/pagenumbers.js');
  const ctx = window.__ls.features, doc = window.__ls.doc;
  const t0 = performance.now();
  const all = await m.scanCandidates(ctx, doc);
  const scanMs = performance.now() - t0;
  const series = m.findSeries(all);
  const fam = (f) => f.replace(/^bates (.*) (\d+)$/, (_, p, n) => `bates(prefix ${p.length} chars, ${n} digits)`);
  const inSeries = new Set(series.flatMap((s) => s.items));
  const left = {};
  for (const c of all) if (!inSeries.has(c)) left[`${c.row}${c.col} ${fam(c.fam)}`] = (left[`${c.row}${c.col} ${fam(c.fam)}`] || 0) + 1;
  return {
    pages: doc.pages.length, scanMs: Math.round(scanMs), candidates: all.length,
    series: series.map((s) => ({ possible: !!s.possible, slot: s.items[0].row + s.items[0].col, fam: fam(s.items[0].fam), src: s.items[0].src, n: s.items.length, pages: new Set(s.items.map((c) => c.page)).size, first: s.items[0].page + 1, last: s.items.at(-1).page + 1, values: [Math.min(...s.items.map((c) => c.value)), Math.max(...s.items.map((c) => c.value))] })),
    notInSeries: left,
    pagesWithNone: doc.pages.length - new Set(series.flatMap((s) => s.items.map((c) => c.page))).size,
  };
});
const { series, notInSeries, ...head } = r;
console.log(JSON.stringify({ file: file.split("/").pop(), ...head }));
for (const s of series) console.log("  " + JSON.stringify(s));
console.log("  not in a series: " + JSON.stringify(notInSeries));
await t.close();
