import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { addPatches } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([500, 400]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const size = 16;
  page.drawText('Before highlight this', { x: 55, y: 315, size, font });
  page.drawText('and this after', { x: 55, y: 290, size, font });
  const path = TMP + 'p493.pdf';
  writeFileSync(path, await doc.save());
  const t = await launch(path);
  await t.win.waitForSelector('.page-text span', { timeout: 5000 });
  const x = (text) => 55 + font.widthOfTextAtSize(text, size);
  await t.drag(0, [[x('Before '), 80], [x('Before highlight this'), 80], [x('and this'), 105]]);
  await t.key('Meta+c');
  const result = await t.eval(() => ({
    text: window.__ls.testClip.text, tool: window.__ls.tool,
    open: window.__ls.editor.isOpen, dirty: !!document.querySelector('.tab.dirty'),
  }));
  assert.deepEqual(result, { text: 'highlight this\nand this', tool: 'move', open: false, dirty: false });
  await t.key('Escape');
  assert.equal(await t.eval(() => getSelection().toString()), '');
  await t.win.locator('#find-q').focus();
  await t.key('Meta+v');
  assert.equal(await t.win.locator('#find-q').inputValue(), 'highlight this and this');
  await addPatches(t, 0, [{ x: 53, y: 67, w: x('Before') - 53, h: 22 }]);
  await t.win.waitForFunction(() => document.querySelector('.page-text')?.textContent.trimStart().startsWith('highlight this'), null, { timeout: 5000 });
  await t.tool('hand');
  assert.equal(await t.win.locator('.page-text').count(), 0);
};
