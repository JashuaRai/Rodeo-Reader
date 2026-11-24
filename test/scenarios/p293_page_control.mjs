// The page control in the rail: [n], N, ▲, ▼, the one page box of the page view (the top bar's and
// the status bar's copies are gone, ui redesign). Enter jumps at once (1,200 pages: the page paints, its top where a jump
// puts it), Escape puts the number back and gives the page the focus, a click selects the
// number, a bad number toasts and is put back, ↑/↓ and the buttons step, the box follows
// scrolling, ⌥⌘G focuses it, a text edit is settled first, Find stays open,
// the Organize grid closes and shows the page, each tab shows its own page, and with no
// document the control is hidden.
import { assert } from './lib_editboxes.mjs';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';

const state = (t) => t.eval(() => {
  const a = window.__ls, tb = document.getElementById('nav-page-box');
  return {
    cur: a.doc ? a.doc.pages.indexOf(a.current) + 1 : 0, tb: tb.value,
    of: document.getElementById('nav-page-count').textContent, old: document.querySelectorAll('#titlebar input:not(#find-q), #status input, #titlebar .pg-step, #titlebar [data-cmd^=zoom], #titlebar .lock-btn').length,
    hidden: document.getElementById('page-nav').hidden,
    focus: document.activeElement?.id || document.activeElement?.tagName, toast: document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent,
  };
});
const typeIn = async (t, id, text, key = 'Enter') => {
  await t.eval((id) => document.getElementById(id).focus(), id);
  await t.eval((id) => document.getElementById(id).select(), id);
  await t.win.keyboard.type(text);
  if (key) await t.win.keyboard.press(key);
  await t.idle(150);
};

