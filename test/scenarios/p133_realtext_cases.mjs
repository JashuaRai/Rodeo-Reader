// Real text in the harder places: a page with /Rotate, rotated text, a Type3
// original (saved in the substitute font the screen shows), scan text (stays a
// picture with its invisible layer), patches over vector art (kept only when
// they hide something), and reopening the saved file to edit the new text.
import { qpdfCheck, pdftext } from '../pdfcheck.mjs';
import { parity, textBounds, pageInfo } from '../realtext.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const editAt = async (t, page, x, y, find, repl) => {
  await t.tool('text');
  await t.click(page, x, y);
  if (find) assert(await t.selectText(find), 'editor has no ' + find + ': ' + JSON.stringify(await t.editorText()));
  await t.type(repl);
  await t.key('Escape');
};
const checkParity = async (t, out, i, OUT, name, limit = 0.002) => {
  for (const [k, r] of (await textBounds(t, i)).entries()) {
    const p = await parity(t, out, i, r, 4, 60, OUT + name + k);
    console.log(name, k, JSON.stringify(p));
    assert(p.share < limit, `${name} object ${k} differs from the screen: ${JSON.stringify(p)}`);
  }
};
const realFonts = (info) => Object.values(info.fonts).filter((f) => f.subtype === '/Type0' && /OpenType/.test(f.file || ''));

export default async ({ launch, OUT }) => {
  // 1. /Rotate 90 page and a sideways line
  let t = await launch('test/fixtures/rotated.pdf');
  await editAt(t, 0, 100, 73, 'INVOICE', 'RECEIPT');
  let out = OUT + 'p133_rotate.pdf';
  await t.save(out);
  qpdfCheck(out);
  let info = pageInfo(out, 1);
  assert(realFonts(info).length && info.images === 0, 'rotated page: ' + JSON.stringify(info.fonts) + ' images ' + info.images);
  assert(info.text.includes('RECEIPT') && !info.text.includes('INVOICE'), 'rotated page text: ' + info.text.slice(0, 200));
  await checkParity(t, out, 0, OUT, 'p133_rot');
  await t.close();

  t = await launch('test/fixtures/text_rotated.pdf');
  await editAt(t, 0, 516, 560, null, 'XY');
  out = OUT + 'p133_sideways.pdf';
  await t.save(out);
  qpdfCheck(out);
  assert(realFonts(pageInfo(out, 1)).length, 'sideways line not real text');
  assert(pdftext(out).replace(/\s/g, '').includes('XY'), 'sideways text not extracted');
  await checkParity(t, out, 0, OUT, 'p133_side');
  await t.close();

  // 2. Type3 original: the screen shows the substitute font, so does the file
  t = await launch('test/fixtures/struct_type3.pdf');
  await editAt(t, 0, 36, 92, null, 'Q');
  out = OUT + 'p133_type3.pdf';
  await t.save(out);
  qpdfCheck(out);
  info = pageInfo(out, 1);
  assert(realFonts(info).length, 'Type3 edit not saved as real text: ' + JSON.stringify(info.fonts));
  await checkParity(t, out, 0, OUT, 'p133_t3');
  await t.close();

  // 3. scan text stays a picture with the invisible Helvetica layer
  t = await launch('test/fixtures/scanned_ocr.pdf');
  await editAt(t, 0, 120, 82, 'Harborview', 'Harbourview');
  out = OUT + 'p133_scan.pdf';
  await t.save(out);
  qpdfCheck(out);
  info = pageInfo(out, 1);
  assert(!realFonts(info).length, 'scan text became real text');
  assert(Object.values(info.fonts).some((f) => f.base === '/Helvetica'), 'no invisible text layer');
  assert(pdftext(out).includes('Harbourview'), 'scan edit not searchable');
  await t.close();

  // 4. patches over vector art: a table-cell edit whose patch has the cell's
  // border in it keeps no patch (the border still paints itself); a white
  // patch hiding a border is kept
  t = await launch('test/fixtures/word_letter.pdf');
  await editAt(t, 0, 500, 548, '$118,400.00', '$1,118,400.00');
  await t.eval(async () => {
    const p = window.__ls.doc.pages[0];
    const c = document.createElement('canvas');
    c.width = 40; c.height = 60;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, 40, 60);
    // over the table's right border, below the edited cell
    p.layers = [...p.layers, { kind: 'patch', id: 'white', x: 530, y: 570, w: 10, h: 15, canvas: c, srcLines: ['manual'] }];
    window.__ls.features.refresh(p);
  });
  await t.idle();
  const crossesBorder = await t.eval(() => { const l = window.__ls.doc.pages[0].layers[0]; return l.y < 542 && l.y + l.h > 542; });
  assert(crossesBorder, 'the cell patch does not reach the border line: the case is not tested');
  out = OUT + 'p133_art.pdf';
  await t.save(out);
  qpdfCheck(out);
  info = pageInfo(out, 1);
  console.log('art: images', info.images);
  assert(info.images === 1, 'expected only the white patch to be kept, got ' + info.images + ' images');
  assert(info.text.includes('$1,118,400.00') && !info.text.includes(' $118,400.00'), 'table text: ' + info.text);
  await checkParity(t, out, 0, OUT, 'p133_art');
  await t.close();

  // 5. reopen the saved edit: the new text is ordinary PDF text in its font
  t = await launch('test/fixtures/word_letter.pdf');
  const Y = (y) => 792 - y;
  await editAt(t, 0, 130, Y(607), 'Eleanor', 'Margaret');
  out = OUT + 'p133_first.pdf';
  await t.save(out);
  await t.close();
  t = await launch(out);
  await t.tool('text');
  await t.click(0, 130, Y(607));
  const ed = await t.eval(() => { const o = window.__ls.editor.active?.obj; return o && { label: o.style.label, family: o.style.family, text: o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('\n') }; });
  console.log('reopened', JSON.stringify(ed));
  assert(ed && /Margaret Whitfield/.test(ed.text), 'reopened edit is not an editable paragraph: ' + JSON.stringify(ed));
  assert(/Carlito/.test(ed.label), 'reopened text lost its font: ' + JSON.stringify(ed));
  assert(await t.selectText('Margaret'), 'no Margaret in the editor');
  await t.type('Margot');
  await t.key('Escape');
  const out2 = OUT + 'p133_second.pdf';
  await t.save(out2);
  qpdfCheck(out2);
  const txt2 = pdftext(out2);
  assert(txt2.includes('Margot Whitfield') && !txt2.includes('Margaret') && !txt2.includes('Eleanor'), 'second save text: ' + txt2.slice(0, 300));
  await checkParity(t, out2, 0, OUT, 'p133_re');
  assert(!t.errors().length, t.errors().join('\n'));
};
