// A scan's full-width heading, and a full-width paragraph under its columns, are boxes of their
// own: chained to a column, their box covered the other one. A long paragraph stays one box.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { TMP } from '../tmp.mjs';

const W = 612, H = 792, ROWS = 12;
export default async ({ launch }) => {
  const setup = await launch();
  const pictures = await setup.eval(([W, H, ROWS]) => {
    const words = 'review notes about the weekly schedule were copied into this binder after each visit and signed by staff on duty'.split(' ');
    const text = (i, n) => Array.from({ length: n }, (_, k) => words[(i * 5 + k) % words.length]).join(' ');
    const draw = (lines) => {
      const c = Object.assign(document.createElement('canvas'), { width: W * 3, height: H * 3 }), g = c.getContext('2d');
      g.fillStyle = '#f6f5f2';
      g.fillRect(0, 0, c.width, c.height);
      g.scale(3, 3);
      g.fillStyle = '#333';
      g.font = '11px "Courier New"';
      for (const [x, y, s] of lines) g.fillText(s, x, y);
      return c.toDataURL();
    };
    const columns = Array.from({ length: ROWS }, (_, i) => [[60, 114 + 14 * i, text(i, 5).slice(0, 32)], [330, 114 + 14 * i, text(i + 7, 5).slice(0, 32)]]).flat();
    return [
      draw([[60, 100, 'QUARTERLY SUMMARY OF THE INSPECTION BINDER FOR EVERY UNIT'], ...columns, ...[0, 1, 2, 3].map((i) => [60, 114 + 14 * (ROWS + i), text(i + 2, 20).slice(0, 73)])]),
      draw(Array.from({ length: 42 }, (_, i) => [60, 80 + 15 * i, text(i, 20).slice(0, 70)])),
    ];
  }, [W, H, ROWS]);
  await setup.close();
  const pdf = await PDFDocument.create();
  for (const png of pictures) pdf.addPage([W, H]).drawImage(await pdf.embedPng(png), { x: 0, y: 0, width: W, height: H });
  const file = TMP + 'scan-heading-columns.pdf';
  writeFileSync(file, await pdf.save());

  const t = await launch(file);
  await t.eval(() => window.__lsOcr.start(window.__ls.doc.pages).promise);
  await t.tool('text');
  await t.eval(async () => (await import('./js/textmodel.js')).textModelFor(window.__ls, window.__ls.doc.pages[0]));
  await t.win.waitForFunction(() => !window.__lsEditBoxes.busy() && window.__lsEditBoxes.boxes(0)?.length);
  const boxes = await t.eval(() => window.__lsEditBoxes.boxes(0).map(({ x, y, w, h, ids }) => ({ x, y, w, h, n: ids.length })));
  console.log(JSON.stringify(boxes));
  for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
    const over = [Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)];
    assert.ok(over[0] <= 0 || over[1] <= 4, `boxes cover each other: ${JSON.stringify([a, b])}`);
  }
  const big = boxes.filter((b) => b.n === ROWS);
  assert.ok(big.length === 2 && big.every((b) => b.w < 260), 'each column one box: ' + JSON.stringify(boxes));
  // the gap under the heading, over the right column: a click there opens the right column
  const right = await t.eval(([x, y]) => window.__lsEditBoxes.clickBox(0, x, y), [400, 114 + 14 * 5 - 3]);
  assert.ok(right.x > 320 && right.h > 14 * (ROWS - 1) - 4, JSON.stringify(right));
  await t.click(0, 400, 114 + 14 * 5 - 3);
  const open = await t.eval(() => window.__ls.editor.active?.obj.lines.length);
  assert.ok(open >= 1, 'the right column opens');
  await t.key('Escape');

  await t.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[1], false));
  const para = await t.eval(async () => {
    const p = window.__ls.doc.pages[1], m = await (await import('./js/textmodel.js')).textModelFor(window.__ls, p);
    return m.blocks.map((b) => b.lines.length);
  });
  assert.deepEqual(para, [42], 'the long paragraph is one block');
};
