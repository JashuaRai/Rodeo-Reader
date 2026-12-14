import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { clip, closePath, endPath, lineTo, moveTo, PDFDocument, popGraphicsState, pushGraphicsState, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const scan = await doc.embedJpg(readFileSync(new URL('../fixtures/scanned_page.jpg', import.meta.url)));
  page.pushOperators(pushGraphicsState(), moveTo(35, 500), lineTo(550, 500), lineTo(550, 650), lineTo(35, 670), closePath(), clip(), endPath());
  page.drawImage(scan, { x: 0, y: 0, width: 612, height: 792 });
  page.pushOperators(popGraphicsState());
  page.drawText('Printed heading', { x: 70, y: 720, size: 14, font: await doc.embedFont(StandardFonts.Helvetica) });
  page.drawRectangle({ x: 110, y: 390, width: 22, height: 8 });
  const file = TMP + 'p502.pdf';
  writeFileSync(file, await doc.save());

  const t = await launch(file);
  await t.app.evaluate(({ ipcMain }) => {
    globalThis.__ocrCalls = 0;
    const recognize = ipcMain._invokeHandlers.get('ocr');
    ipcMain._invokeHandlers.set('ocr', (...args) => {
      globalThis.__ocrCalls++;
      return recognize(...args);
    });
  });
  const ocrCalls = () => t.app.evaluate(() => globalThis.__ocrCalls);

  await t.win.getByRole('button', { name: 'Edit Text', exact: true }).click();
  await t.click(0, 100, 67);
  assert.match((await t.editorText()).join(' '), /Printed heading/);
  await t.key('Escape');

  await t.click(0, 120, 397); // A vector mark inside the image bounds but outside its clip.
  assert.equal(await ocrCalls(), 0);
  assert.equal(await t.eval(() => window.__ls.editor.isOpen), false);

  await t.click(0, 120, 185);
  assert.ok(await t.eval(() => window.__ls.editor.isOpen), 'clicking the clipped scan opens the editor');
  assert.match((await t.editorText()).join(' '), /Eleanor Whitfield/);
  assert.equal(await ocrCalls(), 1);
  const look = await t.eval(() => {
    const { current, editor } = window.__ls;
    return { sourceScale: current.images[0].scale, editScale: editor.active.obj.rasterScale, texture: editor.active.obj.texture };
  });
  assert.equal(look.editScale, look.sourceScale, 'the retyped ink uses the clipped image resolution');
  assert.ok(look.texture?.sigma >= 0.5, 'the retyped ink keeps the clipped image grain');
  assert.ok(await t.selectText('Eleanor'));
  await t.type('Margaret');
  await t.key('Escape');
  await t.click(0, 120, 185);
  assert.match((await t.editorText()).join(' '), /Margaret Whitfield/);
  assert.equal(await ocrCalls(), 1);
};
