// W1-A budgets on a synthetic 600-page document (two vector pages to one scan page),
// so the budgets are checked on every machine, corpus or not. See test/perf/.
// Idle memory budget: 500 MB plus twice the file size, because the tab holds the
// bytes twice: the app's copy for saving (pdf-lib rebuilds the file from it) and
// pdf.js's own copy in its worker thread (see fileHoldMB in test/perf/bigdoc.mjs).
// Edit budget: big document <= max(1.5x, +2 ms) of the same pages as a 5-page one.
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
import { runBudgets, scrollWorst } from '../perf/run_budgets.mjs';
export default async ({ launch }) => {
  // the runner judges landings and long tasks over every required pass, not only the first
  const j = (ms, scan, longMs = 0) => ({ ms, scan, longMs });
  const w = scrollWorst([{ jumps: [j(100, false), j(150, true)] }, { jumps: [j(90, false, 120)] }, { jumps: [j(80, false), j(900, true)] }, { jumps: [j(410, false)] }]);
  if (!(w.vector === 410 && w.scan === 900 && w.longMs === 120)) throw new Error('scrollWorst does not cover every pass: ' + JSON.stringify(w));
  const file = await makeBig(TMP + 'big600.pdf', 600);
  const root = new URL('../..', import.meta.url).pathname;
  const { misses } = await runBudgets(launch, file, { small: root + 'test/fixtures/invoice.pdf', label: 'synthetic600' });
  if (misses.length) throw new Error('budget missed:\n' + misses.join('\n'));
};
