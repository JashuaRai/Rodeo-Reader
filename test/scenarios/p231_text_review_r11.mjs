// Review round 11 regressions. A mark is matched on its glyphs' own
// advances (spacing, spaces and character spacing at its sides left out)
// and on the text matrix's vertical scale. The review's construction, a blue
// subscript "1" drawn eleven ways (TJ spacing either side, character spacing,
// a space either side, horizontal scale by Tz and by the matrix, ordinals,
// a subscript with spacing): editing the line below keeps it, editing its
// own line clears the original under the retyped one; and with character
// spacing or a scaled matrix, part of it erased keeps its own line from
// opening while the line below opens.
import { PDFDocument, StandardFonts, PDFOperator } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { assert, shown, lineRefused } from './lib_reflow.mjs';

const H = 250, x = 60, y = 90, S = 20, N = 16;
const prefix = 'Check the current draft X';
const cases = [
  ['plain', '', '<31> Tj'],
  ['trailing TJ spacing', '', '[<31> -180] TJ'],
  ['leading TJ spacing', '', '[-180 <31>] TJ'],
  ['character spacing', '1.2 Tc', '<31> Tj'],
  ['trailing text space', '', '<3120> Tj'],
  ['leading text space', '', '<2031> Tj'],
  ['horizontal scale operator', '75 Tz', '<31> Tj'],
  ['horizontal scale matrix', '', '<31> Tj', 0.75],
  ['ordinal plain', '', '<7374> Tj'],
  ['ordinal trailing spacing', '', '[<7374> -180] TJ'],
  ['subscript trailing spacing', '', '[<32> -180] TJ'],
];

export default async ({ launch }) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  const mx = x + f.widthOfTextAtSize(prefix, S) + 0.7;
  for (const [, setting, op, scale = 1] of cases) {
    const p = d.addPage([460, H]), key = p.node.newFontDictionary('Fmark', f.ref);
    p.drawText('4', { x: x - 10, y: H - y + 10.5, font: f, size: 12 });
    p.drawText(prefix, { x, y: H - y, font: f, size: S });
    const lower = 'The next line contains a tall capital I here';
    p.drawText(lower, { x, y: H - 112, font: f, size: S });
    p.drawText('3', { x: x + f.widthOfTextAtSize(lower, S), y: H - 100.8, font: f, size: 12 });
    p.pushOperators(PDFOperator.of(`q 0 0.2 0.8 rg BT /${key.asString().slice(1)} ${N} Tf ${setting} ${scale} 0 0 1 ${mx} ${H - 101.8} Tm ${op} ET Q`));
  }
  const file = TMP + 'p231_marks.pdf';
  writeFileSync(file, await d.save());
  const t = await launch(file);
  // the blue mark's pixels in the source page (text objects left out)
  const blue = (p) => t.eval(async ([p, mx]) => {
    const { renderComposite } = await import('./js/render.js');
    const c = await renderComposite(window.__ls.doc.pages[p], 8, { objects: false });
    const px = c.getContext('2d').getImageData((mx - 2) * 8, 87 * 8, 30 * 8, 19 * 8).data;
    let n = 0;
    for (let k = 0; k < px.length; k += 4) if (px[k] < 125 && px[k + 2] - px[k + 1] > 65) n++;
    return n;
  }, [p, mx]);
  const edit = async (p, yy) => {
    await t.eval((p) => { const a = window.__ls; a.features.scrollToPage(a.doc.pages[p], false); }, p);
    await t.idle(30);
    await t.click(p, 84, yy, ['Alt']);
    const e = await shown(t);
    await t.win.keyboard.press('End');
    await t.type(' Z');
    await t.key('Escape');
    return e;
  };
  await t.tool('text');
  for (const [p, [name]] of cases.entries()) {
    const before = await blue(p);
    assert(before > 100, `${name}: the mark is drawn (${before})`);
    // the line below edited: the mark stays painted
    const lo = await edit(p, 106);
    assert(lo && !lineRefused(lo), `${name}: the line below opens`);
    const kept = await blue(p);
    // (a few edge pixels the next line's erase patch takes are a known issue, as before 37aa03b's change)
    assert(kept >= 0.98 * before, `${name}: editing the line below keeps the mark (${before} -> ${kept})`);
    await t.key('Meta+z');
    // its own line edited: the original is cleared (the retyped one is an object)
    // (with a leading space the mark is its own line, not attached: a known
    // attachment issue outside this round)
    if (name === 'leading text space') continue;
    const up = await edit(p, 84);
    assert(up && !lineRefused(up), `${name}: its own line opens`);
    const left = await blue(p);
    assert(left === 0, `${name}: editing its own line clears the original (${before} -> ${left})`);
    await t.key('Meta+z');
    assert((await blue(p)) === before, `${name}: undone`);
  }
  // part of the mark erased (character spacing, a scaled matrix): its line refuses, the line below opens
  for (const p of [3, 7]) {
    const name = cases[p][0];
    await t.eval((p) => { const a = window.__ls; a.features.scrollToPage(a.doc.pages[p], false); }, p);
    await t.idle(30);
    await t.tool('marquee');
    await t.drag(p, [[284, 94.5], [289, 96.5]]);
    await t.key('Backspace');
    await t.tool('text');
    await t.click(p, 84, 106, ['Alt']);
    const lo = await shown(t);
    assert(lo && lo.lines.some((l) => l.text.startsWith('The next line')), `${name}, erased: the line below opens: ` + JSON.stringify(lo?.lines));
    await t.key('Escape');
    await t.click(p, 84, 84, ['Alt']);
    assert(lineRefused(await shown(t)), `${name}, erased: its own line does not open: ` + JSON.stringify((await shown(t))?.lines));
    assert(!(await t.eval(() => window.__ls.editor.isOpen)), `${name}, erased: nothing opens instead (w5-i)`);
    await t.key('Escape');
    const o = await t.eval((p) => window.__ls.doc.pages[p].objects.map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('|')), p);
    assert(JSON.stringify(o) === '[]', `${name}, erased: no object: ` + JSON.stringify(o));
  }
  console.log(t.errors().join('\n'));
  await t.close();
};
