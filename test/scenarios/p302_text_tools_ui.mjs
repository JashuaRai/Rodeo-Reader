// W5-I Part 1: the two tools in the UI. The Add Text button sits right under the Text button
// with its own icon and tooltip; T picks Edit Text, ⇧T Add Text; the Tools menu has both;
// the hint line, the panel and the shortcut sheet say what each does; the tutorial and README
// follow.
import { readFileSync } from 'node:fs';
import { assert } from './lib_blocks.mjs';

export default async ({ launch }) => {
  const t = await launch('test/fixtures/invoice.pdf');
  const ui = await t.eval(() => {
    const b = [...document.querySelectorAll('#tools .tool[data-tool]')].map((x) => x.dataset.tool);
    const add = document.querySelector('#tools .tool[data-tool="addtext"]');
    return { order: b, title: add?.title, icon: add?.querySelector('svg')?.innerHTML.length || 0, textIcon: document.querySelector('#tools .tool[data-tool="text"] svg')?.innerHTML };
  });
  assert(ui.order.indexOf('addtext') === ui.order.indexOf('text') + 1, 'Add Text is right under Text: ' + ui.order);
  assert(/Add Text/.test(ui.title) && /⇧T/.test(ui.title) && ui.icon > 0, 'its tooltip and icon: ' + JSON.stringify(ui));
  for (const height of [900, 680]) {
    await t.win.setViewportSize({ width: 1440, height });
    const tops = await t.eval(() => [...document.querySelectorAll('#tools .tool')].map((b) => b.getBoundingClientRect().top));
    const step = tops[2] - tops[0];
    assert(step > 0 && tops.every((y, i) => y === tops[0] + Math.floor(i / 2) * step), `Tool pairs have even row spacing at height ${height}: ${tops}`);
  }
  await t.win.setViewportSize({ width: 1440, height: 900 });
  // the shortcut sheet
  await t.tool('move');
  await t.eval(() => void window.__ls.run('help.shortcuts'));
  await t.win.waitForSelector('.modal .keys');
  const qs = await t.eval(() => document.querySelector('.modal .keys').textContent);
  assert(/Add a new text box\s*⇧T/.test(qs), 'the sheet: ⇧T adds a text box: ' + qs.slice(0, 300));
  await t.key('Escape');
  // keys
  await t.eval(() => document.getElementById('viewport').focus());
  await t.key('Shift+t');
  assert(await t.eval(() => window.__ls.tool) === 'addtext', '⇧T: Add Text');
  assert(await t.eval(() => document.querySelector('#tools .tool[data-tool="addtext"]').classList.contains('active')), 'its button is active');
  const hintA = await t.eval(() => document.getElementById('status-hint').textContent);
  assert(/Click to place a new text box/.test(hintA), 'Add Text hint: ' + hintA);
  assert(/Add text/.test(await t.eval(() => document.getElementById('panel').textContent)), 'Add Text panel');
  await t.key('t');
  assert(await t.eval(() => window.__ls.tool) === 'text', 'T: Edit Text');
  const hintE = await t.eval(() => document.getElementById('status-hint').textContent);
  assert(/Click text to edit it/.test(hintE) && /Drag a box.s edge to move it/.test(hintE) && /Add Text/.test(hintE), 'Edit Text hint: ' + hintE);
  // a click on the button picks the tool
  await t.eval(() => document.querySelector('#tools .tool[data-tool="addtext"]').click());
  assert(await t.eval(() => window.__ls.tool) === 'addtext', 'the button picks Add Text');
  // the Tools menu
  const menu = await t.app.evaluate(({ Menu }) => {
    const tools = Menu.getApplicationMenu().items.find((i) => i.label === 'Tools');
    return tools.submenu.items.map((i) => i.label);
  });
  const ei = menu.findIndex((l) => l.startsWith('Edit Text')), ai = menu.findIndex((l) => l.startsWith('Add Text'));
  assert(ei >= 0 && ai === ei + 1, 'Tools menu: Add Text under Edit Text: ' + JSON.stringify(menu));
  await t.tool('move');
  await t.app.evaluate(({ Menu, BrowserWindow }) => {
    const tools = Menu.getApplicationMenu().items.find((i) => i.label === 'Tools');
    tools.submenu.items.find((i) => i.label.startsWith('Add Text')).click(undefined, BrowserWindow.getAllWindows()[0]);
  });
  await t.idle(200);
  assert(await t.eval(() => window.__ls.tool) === 'addtext', 'the menu item picks Add Text');
  // the View menu's Snap to Guides, checked by default
  const snap = await t.app.evaluate(({ Menu }) => {
    const v = Menu.getApplicationMenu().items.find((i) => i.label === 'View');
    const it = v.submenu.items.find((i) => i.label === 'Snap to Guides');
    return it && { checked: it.checked, type: it.type };
  });
  assert(snap?.checked && snap.type === 'checkbox', 'View ▸ Snap to Guides, checked: ' + JSON.stringify(snap));
  // the docs
  const tut = readFileSync(new URL('../../renderer/tutorial.html', import.meta.url), 'utf8');
  assert(/Add Text/.test(tut) && !/Click on empty space to add new text/.test(tut) && !/clicking it starts a new text box/.test(tut), 'tutorial: Add Text, no "empty space makes text"');
  const rd = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
  assert(!/clicking it starts a new text box/.test(rd) && /Add Text/.test(rd), 'README follows');
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
