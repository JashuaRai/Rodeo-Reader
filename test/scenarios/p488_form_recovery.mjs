// Fill Form's values are in the recovery journal: the renderer is killed with the caret still in a
// field, and the window comes back with the fields as they were typed, Edited.
import { profile, settled, killRenderer, messages, saveHere, inPage, until, assert } from './lib_recovery.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const userData = profile('p488'), file = TMP + 'p488.pdf', out = TMP + 'p488-out.pdf';
  const d = await PDFDocument.create(), p = d.addPage([612, 792]), f = d.getForm();
  f.createTextField('Name').addToPage(p, { x: 100, y: 700, width: 200, height: 18 });
  f.createCheckBox('Agree').addToPage(p, { x: 100, y: 660, width: 14, height: 14 });
  writeFileSync(file, await d.save());
  const t = await launch(file, { userData });
  await t.win.waitForFunction(() => window.__ls.tool === 'form' && window.__ls.formMode.ready() && document.querySelector('.form-input'), null, { polling: 10 });
  await t.win.locator('.form-input[type=checkbox]').click();
  await t.win.locator('.form-input').first().click();
  await t.type('Ann Example');
  await t.idle(600);
  await settled(t);
  await killRenderer(t);
  await until(() => inPage(t, () => /opened again/.test(document.getElementById('modal-root').textContent)), 'the message');
  await messages(t);
  await inPage(t, () => document.querySelector('#modal-root [data-ok]').click());
  assert(await inPage(t, () => window.__ls.features.docDirty(window.__ls.doc)), 'not Edited');
  await saveHere(t, out);
  const g = (await PDFDocument.load(readFileSync(out))).getForm();
  assert(g.getTextField('Name').getText() === 'Ann Example' && g.getCheckBox('Agree').isChecked(), 'the fields were not restored');
};
