// W1-A budgets for synthetic PDF fixtures in LP_CORPUS_DIR.
// LP_CORPUS=name1,name2 limits the run. Without the corpus this scenario has nothing to do.
// Idle memory budget: 500 MB plus twice the file size, because the tab holds the
// bytes twice: the app's copy for saving (pdf-lib rebuilds the file from it) and
// pdf.js's own copy in its worker thread (see fileHoldMB in test/perf/bigdoc.mjs).
// Edit budget: big document <= max(1.5x, +2 ms) of the same pages as a 5-page one.
import { existsSync, readdirSync } from 'node:fs';
import { runBudgets } from '../perf/run_budgets.mjs';
export default async ({ launch }) => {
  const dir = (process.env.LP_CORPUS_DIR || '') ? process.env.LP_CORPUS_DIR.replace(/\/+$/, '') + '/' : '';
  if (!existsSync(dir)) return console.log('no corpus: skipped');
  const only = process.env.LP_CORPUS?.split(',');
  const files = readdirSync(dir).filter((f) => f.endsWith('.pdf') && (!only || only.some((o) => f.includes(o)))).sort();
  const root = new URL('../..', import.meta.url).pathname;
  const misses = [];
  for (const f of files) misses.push(...(await runBudgets(launch, dir + f, { small: root + 'test/fixtures/invoice.pdf', label: f.replace(/_.*$/, '') + ' ' + f.match(/(\d+)p/)?.[1] + 'p' })).misses);
  if (misses.length) throw new Error('budget missed:\n' + misses.join('\n'));
};
