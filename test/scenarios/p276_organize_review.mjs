// Organize Pages, review r1: an insert into a gap follows the pages around it, not an index,
// and a change of page order closes an open gap or page menu (item 3); with nothing selected
// the Page menu's two inserts do nothing in the grid (item 6); a tab switch keeps each tab's
// selection, cursor and scroll (item 7); closing the grid, or its tab, lets go of the pages
// (item 8).
import { TMP } from '../tmp.mjs';
import { assert, install, open, sel, clickCell, labeled } from './lib_organize.mjs';

export default async ({ launch }) => {
  const file = await labeled(TMP + 'org12.pdf', 'Page', 12);
  const other = await labeled(TMP + 'org40.pdf', 'Page', 40);
  const t = await launch(file);
  await t.idle();
  await install(t);
  await open(t);
  const order = () => t.eval(() => window.__ls.doc.pages.map((p) => (p.source.type === 'blank' ? 'b' : p.index + 1)).join());
  const undo = async () => { await t.eval(() => window.__ls.run('undo')); await t.idle(200); };

  // item 3: delete page 1; the "+" menu between original 4 and 5; Undo while it is open
  await clickCell(t, 0);
  await t.win.keyboard.press('Backspace');
  await t.idle(300);
  assert((await order()) === '2,3,4,5,6,7,8,9,10,11,12', 'page 1 deleted');
  const p = await t.eval(() => window.__o.gapPoint(3));
  await t.win.mouse.move(p.x - 30, p.y);
  await t.win.mouse.move(p.x + 1, p.y, { steps: 3 });
  await t.win.waitForSelector('.org-plus:not([hidden])');
  await t.win.click('.org-plus');
  await t.win.waitForSelector('.org-menu');
  await t.eval(() => (window.__gap = window.__o.gapRef(3))); // what that menu was opened for
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);
  assert((await order()) === '1,2,3,4,5,6,7,8,9,10,11,12', 'undo brought page 1 back');
  assert(!(await t.eval(() => !!document.querySelector('.org-menu'))), 'the gap menu closed when the page order changed');
  // the insert asked for that gap still lands between original 4 and 5
  await t.eval(() => window.__o.act.blank(window.__gap));
  await t.idle(300);
  assert((await order()) === '1,2,3,4,b,5,6,7,8,9,10,11,12', 'blank between original 4 and 5: ' + (await order()));
  await undo();
  // a page's context menu closes on a page order change too
  await clickCell(t, 5);
  const c5 = await t.eval(() => window.__o.cellPoint(5));
  await t.win.mouse.click(c5.x, c5.y, { button: 'right' });
  await t.win.waitForSelector('.org-menu');
  await t.eval(() => window.__ls.run('redo')); // (the blank insert comes back)
  await t.idle(300);
  assert(!(await t.eval(() => !!document.querySelector('.org-menu'))), 'the page menu closed when the page order changed');
  await undo();
  assert((await order()) === '1,2,3,4,5,6,7,8,9,10,11,12', 'back to the 12 pages');

  // review r3, item 1: right-click page 4, Right Arrow: the menu goes (the cursor moved), and a
  // menu acts only on the pages it was opened for
  const c4 = await t.eval(() => window.__o.cellPoint(3));
  await t.win.mouse.click(c4.x, c4.y, { button: 'right' });
  await t.win.waitForSelector('.org-menu');
  await t.win.keyboard.press('ArrowRight');
  await t.idle(200);
  const stale = await t.eval(() => !!document.querySelector('.org-menu'));
  if (stale) await t.eval(() => [...document.querySelectorAll('.org-menu div')].find((d) => d.textContent.startsWith('Delete')).click());
  await t.idle(300);
  assert(!stale && (await order()) === '1,2,3,4,5,6,7,8,9,10,11,12', 'Right Arrow closed the page menu; nothing deleted: ' + (await order()));
  await t.win.mouse.click(c4.x, c4.y, { button: 'right' });
  await t.win.waitForSelector('.org-menu');
  await t.win.click('.org-menu div:text-is("Delete page")');
  await t.idle(300);
  assert((await order()) === '1,2,3,5,6,7,8,9,10,11,12', 'the page menu deleted the page it was opened for: ' + (await order()));
  await undo();

  // item 6: nothing selected: the Page menu's inserts do nothing here
  await t.eval(() => window.__ls.run('deselect'));
  const n0 = await t.eval(() => window.__ls.doc.pages.length);
  await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), file);
  await t.app.evaluate(({ Menu, BrowserWindow }) => {
    const page = Menu.getApplicationMenu().items.find((i) => i.label === 'Page');
    const w = BrowserWindow.getAllWindows()[0];
    page.submenu.items.find((i) => i.label === 'Insert Blank Page').click(undefined, w);
    page.submenu.items.find((i) => i.label === 'Insert Pages from File…').click(undefined, w);
  });
  await t.idle(500);
  assert((await t.eval(() => window.__ls.doc.pages.length)) === n0, 'Page menu inserts with nothing selected did nothing');
  // with a selection they insert after it
  await clickCell(t, 2);
  await t.eval(() => window.__ls.run('blankPage'));
  await t.idle(300);
  assert((await order()).startsWith('1,2,3,b,4'), 'Page menu blank after the selection: ' + (await order()));
  await undo();

  // item 7: select 2 and 4, switch to another tab and back: the selection, cursor and scroll stay
  await t.eval(() => window.__o.setAcross(4));
  await t.eval(() => (window.__o.scroller().scrollTop = 150));
  await t.eval(() => window.__orgQuiet());
  await clickCell(t, 1);
  await clickCell(t, 3, ['Meta']);
  const top0 = await t.eval(() => window.__o.scroller().scrollTop);
  await t.eval((f) => window.__ls.openPath(f), other);
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc.pages.length === 40);
  await t.idle(400);
  assert((await sel(t)).length === 0 && (await t.eval(() => window.__o.isOpen())), 'the other tab in the grid, with its own (empty) selection');
  await clickCell(t, 30);
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(400);
  assert((await sel(t)).join() === '1,3', 'back: the tab\'s selection: ' + (await sel(t)));
  assert((await t.eval(() => window.__ls.selectedPages().map((p) => window.__ls.doc.pages.indexOf(p)).join())) === '1,3', 'the sidebar agrees');
  assert((await t.eval(() => window.__o.scroller().scrollTop)) === top0, 'its scroll position kept');
  await t.win.keyboard.press('ArrowRight');
  assert((await sel(t)).join() === '4', 'its cursor kept (page 4 was the last clicked): ' + (await sel(t)));
  await t.eval(() => window.__ls.showTab(1));
  await t.idle(400);
  assert((await sel(t)).join() === '30', 'the other tab kept its selection: ' + (await sel(t)));

  // item 8: Cmd+A, close that tab, then the other: nothing of either document is kept
  await t.win.keyboard.press('Meta+A');
  await t.eval(() => (window.__wr = new WeakRef(window.__ls.doc)));
  await t.eval(() => { const a = window.__ls; a.savedTop = a.history.stateId; a.savedSnap = null; return a.features.runCommand('closeTab'); });
  await t.idle(500);
  await t.eval(() => { const a = window.__ls; a.savedTop = a.history.stateId; a.savedSnap = null; return a.features.runCommand('closeTab'); });
  await t.idle(500);
  const refs = await t.eval(() => window.__o.refs());
  assert(!refs.doc && !refs.sel && !refs.anchor && !refs.focus && !refs.returnTo, 'the grid let go of the closed documents: ' + JSON.stringify(refs));
  const cdp = await t.win.context().newCDPSession(t.win);
  await cdp.send('HeapProfiler.collectGarbage');
  await t.win.waitForTimeout(500);
  await cdp.send('HeapProfiler.collectGarbage');
  assert(await t.eval(() => !window.__wr.deref()), 'the closed document was freed');

  // review r2, item 4: a gap menu open when its tab closes goes with it, and so do the pages
  await t.eval((f) => window.__ls.openPath(f), other);
  await t.win.waitForFunction(() => window.__ls.doc?.pages.length === 40);
  await t.eval((f) => window.__ls.openPath(f), file);
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc?.pages.length === 12);
  await t.idle(300);
  await open(t);
  await t.eval(() => (window.__o.scroller().scrollTop = 0));
  const g3 = await t.eval(() => window.__o.gapPoint(3));
  await t.win.mouse.move(g3.x - 30, g3.y);
  await t.win.mouse.move(g3.x + 1, g3.y, { steps: 3 });
  await t.win.waitForSelector('.org-plus:not([hidden])');
  await t.win.click('.org-plus');
  await t.win.waitForSelector('.org-menu');
  await t.eval(() => (window.__wr2 = new WeakRef(window.__ls.doc)));
  await t.eval(() => { const a = window.__ls; a.savedTop = a.history.stateId; a.savedSnap = null; return a.features.runCommand('closeTab'); });
  await t.idle(500);
  assert(!(await t.eval(() => !!document.querySelector('.org-menu'))), 'the gap menu closed with its tab');
  await cdp.send('HeapProfiler.collectGarbage');
  await t.win.waitForTimeout(500);
  await cdp.send('HeapProfiler.collectGarbage');
  assert(await t.eval(() => !window.__wr2.deref()), 'the closed tab\'s document was freed (the menu kept nothing)');
  const errs = t.errors();
  assert(!errs.length, 'errors: ' + errs.join('\n'));
};
