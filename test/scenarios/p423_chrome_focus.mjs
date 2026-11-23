// A press on a button of the title bar, the rail, Find's bar or the inspector's head leaves the
// keyboard where it is: typing goes on in the open editor, in Find, in the rail's page box and in
// Organize's page field, and Space types a space (no second press of the button). By the keyboard
// they work as ever. The appearance and inspector switches end nothing: a selected text block, an
// open editor, a pixel selection, a lifted piece, Find and the Organize selection stay. The title
// bar's Undo is the document's whatever field has the focus; a value typed in an inspector field is
// taken by a press on the bar. With no document the bar's buttons are disabled.
import { rmSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { makeBig } from '../gen/make_big.mjs';
import { showPage, boxesOf } from './lib_editboxes.mjs';
import { grabPoint, assert } from './lib_blocks.mjs';

export default async ({ launch }) => {
  const userData = TMP + 'profile-p423';
  rmSync(userData, { recursive: true, force: true });
  const t = await launch('test/fixtures/invoice.pdf', { userData });
  const active = () => t.eval(() => { const a = document.activeElement; return a?.closest('.text-editor') ? 'editor' : a?.id || a?.tagName; });
  const press = async (sel) => { const c = await t.eval((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel); await t.win.mouse.click(c.x, c.y); await t.win.waitForTimeout(120); };
  const PLAIN = ['#theme-btn', '.inspector-btn', '#side-toggle-btn', '#page-nav [data-cmd=zoomIn]', '#page-nav [data-cmd=zoomOut]', '#fit-width-btn', '#page-nav .lock-btn', '#zoom-label'];

  // the open editor
  await t.tool('text');
  await showPage(t, 0);
  const blk = (await boxesOf(t, 0)).filter((b) => b.ids?.length > 1)[0];
  await t.click(0, blk.x + 20, blk.y + 6);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 15000, polling: 50 });
  await t.idle(500);
  await t.win.keyboard.press('End');
  const text = () => t.eval(() => document.querySelector('.text-editor')?.textContent ?? null);
  for (const b of [...PLAIN, '.in-head [data-pcmd=panelClose]', '.inspector-btn', '.inspector-btn']) {
    const a = await text(), th = await t.eval(() => [document.documentElement.dataset.theme, window.__ls.inspector.pinned()].join());
    await press(b);
    const mid = await t.eval(() => [document.documentElement.dataset.theme, window.__ls.inspector.pinned()].join());
    await t.win.keyboard.press('Space');
    await t.win.keyboard.type('q');
    const c = await text();
    assert((await active()) === 'editor' && a != null && c?.length === a.length + 2 && /[  ]q/.test(c), `editor, ${b}: typing goes on: ${JSON.stringify([await active(), a?.slice(-30), c?.slice(-30)])}`);
    assert((await t.eval(() => [document.documentElement.dataset.theme, window.__ls.inspector.pinned()].join())) === mid, `editor, ${b}: Space is the text's, not the button's: ${[th, mid]}`);
  }
  await t.key('Escape');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);

  // a selected block, by the buttons and from the menu
  await t.eval(() => { window.__ls.run('zoomFit'); });
  await t.idle(300);
  await showPage(t, 0);
  const b2 = (await boxesOf(t, 0)).filter((b) => b.ids?.length > 1)[0], g = await grabPoint(t, 0, b2);
  await t.click(0, g[0], g[1]);
  const sel = () => t.eval(() => JSON.stringify(window.__lsBlocks.selected()?.ids ?? null));
  const s0 = await sel();
  assert(s0 !== 'null', 'a block selected');
  for (const b of ['#theme-btn', '.inspector-btn', '#theme-btn', '.inspector-btn']) {
    await press(b);
    await t.idle(200);
    assert((await sel()) === s0 && (await t.eval(() => !!document.querySelector('.bm-sel'))), `${b}: the selected block stays`);
  }
  for (const label of ['Light Appearance', 'Inspector', 'Light Appearance', 'Inspector']) {
    await t.app.evaluate(({ Menu, BrowserWindow }, label) => Menu.getApplicationMenu().items.find((i) => i.label === 'View').submenu.items.find((i) => i.label === label).click(undefined, BrowserWindow.getAllWindows()[0]), label);
    await t.idle(200);
    assert((await sel()) === s0, `View ▸ ${label}: the selected block stays`);
  }
  await t.key('Escape');

  // a pixel selection, then the piece lifted from it
  await t.tool('marquee');
  await t.drag(0, [[60, 60], [200, 110]]);
  await t.idle(200);
  for (const b of ['#theme-btn', '.inspector-btn', '.inspector-btn']) await press(b);
  assert(await t.eval(() => !!window.__ls.sel), 'the pixel selection stays');
  await t.drag(0, [[120, 85], [150, 120]]);
  await t.idle(500);
  const id = await t.eval(() => window.__ls.selObj?.id);
  for (const b of ['#theme-btn', '.inspector-btn', '.inspector-btn']) await press(b);
  assert(id && (await t.eval(() => window.__ls.selObj?.id)) === id, 'the lifted piece stays selected');
  // a value typed in an inspector field is taken by a press on the bar
  await t.idle(400);
  await t.eval(() => { const f = document.querySelector('#panel [data-f=x]'); f.focus(); f.select(); });
  await t.win.keyboard.type('33');
  await press('#page-nav [data-cmd=zoomIn]');
  await t.idle(300);
  assert(await t.eval(() => Math.abs(window.__ls.doc.pages[0].objects.at(-1).x - 33) < 0.2), 'the field\'s value is taken');
  await t.key('Escape');
  await t.tool('move');

  // Find: typing goes on; the bar's Undo is the document's
  await t.eval(() => void window.__ls.run('search.find'));
  await t.win.waitForSelector('#find-q');
  await t.win.keyboard.type('Pack');
  let want = 'Pack';
  assert(/Return goes to the next match/.test(await t.eval(() => document.getElementById('status-hint').textContent)), 'the status bar says Find\'s keys');
  for (const b of [...PLAIN, '#page-nav .pg-step[data-step="1"]', '.fb[data-f=case]', '.fb[data-f=word]', '.fb[data-f=next]']) {
    await press(b);
    await t.win.keyboard.type('e');
    want += 'e';
    assert((await active()) === 'find-q' && (await t.eval(() => document.getElementById('find-q').value)) === want, `Find, ${b}: typing goes on: ${[await active(), await t.eval(() => document.getElementById('find-q').value), want]}`);
  }
  const n = await t.eval(() => window.__ls.history.undoStack.length);
  await press('#tb-edit [data-cmd=undo]');
  await t.idle(400);
  assert((await t.eval(() => window.__ls.history.undoStack.length)) === n - 1 && (await t.eval(() => document.getElementById('find-q').value)) === want && (await active()) === 'find-q', 'Undo in the bar: the document\'s, Find as it was');
  await t.key('Escape');
  assert(!/Return goes/.test(await t.eval(() => document.getElementById('status-hint').textContent)), 'the tool\'s hint is back');

  // by the keyboard the buttons have the focus, and Enter and Space press them
  for (const k of ['Enter', 'Space']) {
    const a = await t.eval(() => (document.getElementById('theme-btn').focus(), document.documentElement.dataset.theme));
    await t.win.keyboard.press(k);
    await t.win.waitForTimeout(100);
    assert((await t.eval(() => document.documentElement.dataset.theme)) !== a && (await active()) === 'theme-btn', `${k} on the focused button presses it`);
  }
  const e1 = t.errors();
  await t.close();
  assert(!e1.length, 'console errors: ' + e1.join('\n'));

  // the page boxes: a number typed and not entered
  const file = await makeBig(TMP + 'vec42.pdf', 42, { scanEvery: 0 });
  const u = await launch(file, { userData });
  const at = async (sel) => { const c = await u.eval((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel); await u.win.mouse.click(c.x, c.y); await u.win.waitForTimeout(120); };
  const val = (id) => u.eval((id) => document.getElementById(id).value, id);
  await at('#nav-page-box');
  await u.win.keyboard.type('1');
  for (const b of PLAIN) {
    await at(b);
    assert((await val('nav-page-box')) === '1' && (await u.eval(() => document.activeElement.id)) === 'nav-page-box', `page box, ${b}: the draft stays`);
  }
  await u.win.keyboard.type('7');
  await u.win.keyboard.press('Enter');
  await u.idle(300);
  assert((await u.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current) + 1)) === 17, 'and goes on: page 17');
  // (a step button drops a draft and steps, as an arrow does)
  await at('#nav-page-box');
  await u.win.keyboard.type('40');
  await at('#page-nav .pg-step[data-step="1"]');
  await u.idle(400);
  assert((await val('nav-page-box')) === '18', 'a step button: the draft dropped, page 18: ' + (await val('nav-page-box')));
  await u.eval(() => window.__ls.run('organize.toggle'));
  await u.idle(500);
  await u.eval(() => window.__lsOrganize.setSel([2, 3]));
  await at('#org-page-box');
  await u.win.keyboard.type('2');
  await at('#theme-btn');
  assert((await val('org-page-box')) === '2' && (await u.eval(() => window.__lsOrganize.sel().join())) === '2,3', 'Organize: the typed number and the selection stay through a switch');
  await u.win.keyboard.type('7');
  await u.win.keyboard.press('Enter');
  await u.idle(300);
  assert((await u.eval(() => window.__lsOrganize.sel().join())) === '26', 'and go on: page 27 selected');
  // its hover controls: the number stays where it is, two on each side; a key on one works
  const c = await u.eval(() => window.__lsOrganize.cellPoint(27));
  const num = () => u.eval(() => { const s = [...document.querySelectorAll('.org-cell span')].find((x) => x.textContent === '28'), r = document.createRange(); r.selectNodeContents(s); const b = r.getBoundingClientRect(); return [b.left, b.top, getComputedStyle(s).visibility].join(); });
  await u.win.mouse.move(5, 5);
  await u.idle(100);
  const n0 = await num();
  await u.win.mouse.move(c.x - 4, c.y);
  await u.win.mouse.move(c.x, c.y, { steps: 2 });
  await u.idle(100);
  assert((await u.eval(() => window.__lsOrganize.hover())) === 27 && (await num()) === n0, 'hovered: the number where it was: ' + [n0, await num()]);
  await u.eval(() => document.querySelector('.org-hover [data-act=more]').focus());
  await u.win.keyboard.press('Space');
  await u.idle(200);
  assert(await u.eval(() => !!document.querySelector('.org-menu')), 'Space on the focused More opens its menu');
  await u.win.keyboard.press('Escape');
  await u.eval(() => window.__lsOrganize.setSel([]));
  assert(await u.eval(() => document.querySelector('.org-bar [aria-label="Rotate Left"]').disabled && document.querySelector('.org-bar [aria-label="Extract"]').disabled && !document.querySelector('.org-bar [aria-label="Insert Blank Page"]').disabled), 'nothing selected: what needs pages is disabled');
  await u.eval(() => window.__ls.run('organize.toggle'));
  await u.idle(300);
  // a thumbnail's menu: the keys, the ends, Escape
  await u.eval(() => { if (!window.__lsSidebar.shown()) window.__ls.run('sidebar.toggle'); window.__ls.goToPage(1); });
  await u.idle(400);
  const th = await u.eval(() => { const r = window.__ls.thumbEl(0).getBoundingClientRect(); return { x: r.left + 30, y: r.top + 30 }; });
  await u.win.mouse.click(th.x, th.y, { button: 'right' });
  await u.win.waitForSelector('.ctx-menu');
  assert((await u.eval(() => [...document.querySelectorAll('.ctx-menu > div.off')].map((d) => d.textContent).join())) === 'Move up', 'page 1: Move up is off');
  await u.win.keyboard.press('ArrowDown');
  assert(await u.eval(() => document.querySelector('.ctx-menu > div').classList.contains('hover')), 'the arrow chooses a row');
  await u.win.keyboard.press('Escape');
  assert(!(await u.eval(() => document.querySelector('.ctx-menu'))), 'Escape closes it');
  // no document: the bar's buttons are off
  await u.eval(() => window.__ls.run('newTab'));
  await u.idle(300);
  const off = await u.eval(() => ['#organize-btn', '[data-cmd="ocr.recognize"]', '#find-btn', '[data-cmd=save]', '#theme-btn', '[data-cmd=open]'].map((q) => document.querySelector('#titlebar ' + q).disabled).join());
  assert(off === 'true,true,true,true,false,false', 'no document: Organize, OCR, Find and Save off, the switch and Open on: ' + off);
  const e2 = u.errors();
  await u.close();
  assert(!e2.length, 'console errors: ' + e2.join('\n'));
};
