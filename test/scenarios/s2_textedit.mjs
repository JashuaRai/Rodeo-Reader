import { TMP } from '../tmp.mjs';
export default async ({ launch }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  const Y = (y) => 792 - y;
  await t.tool('text');
  // 1) recipient block, replace a word
  await t.click(0, 130, Y(607));
  console.log('editor lines:', JSON.stringify(await t.editorText()));
  console.log('select:', await t.selectText('Eleanor'));
  await t.type('Margaret');
  await t.shotRect('s2a_editing', 0, 60, Y(630), 300, 90);
  await t.key('Escape');
  await t.shotRect('s2b_committed', 0, 60, Y(630), 300, 90);
  // 2) mid-paragraph number
  await t.click(0, 498, Y(386));
  console.log('para lines:', (await t.editorText()).length);
  console.log('select $42.00:', await t.selectText('$42.00'));
  await t.type('$57.25');
  await t.key('Escape');
  await t.shotRect('s2c_para', 0, 60, Y(420), 490, 70);
  // 3) right-aligned table cell
  await t.click(0, 500, Y(244));
  console.log('cell:', JSON.stringify(await t.editorText()));
  console.log('select:', await t.selectText('$118,400.00'));
  await t.type('$1,118,400.00');
  await t.key('Escape');
  await t.shotRect('s2d_cell', 0, 300, Y(262), 250, 50);
  const objs = await t.eval(() => window.__ls.doc.pages[0].objects.map((o) => ({ align: o.align, x: +o.x.toFixed(1), w: +o.w.toFixed(1), right: +(o.x + o.w).toFixed(1), font: o.lines[0].runs[0].style.family, size: o.lines[0].runs[0].style.size, color: o.lines[0].runs[0].style.color, label: o.style.label, lh: o.lineHeight })));
  console.log(JSON.stringify(objs, null, 1));
  // 4) italic + blue lines
  await t.click(0, 200, Y(335), ['Alt']);
  await t.selectText('November 30');
  await t.type('December 15');
  await t.key('Escape');
  await t.click(0, 280, Y(312));
  await t.selectText('Marcus Delgado');
  await t.type('Ana Torres');
  await t.key('Escape');
  await t.shotRect('s2e_styles', 0, 60, Y(345), 420, 45);
  await t.shot('s2f_full');
  await t.save(`${TMP}ls_s2.pdf`);
  console.log(t.errors().join('\n'));
  await t.close();
};
