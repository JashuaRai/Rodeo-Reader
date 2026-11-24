// An underline drawn under printed words (a stroke, a thin fill) is theirs: it stays where it was
// when the line is edited, grows with what is typed over it, and goes with the text when the block is
// moved; nothing stays behind, in the app or in the saved file. A cell's rule, a line to write on, a
// rule under a whole column and a box round a word are no underlines: they stay where they are.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { assert, showPage } from './lib_editboxes.mjs';
import { grabPoint, dragBy } from './lib_blocks.mjs';
import { readPdf, replaceIn } from './lib_fidelity.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([612, 792]);
  const W = (s, n = 11) => f.widthOfTextAtSize(s, n);
  const put = (s, x, y) => p.drawText(s, { x, y: 792 - y, size: 11, font: f });
  const rule = (x0, x1, y, t = 0.5, c = rgb(0, 0, 0)) => p.drawLine({ start: { x: x0, y: 792 - y }, end: { x: x1, y: 792 - y }, thickness: t, color: c });
  // [name, text, baseline, the rule's x0, x1, y below the baseline, thickness, colour, underline?]
  put('UNDERLINED record 5514', 56, 100), rule(56, 56 + W('UNDERLINED'), 102);
  put('The word in the middle 6623 is', 56, 160), rule(56 + W('The word in '), 56 + W('The word in the middle'), 161.6, 0.8);
  put('All of this line 7734', 56, 220), p.drawRectangle({ x: 56, y: 792 - 222.4, width: W('All of this line 7734'), height: 0.6, color: rgb(0.1, 0.2, 0.8) });
  put('Two words 1145', 56, 280), rule(56, 56 + W('Two'), 282), rule(56 + W('Two '), 56 + W('Two words'), 282);
  // none of these is one
  put('Name: Alder 8845', 56, 340), rule(56 + W('Name: '), 260, 342);
  put('In a cell 9956', 56, 400), rule(50, 200, 403), p.drawLine({ start: { x: 50, y: 792 - 385 }, end: { x: 50, y: 792 - 403 }, thickness: 0.5 });
  put('Boxed 1067 word', 56, 460), p.drawRectangle({ x: 56, y: 792 - 462, width: W('Boxed'), height: 14, borderWidth: 0.5, borderColor: rgb(0, 0, 0) });
  const src = TMP + 'p409.pdf';
  writeFileSync(src, await d.save());
  const d0 = readPdf(src);
  const U = [['UNDERLINED', 100, 56, 102], ['The word', 160, 56 + W('The word in '), 161.6], ['All of', 220, 56, 222.1], ['Two', 280, 56, 282]], NOT = [['Name', 340, 342], ['In a cell', 400, 403], ['Boxed', 460, 462]];
  const ink = (q, x0, x1, y0, y1) => q.sum(x0, x1, y0, y1).reduce((a, b) => a + b, 0) / 3;
  // --- edited in place ---
  let t = await launch(src);
  await t.tool('text');
  await t.idle(300);
  for (const [s, y, find, by] of [['', 100, '5514', '8'], ['', 160, '6623', '8'], ['', 220, '7734', '8'], ['', 280, '1145', '8'], ['', 340, '8845', '9'], ['', 400, '9956', '8'], ['', 460, '1067', '8']]) await replaceIn(t, 58, y, find, by, s.length);
  const styles = await t.eval(() => window.__ls.doc.pages[0].objects.map((o) => o.lines.flatMap((l) => l.runs).filter((r) => r.style.underline).map((r) => r.text).join('|')));
  assert(JSON.stringify(styles) === JSON.stringify(['UNDERLINED', 'the middle', 'All of this line 8734', 'Two|words', '', '', '']), 'what is underlined: ' + JSON.stringify(styles));
  const one = TMP + 'p409_1.pdf';
  await t.save(one);
  let errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  const d1 = readPdf(one);
  for (const [s, , x0, y] of U) {
    const a = ink(d0, x0 - 1, x0 + 60, y - 1, y + 1), b = ink(d1, x0 - 1, x0 + 60, y - 1, y + 1);
    assert(Math.abs(b / a - 1) < 0.12, `${s}, edited: the underline as it was (${a.toFixed(1)} -> ${b.toFixed(1)})`);
  }
  for (const [s, base, y] of NOT) assert(Math.abs(ink(d1, 40, 300, y - 0.8, y + 0.8) / ink(d0, 40, 300, y - 0.8, y + 0.8) - 1) < 0.08, `${s} (${base}), edited: its rule as it was`);
  // --- moved, from the page as printed and again after an edit and a save ---
  for (const [file, dd] of [[src, d0], [one, d1]]) {
    t = await launch(file);
    await t.eval(() => window.__lsGuides.set(false));
    await t.tool('text');
    for (const [s, y] of [...U.map((u) => [u[0], u[1]]), ...NOT]) {
      const b = (await showPage(t, 0)).find((b) => b.ids?.some((id) => id.includes(s)) || (b.obj && Math.abs(b.y - y + 9) < 8 && b.x < 70));
      assert(b, `${s}: a box`);
      await dragBy(t, 0, await grabPoint(t, 0, b), [300, 20]);
    }
    const objs = await t.eval(() => window.__ls.doc.pages[0].objects.length);
    assert(objs === 7, `moved: ${objs}`);
    const out = TMP + 'p409_2.pdf';
    await t.save(out);
    errs = t.errors();
    await t.close();
    assert(!errs.length, 'console errors: ' + errs.join('\n'));
    const q = readPdf(out);
    for (const [s, y, x0, uy] of U) {
      const was = ink(dd, x0 - 1, x0 + 60, uy - 1, uy + 1), left = ink(q, 40, 300, y - 12, y + 5), now = ink(q, x0 + 299, x0 + 360, uy + 19, uy + 21);
      assert(left < 0.03 * was + 0.05, `${s}: nothing stays behind: ${left.toFixed(2)} of ${was.toFixed(1)}`);
      assert(Math.abs(now / was - 1) < 0.15, `${s}: the underline came along: ${was.toFixed(1)} -> ${now.toFixed(1)}`);
    }
    for (const [s, , y] of NOT) assert(Math.abs(ink(q, 40, 300, y - 0.8, y + 0.8) / ink(dd, 40, 300, y - 0.8, y + 0.8) - 1) < 0.25, `${s}: its rule stays`);
  }
};
