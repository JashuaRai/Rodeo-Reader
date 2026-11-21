// probe: recall of search on the corpus. node test/probe/search_recall.mjs <file.pdf> <sample.json>
// The sample (search_recall.py) is three-word sequences from pdfium's reading
// order; each is searched as a phrase on its page. Prints numbers only: the
// share found, and where the misses are (page numbers, layout type).
import { readFileSync } from 'node:fs';
import { launch } from '../driver.mjs';
const [file, samplePath] = process.argv.slice(2);
const sample = JSON.parse(readFileSync(samplePath, 'utf8'));
const t = await launch(file, { timeout: 300000 });
await t.eval(() => window.__ls.run('search.find'));
await t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 300000 });
const r = await t.eval(async (sample) => {
  const ls = window.__ls, I = await import('./js/features/search-index.js');
  let found = 0;
  const misses = {};
  for (const [p, q] of sample) {
    if (ls.search.countPages(q).some(([i]) => i === p)) {
      found++;
      continue;
    }
    // what kind of page: from its layout, not its text
    const e = ls.search.entry(p);
    let kind = 'no PDF text';
    if (e?.raw?.n) {
      const o = I.readingOrders(e.raw);
      const rotated = o.rows.length > 1 || (e.raw.n && Math.abs(e.raw.geo[1]) > Math.abs(e.raw.geo[0]));
      kind = (o.ncols ? 'columns or table' : 'single column') + (rotated ? ', rotated or mixed direction' : '');
    }
    (misses[kind] ||= []).push(p + 1);
  }
  return { found, total: sample.length, misses };
}, sample);
console.log(JSON.stringify({ file: file.split('/').pop(), found: r.found, total: r.total, share: +(r.found / r.total).toFixed(3), missedPagesByLayout: r.misses }));
await t.close();
process.exit();
