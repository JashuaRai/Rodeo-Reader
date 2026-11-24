// Two sizes in one ruled cell are one box (solid rules, dashed rows, a cell bounded by a fill); the
// same two lines in two cells, or with no walls around them, are two. A digit edited in either line
// leaves the other as printed.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { assert, showPage } from './lib_editboxes.mjs';
import { readPdf, compareLine, replaceIn } from './lib_fidelity.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([612, 792]);
  const put = (s, x, y, size = 11) => p.drawText(s, { x, y: 792 - y, size, font: f });
  const rule = (x0, y0, x1, y1, dash) => p.drawLine({ start: { x: x0, y: 792 - y0 }, end: { x: x1, y: 792 - y1 }, thickness: 0.5, ...(dash ? { dashArray: dash } : {}) });
  const table = (top, { dash, vert = true, shade = true } = {}) => {
    const cols = [56, 177, 294, 441], rows = [top, top + 23, top + 52, top + 75];
    if (shade) p.drawRectangle({ x: cols[1], y: 792 - rows[3], width: cols[2] - cols[1], height: 75, color: rgb(0.87, 0.92, 0.96) });
    if (vert) for (const x of cols) rule(x, rows[0], x, rows[3]);
    for (const [k, y] of rows.entries()) rule(cols[0], y, cols[3], y, k % 3 ? dash : null);
    for (const [k, [a, b]] of [['Morning 1001', 'Recorded 4123'], ['Evening 2002', 'Observe 5123'], ['Overnight 3003', 'Stable 6123']].entries()) {
      put(a, 62, rows[k] + 13), put(b, 183, rows[k] + 13);
      if (k === 1) put('Second line 0977', 183, rows[k] + 24, 9);
      put('Reviewed 700' + k, 317, rows[k] + 13);
    }
  };
  table(100);
  table(230, { dash: [3, 2] });
  table(360, { shade: false });
  // two rows of their own, a small line in the second
  for (const y of [500, 516, 531]) rule(56, y, 250, y);
  for (const x of [56, 250]) rule(x, 500, x, 531);
  put('Upper row 1200', 62, 512), put('Lower row 3400', 62, 526, 9);
  // no walls
  put('A heading 5501', 62, 600), put('its caption 6602', 62, 612, 8);
  const src = TMP + 'p405.pdf';
  writeFileSync(src, await d.save());
  const t = await launch(src);
  await t.tool('text');
  await showPage(t, 0);
  const boxes = await t.eval(() => [...new Set(window.__ls.doc.pages[0]._textModel.lines.map((l) => l.block))].map((b) => b.lines.map((l) => l.text)));
  const has = (...L) => boxes.some((b) => JSON.stringify(b) === JSON.stringify(L));
  assert(boxes.filter((b) => JSON.stringify(b) === JSON.stringify(['Observe 5123', 'Second line 0977'])).length === 3, 'one box per cell: ' + JSON.stringify(boxes));
  for (const s of ['Upper row 1200', 'Lower row 3400', 'A heading 5501', 'its caption 6602', 'Evening 2002', 'Reviewed 7001', 'Stable 6123']) assert(has(s), `"${s}" has its own box: ${JSON.stringify(boxes)}`);
  // edits in both lines
  await replaceIn(t, 185, 136, '5123', '8');
  await replaceIn(t, 185, 266, '0977', '8');
  const out = TMP + 'p405_out.pdf';
  await t.save(out);
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  const d0 = readPdf(src), d1 = readPdf(out);
  for (const y of [136, 147, 266, 277]) for (const w of compareLine(d0, d1, y).words) {
    if (w.gone) { assert(/5123|0977/.test(w.w), `${y}: "${w.w}" is gone`); continue; }
    assert(Math.abs(w.dx) < 0.15 && Math.abs(w.dx1) < 0.2 && Math.abs(w.ink - 1) < 0.06, `${y}: "${w.w}" moved by ${w.dx.toFixed(2)}, ink ${w.ink.toFixed(3)}`);
  }
};
