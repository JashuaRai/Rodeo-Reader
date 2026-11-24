// The open editor's text runs past its page, so the editor may not be left: opening another PDF (the
// Open command, a file from outside the page, two at once), a tab click and next/previous tab are each
// refused once, with the warning, and the window stays responsive. The opened files wait in the tab
// bar; once the text fits they come to the front on a click.
// (Before: the open retried the refused switch through resolved promises for ever: the window froze.)
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { assert } from './lib_editboxes.mjs';
import { editorText } from './lib_edit.mjs';
import { TMP } from '../tmp.mjs';

const made = async (name, text) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([612, 792]);
  p.drawText(text, { x: 60, y: 30, size: 11, font: f });
  writeFileSync(TMP + name, await d.save());
  return TMP + name;
};
export default async ({ launch }) => {
  const src = await made('p415.pdf', 'Signature completed.'), B = await made('p415-b.pdf', 'Second file.'), C = await made('p415-c.pdf', 'Third file.'), D = await made('p415-d.pdf', 'Fourth file.');
  const t = await launch(src);
  // (a frozen renderer answers nothing: every question has a time limit)
  const ask = (fn, arg, ms = 8000) => Promise.race([t.eval(fn, arg), new Promise((_, no) => setTimeout(() => no(new Error('the window does not answer')), ms))]);
  const until = async (fn, what, ms = 10000) => { for (const t0 = Date.now(); !(await fn()); await new Promise((r) => setTimeout(r, 50))) assert(Date.now() - t0 < ms, what); };
  const state = () => ask(() => { const a = window.__ls; return { open: a.editor.isOpen, name: a.doc.name, tabs: a.tabs.map((x) => x.doc?.name), toast: document.querySelector('#toast').hidden ? '' : document.querySelector('#toast').textContent }; });
  const quiet = () => ask(() => void (document.querySelector('#toast').hidden = true));
  await t.tool('text');
  await t.idle(300);
  await t.click(0, 70, 759);
  await t.eval(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.text-editor')); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); });
  for (const s of ['first added', 'second added', 'third added']) (await t.win.keyboard.press('Enter'), await t.type(s));
  await until(() => ask(() => !!window.__ls.editor.active?.offPage), 'the editor says its text runs past the page');
  const refused = async (what, n) => {
    await until(async () => { const s = await state(); return /past the edge/.test(s.toast) && s.tabs.length === n; }, `${what}: the warning, the file in the tab bar`);
    const s = await state();
    assert(s.open && s.name === 'p415.pdf', `${what}: the editor stays: ${JSON.stringify(s)}`);
    assert(/third added/.test(await editorText(t)), `${what}: what was typed is still there`);
    await quiet();
  };
  await ask((p) => void window.__ls.openPath(p), B);
  await refused('open', 2);
  await ask(([c, d]) => void (window.__ls.openExternal(c), window.__ls.openExternal(d)), [C, D]);
  await refused('two files from outside', 4);
  const tab = (k) => ask((k) => { const e = document.querySelectorAll('#tabs .tab')[k], r = e.getBoundingClientRect(); return [r.left + 30, r.top + r.height / 2]; }, k);
  await t.win.mouse.click(...(await tab(1)));
  await refused('a tab click', 4);
  for (const cmd of ['nextTab', 'prevTab']) (await ask((c) => void window.__ls.run(c), cmd), await refused(cmd, 4));
  await ask(() => window.__ls.run('closeTab'));
  await refused('close tab', 4);
  // (nothing waits: an edit and a key go through)
  await t.type('!');
  assert(/third added!/.test(await editorText(t)), 'typing goes on');
  for (let i = 0; i < 27; i++) await t.win.keyboard.press('Backspace');
  await until(() => ask(() => !window.__ls.editor.active?.offPage), 'it fits');
  await t.win.mouse.click(...(await tab(2)));
  await until(async () => (await state()).name === 'p415-c.pdf', 'a tab click shows the file opened behind the editor');
  assert(await ask(() => !window.__ls.editor.isOpen && /first/.test(JSON.stringify(window.__ls.tabs[0].doc.pages[0].objects))), 'the edit was committed');
  await ask((p) => window.__ls.openPath(p), B);
  assert((await state()).tabs.length === 5, 'opening works again');
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
