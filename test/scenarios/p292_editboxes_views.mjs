// Show Editable Boxes across views: two tabs each show their own boxes and nothing of the
// one behind stays; a tool change drops every box and choosing Text again brings them
// back; the Organize grid drops them and closing it brings them back; the View menu item
// is checked, turns them off and on, and is remembered at the next launch; with it off
// the Text tool opens text as before; closing a tab keeps nothing of its document.
import { assert, boxesOf, showPage, clickOpens } from './lib_editboxes.mjs';
import { TMP } from '../tmp.mjs';

const shownLayers = (t) => t.eval(() => document.querySelectorAll('.eb-layer').length);
const inDom = (t) => t.eval(() => [...document.querySelectorAll('.eb-layer')].filter((e) => e.isConnected && e.children.length).map((e) => window.__ls.doc.pages.indexOf(e.closest('.page')._view.page)));
const menuItem = (t) => t.app.evaluate(({ Menu }) => {
  const find = (items) => { for (const i of items) { if (i.label === 'Show Editable Boxes') return { checked: i.checked, type: i.type }; const s = i.submenu && find(i.submenu.items); if (s) return s; } };
  return find(Menu.getApplicationMenu().items);
});

export default async ({ launch }) => {
  const userData = TMP + 'profile-p292';
  const t = await launch('test/fixtures/clean_mixed.pdf', { userData });
  assert(JSON.stringify(await menuItem(t)) === JSON.stringify({ checked: true, type: 'checkbox' }), 'View menu: a checked item by default: ' + JSON.stringify(await menuItem(t)));
  assert((await shownLayers(t)) === 0, 'no boxes with the Select tool');
  await t.tool('text');
  const a = await showPage(t, 1);
  assert(a.length > 0, 'boxes with the Text tool');

  // two tabs
  await t.eval((f) => window.__ls.openPath(f), new URL('../fixtures/word_letter.pdf', import.meta.url).pathname);
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc?.name?.includes('word_letter'), null, { timeout: 20000 });
  await t.idle(500);
  const b = await boxesOf(t, 0);
  assert(b.length > 0 && JSON.stringify(b) !== JSON.stringify(a), 'the second tab shows its own boxes');
  const docB = await t.eval(() => window.__ls.doc.pages.length);
  for (const i of await inDom(t)) assert(i >= 0 && i < docB, 'only boxes of the tab in front are in the page');
  assert((await t.eval(() => window.__lsEditBoxes.layers())) === (await shownLayers(t)), 'every layer held is on screen');
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(500);
  assert(JSON.stringify(await boxesOf(t, 1)) === JSON.stringify(a), 'back to the first tab: its boxes again');

  // tool change
  await t.tool('move');
  await t.idle(100);
  assert((await shownLayers(t)) === 0 && (await t.eval(() => window.__lsEditBoxes.held())) === 0, 'Select tool: no box left');
  await t.key('t');
  assert(JSON.stringify(await boxesOf(t, 1)) === JSON.stringify(a), 'T: the boxes are back');

  // Organize grid
  await t.eval(() => window.__lsOrganize.open());
  await t.idle(300);
  assert((await shownLayers(t)) === 0, 'Organize grid open: no box left behind it');
  await t.eval(() => window.__lsOrganize.close());
  await t.idle(300);
  assert(JSON.stringify(await boxesOf(t, 1)) === JSON.stringify(a), 'grid closed: the boxes are back');

  // the toggle, from the menu
  const click = () => t.app.evaluate(({ Menu, BrowserWindow }) => {
    const find = (items) => { for (const i of items) { if (i.label === 'Show Editable Boxes') return i; const s = i.submenu && find(i.submenu.items); if (s) return s; } };
    find(Menu.getApplicationMenu().items).click(undefined, BrowserWindow.getAllWindows()[0]);
  });
  await click();
  await t.idle(300);
  assert((await shownLayers(t)) === 0 && !(await t.eval(() => window.__lsEditBoxes.on())), 'off: no boxes');
  assert((await menuItem(t)).checked === false, 'off: the menu item is unchecked');
  // the Text tool works the same with it off
  const lines = await t.eval(() => window.__lsEditBoxes.lines(1));
  const l = lines.find((x) => x.w > 200);
  const r = await clickOpens(t, 1, l.x + 10, l.y + l.h / 2);
  assert(r.kind === 'run', 'off: a click still opens the paragraph: ' + JSON.stringify(r));
  const errs1 = t.errors();
  await t.close();
  // remembered
  const t2 = await launch('test/fixtures/clean_mixed.pdf', { userData });
  await t2.tool('text');
  await t2.idle(500);
  assert((await shownLayers(t2)) === 0 && (await menuItem(t2)).checked === false, 'remembered off at the next launch');
  await t2.eval(() => window.__ls.run('editboxes.toggle'));
  assert((await boxesOf(t2, 0)).length > 0 && (await menuItem(t2)).checked === true, 'on again');

  // closing a tab keeps nothing of its document (weak reference, forced GC)
  await t2.eval((f) => window.__ls.openPath(f), new URL('../fixtures/word_letter.pdf', import.meta.url).pathname);
  await t2.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc?.name?.includes('word_letter'), null, { timeout: 20000 });
  await boxesOf(t2, 0);
  await t2.eval(() => (window.__wr = new WeakRef(window.__ls.doc)));
  await t2.eval(() => window.__ls.features.runCommand('closeTab'));
  await t2.idle(500);
  assert((await t2.eval(() => window.__lsEditBoxes.held())) === (await shownLayers(t2)), 'nothing held for the closed tab');
  const cdp = await t2.win.context().newCDPSession(t2.win);
  await cdp.send('HeapProfiler.collectGarbage');
  await t2.win.waitForTimeout(500);
  await cdp.send('HeapProfiler.collectGarbage');
  assert(await t2.eval(() => !window.__wr.deref()), 'the closed document was freed');
  // and the last tab too
  await t2.eval(() => (window.__wr = new WeakRef(window.__ls.doc)));
  await t2.eval(() => window.__ls.features.runCommand('closeTab'));
  await t2.idle(500);
  assert((await t2.eval(() => window.__lsEditBoxes.held())) === 0 && (await shownLayers(t2)) === 0, 'no document: nothing held');
  await cdp.send('HeapProfiler.collectGarbage');
  await t2.win.waitForTimeout(500);
  await cdp.send('HeapProfiler.collectGarbage');
  assert(await t2.eval(() => !window.__wr.deref()), 'the last closed document was freed');
  const errs = [...errs1, ...t2.errors()];
  await t2.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
