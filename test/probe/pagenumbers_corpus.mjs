// probe: Remove Page Numbers detection on a big document. Prints numbers and
// structure only (slot, format, sure/maybe, counts, page ranges), never the
// text: Bates and label prefixes are reduced to their length.
// node test/probe/pagenumbers_corpus.mjs <pdf>
import { launch } from '../driver.mjs';
const file = process.argv[2];
const t = await launch(file, { timeout: 300000 });
await t.idle(1000);
const r = await t.win.evaluate(async () => {
  const f = await import('./js/features/pn-find.js');
  const ctx = window.__ls.features, doc = window.__ls.doc;
  const t0 = performance.now();
  const scan = await f.scanDoc(ctx, doc);
  const scanMs = performance.now() - t0;
  const series = f.findSeries(scan.cands, doc.pages.length);
  const t1 = performance.now();
  // the dialog's checking step (scan fill masks) for what was found
  const { rasterPlan } = await import('./js/features/pn-erase.js');
  for (const c of series.flatMap((s) => s.items)) {
    if (!c.exact || c.plan) continue;
    const p = await rasterPlan(c.pg, c);
    if (p.why) (c.exact = false), (c.why = p.why);
    else c.plan = p;
  }
  const planMs = performance.now() - t1;
  const fam = (s) => s.replace(/^bates (.*) (\d+)$/, (_, p, n) => `bates(prefix ${p.length} chars, ${n} digits)`).replace(/^label (.*)$/, (_, p) => `label(${p.length} chars)`);
  const row = (s) => {
    const a = s.items[0], pages = s.items.map((c) => doc.pages.indexOf(c.pg) + 1);
    const why = {};
    for (const c of s.items) if (!c.exact) why[c.why] = (why[c.why] || 0) + 1;
    return { sure: s.sure, slot: a.row + a.col, fam: fam(a.fam), src: a.src, n: s.items.length, removable: s.items.filter((c) => c.exact && c.plan).length, first: pages[0], last: pages.at(-1), refused: why };
  };
  return {
    pages: doc.pages.length, scanMs: Math.round(scanMs), planMs: Math.round(planMs), candidates: scan.cands.length,
    sure: series.filter((s) => s.sure).length, maybe: series.filter((s) => !s.sure).length,
    sureNumbers: series.filter((s) => s.sure).reduce((n, s) => n + s.items.length, 0),
    pagesWithSure: new Set(series.filter((s) => s.sure).flatMap((s) => s.items.map((c) => c.pg))).size,
    series: series.map(row),
  };
});
const { series, ...head } = r;
console.log(JSON.stringify({ file: file.split('/').pop(), ...head }));
for (const s of series) console.log('  ' + JSON.stringify(s));
await t.close();
