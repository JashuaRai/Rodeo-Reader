// Search on a 600-page document: nearby results fast, full index time,
// typing stays smooth while it builds, index memory, and a results list with
// 10,000+ matches that renders only what's visible.
import { TMP } from '../tmp.mjs';
import { makeBig } from '../gen/make_search_big.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const BUDGET = { nearbyMs: 300, fullMs: 10000 * 600 / 961, lagMs: 100, bytes: 100 * 2 ** 20, listMs: 50, stepMs: 50 };

export default async ({ launch }) => {
  const file = await makeBig(TMP + 'search_big_600.pdf');
  const t = await launch(file, { timeout: 120000 });
  const state = () => t.eval(() => window.__ls.search.state());

  // one fresh build: from page 301, type 'needle', time to the match there,
  // the event-loop lag while it builds, and the time to the full index
  const run = () => t.eval(async () => {
    const ls = window.__ls;
    ls.search.reset();
    ls.features.scrollToPage(ls.doc.pages[300], false);
    let lag = 0, last = performance.now(), stop = false;
    const tick = () => { const n = performance.now(); lag = Math.max(lag, n - last); last = n; if (!stop) setTimeout(tick, 4); };
    tick();
    const t0 = performance.now();
    ls.run('search.find');
    await new Promise((r) => setTimeout(r)); // commands run through guard (async)
    const input = document.getElementById('find-q');
    input.value = 'needle';
    input.dispatchEvent(new Event('input'));
    const until = (f) => new Promise((r) => { const c = () => (f() ? r(performance.now() - t0) : setTimeout(c, 2)); c(); });
    const nearby = await until(() => ls.search.state().pages.some(([p]) => p === 300));
    await until(() => ls.search.state().cur);
    const curPage = ls.search.state().cur?.page;
    const full = await until(() => ls.search.state().done);
    stop = true;
    return { nearby, curPage, full, lag, buildMs: ls.search.state().buildMs, total: ls.search.state().total };
  });
  let r = await run();
  console.log('build 1', JSON.stringify(r));
  // timings are noisy while other checkouts run tests: a miss gets one retry
  if (r.nearby > BUDGET.nearbyMs || r.full > BUDGET.fullMs || r.lag > BUDGET.lagMs) {
    await t.idle(500);
    r = await run();
    console.log('build 2', JSON.stringify(r));
  }
  assert(r.total === 3, 'needle count ' + r.total);
  assert(r.curPage === 300, 'current match not the one on page 301: ' + r.curPage);
  assert(r.nearby <= BUDGET.nearbyMs, `nearby result in ${r.nearby.toFixed(0)} ms (budget ${BUDGET.nearbyMs})`);
  assert(r.full <= BUDGET.fullMs, `full index in ${r.full.toFixed(0)} ms (budget ${BUDGET.fullMs.toFixed(0)})`);
  assert(r.lag <= BUDGET.lagMs, `main thread blocked ${r.lag.toFixed(0)} ms while indexing (budget ${BUDGET.lagMs})`);
  const bytes = await t.eval(() => window.__ls.search.bytes());
  console.log('index MB', (bytes / 2 ** 20).toFixed(1));
  assert(bytes < BUDGET.bytes, 'index too big: ' + bytes);

  // 10,000+ matches: count, stepping, and the list
  await t.win.fill('#find-q', 'lorem');
  await t.win.waitForFunction(() => window.__ls.search.state().query === 'lorem' && window.__ls.search.state().total > 0, null, { timeout: 10000 });
  await t.idle(300);
  const total = (await state()).total;
  console.log('lorem', total, (await state()).count);
  assert(total >= 10000, 'want 10,000+ matches, got ' + total);
  const stepMs = await t.eval(() => { const t0 = performance.now(); for (let i = 0; i < 20; i++) window.__ls.search.step(1); return (performance.now() - t0) / 20; });
  console.log('step ms', stepMs.toFixed(2));
  assert(stepMs < BUDGET.stepMs, 'stepping slow: ' + stepMs);
  const list = await t.eval(async () => {
    const t0 = performance.now();
    window.__ls.search.showList();
    const shown = performance.now() - t0;
    const pane = document.querySelector('.side-pane[data-side=search]');
    const n0 = pane.querySelectorAll('.sr-space > div').length;
    pane.scrollTop = pane.scrollHeight / 2;
    pane.dispatchEvent(new Event('scroll'));
    const rows = [...pane.querySelectorAll('.sr-row')];
    const mid = rows[5];
    const t1 = performance.now();
    mid.click();
    const clickMs = performance.now() - t1;
    await new Promise((r) => setTimeout(r, 100));
    return { shown, n0, n1: pane.querySelectorAll('.sr-space > div').length, h: pane.scrollHeight, width: document.getElementById('sidebar').offsetWidth, page: +mid.dataset.p, cur: window.__ls.search.state().cur?.page, current: window.__ls.doc.pages.indexOf(window.__ls.current), text: mid.textContent, head: pane.querySelector('.sr-head').textContent, clickMs };
  });
  console.log('list', JSON.stringify({ ...list, text: list.text.length }));
  assert(list.shown < BUDGET.listMs, 'list took ' + list.shown);
  assert(list.n0 < 120 && list.n1 < 120, 'list renders too many rows: ' + list.n0 + '/' + list.n1);
  assert(list.h > total * 20, 'list not full height');
  assert(list.page > 200 && list.page < 400 && list.cur === list.page && list.current === list.page, 'row click did not go to its page');
  assert(/lorem/i.test(list.text) && /matches on/.test(list.head) && list.width >= 260, 'row/heading/width');

  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p172 ok');
};
