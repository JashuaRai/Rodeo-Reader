// Organize Pages on a 1,200-page synthetic file (two vector pages to one 200 dpi scan):
// time to the first thumbnails, only rows near the viewport in the DOM, pixels released as
// they scroll away, memory after scrolling the whole grid (budgets, p11x style), the page
// views leaving the render window while it covers them and coming back after.
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
import { gcMemory } from '../perf/bigdoc.mjs';
import { assert, install, open } from './lib_organize.mjs';

const BUDGET = { firstMs: 1500, screenMs: 6000, cells: 260, growMB: 150, closeMs: 1500 };
export default async ({ launch }) => {
  const file = await makeBig(TMP + 'big1200.pdf', 1200);
  const t = await launch(file, { timeout: 60000 });
  await t.idle(1500);
  await install(t);
  await t.eval(() => {
    const a = window.__ls;
    window.__ev = [];
    a.features.on('view-hidden', (p) => window.__ev.push(['h', a.doc.pages.indexOf(p)]));
    a.features.on('view-visible', (p) => window.__ev.push(['v', a.doc.pages.indexOf(p)]));
  });
  const shownBefore = await t.eval(() => [...window.__ls.views.values()].filter((v) => v.visible).map((v) => window.__ls.doc.pages.indexOf(v.page)));
  const m0 = await gcMemory(t);

  // open: first thumbnail, then every thumbnail on screen
  const o = await t.eval(async () => {
    const a = window.__ls, org = window.__lsOrganize, t0 = performance.now();
    a.run('organize.toggle');
    let first = 0;
    while (performance.now() - t0 < 20000) {
      if (!first && org.painted().length) first = performance.now() - t0;
      if (org.isOpen() && org.quiet()) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    return { first, screen: performance.now() - t0, cells: org.cells(), painted: org.painted().length, shown: [...a.views.values()].filter((v) => v.visible).length };
  });
  console.log('open', JSON.stringify(o));
  assert(o.first > 0 && o.first <= BUDGET.firstMs, `first thumbnail ${Math.round(o.first)} ms (budget ${BUDGET.firstMs})`);
  assert(o.screen <= BUDGET.screenMs, `thumbnails in the first screens ${Math.round(o.screen)} ms (budget ${BUDGET.screenMs})`);
  assert(o.shown === 0, 'page views still shown under the grid: ' + o.shown);
  const ev1 = await t.eval(() => window.__ev.splice(0));
  const hid = ev1.filter((e) => e[0] === 'h').map((e) => e[1]).sort((x, y) => x - y);
  assert(hid.join() === [...shownBefore].sort((x, y) => x - y).join() && !ev1.some((e) => e[0] === 'v'), 'view-hidden for each shown view at open: ' + JSON.stringify(ev1) + ' shown before ' + shownBefore);
  const m1 = await gcMemory(t);

  // scroll the whole grid, a screen every 120 ms, then back up; cells and pixels stay bounded
  const sc = await t.eval(async () => {
    const org = window.__lsOrganize, s = org.scroller();
    let maxCells = 0, maxHeld = 0;
    for (const dir of [1, -1]) {
      for (let k = 0; k < 400; k++) {
        const before = s.scrollTop;
        s.scrollTop += dir * s.clientHeight;
        await new Promise((r) => setTimeout(r, 120));
        maxCells = Math.max(maxCells, org.cells());
        maxHeld = Math.max(maxHeld, org.held());
        if (s.scrollTop === before) break;
      }
    }
    // the bottom of the grid shows page 1200
    s.scrollTop = s.scrollHeight;
    await window.__orgQuiet(30000);
    const last = org.painted().includes(1199);
    s.scrollTop = 0;
    await window.__orgQuiet(30000);
    return { maxCells, maxHeld, last, painted0: org.painted().includes(0) };
  });
  console.log('scroll', JSON.stringify(sc));
  assert(sc.maxCells <= BUDGET.cells && sc.maxHeld <= BUDGET.cells, `cells in the DOM ${sc.maxCells}, holding pixels ${sc.maxHeld} (budget ${BUDGET.cells})`);
  assert(sc.last && sc.painted0, 'the last and first pages painted after scrolling: ' + JSON.stringify(sc));
  const m2 = await gcMemory(t);
  const grow = m2.tab - m1.tab;
  console.log(`memory MB: before ${m0.tab}, open ${m1.tab}, after scrolling ${m2.tab} (footprint ${m0.tabFootprint} / ${m1.tabFootprint} / ${m2.tabFootprint})`);
  assert(grow <= BUDGET.growMB, `memory grew ${grow} MB scrolling the grid (budget ${BUDGET.growMB})`);

  // 12 across, then 4 across: still bounded, the top row kept
  const sizes = await t.eval(async () => {
    const org = window.__lsOrganize, s = org.scroller();
    s.scrollTop = 20000;
    await window.__orgQuiet();
    const out = [];
    for (const n of [12, 4]) {
      org.setAcross(n);
      await window.__orgQuiet();
      out.push({ n, cols: org.geo().cols, cells: org.cells(), held: org.held() });
    }
    org.setAcross(6);
    return out;
  });
  assert(sizes.every((x) => x.cols === x.n && x.cells <= BUDGET.cells), 'sizes: ' + JSON.stringify(sizes));

  // close: back at the page that was current; its views come back (view-visible)
  const c = await t.eval(async () => {
    const a = window.__ls, t0 = performance.now(), cur = a.current;
    a.run('organize.toggle');
    while (performance.now() - t0 < 10000 && !a.views.get(a.current)?.visible) await new Promise((r) => setTimeout(r, 10));
    return { ms: performance.now() - t0, same: a.current === cur, open: window.__lsOrganize.isOpen(), cells: window.__lsOrganize.cells(), ev: window.__ev.splice(0) };
  });
  assert(!c.open && c.same && c.cells === 0 && c.ms <= BUDGET.closeMs, 'close: ' + JSON.stringify({ ...c, ev: c.ev.length }));
  assert(c.ev.some((e) => e[0] === 'v') && !c.ev.some((e) => e[0] === 'h'), 'view-visible after close: ' + JSON.stringify(c.ev));
  console.log(`p270: first thumbnail ${Math.round(o.first)} ms, first screens ${Math.round(o.screen)} ms, max cells ${sc.maxCells}, memory +${grow} MB after scrolling 1,200 pages, close ${Math.round(c.ms)} ms`);
  const errs = t.errors();
  assert(!errs.length, 'errors: ' + errs.join('\n'));
};
