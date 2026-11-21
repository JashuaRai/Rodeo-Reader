// Coming back to a tab with Find open rebuilds Find's results without moving the
// view (a-perf review r7 minor): the view stays where the tab left it.
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch(await makeBig(TMP + 'big600.pdf', 600), { timeout: 120000 });
  await t.eval(() => window.__ls.run('search.find'));
  await t.win.fill('#find-q', 'Synthetic page');
  await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.done && s.total > 0; }, null, { timeout: 60000 });
  // a view with no match in it: the lower half of page 212 (its match is at its top)
  await t.eval(() => { const a = window.__ls; a.features.scrollToPage(a.doc.pages[211], false); document.getElementById('viewport').scrollBy(0, 500); });
  await t.idle(600);
  const before = await t.eval(() => document.getElementById('viewport').scrollTop);
  await t.eval((f) => window.__ls.openPath(f), new URL('../fixtures/rev_mixed.pdf', import.meta.url).pathname);
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc?.pages.length === 6, null, { timeout: 30000 });
  await t.idle(300);
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(1200);
  const after = await t.eval(() => document.getElementById('viewport').scrollTop);
  console.log(JSON.stringify({ before, after }));
  assert(Math.abs(after - before) < 2, `the view moved ${Math.round(after - before)} px on returning to the tab`);
  await t.close();
};
