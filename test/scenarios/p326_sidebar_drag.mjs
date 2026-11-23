// Dragging in the page sidebar (the page drag shared with Organize, pagedrag.js): one
// thumbnail, a selection, in two columns, Escape cancels, files dropped from Finder between
// two thumbnails go in there; each one Undo step; then a 300-page selection moved on a
// 1,300-page file.
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
import { labeled, dropFiles } from './lib_organize.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch }) => {
  const file = await makeBig(TMP + 'big40.pdf', 40);
  const fa = await labeled(TMP + 'sbA.pdf', 'Sbfile', 2);
  const t = await launch(file);
  await t.idle();
  const ids = () => t.eval(() => window.__ls.doc.pages.map((p) => p.id));
  const sel = () => t.eval(() => window.__ls.selectedPages().map((p) => window.__ls.doc.pages.indexOf(p)));
  // client points: the middle of thumbnail i, just inside its top, just left of it
  const th = (i) => t.eval((i) => {
    const a = window.__ls, e = a.thumbEl(i), c = e.querySelector('canvas');
    c.scrollIntoView({ block: 'nearest' });
    const r = c.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top + 6, left: r.left - 4 };
  }, i);
  const drag = async (from, to, { esc = false } = {}) => {
    const a = await th(from);
    await t.win.mouse.move(a.x, a.y);
    await t.win.mouse.down();
    await t.win.mouse.move(a.x + 4, a.y - 12, { steps: 3 });
    const b = await to();
    await t.win.mouse.move(b.x, b.y, { steps: 6 });
    const marker = await t.eval(() => { const m = document.querySelector('#thumbs .pd-marker'); return !!m && !m.hidden; });
    if (esc) await t.win.keyboard.press('Escape');
    await t.win.mouse.up();
    await t.idle(250);
    return marker;
  };
  const ids0 = await ids();
  // page 5 onto the top of page 2: in front of it
  const m1 = await drag(4, async () => { const b = await th(1); return { x: b.x, y: b.top }; });
  let now = await ids();
  assert(m1 && now.slice(0, 6).join() === [ids0[0], ids0[4], ids0[1], ids0[2], ids0[3], ids0[5]].join(), 'page 5 dragged in front of page 2 (the marker showed): ' + now.slice(0, 6));
  assert((await sel()).join() === '1', 'the moved page is selected: ' + (await sel()));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(200);
  assert((await ids()).join() === ids0.join(), 'one Undo puts it back');
  // a selection (pages 2-4 by click and Shift-click), grabbed by page 3, dropped before page 10
  await t.eval(() => { const a = window.__ls; a.thumbEl(1).dispatchEvent(new MouseEvent('click', { bubbles: true })); a.thumbEl(3).dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })); });
  await t.idle(100);
  assert((await sel()).join() === '1,2,3', 'pages 2-4 selected');
  await drag(2, async () => { const b = await th(9); return { x: b.x, y: b.top }; });
  now = await ids();
  const want = [ids0[0], ...ids0.slice(4, 9), ids0[1], ids0[2], ids0[3], ...ids0.slice(9)];
  assert(now.join() === want.join(), 'the selection moved in front of page 10: ' + now.slice(0, 11));
  assert((await sel()).join() === '6,7,8', 'and stays selected: ' + (await sel()));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(200);
  assert((await ids()).join() === ids0.join(), 'one Undo puts the three back');
  // Escape during a drag: nothing changes
  await drag(6, async () => { const b = await th(0); return { x: b.x, y: b.top }; }, { esc: true });
  assert((await ids()).join() === ids0.join() && !(await t.eval(() => window.__lsSidebar.dnd().dragging)), 'Escape: no move');
  // two columns: page 1 dropped between pages 3 and 4 (left of page 4)
  await t.eval(() => window.__ls.setSideWidth(272));
  await t.idle(300);
  await drag(0, async () => { const b = await th(3); return { x: b.left, y: b.y }; });
  now = await ids();
  assert(now.slice(0, 5).join() === [ids0[1], ids0[2], ids0[0], ids0[3], ids0[4]].join(), 'two columns: page 1 dropped left of page 4: ' + now.slice(0, 5));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(200);
  // files from Finder dropped on the upper part of page 3's thumbnail: in front of it
  await t.eval(() => window.__ls.setSideWidth(132));
  await t.idle(300);
  const at = await th(2);
  await dropFiles(t, [fa], { x: at.x, y: at.top });
  await t.win.waitForFunction(() => window.__ls.doc.pages.length === 42, null, { timeout: 15000 });
  await t.idle(300);
  now = await ids();
  const kinds = await t.eval(() => window.__ls.doc.pages.slice(0, 5).map((p) => p.source.key === window.__ls.doc.pages[0].source.key));
  assert(now[0] === ids0[0] && now[1] === ids0[1] && now[4] === ids0[2] && kinds.join() === 'true,true,false,false,true', 'two dropped pages in front of page 3: ' + kinds);
  assert((await sel()).join() === '2,3', 'the dropped pages are selected: ' + (await sel()));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);
  assert((await ids()).join() === ids0.join(), 'one Undo takes the drop out');
  const e1 = t.errors();
  await t.close();
  assert(!e1.length, 'console errors: ' + e1.join('\n'));

  // 1,300 pages: a 300-page selection (pages 500-799) dragged in front of page 3
  const big = await makeBig(TMP + 'big1300.pdf', 1300);
  const t2 = await launch(big, { timeout: 60000 });
  await t2.idle();
  await t2.eval(() => { const a = window.__ls; a.setPageSelection(a.doc.pages.slice(499, 799)); a.goToPage(520); });
  await t2.idle(400);
  const from = await t2.eval(() => { const a = window.__ls, c = a.thumbEl(519).querySelector('canvas'); c.scrollIntoView({ block: 'center' }); const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await t2.win.mouse.move(from.x, from.y);
  await t2.win.mouse.down();
  await t2.win.mouse.move(from.x + 3, from.y + 12, { steps: 3 });
  // (the thumbnails of page 3 scrolled into view while the button is down)
  const to = await t2.eval(() => { const th = document.getElementById('thumbs'); th.scrollTop = 0; const r = window.__ls.thumbEl(2).querySelector('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 6 }; });
  await t2.win.mouse.move(to.x, to.y, { steps: 4 });
  const t0 = Date.now();
  await t2.win.mouse.up();
  await t2.win.waitForFunction(() => window.__ls.doc.pages.indexOf(window.__ls.selectedPages()[0]) === 2, null, { timeout: 10000, polling: 10 });
  const ms = Date.now() - t0;
  const ok = await t2.eval(() => { const a = window.__ls, s = a.selectedPages(); return s.length === 300 && a.doc.pages.indexOf(s[0]) === 2 && a.doc.pages.indexOf(s[299]) === 301; });
  console.log('1300 pages, 300 dragged in the sidebar: ms', ms);
  assert(ok && ms < 1500, 'the 300 pages moved in front of page 3 at once: ' + ms);
  await t2.eval(() => window.__ls.run('undo'));
  await t2.idle(300);
  assert(await t2.eval(() => window.__ls.doc.pages.indexOf(window.__ls.selectedPages()[0]) === 499), 'one Undo puts them back');
  const e2 = t2.errors();
  await t2.close();
  assert(!e2.length, 'console errors: ' + e2.join('\n'));
};
