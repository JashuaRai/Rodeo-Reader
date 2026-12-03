// Text outside its page is never committed: Done, a click elsewhere, another tool, Save, Export, a
// page command and a tab switch all leave the editor open with a warning; Cancel discards it, and
// making it fit commits it. Text over other content inside the page commits; a line printed past the
// edge stays editable. Opening and closing a box unchanged at the history limit takes no Undo step.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { assert } from './lib_editboxes.mjs';
import { select, editorText } from './lib_edit.mjs';
import { TMP } from '../tmp.mjs';

const state = (t) => t.eval(() => ({ open: window.__ls.editor.isOpen, objs: window.__ls.doc.pages[0].objects.length, undo: window.__ls.history.undoStack.length, tool: window.__ls.tool, warn: /past the edge/.test(document.querySelector('#panel [data-offpage]')?.textContent || ''), toast: document.querySelector('#toast').hidden ? '' : document.querySelector('#toast').textContent, pages: window.__ls.doc.pages.length }));
export default async ({ launch }) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([612, 792]), p2 = d.addPage([612, 792]);
  p.drawText('Resident rested in the early hours.', { x: 60, y: 692, size: 11, font: f });
  p.drawText('Footer 8832 below it', { x: 60, y: 660, size: 11, font: f });
  p.drawText('Signature completed.', { x: 60, y: 30, size: 11, font: f });
  p.drawText('A line set past the right edge of its page, as a wide 0417 record prints and on and on', { x: 300, y: 400, size: 11, font: f });
  p2.drawText('Second page', { x: 60, y: 700, size: 11, font: f });
  const src = TMP + 'p404.pdf';
  writeFileSync(src, await d.save());
  const t = await launch(src);
  await t.tool('text');
  await t.idle(300);
  const openAt = async (x, y) => { await t.click(0, x, y); assert((await state(t)).open, `opens at ${x}, ${y}`); };
  // --- three lines added at the bottom of the page: the last ones would land under it ---
  await openAt(70, 759);
  await t.eval(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.text-editor')); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); });
  for (const s of ['first added', 'second added', 'third added']) (await t.win.keyboard.press('Enter'), await t.type(s));
  await t.idle(100);
  const ways = {
    Escape: () => t.key('Escape'), Done: () => t.eval(() => document.querySelector('#panel [data-pcmd=textDone]').click()), 'a click elsewhere': () => t.click(0, 400, 200),
    'a drag of another box': () => t.drag(0, [[58, 94], [120, 150]]), tool: () => t.eval(() => window.__ls.setTool('lasso')), 'Delete Page': () => t.eval(() => window.__ls.run('deletePage')),
    Save: () => t.eval(() => window.__ls.run('save')), Export: () => t.eval(() => window.__ls.run('exportFlat')), Organize: () => t.eval(() => window.__ls.run('organize.toggle')), 'New Tab': () => t.eval(() => window.__ls.run('newTab')),
  };
  for (const [what, fn] of Object.entries(ways)) {
    await t.eval(() => (document.querySelector('#toast').hidden = true));
    await fn();
    await t.idle(100);
    const s = await state(t);
    assert(s.open && s.warn && s.tool === 'text' && s.pages === 2 && s.undo === 1, `${what}: refused, the editor open, warned: ${JSON.stringify(s)}`);
    assert(/past the edge/.test(s.toast), `${what}: says why: ${s.toast}`);
  }
  assert(/third added/.test(await editorText(t)), 'what was typed is still there');
  await t.eval(() => document.querySelector('#panel [data-pcmd=textCancel]').click());
  await t.idle(100);
  let s = await state(t);
  assert(!s.open && !s.objs && !s.undo, 'Cancel discards it, no Undo step: ' + JSON.stringify(s));
  // --- made to fit: it commits ---
  await openAt(70, 759);
  await t.eval(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.text-editor')); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); });
  for (const w of ['one', 'two', 'three']) (await t.win.keyboard.press('Enter'), await t.type(w));
  await t.key('Escape');
  assert((await state(t)).open, 'refused with three lines');
  for (let i = 0; i < 10; i++) await t.win.keyboard.press('Backspace');
  await t.key('Escape');
  s = await state(t);
  assert(!s.open && s.objs === 1 && s.undo === 1, 'two lines less, it commits: ' + JSON.stringify(s));
  // --- over other text inside the page: it commits ---
  await openAt(70, 97);
  const text = await editorText(t);
  await select(t, text.length, text.length);
  for (const w of ['over', 'the footer']) (await t.win.keyboard.press('Enter'), await t.type(w));
  await t.key('Escape');
  s = await state(t);
  assert(!s.open && s.objs === 2, 'over other content it commits: ' + JSON.stringify(s));
  // --- a line printed past the edge: one digit changed ---
  await openAt(320, 389);
  const at = (await editorText(t)).indexOf('0417');
  await select(t, at, at + 1);
  await t.type('8');
  await t.key('Escape');
  s = await state(t);
  assert(!s.open && s.objs === 3 && s.undo === 3, 'a line printed past the edge commits: ' + JSON.stringify(s));
  await openAt(320, 389);
  await t.win.keyboard.press('Home');
  await t.type('longer ');
  assert(await t.eval(() => window.__ls.editor.active.obj.wrap && !window.__ls.editor.offPage()), 'typing beyond the edge wraps the line into the page');
  await t.key('Escape');
  assert(!(await state(t)).open, 'the wrapped line commits');
  // --- 300 Undo steps: a box opened and closed unchanged, or cancelled, costs none; a change costs the oldest ---
  const ids = await t.eval(async () => {
    const a = window.__ls, pg = a.doc.pages[1];
    while (a.history.undoStack.length < 300) (a.history.push(), (pg.objects = [...pg.objects]));
    return a.history.undoStack.map((x) => x.id);
  });
  const depth = () => t.eval(() => window.__ls.history.undoStack.map((x) => x.id));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  await openAt(70, 132);
  await t.key('Escape');
  assert(same(await depth(), ids), 'opened and closed unchanged: every step is still there');
  await openAt(70, 132);
  await t.type('x');
  await t.eval(() => document.querySelector('#panel [data-pcmd=textCancel]').click());
  await t.idle(100);
  assert(same(await depth(), ids), 'cancelled: every step is still there');
  await openAt(70, 132);
  await t.type('x');
  await t.key('Escape');
  const now = await depth();
  assert(now.length === 300 && same(now.slice(0, 299), ids.slice(1)), 'changed: the oldest step makes room');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(100);
  assert((await depth()).length === 299, 'and Undo takes it back');
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
