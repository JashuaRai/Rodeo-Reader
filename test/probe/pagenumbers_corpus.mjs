// probe: Remove Page Numbers on a big document, as the dialog runs it.
// Prints numbers and structure only (slot, format, sure/maybe, counts,
// refusal reasons, timings), never the text: prefixes of labeled and
// Bates-style numbers are reduced to their length.
// node test/probe/pagenumbers_corpus.mjs <pdf>
import { launch } from '../driver.mjs';
const file = process.argv[2];
const t = await launch(file, { timeout: 300000 });
await t.idle(1000);
const r = await t.win.evaluate(async () => {
  const doc = window.__ls.doc;
  const job = await window.__ls.features.pagenumbers.scan();
  const fam = (s) => s.replace(/^id (.*) (\d+)$/, (_, p, n) => `id(prefix ${p.length} chars, ${n} digits)`).replace(/^label (.*)$/, (_, p) => `label(${p.length} chars)`);
  const row = (s) => {
    const why = {};
    for (const c of s.items) if (!c.exact) why[c.why] = (why[c.why] || 0) + 1;
    return { sure: s.sure, slot: s.items[0].row + s.items[0].col, fam: fam(s.items[0].fam), src: [...new Set(s.items.map((c) => c.src))].join('+'), n: s.items.length, removable: s.items.filter((c) => c.exact && c.plan && !(s.sure && c.off)).length, offByDefault: s.items.filter((c) => c.off).length, refused: why };
  };
  const sure = job.series.filter((s) => s.sure);
  return {
    pages: doc.pages.length, searchMs: Math.round(job.searchMs), allMs: Math.round(job.allMs), candidates: job.cands.length,
    sure: sure.length, sureNumbers: sure.reduce((n, s) => n + s.items.length, 0), sureRemovable: sure.reduce((n, s) => n + s.items.filter((c) => c.exact && c.plan && !c.off).length, 0),
    maybe: job.series.length - sure.length, maybeNumbers: job.series.filter((s) => !s.sure).reduce((n, s) => n + s.items.length, 0),
    series: job.series.map(row),
  };
});
const { series, ...head } = r;
console.log(JSON.stringify({ file: file.split('/').pop(), ...head }));
for (const s of series) console.log('  ' + JSON.stringify(s));
await t.close();
