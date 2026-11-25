import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const doc = await PDFDocument.create(), p = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const right = 180;
  for (const [text, y] of [['Upper line', 652], ['Lower line', 646]]) {
    p.drawText(text, { x: right - font.widthOfTextAtSize(text, 12), y, font, size: 12 });
  }
  p.drawText('1', { x: right, y: 649.2, font, size: 7 });
  const file = TMP + 'raised-mark-two-lines.pdf';
  writeFileSync(file, await doc.save());

  const t = await launch(file);
  const lines = await Promise.race([
    t.eval(async () => {
      const { getTextModel } = await import('./js/textmodel.js');
      const app = window.__ls;
      const model = await getTextModel(app, app.doc.pages[0]);
      return model.lines.map((line) => ({ text: line.text, marks: line.marks.map((m) => m.base) }));
    }),
    new Promise((_, reject) => setTimeout(() => reject(Error('Nearby lines kept exchanging a small mark')), 5000).unref()),
  ]);
  assert.equal(lines.length, 2);
  assert.deepEqual(lines.find((line) => line.text.includes('Upper')).marks, []);
  const lower = lines.find((line) => line.text.includes('Lower'));
  assert.match(lower.text, /1$/);
  assert.equal(lower.marks.length, 1);
  assert.ok(Math.abs(lower.marks[0] - 142.8) < 0.01);
};
