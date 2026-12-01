// Organize Pages selection, with real clicks and keys: click, Cmd-click, Shift-click, Cmd+A
// (key and the menu's Select All), a click on empty space, arrows, Shift+arrows, the count,
// the sidebar's selection following; opening and closing (menu item, ⇧⌘O, the title-bar
// button, Escape, double-click, closing back at the first selected page).
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
import { assert, install, open, sel, clickCell } from './lib_organize.mjs';

export default async ({ launch }) => {
  const file = await makeBig(TMP + 'big40.pdf', 40);
  const t = await launch(file);
  await t.idle();
  await install(t);
  const isOpen = () => t.eval(() => window.__o.isOpen());
  const count = () => t.eval(() => document.querySelector('.org-count').textContent);
  const sidebar = () => t.eval(() => window.__ls.pageSelection().map((p) => window.__ls.doc.pages.indexOf(p)));

  // the View menu item (with its shortcut) opens it
  const item = await t.app.evaluate(({ Menu, BrowserWindow }) => {
    const view = Menu.getApplicationMenu().items.find((i) => i.label === 'View');
    const it = view.submenu.items.find((i) => i.label === 'Organize Pages');
    it.click(undefined, BrowserWindow.getAllWindows()[0]);
    return { accel: it.accelerator };
  });
  assert(/Shift\+O/i.test(item.accel || ''), 'menu accelerator: ' + item.accel);
  await t.win.waitForFunction(() => window.__lsOrganize.isOpen());
  await t.eval(() => window.__orgQuiet());
  assert((await count()) === '40 pages', 'count with nothing selected: ' + (await count()));

  await clickCell(t, 2);
  assert((await sel(t)).join() === '2', 'click: ' + (await sel(t)));
  await clickCell(t, 6, ['Shift']);
  assert((await sel(t)).join() === '2,3,4,5,6', 'shift-click range: ' + (await sel(t)));
  await clickCell(t, 4, ['Meta']);
  assert((await sel(t)).join() === '2,3,5,6', 'cmd-click toggles off: ' + (await sel(t)));
  await clickCell(t, 10, ['Meta']);
  assert((await sel(t)).join() === '2,3,5,6,10', 'cmd-click toggles on: ' + (await sel(t)));
  assert((await count()) === '5 of 40 selected', 'count: ' + (await count()));
  assert((await sidebar()).join() === '2,3,5,6,10', 'the sidebar selection follows: ' + (await sidebar()));
  assert(await t.eval(() => [...document.querySelectorAll('.org-cell.selected span')].map((s) => s.textContent).join() === '3,4,6,7,11'), 'selected cells marked');

  // empty space (beside the last row) clears
  const empty = await t.eval(() => { const p = window.__o.cellPoint(39); return { x: p.x + 2 * window.__o.geo().cellW, y: p.y }; });
  await t.win.mouse.click(empty.x, empty.y);
  await t.idle(100);
  assert((await sel(t)).length === 0, 'click on empty space clears: ' + (await sel(t)));

  // Cmd+A by key, and the Edit menu's Select All while the grid shows
  await t.win.keyboard.press('Meta+A');
  await t.idle(100);
  assert((await sel(t)).length === 40, 'Cmd+A: ' + (await sel(t)).length);
  await t.eval(() => window.__ls.run('deselect'));
  assert((await sel(t)).length === 0, 'Deselect');
  await t.app.evaluate(({ Menu, BrowserWindow }) => {
    const edit = Menu.getApplicationMenu().items.find((i) => i.label === 'Edit');
    edit.submenu.items.find((i) => i.label === 'Select All').click(undefined, BrowserWindow.getAllWindows()[0]);
  });
  await t.idle(100);
  assert((await sel(t)).length === 40, 'menu Select All selects every page: ' + (await sel(t)).length);
  assert(!(await t.eval(() => !!window.__ls.sel)), 'no pixel selection made under the grid');

  // arrows move, Shift+arrows extend (6 across: down is +6)
  await clickCell(t, 8);
  await t.win.keyboard.press('ArrowRight');
  assert((await sel(t)).join() === '9', 'right: ' + (await sel(t)));
  await t.win.keyboard.press('ArrowDown');
  assert((await sel(t)).join() === '15', 'down: ' + (await sel(t)));
  await t.win.keyboard.press('Shift+ArrowLeft');
  await t.win.keyboard.press('Shift+ArrowLeft');
  assert((await sel(t)).join() === '13,14,15', 'shift+left extends: ' + (await sel(t)));
  await t.win.keyboard.press('Shift+ArrowUp');
  assert((await sel(t)).join() === '7,8,9,10,11,12,13,14,15', 'shift+up extends from the anchor: ' + (await sel(t)));
  await t.win.keyboard.press('ArrowLeft');
  assert((await sel(t)).join() === '6', 'plain arrow collapses: ' + (await sel(t)));
  assert((await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current))) === 0, 'arrows did not move the page view');

  const scroll = () => t.eval(() => {
    const grid = document.querySelector('.org-scroll');
    return { top: grid.scrollTop, end: grid.scrollHeight - grid.clientHeight };
  });
  await t.win.keyboard.press('End');
  const bottom = await scroll();
  assert(bottom.end > 0 && Math.abs(bottom.top - bottom.end) <= 1, 'End scrolls to the bottom of the grid');
  await t.win.keyboard.press('Home');
  assert((await scroll()).top === 0, 'Home scrolls to the top of the grid');
  assert((await sel(t)).join() === '6', 'Home and End keep the grid selection');

  // Escape closes, back at the first selected page; ⇧⌘O reopens
  await t.win.keyboard.press('Escape');
  await t.idle(300);
  assert(!(await isOpen()), 'Escape closes');
  assert((await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current))) === 6, 'closed at the first selected page');
  await t.eval(() => window.__ls.run('organize.toggle'));
  await t.idle(200);
  assert(await isOpen(), 'the command reopens');
  assert((await sel(t)).join() === '6', 'reopened with the tab\'s selection (the sidebar\'s): ' + (await sel(t)));
  await t.eval(() => window.__ls.run('deselect'));
  // the title-bar button closes; nothing selected: back at the page that was current
  await t.win.click('#organize-btn');
  await t.idle(300);
  assert(!(await isOpen()), 'the title-bar button closes');
  assert((await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current))) === 6, 'back at the page that was current');
  await t.win.click('#organize-btn');
  await t.idle(200);
  assert(await isOpen(), 'the title-bar button opens');
  // double-click: close and go to that page
  await clickCell(t, 30, [], true);
  await t.idle(400);
  assert(!(await isOpen()) && (await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current))) === 30, 'double-click goes to page 31');
  const errs = t.errors();
  assert(!errs.length, 'errors: ' + errs.join('\n'));
};
