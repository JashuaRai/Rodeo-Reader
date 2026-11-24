// Search on a 600-page document: nearby results fast, full index time,
// typing stays smooth while it builds, index memory, a results list with
// 10,000+ matches that renders only what's visible, a jump to a match on a
// page nothing has rendered yet, typing one more letter with 50,000 matches,
// and painting a page with 2,400 matches.
import { TMP } from '../tmp.mjs';
import { makeBig } from '../gen/make_search_big.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const BUDGET = { nearbyMs: 300, fullMs: 10000 * 600 / 961, lagMs: 100, bytes: 100 * 2 ** 20, listMs: 50, stepMs: 50, refineMs: 50, paintMs: 4, firstPaintMs: 50, densePageMs: 30 };

export default async ({ launch }) => {
  const file = await makeBig(TMP + 'search_big_600_v2.pdf');
  const t = await launch(file, { timeout: 120000 });
  const state = () => t.eval(() => window.__ls.search.state());
  // retained heap, precise, after a full GC
  const cdp = await t.win.context().newCDPSession(t.win);
  // V8 heap + ArrayBuffer backing stores + embedder (DOM, canvas) memory
  const parts = async () => {
    for (let i = 0; i < 2; i++) await cdp.send('HeapProfiler.collectGarbage');
    const h = await cdp.send('Runtime.getHeapUsage');
    return { used: h.usedSize, backing: h.backingStorageSize || 0, embedder: h.embedderHeapUsedSize || 0 };
  };
  const heap = async () => Object.values(await parts()).reduce((a, b) => a + b, 0);
  const mb = (x) => +(x / 2 ** 20).toFixed(1);
  const procMB = () => t.app.evaluate(({ app }) => app.getAppMetrics().filter((m) => m.type === 'Tab' || m.type === 'Renderer').map((m) => Math.round(m.memory.workingSetSize / 1024)));
  // the baseline has the app's own cost of showing every page (rendering, pdf.js caches):
  // scroll through them all first, then measure what Find adds
  for (let p = 0; p < 600; p += 15) {
    await t.eval((p) => window.__ls.features.scrollToPage(window.__ls.doc.pages[p], false), p);
    await t.win.waitForTimeout(60);
  }
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[0], false));
  await t.idle(500);
  const p0 = await parts();
  const heap0 = Object.values(p0).reduce((a, b) => a + b, 0);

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

  // shown while the page list is hidden: the list is drawn to its foot at once, not at the next scroll
  const hid = await t.eval(async () => {
    const l = window.__ls, wait = () => new Promise((r) => setTimeout(r, 250)), was = window.__lsSidebar.shown();
    l.features.showSidebarTab('thumbs');
    l.run('sidebar.hide');
    await wait();
    l.search.showList();
    await wait();
    const pane = document.querySelector('.side-pane[data-side=search]'), foot = Math.max(...[...pane.querySelectorAll('.sr-space > div')].map((e) => e.getBoundingClientRect().bottom)), bottom = pane.getBoundingClientRect().bottom;
    l.features.showSidebarTab('thumbs');
    if (was) l.run('sidebar.toggle');
    await wait();
    l.search.showList();
    return { foot, bottom, h: pane.clientHeight };
  });
  assert(hid.h > 300 && hid.foot >= hid.bottom, 'the list shown from a hidden sidebar fills its pane: ' + JSON.stringify(hid));

  // a match on a page far from anything rendered so far: the step goes there and paints it
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[0], false));
  await t.idle(300);
  await t.win.fill('#find-q', 'needle');
  await t.win.waitForFunction(() => window.__ls.search.state().query === 'needle' && window.__ls.search.state().total === 3);
  await t.idle(200);
  const far = await t.eval(() => window.__ls.views.get(window.__ls.doc.pages[599])?.renderedScale || 0);
  // step back (wrapping past page 1) until the match on page 600: a jump from a page hundreds away
  let from = -1;
  for (let i = 0; i < 3 && (await state()).cur?.page !== 599; i++) {
    from = (await state()).cur?.page ?? -1;
    await t.eval(() => window.__ls.search.step(-1));
    await t.idle(100);
  }
  await t.idle(800);
  const jump = await t.eval(() => {
    const ls = window.__ls, p = ls.doc.pages[599], v = ls.views.get(p), q = ls.search.quads(599)[0][0];
    const k = v.overlay.width / p.width, c = document.createElement('canvas');
    c.width = c.height = 1;
    c.getContext('2d').drawImage(v.overlay, -Math.round(((q[0] + q[4]) / 2) * k), -Math.round(((q[1] + q[5]) / 2) * k));
    return { current: ls.doc.pages.indexOf(ls.current), cur: ls.search.state().cur?.page, px: [...c.getContext('2d').getImageData(0, 0, 1, 1).data] };
  });
  console.log('far jump', JSON.stringify({ from, renderedBefore: far, ...jump }));
  assert(from >= 0 && from < 400 && !far, 'not a far jump: from page ' + (from + 1));
  assert(jump.current === 599 && jump.cur === 599, 'did not jump to page 600');
  assert(jump.px[3] > 60 && jump.px[0] > 200, 'current match on page 600 not painted: ' + jump.px);

  // 50,000 matches: one more letter re-searches and re-renders in under 50 ms of main thread
  await t.win.fill('#find-q', 'q');
  await t.win.waitForFunction(() => window.__ls.search.state().query === 'q' && window.__ls.search.state().last.done, null, { timeout: 20000 });
  await t.idle(300);
  const refine = async () => {
    await t.eval(() => { const i = document.getElementById('find-q'); i.value = 'qa'; i.dispatchEvent(new Event('input')); });
    await t.win.waitForFunction(() => window.__ls.search.state().query === 'qa' && window.__ls.search.state().last.done, null, { timeout: 20000 });
    await t.idle(100);
    const s = await state();
    await t.eval(() => { const i = document.getElementById('find-q'); i.value = 'q'; i.dispatchEvent(new Event('input')); });
    await t.win.waitForFunction(() => window.__ls.search.state().query === 'q' && window.__ls.search.state().last.done, null, { timeout: 20000 });
    await t.idle(100);
    return s;
  };
  let rs = await refine();
  console.log('typing qa:', rs.total, 'matches', rs.last.ms.toFixed(1), 'ms, list rows', rs.listRows);
  if (rs.last.ms > BUDGET.refineMs) (rs = await refine()), console.log('again:', rs.last.ms.toFixed(1), 'ms');
  assert(rs.total >= 50000, 'want 50,000+ matches, got ' + rs.total);
  assert(rs.last.ms < BUDGET.refineMs, `one more letter took ${rs.last.ms.toFixed(1)} ms (budget ${BUDGET.refineMs})`);

  // a page with 2,400 matches paints in under 4 ms (its path is cached; the first paint builds it)
  await t.win.fill('#find-q', 'x');
  await t.win.waitForFunction(() => window.__ls.search.state().query === 'x' && window.__ls.search.state().last.done, null, { timeout: 20000 });
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[1], false));
  await t.idle(800);
  // the first paint has nothing cached: no path, no placed glyphs (as a page coming into view)
  await t.eval(() => window.__ls.search.drop(1));
  const paints = await t.eval(async () => {
    const ls = window.__ls, p = ls.doc.pages[1], v = ls.views.get(p);
    const first = ls.search.paintMs(1, true);
    await ls.search.geometry(1); // its glyphs placed: the repaint with them
    const placedPaint = ls.search.paintMs(1, true);
    const out = [];
    for (let i = 0; i < 10; i++) out.push(ls.search.paintMs(1));
    // it really paints: a pixel inside a match that isn't the current one
    const q = ls.search.quads(1)[100][0], k = v.overlay.width / p.width, c = document.createElement('canvas');
    c.width = c.height = 1;
    c.getContext('2d').drawImage(v.overlay, -Math.round(((q[0] + q[4]) / 2) * k), -Math.round(((q[1] + q[5]) / 2) * k));
    return { n: ls.search.state().pages.find(([i]) => i === 1)?.[1], first, placedPaint, ms: out.sort((a, b) => a - b), px: [...c.getContext('2d').getImageData(0, 0, 1, 1).data] };
  });
  console.log('paint', paints.n, 'matches: first (builds the path)', paints.first.toFixed(2), 'ms, then median', paints.ms[5].toFixed(3), 'max', paints.ms[9].toFixed(3), 'pixel', paints.px);
  assert(paints.px[3] > 40, 'the dense page is not painted');
  console.log('paint once its glyphs are placed', paints.placedPaint.toFixed(2), 'ms');
  assert(paints.first < BUDGET.firstPaintMs, `first paint of 2,400 matches (nothing cached) took ${paints.first.toFixed(1)} ms (budget ${BUDGET.firstPaintMs})`);
  assert(paints.placedPaint < BUDGET.firstPaintMs, `repaint with placed glyphs took ${paints.placedPaint.toFixed(1)} ms`);
  assert(paints.n === 2400, 'dense page count ' + paints.n);
  assert(paints.ms[5] < BUDGET.paintMs, 'painting 2,400 matches took ' + paints.ms[5]);

  // one dense page: 100 lines of 30 table cells (3,000 segments) indexed in one slice under 30 ms
  const dense = await t.eval(async () => {
    const I = await import('./js/features/search-index.js');
    const n = 3000, str = [], geo = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) {
      const line = Math.floor(i / 30), cell = i % 30;
      str.push('c ' + i);
      geo.set([8, 0, 0, -8, 20 + cell * 26, 30 + line * 10, 14, 0.8, 0.2], i * 9);
    }
    const raw = { n, str, fonts: ['f'], font: new Uint16Array(n), flags: new Uint8Array(n), geo };
    const page = { objects: [], layers: [], ocr: null, source: { type: 'pdf' } };
    const times = [];
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      const e = I.buildEntry(page, raw);
      times.push(performance.now() - t0);
      if (!e.text.includes('c 2999') || !e.extra) throw new Error('dense page not indexed');
    }
    return times;
  });
  console.log('dense page (3,000 segments) indexed in', dense.map((x) => x.toFixed(1)).join(', '), 'ms (first build cold)');
  assert(dense[0] < BUDGET.densePageMs, `a page of 3,000 segments took ${dense[0].toFixed(1)} ms on its first build (budget ${BUDGET.densePageMs})`);

  // caches stay bounded: scroll through every page with 13,000 matches highlighted
  await t.win.fill('#find-q', 'lorem');
  await t.win.waitForFunction(() => window.__ls.search.state().query === 'lorem' && window.__ls.search.state().last.done, null, { timeout: 20000 });
  let most = 0;
  for (let p = 0; p < 600; p += 15) {
    await t.eval((p) => window.__ls.features.scrollToPage(window.__ls.doc.pages[p], false), p);
    await t.win.waitForTimeout(60);
    most = Math.max(most, (await t.eval(() => window.__ls.search.held())).paths);
  }
  await t.idle(500);
  const p1 = await parts();
  // with Find closed the overlay canvases go (any open page keeps one while highlights show)
  await t.eval(() => window.__ls.run('search.close'));
  await t.idle(500);
  const p2 = await parts();
  const heap1 = Object.values(p2).reduce((a, b) => a + b, 0);
  console.log('memory growth MB, Find open:', JSON.stringify(Object.fromEntries(Object.keys(p0).map((k) => [k, mb(p1[k] - p0[k])]))), 'Find closed (index and caches):', JSON.stringify(Object.fromEntries(Object.keys(p0).map((k) => [k, mb(p2[k] - p0[k])]))));
  const held = await t.eval(() => window.__ls.search.held());
  // the PDF-side data Find made (text-op boxes of the edit copy) is kept only for pages in view
  const opPages = await t.eval(async () => {
    const { editPage } = await import('./js/pdfengine.js');
    let n = 0;
    for (const p of window.__ls.doc.pages) if ((await editPage(p))._lsTextOps) n++;
    return n;
  });
  console.log('pages keeping text-op data', opPages, '; renderer process MB', JSON.stringify(await procMB()));
  assert(opPages <= 12, 'text-op data kept for ' + opPages + ' pages');
  console.log('memory: heap + backing stores + embedder growth, index and caches,', ((heap1 - heap0) / 2 ** 20).toFixed(1), 'MB (index estimate', (await t.eval(() => window.__ls.search.bytes()) / 2 ** 20).toFixed(1), 'MB); painted pages cached at most', most, 'now', held.paths);
  assert(heap1 - heap0 < BUDGET.bytes, 'index and caches grew ' + ((heap1 - heap0) / 2 ** 20).toFixed(1) + ' MB');
  assert(most <= 12, 'painted-page cache not bounded: ' + most);

  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p172 ok');
};