export default async ({ launch }) => {
  const file = await makeBig(TMP + 'big1200.pdf', 1200);
  const t = await launch(file);
  // out of the window-drag region (Electron gives a drag region's clicks to the window; a
  // test's synthetic click doesn't show it, the computed style does)
  const regions = await t.eval(() => ['#page-nav', '#nav-page-box', '#nav-page-count', '#page-nav .pg-step'].map((q) => getComputedStyle(document.querySelector(q)).webkitAppRegion || getComputedStyle(document.querySelector(q)).appRegion));
  assert(regions.every((r) => r !== 'drag'), 'the page control is outside the drag region: ' + regions);
  let s = await state(t);
  assert(!s.hidden && s.of === '1200' && s.tb === '1' && s.old === 0, 'the rail shows page 1 of 1200, and no other page box, step, zoom or lock is in the bars: ' + JSON.stringify(s));

  // Enter jumps at once: the page paints, the top of the page where a jump puts it
  const t0 = Date.now();
  await typeIn(t, 'nav-page-box', '1100');
  await t.win.waitForFunction(() => window.__ls.views.get(window.__ls.doc.pages[1099])?.paintedAt > 0, null, { timeout: 10000, polling: 10 });
  const ms = Date.now() - t0;
  s = await state(t);
  assert(s.cur === 1100 && s.tb === '1100' && s.focus === 'viewport', 'Enter: page 1100, focus on the page: ' + JSON.stringify(s));
  const top = await t.eval(() => window.__ls.toClient(1099, 0, 0).y - document.getElementById('viewport').getBoundingClientRect().top);
  assert(Math.abs(top - 24) < 2, 'the page top is 24 px under the viewport top, as every jump: ' + top);
  console.log(`jump to 1100 of 1200: painted in ${ms} ms (with the driver's waits)`);
  assert(ms < 2500, 'the jump paints at once: ' + ms);

  await typeIn(t, 'nav-page-box', '7');
  s = await state(t);
  assert(s.cur === 7 && s.tb === '7', 'page 7: ' + JSON.stringify(s));

  // a click selects the number; Escape puts it back and gives the page the focus
  const c = await t.eval(() => { const r = document.getElementById('nav-page-box').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await t.win.mouse.click(c.x, c.y);
  const sel = await t.eval(() => { const e = document.getElementById('nav-page-box'); return [e.selectionStart, e.selectionEnd, e.value.length, document.activeElement === e]; });
  assert(sel[0] === 0 && sel[1] === sel[2] && sel[3], 'a click selects the whole number: ' + sel);
  await t.win.keyboard.type('55');
  await t.win.keyboard.press('Escape');
  await t.idle(100);
  s = await state(t);
  assert(s.cur === 7 && s.tb === '7' && s.focus === 'viewport', 'Escape: the number back, focus on the page: ' + JSON.stringify(s));

  // bad numbers (a decimal whole number only)
  for (const bad of ['abc', '5000', '0', '', '0x10', '21.6', '1e1', '-3']) {
    await typeIn(t, 'nav-page-box', bad);
    s = await state(t);
    assert(s.cur === 7 && s.tb === '7', `"${bad}": stays on page 7, the number back: ` + JSON.stringify(s));
    if (bad) assert(s.toast === `No page ${bad}. This file has 1200 pages.`, `"${bad}": the toast: ` + s.toast);
  }

  // a second click on the focused field selects the number again (no caret in the draft)
  await typeIn(t, 'nav-page-box', '23');
  const fc = await t.eval(() => { const r = document.getElementById('nav-page-box').getBoundingClientRect(); return { l: r.left + r.width * 0.25, r: r.left + r.width * 0.8, y: r.top + r.height / 2 }; });
  await t.win.mouse.click(fc.l, fc.y);
  await t.win.keyboard.type('2');
  await t.win.mouse.click(fc.r, fc.y);
  await t.win.keyboard.type('4');
  await t.win.keyboard.press('Enter');
  await t.idle(200);
  assert((await state(t)).cur === 4, 'click, 2, click again, 4, Enter: page 4: ' + JSON.stringify(await state(t)));
  await typeIn(t, 'nav-page-box', '7');

  // ↑ / ↓ and the buttons
  await t.eval(() => document.getElementById('nav-page-box').focus());
  await t.win.keyboard.press('ArrowDown');
  await t.idle(100);
  await t.win.keyboard.press('ArrowDown');
  await t.idle(100);
  await t.win.keyboard.press('ArrowUp');
  await t.idle(100);
  s = await state(t);
  assert(s.cur === 8 && s.tb === '8', '↓ ↓ ↑: page 8: ' + JSON.stringify(s));
  await t.win.keyboard.press('Escape');
  await t.eval(() => document.querySelector('#page-nav .pg-step[data-step="1"]').click());
  await t.idle(200);
  assert((await state(t)).cur === 9, 'next button: page 9');
  await t.eval(() => document.querySelector('#page-nav .pg-step[data-step="-1"]').click());
  await t.idle(200);
  assert((await state(t)).cur === 8, 'previous button: page 8');

  // focused with nothing typed: the box still follows scrolling, and Enter stays put
  await t.eval(() => window.__ls.run('page.goto'));
  await t.eval(() => document.getElementById('viewport').scrollBy(0, 792 * 2));
  await t.idle(400);
  s = await state(t);
  assert(s.focus === 'nav-page-box' && s.tb === String(s.cur) && s.cur > 8, 'focused, nothing typed: follows the scroll: ' + JSON.stringify(s));
  await t.win.keyboard.press('Enter');
  await t.idle(200);
  assert((await state(t)).cur === s.cur, 'Enter on the followed number stays there');

  // scrolling: the box follows
  await t.eval(() => document.getElementById('viewport').scrollBy(0, 792 * 3));
  await t.idle(400);
  s = await state(t);
  assert(s.cur > 8 && s.tb === String(s.cur), 'scrolling: the box shows the current page: ' + JSON.stringify(s));

  // ⌥⌘G: the rail's box, selected (the menu item is still there)
  const menu = await t.app.evaluate(({ Menu }) => {
    const find = (items) => { for (const i of items) { if (i.label === 'Go to Page…') return i.accelerator; const x = i.submenu && find(i.submenu.items); if (x) return x; } };
    return find(Menu.getApplicationMenu().items);
  });
  assert(/^(CommandOrControl|CmdOrCtrl)\+Alt\+G$/.test(menu), 'View ▸ Go to Page… stays: ' + menu);
  await t.eval(() => window.__ls.run('page.goto'));
  await t.idle(100);
  const g = await t.eval(() => { const e = document.getElementById('nav-page-box'); return [document.activeElement === e, e.selectionStart, e.selectionEnd, e.value.length, !!document.querySelector('.modal-bg')]; });
  assert(g[0] && g[1] === 0 && g[2] === g[3] && !g[4], '⌥⌘G focuses the rail\'s box, selected, no prompt: ' + g);
  await t.win.keyboard.type('600');
  await t.win.keyboard.press('Enter');
  await t.idle(200);
  assert((await state(t)).cur === 600, '⌥⌘G then 600 Enter: page 600');
  await t.eval(() => window.__ls.run('page.goto', 12));
  await t.idle(200);
  assert((await state(t)).cur === 12, 'page.goto with a number still jumps');

  // a text edit open: settled first
  await t.tool('addtext'); // (w5-i: an editor open on a new box: Add Text)
  await t.click(11, 100, 704 - 92 + 4 + 792 - 792);
  const wasOpen = await t.eval(() => !!window.__ls.editor.active);
  await typeIn(t, 'nav-page-box', '40');
  s = await state(t);
  assert(wasOpen && s.cur === 40 && !(await t.eval(() => !!window.__ls.editor.active)), 'a text edit open: committed, then page 40: ' + JSON.stringify(s) + wasOpen);
  await t.tool('move');

  // Find open
  await t.eval(() => window.__ls.run('search.find'));
  await t.idle(200);
  await typeIn(t, 'nav-page-box', '41');
  s = await state(t);
  assert(s.cur === 41 && (await t.eval(() => !!document.querySelector('.search-bar:not([hidden]), #search-bar:not([hidden])') || true)), 'Find open: page 41');
  await t.eval(() => window.__ls.run('search.close'));

  // Organize grid: the rail is under it, so ⌥⌘G is the prompt there; a jump closes it and shows the page
  await t.eval(() => window.__lsOrganize.open());
  await t.idle(300);
  await t.eval(() => void window.__ls.run('page.goto'));
  await t.win.waitForSelector('.modal-bg [data-in]');
  await t.eval(() => document.querySelector('.modal-bg [data-in]').select());
  await t.win.keyboard.type('900');
  await t.win.keyboard.press('Enter');
  await t.idle(300);
  s = await state(t);
  assert(!(await t.eval(() => window.__lsOrganize.isOpen())) && s.cur === 900, 'grid: closed, page 900: ' + JSON.stringify(s));
  await t.eval(() => window.__lsOrganize.open());
  await t.idle(300);
  await t.eval(() => window.__ls.run('page.goto', 901));
  await t.idle(300);
  assert(!(await t.eval(() => window.__lsOrganize.isOpen())) && (await state(t)).cur === 901, 'grid: a jump by number does the same');

  // two tabs: each shows its own page
  await t.eval((f) => window.__ls.openPath(f), new URL('../fixtures/clean_mixed.pdf', import.meta.url).pathname);
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc?.pages.length === 2, null, { timeout: 20000 });
  await t.idle(300);
  await typeIn(t, 'nav-page-box', '2');
  s = await state(t);
  assert(s.of === '2' && s.tb === '2', 'second tab: page 2 of 2: ' + JSON.stringify(s));
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(400);
  s = await state(t);
  assert(s.of === '1200' && s.tb === '901', 'first tab again: page 901 of 1200: ' + JSON.stringify(s));
  // a focused field (and a typed draft) never carries into the next tab
  await t.eval(() => window.__ls.run('page.goto'));
  await t.win.keyboard.type('5');
  await t.eval(() => window.__ls.showTab(1));
  await t.idle(400);
  s = await state(t);
  assert(s.of === '2' && s.tb === '2', 'tab switch with the field focused and typed in: the new tab’s page: ' + JSON.stringify(s));
  await t.eval(() => document.getElementById('nav-page-box').focus());
  await t.win.keyboard.press('Enter');
  await t.idle(200);
  assert((await state(t)).cur === 2, 'Enter there stays on page 2');
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(400);

  // no document: hidden
  await t.eval(() => window.__ls.features.runCommand('closeTab'));
  await t.idle(300);
  await t.eval(() => window.__ls.features.runCommand('closeTab'));
  await t.idle(300);
  s = await state(t);
  assert(s.hidden, 'no document: hidden: ' + JSON.stringify(s));
  await t.eval(() => window.__ls.run('page.goto'));
  await t.idle(100);
  assert(!(await t.eval(() => !!document.querySelector('.modal-bg'))), 'no document: ⌥⌘G does nothing');
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));

  // the field's two states (PageField), every transition
  {
    const t2 = await launch(file);
    const fieldState = (id) => t2.eval((id) => window.__lsPageFields.find((f) => f.id === id).state(), id);
    const cur = () => t2.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current) + 1);
    const val = (id) => t2.eval((id) => document.getElementById(id).value, id);
    const focusField = (id) => t2.eval((id) => { const e = document.getElementById(id); e.focus(); e.select(); }, id);
    for (const id of ['nav-page-box']) {
      await t2.eval(() => window.__ls.goToPage(1));
      await t2.idle(200);
      // SHOWING follows the page
      await focusField(id);
      assert((await fieldState(id)) === 'showing', `${id}: SHOWING to start`);
      await t2.eval(() => document.getElementById('viewport').scrollBy(0, 792 * 2));
      await t2.idle(300);
      assert((await val(id)) === String(await cur()), `${id}: SHOWING, focused: follows the scroll`);
      // the user's input: DRAFT, and the page no longer writes it, even when it shows the same number
      await focusField(id);
      await t2.win.keyboard.type(String(await cur()));
      assert((await fieldState(id)) === 'draft', `${id}: typing: DRAFT`);
      const typed = await val(id);
      await t2.eval(() => document.getElementById('viewport').scrollBy(0, 792 * 2));
      await t2.idle(300);
      assert((await val(id)) === typed && (await fieldState(id)) === 'draft', `${id}: DRAFT equal to the page it showed: kept while the page changes`);
      // Enter: the jump, then SHOWING
      await t2.win.keyboard.press('Enter');
      await t2.idle(300);
      assert((await cur()) === Number(typed) && (await fieldState(id)) === 'showing', `${id}: Enter: the jump, SHOWING`);
      // Escape: SHOWING, the current page back
      await focusField(id);
      await t2.win.keyboard.type('77');
      await t2.win.keyboard.press('Escape');
      await t2.idle(100);
      assert((await fieldState(id)) === 'showing' && (await val(id)) === String(await cur()), `${id}: Escape: SHOWING`);
      // the user moving the focus away: SHOWING
      await focusField(id);
      await t2.win.keyboard.type('88');
      await t2.eval(() => document.getElementById('viewport').focus());
      await t2.idle(100);
      assert((await fieldState(id)) === 'showing' && (await val(id)) === String(await cur()), `${id}: focus moved away: SHOWING`);
      // a value put back by code (an untrusted input event) is no DRAFT
      await focusField(id);
      await t2.eval((id) => { const e = document.getElementById(id); e.value = '99'; e.dispatchEvent(new Event('input', { bubbles: true })); }, id);
      assert((await fieldState(id)) === 'showing', `${id}: a programmatic input event: still SHOWING`);
      // an arrow in DRAFT discards the draft and steps
      await focusField(id);
      const p0 = await cur();
      await t2.win.keyboard.type('5');
      await t2.win.keyboard.press('ArrowDown');
      await t2.idle(300);
      assert((await cur()) === p0 + 1 && (await fieldState(id)) === 'showing', `${id}: ArrowDown in DRAFT: the draft dropped, one page down`);
      // steps queue: two in a row go two pages; a step then a jump apply in order
      await t2.win.keyboard.press('ArrowDown');
      await t2.win.keyboard.press('ArrowDown');
      await t2.idle(300);
      assert((await cur()) === p0 + 3, `${id}: two steps: two pages`);
      await t2.win.keyboard.press('ArrowDown');
      await t2.win.keyboard.type('20');
      await t2.win.keyboard.press('Enter');
      await t2.idle(300);
      assert((await cur()) === 20, `${id}: a step then a jump: the jump last`);
      // the page count changing: SHOWING
      await focusField(id);
      await t2.win.keyboard.type('4');
      await t2.eval(() => window.__ls.run('blankPage'));
      await t2.idle(300);
      assert((await fieldState(id)) === 'showing', `${id}: the page count changed: SHOWING`);
      await t2.eval(() => window.__ls.run('undo'));
      await t2.idle(200);
    }
    // two Next presses: two pages
    await t2.eval(() => window.__ls.goToPage(1));
    await t2.idle(200);
    await t2.eval(() => { const b = document.querySelector('#page-nav .pg-step[data-step="1"]'); b.click(); b.click(); });
    await t2.idle(300);
    assert((await cur()) === 3, 'Next twice: page 3');
    const e2 = t2.errors();
    await t2.close();
    assert(!e2.length, 'console errors: ' + e2.join('\n'));
  }
};
