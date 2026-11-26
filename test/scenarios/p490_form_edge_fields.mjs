// Fill Form on the fields real files get wrong: widgets with no name (each its own value), a widget
// the form's field list leaves out (saved all the same), a form with an owner password (saved
// readable), arrow keys on a radio button (they scroll, the answer stays), and Save then Close
// with the caret still in a field (no "the edit was not applied").
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { PDFDocument, PDFName, PDFArray, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';

const ok = (v, what) => { if (!v) throw new Error(what); };
const words = (path) => execFileSync('pdftotext', ['-layout', path, '-'], { encoding: 'utf8' });

async function edgePdf(path) {
  const d = await PDFDocument.create(), font = await d.embedFont(StandardFonts.Helvetica), f = d.getForm(), p = d.addPage([612, 792]);
  const add = (name, y) => { const x = f.createTextField(name); x.addToPage(p, { x: 100, y, width: 200, height: 18, font, borderWidth: 0 }); return x; };
  for (const [n, y] of [['u1', 700], ['u2', 660]]) add(n, y).acroField.dict.delete(PDFName.of('T')); // (no name)
  const orphan = add('Orphan', 620);
  const list = f.acroForm.dict.lookup(PDFName.of('Fields'), PDFArray);
  list.remove(list.asArray().findIndex((r) => r === orphan.acroField.ref)); // (on the page, not in the list)
  add('Name', 580);
  const r = f.createRadioGroup('Plan');
  r.addOptionToPage('Home', p, { x: 100, y: 540, width: 14, height: 14 });
  r.addOptionToPage('Care', p, { x: 160, y: 540, width: 14, height: 14 });
  const g = f.createRadioGroup('Shift'); // (a group with no name: still one group)
  g.addOptionToPage('Day', p, { x: 100, y: 500, width: 14, height: 14 });
  g.addOptionToPage('Night', p, { x: 160, y: 500, width: 14, height: 14 });
  g.acroField.dict.delete(PDFName.of('T'));
  writeFileSync(path, await d.save({ updateFieldAppearances: false }));
}

export default async ({ launch }) => {
  const ready = (t) => t.win.waitForFunction(() => window.__ls.tool === 'form' && window.__ls.formMode.ready() && document.querySelector('.form-input'), null, { polling: 10, timeout: 20000 });
  const inputs = (t) => t.win.locator('.form-input');
  const src = TMP + 'p490.pdf', locked = TMP + 'p490_locked.pdf', out = TMP + 'p490_out.pdf';
  await edgePdf(src);
  execFileSync('qpdf', ['--encrypt', '', 'owner', '256', '--', src, locked]); // (opens without a password)

  for (const file of [src, locked]) {
    const t = await launch(file);
    await ready(t);
    ok((await inputs(t).count()) === 8, 'eight fields: ' + (await inputs(t).count()));
    await inputs(t).nth(0).click();
    await t.win.keyboard.type('Bob');
    await inputs(t).nth(2).click();
    await t.win.keyboard.type('Zed');
    ok((await inputs(t).nth(1).inputValue()) === '', 'a nameless field keeps its own value: ' + (await inputs(t).nth(1).inputValue()));
    // a radio's answer stays through the arrow keys
    await inputs(t).nth(3).click();
    await t.win.keyboard.type('Ann');
    const home = t.win.locator('.form-input[type=radio]').nth(0);
    await home.click();
    await t.idle(100);
    const plan = await t.eval(() => window.__ls.doc.pages[0].formEdits.Plan);
    await t.key('ArrowRight');
    await t.key('ArrowDown');
    await t.idle(200);
    ok((await t.eval(() => window.__ls.doc.pages[0].formEdits.Plan)) === plan && (await home.isChecked()), 'the arrows changed the answer');
    const shift = t.win.locator('.form-input[type=radio]');
    await shift.nth(2).click();
    await shift.nth(3).click();
    await t.idle(200);
    ok(!(await shift.nth(2).isChecked()) && (await shift.nth(3).isChecked()), 'a nameless group has one answer');
    await t.save(out);
    const back = await launch(out);
    await ready(back);
    const saved = back.win.locator('.form-input[type=radio]');
    const states = await saved.evaluateAll((els) => els.map((e) => e.checked));
    ok(JSON.stringify(states) === '[true,false,false,true]', 'saved radios: ' + states);
    await back.close();
    const w = words(out);
    ok((w.match(/Bob/g) || []).length === 1 && /Zed/.test(w) && /Ann/.test(w), 'saved: ' + w);
    ok(!/Encrypt/.test(execFileSync('qpdf', ['--show-encryption', out], { encoding: 'utf8' }).replace('File is not encrypted', '')), 'saved without the password');
    const errs = t.errors().filter((l) => !/Unknown field name|parse invalid object|Invalid object ref/.test(l)); // (pdf.js on the nameless ones; pdf-lib reading any owner-locked file, saved fine)
    ok(!errs.length, 'console: ' + errs.join('\n'));
    await t.close();
  }

  // Save, then Close with the caret still in the field: nothing left to apply, nothing said about it
  const t = await launch(src);
  await ready(t);
  await inputs(t).nth(3).click();
  await t.win.keyboard.type('Cy');
  await t.eval(() => window.__ls.run('save'));
  await t.win.waitForFunction(() => window.__ls.history.stateId === window.__ls.savedTop, null, { polling: 50, timeout: 20000 });
  await t.eval(() => { window.toasts = []; new MutationObserver(() => window.toasts.push(document.getElementById('toast').textContent)).observe(document.getElementById('toast'), { childList: true, characterData: true, subtree: true, attributes: true }); });
  await t.eval(() => window.__ls.run('closeTab'));
  await t.idle(500);
  const said = await t.eval(() => window.toasts);
  ok(!said.some((s) => /not applied/.test(s)), 'closing said: ' + said);
  ok(/Cy/.test(words(src)), 'the saved file has it');
  await t.close();
};
