// Closing or quitting while the open editor's text runs past its page: that warning comes first, no
// question about saving, and the editor keeps its text. Made to fit, the question names the document;
// Cancel there keeps what was typed.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { assert } from './lib_editboxes.mjs';
import { editorText } from './lib_edit.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([612, 792]);
  p.drawText('Signature completed.', { x: 60, y: 30, size: 11, font: f });
  const src = TMP + 'p411.pdf';
  writeFileSync(src, await d.save());
  const t = await launch(src);
  const until = async (fn, what, ms = 10000) => { for (const t0 = Date.now(); !(await fn()); await new Promise((r) => setTimeout(r, 50))) assert(Date.now() - t0 < ms, what); };
  await t.app.evaluate(({ dialog }) => { globalThis.asked = []; dialog.showMessageBoxSync = (w, o) => (globalThis.asked.push(o.message), 2); });
  const asked = () => t.app.evaluate(() => globalThis.asked.splice(0));
  const state = () => t.eval(() => ({ open: window.__ls.editor.isOpen, off: !!window.__ls.editor.active?.offPage, undo: window.__ls.history.undoStack.length, toast: document.querySelector('#toast').hidden ? '' : document.querySelector('#toast').textContent }));
  await t.tool('text');
  await t.idle(300);
  await t.click(0, 70, 759);
  await t.eval(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.text-editor')); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); });
  for (const s of ['first added', 'second added', 'third added']) (await t.win.keyboard.press('Enter'), await t.type(s));
  await until(async () => (await state()).off, 'the editor says its text runs past the page');
  const ways = { close: ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close(), quit: ({ app }) => app.quit() };
  for (let k = 0; k < 2; k++) for (const [what, fn] of Object.entries(ways)) {
    await t.eval(() => (document.querySelector('#toast').hidden = true));
    await t.app.evaluate(fn);
    await until(async () => /past the edge/.test((await state()).toast), `${what}: the warning`);
    await t.idle(300);
    const s = await state();
    assert(s.open && s.undo === 1, `${what}: the editor stays open: ${JSON.stringify(s)}`);
    assert(!(await asked()).length, `${what}: no question before it`);
    assert(/third added/.test(await editorText(t)), `${what}: what was typed is still there`);
  }
  // made to fit: the question, by name
  for (let i = 0; i < 26; i++) await t.win.keyboard.press('Backspace');
  await until(async () => !(await state()).off, 'it fits');
  await t.app.evaluate(ways.close);
  let q = [];
  await until(async () => (q.push(...(await asked())), q.length), 'the question');
  await t.idle(300);
  assert(q.length === 1 && /p411\.pdf/.test(q[0]), 'named, once: ' + JSON.stringify(q));
  const left = await t.eval(() => window.__ls.editor.isOpen ? document.querySelector('.text-editor').innerText : window.__ls.doc.pages[0].objects[0]?.lines.map((l) => l.runs.map((r) => r.text).join('')).join('\n'));
  assert(/first/.test(left || ''), 'Cancel keeps what was typed: ' + left);
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
