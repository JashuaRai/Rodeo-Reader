// Review round 10 regressions. Text belongs to an attached mark only when it
// is that mark (its baseline, size and advance), never because its middle
// falls in the mark's box: editing a line with a deep subscript keeps the
// capital under it on the next line, and after any line of a paragraph with
// a raised or lowered mark is edited (110%, 120% and 140% leading) every
// glyph of the other lines is still painted. Ink that is wholly another
// line's mark is not a neighbour's: a raised mark erased whole keeps its own
// line from opening, and the line above it opens.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { assert, shown, snapPage, inkLost, lineRefused } from './lib_reflow.mjs';

const clickAt = async (t, p, x, y) => { const c = await t.pt(p, x, y); await t.win.mouse.click(c.x, c.y); await t.idle(0); };
const lines = (t, p) => t.eval(async (p) => { const a = window.__ls, m = await import('./js/textmodel.js'); return (await m.textModelFor(a, a.doc.pages[p])).lines.map((l) => ({ text: l.text, x: l.x, w: l.w, base: l.baseline, size: l.size, box: m.linesBox([l]) })); }, p);

export default async ({ launch }) => {
  // --- the review's construction: a deep subscript over a blue capital I ---
  {
    const W = 460, H = 250, d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), tr = await d.embedFont(StandardFonts.TimesRoman);
    const p = d.addPage([W, H]);
    const prefix = 'Check the current draft X', mx = 60 + f.widthOfTextAtSize(prefix, 20) + 0.7;
    p.drawText(prefix, { x: 60, y: H - 90, font: f, size: 20 });
    p.drawText('1', { x: mx, y: H - 101.8, font: f, size: 16 });
    const lower = 'The second line contains';
    p.drawText(lower, { x: mx - 7 - tr.widthOfTextAtSize(lower, 20), y: H - 112, font: tr, size: 20 });
    p.drawText('I', { x: mx + 4.6, y: H - 112, font: f, size: 20, color: rgb(0.08, 0.25, 0.8) });
    p.drawText('in this row.', { x: mx + 25, y: H - 112, font: tr, size: 20 });
    const file = TMP + 'p230_owner.pdf';
    writeFileSync(file, await d.save());
    const t = await launch(file);
    await t.eval(() => (window.__ls.textCaretAtEnd = true)); // (written for the caret at the end of the text; w4-h puts it at the click, p296)
    const blue = () => t.eval(async (x) => {
      const { renderComposite } = await import('./js/render.js');
      const c = await renderComposite(window.__ls.doc.pages[0], 8), px = c.getContext('2d').getImageData(x * 8, 97.5 * 8, 5.8 * 8, 4 * 8).data;
      let n = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] < 100 && px[i + 2] - px[i + 1] > 65) n++;
      return n;
    }, mx + 4.5);
    const before = await blue();
    assert(before > 100, 'the top of the I is drawn: ' + before);
    await t.tool('text');
    await clickAt(t, 0, 84, 84);
    await t.win.keyboard.press('End');
    await t.type(' Z');
    await t.key('Escape');
    const o = await t.eval(() => window.__ls.doc.pages[0].objects.map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('|')));
    assert(o.length === 1 && o[0].includes('X1') && o[0].endsWith(' Z'), 'the line with its subscript was edited: ' + JSON.stringify(o));
    const after = await blue();
    assert(after >= before - 2, `the I on the next line is still drawn (${before} -> ${after})`);
    await t.close();
  }

  // --- every other line still painted, raised and lowered, at three leadings ---
  const Z = 20, MS = 10, X = 60, B0 = 90;
  const file = TMP + 'p230_marks.pdf';
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  const cases = [];
  for (const lead of [1.1, 1.2, 1.4]) for (const kind of ['raised', 'lowered']) {
    const p = d.addPage([520, 260]), L = lead * Z, rise = kind === 'raised' ? 0.59 * Z : -0.59 * Z;
    const texts = ['Above were some other words here.', 'Check the formula', 'Below are Tall letters like H and I.'];
    texts.forEach((s, i) => p.drawText(s, { x: X, y: 260 - (B0 + i * L), size: Z, font: f }));
    const mx = X + f.widthOfTextAtSize(texts[1], Z);
    p.drawText('2', { x: mx, y: 260 - (B0 + L) + rise, size: MS, font: f });
    p.drawText(' before filing.', { x: mx + f.widthOfTextAtSize('2', MS), y: 260 - (B0 + L), size: Z, font: f });
    cases.push({ name: `${kind} mark at ${Math.round(lead * 100)}%`, L, kind, mx, rise });
  }
  // (and a raised mark at 110%, to be erased whole)
  {
    const p = d.addPage([520, 260]), L = 1.1 * Z, rise = 0.59 * Z;
    p.drawText('some more ones are now seen', { x: X, y: 260 - B0, size: Z, font: f });
    p.drawText('2', { x: X, y: 260 - (B0 + L) + rise, size: MS, font: f });
    p.drawText('Check the formula before filing.', { x: X + f.widthOfTextAtSize('2', MS) + 1, y: 260 - (B0 + L), size: Z, font: f });
  }
  writeFileSync(file, await d.save());
  const t = await launch(file);
  await t.eval(() => (window.__ls.textCaretAtEnd = true)); // (written for the caret at the end of the text; w4-h puts it at the click, p296)
  await t.tool('text');
  for (const [p, c] of cases.entries()) {
    await t.eval((p) => { const a = window.__ls; a.features.scrollToPage(a.doc.pages[p], false); }, p);
    await t.idle(50);
    const ls = await lines(t, p);
    assert(ls.length === 3 && ls[1].text.includes('formula2'), `${c.name}: three lines, the mark on the middle one: ` + JSON.stringify(ls.map((l) => l.text)));
    await snapPage(t, p, 'orig' + p);
    for (let i = 0; i < 3; i++) {
      // (Option: just this line)
      await t.eval((p) => { const a = window.__ls; a.features.scrollToPage(a.doc.pages[p], false); }, p);
      await t.idle(30);
      await t.click(p, X + 30, B0 + i * c.L - 5, ['Alt']);
      const e = await shown(t);
      assert(e && !lineRefused(e), `${c.name}: line ${i + 1} opens`);
      await t.win.keyboard.press('End');
      await t.type(' Q');
      await t.key('Escape');
      const others = ls.filter((_, k) => k !== i).map((l) => l.box);
      const lost = await inkLost(t, p, others, 'orig' + p);
      assert(lost === 0, `${c.name}: after editing line ${i + 1}, every glyph of the other lines is still painted (lost ${lost})`);
      await t.key('Meta+z');
    }
  }
  // the whole raised mark erased: its line refuses, the line above opens
  {
    const p = cases.length, L = 1.1 * Z, mb = B0 + L - 0.59 * Z;
    await t.eval((p) => { const a = window.__ls; a.features.scrollToPage(a.doc.pages[p], false); }, p);
    await t.idle(50);
    await t.tool('marquee');
    await t.drag(p, [[X - 0.3, mb - 0.75 * MS], [X + f.widthOfTextAtSize('2', MS) + 0.3, mb + 0.3]]);
    await t.key('Backspace');
    await t.tool('text');
    await clickAt(t, p, X + 40, B0 + L - 5);
    assert(lineRefused(await shown(t)), 'erased raised mark: its line does not open: ' + JSON.stringify((await shown(t))?.lines));
    await t.key('Escape');
    await clickAt(t, p, X + 40, B0 - 5);
    const e = await shown(t);
    assert(e && e.lines.some((l) => l.text.trim() === 'some more ones are now seen'), 'erased raised mark: the line above opens: ' + JSON.stringify(e?.lines));
    await t.key('Escape');
  }
  console.log(t.errors().join('\n'));
  await t.close();
};
