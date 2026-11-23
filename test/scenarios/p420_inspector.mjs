// The inspector (features/inspector.js): closed with nothing to show, opened by a text tool, by a
// selected object and by ⌥⌘I (pinned, remembered); the page keeps its left edge in view when it
// opens and closes; a click that opens it moves nothing under the pointer until a double-click
// can't follow, and with room beside the page not at all; never during a press; a double-click's
// editor has the focus and the caret when it appears, and what is typed goes into it. The rail
// stays where it is throughout.
import { rmSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch }) => {
  const userData = TMP + 'profile-p420';
  rmSync(userData, { recursive: true, force: true });
  const t = await launch('test/fixtures/invoice.pdf', { userData });
  const see = () => t.eval(() => {
    const a = window.__ls, b = (id) => document.getElementById(id).getBoundingClientRect(), v = document.getElementById('viewport'), r = a.pageRectModel(0), vr = v.getBoundingClientRect();
    return { open: !document.getElementById('panel').hidden, rail: b('page-rail').left, vRight: vr.right, panel: b('panel').left, gap: r.left - vr.left, gapR: vr.left + v.clientWidth - r.right, pageLeft: r.left, w: r.width, title: document.querySelector('#panel h3')?.textContent || '' };
  });
  const zoom = async (z) => { await t.eval((z) => window.__ls.setZoom(z), z); await t.idle(250); };
  await zoom(1);
  let s = await see();
  const rail = s.rail;
  assert(!s.open && s.vRight === rail && Math.abs(s.gap - s.gapR) <= 1, 'Select, nothing selected: closed, the view ends at the rail: ' + JSON.stringify(s));

  // a text tool opens it, at several zooms: the page centred, or its left edge in view
  for (const z of [0.8, 1, 1.25, 1.6, 2.2]) {
    await zoom(z);
    await t.tool('move');
    await t.idle(200);
    const a = await see();
    await t.tool('text');
    await t.idle(200);
    const b = await see();
    assert(b.open && b.rail === rail && Math.abs(b.vRight - b.panel) <= 0.5 && /Edit text/.test(b.title), `${z}: Edit Text opens it, the rail stays: ` + JSON.stringify(b));
    assert(b.gapR >= -0.5 ? Math.abs(b.gap - b.gapR) <= 1.5 : a.gap < 0 ? Math.abs(b.gap - a.gap) <= 1 : b.gap >= -0.5 && b.gap <= 33, `${z}: the page in view, its left edge not cut off: ` + JSON.stringify([a, b]));
    await t.tool('hand');
    await t.idle(200);
    assert(!(await see()).open, `${z}: Hand closes it`);
  }

  // an object selected by a click (Select): nothing moves while a second press can follow
  await t.tool('move');
  await zoom(1.25);
  await t.eval(async () => {
    const c = document.createElement('canvas');
    c.width = 200; c.height = 100;
    const g = c.getContext('2d');
    g.fillStyle = '#2a62c8';
    g.fillRect(0, 0, 200, 100);
    await window.__ls.features.addImageObject(c, 100, 50, { page: window.__ls.doc.pages[0], x: 60, y: 40 });
    window.__ls.selectObject(null);
  });
  await t.idle(700);
  const before = await see();
  assert(!before.open, 'nothing selected: closed');
  let c = await t.pt(0, 110, 65);
  await t.win.mouse.move(c.x, c.y);
  await t.win.mouse.down();
  await t.win.waitForTimeout(500);
  let held = await see();
  assert(!held.open && held.pageLeft === before.pageLeft, 'the press held: still closed, the page where it was');
  await t.win.mouse.up();
  await t.win.waitForTimeout(60);
  const just = await t.eval(() => [!document.getElementById('panel').hidden, performance.now()]);
  assert(!just[0], 'right after the release: closed (a second press may follow)');
  await t.idle(600);
  s = await see();
  assert(s.open && s.title === 'Image' && s.gap >= 0 && s.gapR >= 0 && s.gap >= s.gapR, 'then open, the whole page in view, no further left than it has to be: ' + JSON.stringify([before, s]));
  // a drag of the object: no change under it
  const l0 = s.pageLeft;
  c = await t.pt(0, 110, 65);
  await t.win.mouse.move(c.x, c.y);
  await t.win.mouse.down();
  await t.win.mouse.move(c.x + 30, c.y + 20, { steps: 4 });
  assert((await see()).pageLeft === l0, 'dragging: the page stays');
  await t.win.mouse.up();
  await t.idle(500);
  assert((await see()).pageLeft === l0 && (await see()).open, 'dropped: the page where it was, still open');
  await t.key('Escape');
  await t.idle(600);
  s = await see();
  assert(!s.open && Math.abs(s.pageLeft - before.pageLeft) <= 1, 'deselected: closed, the page back in the middle: ' + JSON.stringify(s));

  // with room beside the page it does not move at all
  await zoom(0.8);
  const wide = await see();
  c = await t.pt(0, 140, 85);
  await t.win.mouse.click(c.x, c.y);
  await t.idle(700);
  s = await see();
  assert(s.open && s.title === 'Image' && Math.abs(s.pageLeft - wide.pageLeft) <= 0.5, 'room beside the page: it opens and the page stays put: ' + JSON.stringify([wide, s]));
  // zoomed until there is none: the page still whole, then back
  await zoom(1.4);
  s = await see();
  assert(s.gap >= -0.5, 'zoomed with it open: the left edge in view: ' + JSON.stringify(s));
  await zoom(0.8);
  await t.key('Escape');
  await t.idle(600);
  assert(Math.abs((await see()).pageLeft - wide.pageLeft) <= 0.5 && !(await see()).open, 'closed again, the page where it was');

  // a double-click on text with Select: the editor has the focus and the caret, what is typed lands
  await zoom(1.25);
  await t.tool('addtext');
  await t.idle(300);
  await t.click(0, 330, 690);
  await t.type('Approved for payment');
  await t.key('Escape');
  await t.key('Escape');
  await t.tool('move');
  await t.eval(() => window.__ls.selectObject(null));
  await t.idle(700);
  assert(!(await see()).open, 'nothing selected again: closed');
  const at = await t.eval(() => { const o = window.__ls.doc.pages[0].objects.at(-1); return [o.x + o.w / 2, o.y + o.h / 2]; });
  await t.dblclick(0, at[0], at[1]);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 15000, polling: 50 });
  await t.win.keyboard.type('Q');
  await t.idle(700);
  await t.win.keyboard.type('Z');
  const ed = await t.eval(() => ({ open: !document.getElementById('panel').hidden, title: document.querySelector('#panel h3').textContent, focus: !!document.activeElement?.closest('.text-editor'), text: document.querySelector('.text-editor').textContent, caret: getSelection().isCollapsed }));
  assert(ed.open && ed.title === 'Text' && ed.focus && ed.caret && /QZ/.test(ed.text), 'a double-click: the editor keeps the focus and the caret while the inspector comes: ' + JSON.stringify(ed));
  // the slider and its number: one value
  const sl = await t.eval(() => {
    const r = document.querySelector('#panel [data-t=spacing]'), n = r.closest('.slide').querySelector('.val');
    r.value = '0.1';
    r.dispatchEvent(new Event('input', { bubbles: true }));
    const shown = n.value;
    n.value = '5';
    n.dispatchEvent(new Event('change', { bubbles: true }));
    return { shown, back: r.value, sp: window.__ls.editor.currentStyle().spacing / window.__ls.editor.currentStyle().size };
  });
  assert(sl.shown === '10' && sl.back === '0.05' && Math.abs(sl.sp - 0.05) < 0.002, 'the slider shows its number, the number moves the slider: ' + JSON.stringify(sl));
  await t.eval(() => window.__ls.features.runCommand('textCancel')).catch(() => {});
  await t.eval(() => document.querySelector('#panel [data-pcmd=textCancel]')?.click());
  await t.idle(600);

  // × closes it for the tool; ⌥⌘I pins it, with the document's own page; the pin is remembered
  await t.tool('text');
  await t.idle(300);
  await t.win.click('#panel [data-pcmd=panelClose]');
  await t.idle(300);
  assert(!(await see()).open, '×: closed, Edit Text still the tool');
  await t.tool('addtext');
  await t.idle(300);
  assert((await see()).open, 'another tool: open again');
  await t.tool('move');
  await t.idle(300);
  const item = () => t.app.evaluate(({ Menu }) => { const v = Menu.getApplicationMenu().items.find((i) => i.label === 'View'); const it = v.submenu.items.find((i) => i.label === 'Inspector'); return it && [it.checked, it.accelerator]; });
  assert(JSON.stringify(await item()) === '[false,"CmdOrCtrl+Alt+I"]', 'View ▸ Inspector, unchecked, ⌥⌘I: ' + JSON.stringify(await item()));
  await t.win.click('#page-rail .inspector-btn');
  await t.idle(300);
  s = await see();
  assert(s.open && s.title === 'Document' && (await item())[0] === true && (await t.eval(() => document.querySelector('.inspector-btn').classList.contains('on'))), 'pinned: the document\'s name and pages: ' + JSON.stringify(s));
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  const t2 = await launch('test/fixtures/invoice.pdf', { userData });
  const p2 = await t2.eval(() => { const v = document.getElementById('viewport'), r = window.__ls.pageRectModel(0), vr = v.getBoundingClientRect(); return { open: !document.getElementById('panel').hidden, gap: r.left - vr.left, gapR: vr.left + v.clientWidth - r.right }; });
  assert(p2.open && p2.gap >= 0 && Math.abs(p2.gap - p2.gapR) <= 1, 'remembered: open at the next start, the page laid out beside it: ' + JSON.stringify(p2));
  // Save: solid blue only while there are unsaved changes
  const save = () => t2.eval(() => document.querySelector('[data-cmd=save]').classList.contains('unsaved'));
  assert(!(await save()), 'Save: nothing to save, not blue');
  await t2.eval(() => window.__ls.run('blankPage'));
  await t2.idle(300);
  assert(await save(), 'Save: unsaved changes, blue');
  await t2.eval(() => window.__ls.run('undo'));
  await t2.idle(300);
  assert(!(await save()), 'Save: undone, not blue');
  await t2.eval(() => window.__ls.run('view.inspector'));
  const e2 = t2.errors();
  await t2.close();
  assert(!e2.length, 'console errors: ' + e2.join('\n'));
};
