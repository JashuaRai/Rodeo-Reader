// Event contracts of the virtualized views (docs/ARCHITECTURE.md, Events):
// view-visible / view-hidden pair up per page through scrolling, page deletion,
// tab switches and tab close; page-current fires once per real change (clicks,
// deletion, undo, closing the last tab: null); pages-changed only when the page
// list really changes (not on undo of an object edit).
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const big = await makeBig(TMP + 'big40.pdf', 40);
  const small = new URL('../fixtures/invoice.pdf', import.meta.url).pathname;
  const t = await launch(big);
  await t.eval(() => {
    const ls = window.__ls;
    window.__ev = [];
    for (const e of ['view-visible', 'view-hidden']) ls.features.on(e, (page, view) => window.__ev.push({ e, page: page.id, ok: view.page === page, vis: view.visible }));
    ls.features.on('page-current', (page) => window.__ev.push({ e: 'page-current', page: page ? page.id : null, idx: page ? ls.doc?.pages.indexOf(page) : null }));
    ls.features.on('pages-changed', () => window.__ev.push({ e: 'pages-changed', n: ls.doc.pages.length }));
    ls.features.on('zoom', (z) => window.__ev.push({ e: 'zoom', z }));
  });
  const take = () => t.eval(() => window.__ev.splice(0));
  // contract over a whole log: per page alternate visible/hidden, starting with visible
  const state = new Map();
  const checkViews = (evs, where) => {
    for (const x of evs) {
      if (x.e !== 'view-visible' && x.e !== 'view-hidden') continue;
      assert(x.ok, `${where}: view event with a view of another page`);
      const on = x.e === 'view-visible';
      assert((state.get(x.page) || false) !== on, `${where}: ${x.e} for page ${x.page} twice in a row`);
      assert(x.vis === on, `${where}: ${x.e} with view.visible=${x.vis}`);
      state.set(x.page, on);
    }
  };
  const visibleNow = () => [...state].filter(([, v]) => v).map(([k]) => k);

  // the views visible at the start: no view-hidden for pages that were never shown
  await t.idle();
  const pageIds = await t.eval(() => window.__ls.doc.pages.map((p) => p.id));
  for (const id of await t.eval(() => [...window.__ls.views.values()].filter((v) => v.visible).map((v) => v.page.id))) state.set(id, true);
  // 1. scrolling far away and back
  await t.eval(() => window.__ls.goToPage(30));
  await t.idle(400);
  await t.eval(() => window.__ls.goToPage(1));
  await t.idle(400);
  let ev = await take();
  checkViews(ev, 'scroll');
  assert(ev.filter((x) => x.e === 'view-hidden').length >= 2 && ev.some((x) => x.e === 'view-visible' && x.page === pageIds[29]), 'scroll: expected pages to leave and page 30 to show');
  const pc = ev.filter((x) => x.e === 'page-current').map((x) => x.idx);
  assert(pc.join() === '29,0', 'scroll: page-current should be 30 then 1, got ' + pc.map((i) => i + 1));

  // 2. clicking another visible page makes it current, once
  await t.eval(() => { window.__ls.setTool('move'); window.__ls.setZoom(0.4); }); // pages 1-3 on screen
  await t.idle(400);
  await take().then((e) => checkViews(e, 'zoom'));
  await t.click(1, 100, 100);
  ev = await take();
  checkViews(ev, 'click');
  let cur = ev.filter((x) => x.e === 'page-current');
  assert(cur.length === 1 && cur[0].idx === 1, 'click on page 2: ' + JSON.stringify(cur));
  await t.click(1, 120, 120);
  ev = await take();
  checkViews(ev, 'click 2');
  assert(!ev.some((x) => x.e === 'page-current'), 'a second click on the current page notified again');

  // 3. deleting the current, visible page: its view is hidden, the next page becomes current, pages-changed
  const page2 = pageIds[1];
  await t.eval(() => window.__ls.run('deletePage'));
  await t.idle();
  ev = await take();
  checkViews(ev, 'delete');
  assert(ev.some((x) => x.e === 'view-hidden' && x.page === page2), 'delete: no view-hidden for the deleted page');
  assert(state.get(page2) === false, 'delete: deleted page still visible');
  cur = ev.filter((x) => x.e === 'page-current');
  assert(cur.length === 1 && cur[0].idx === 1 && cur[0].page === pageIds[2], 'delete: page-current should be the old page 3: ' + JSON.stringify(cur));
  assert(ev.filter((x) => x.e === 'pages-changed').length === 1, 'delete: pages-changed ' + ev.filter((x) => x.e === 'pages-changed').length + ' times');
  const hidAt = ev.findIndex((x) => x.e === 'view-hidden' && x.page === page2), chAt = ev.findIndex((x) => x.e === 'pages-changed');
  assert(hidAt < chAt, 'delete: pages-changed came before the view-hidden of the deleted page');

  // 4. undo of the delete brings the page back (pages-changed, its view shows again);
  //    undo/redo of an object edit changes no pages (no pages-changed)
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(400);
  ev = await take();
  checkViews(ev, 'undo delete');
  assert(ev.filter((x) => x.e === 'pages-changed').length === 1, 'undo delete: pages-changed count');
  await t.eval(() => {
    const ls = window.__ls, c = document.createElement('canvas');
    c.width = c.height = 20;
    ls.features.addImageObject(c, 30, 30, { page: ls.current, x: 50, y: 50 });
  });
  await t.idle();
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  await t.eval(() => window.__ls.run('redo'));
  await t.idle();
  ev = await take();
  checkViews(ev, 'object undo');
  assert(!ev.some((x) => x.e === 'pages-changed'), 'object edit undo/redo fired pages-changed');

  // 5. insert a blank page after the current one, go to it, undo: the current page is gone,
  //    page-current names the page that replaces it (once)
  await t.eval(() => window.__ls.run('blankPage'));
  await t.idle(500);
  const blank = await t.eval(() => window.__ls.current.id);
  assert(!pageIds.includes(blank), 'blank page is not current');
  checkViews(await take(), 'blank');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(400);
  ev = await take();
  checkViews(ev, 'undo insert');
  cur = ev.filter((x) => x.e === 'page-current');
  assert(cur.length === 1 && cur[0].page !== blank && pageIds.includes(cur[0].page), 'undo insert: page-current ' + JSON.stringify(cur));
  assert(state.get(blank) !== true, 'undo insert: the blank page view is still visible');

  // 6. a second tab: every visible view of the first file is hidden; back again: shown again
  const before = visibleNow();
  await t.eval((p) => window.__ls.openPath(p), small);
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.views.get(window.__ls.current)?.paintedAt);
  await t.idle();
  ev = await take();
  checkViews(ev, 'tab switch');
  for (const id of before) assert(state.get(id) === false, 'tab switch: page of the first file still visible: ' + id);
  cur = ev.filter((x) => x.e === 'page-current');
  assert(cur.length === 1 && cur[0].idx === 0, 'tab switch: page-current ' + JSON.stringify(cur));
  const smallVisible = visibleNow();
  assert(smallVisible.length >= 1, 'tab switch: the new file showed no view');
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(400);
  ev = await take();
  checkViews(ev, 'tab back');
  for (const id of smallVisible) assert(state.get(id) === false, 'tab back: page of the small file still visible');
  assert(visibleNow().length >= 1, 'tab back: no view of the big file showed again');

  // 6b. zoom fires on a tab switch only when the shown zoom changes
  await t.eval(() => window.__ls.setZoom(0.5));
  await t.eval(() => window.__ls.showTab(1));
  await t.idle(200);
  await t.eval(() => window.__ls.setZoom(0.5));
  await t.idle(100);
  await take().then((e) => checkViews(e, 'zoom setup'));
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(300);
  ev = await take();
  checkViews(ev, 'same-zoom switch');
  assert(!ev.some((x) => x.e === 'zoom'), 'zoom fired switching between tabs at the same zoom: ' + JSON.stringify(ev.filter((x) => x.e === 'zoom')));
  await t.eval(() => window.__ls.showTab(1));
  await t.idle(200);
  await t.eval(() => window.__ls.setZoom(0.75));
  await t.idle(200);
  checkViews(await take(), 'zoom 0.75');
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(300);
  ev = await take();
  checkViews(ev, 'zoom switch');
  const zs = ev.filter((x) => x.e === 'zoom').map((x) => x.z);
  assert(zs.length === 1 && zs[0] === 0.5, 'switching to a tab at another zoom: ' + JSON.stringify(zs));

  // 7. closing tabs: hidden before close; the last close clears the current page (null)
  await t.eval(() => window.__ls.showTab(1));
  await t.idle(300);
  checkViews(await take(), 'tab again');
  for (let i = 0; i < 2; i++) {
    // mark it saved first: a dirty tab would ask (a native dialog)
    await t.eval(() => { const ls = window.__ls; ls.savedTop = ls.history.stateId; ls.savedSnap = null; ls.features.runCommand('closeTab'); });
    await t.idle(300);
  }
  ev = await take();
  checkViews(ev, 'close');
  assert(visibleNow().length === 0, 'close: views still visible after closing every tab: ' + visibleNow());
  cur = ev.filter((x) => x.e === 'page-current');
  assert(cur.at(-1)?.page === null, 'close: last page-current is not null: ' + JSON.stringify(cur));
  assert(await t.eval(() => window.__ls.current === null && window.__ls.views.size === 0), 'close: app.current / views not cleared');
  const errs = t.errors().filter((e) => !/Warning: /.test(e));
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p112 ok');
};
