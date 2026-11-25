import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const pdf = await PDFDocument.create(), page = pdf.addPage([480, 540]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const rows = [
    ['Workshop inspection', 70, bold],
    ['The left panel was checked.', 81, font],
    ['The right panel was checked.', 92, font],
    ['Follow-up', 109, bold],
    ['The parts order is ready.', 120, font],
  ];
  for (const [text, y, face] of rows) page.drawText(text, { x: 48, y: 540 - y, font: face, size: 9 });
  const file = TMP + 'unchanged-leading.pdf';
  writeFileSync(file, await pdf.save());
  const t = await launch(file, { dpr: 2 });
  await t.eval(() => window.__ls.setZoom(2.6));
  await t.tool('text');
  await t.win.locator('.page .eb-text').first().waitFor();
  await t.win.addStyleTag({ content: '.text-box::before, .eb-layer, .text-hover, .ed-h { visibility: hidden !important; }' });
  const a = await t.pt(0, 46, 58), b = await t.pt(0, 190, 125);
  const clip = { x: Math.ceil(a.x), y: Math.ceil(a.y), width: Math.floor(b.x - a.x), height: Math.floor(b.y - a.y) };
  const ink = () => t.win.screenshot({ clip, caret: 'hide' });
  const original = await ink();
  await t.click(0, 67, 89);
  assert.ok(await t.eval(() => window.__ls.editor.isOpen), 'the printed box opened');
  assert.ok((await ink()).equals(original), 'clicking printed text leaves the page pixels in place');
  const baselines = () => t.eval(() => window.__ls.editor.previewLines().map((l) => l.base));
  const originalBases = await baselines();
  assert.deepEqual(originalBases, rows.map(([, y]) => y));
  await t.eval(() => {
    const editor = window.__ls.editor.active.el;
    const row = [...editor.children].find((e) => e.textContent.includes('right panel'));
    const first = document.createTreeWalker(row, NodeFilter.SHOW_TEXT).nextNode();
    const selection = getSelection();
    selection.setBaseAndExtent(first, 4, row.nextElementSibling, 0);
  });
  await t.type('rear panel was checked.');
  await t.idle();
  assert.deepEqual(await baselines(), originalBases, 'replacing a word preserves the section gap and the other baselines');
  await t.key('Meta+Enter');
  const edited = await ink();
  assert.ok(!edited.equals(original), 'the edit changed the page');
  await t.click(0, 67, 89);
  assert.ok((await ink()).equals(edited), 'reopening an edited box preserves its ink and spacing');
  await t.key('Escape');
};
