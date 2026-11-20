// Invisible text (an OCR layer, in a form XObject or the page itself) under an
// erase is dropped from the saved file like visible text, also when the OCR
// text sits a little off the scanned ink that was erased; invisible words the
// erase only grazes stay searchable. A visible glyph goes only when all it
// could paint is under the erase.
import { execFileSync } from 'node:child_process';
import { qpdfCheck, cleanNames, pdftext, addPatches, gsRender, diffShare } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';
const SRC = new URL('../fixtures/struct_ocrform.pdf', import.meta.url).pathname;
// word boxes (points from the top) from pdftotext
const boxes = () => {
  const html = execFileSync('pdftotext', ['-bbox', SRC, '-']).toString();
  // (the lower of two same words: the visible ink under an OCR copy)
  const all = [...html.matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]+)</g)].map((m) => [m[5], m.slice(1, 5).map(Number)]);
  return Object.fromEntries(all.sort((a, b) => a[1][1] - b[1][1]));
};
export default async ({ launch }) => {
  const b = boxes();
  const around = ([x0, y0, x1, y1]) => ({ x: x0 - 3, y: y0 - 4, w: x1 - x0 + 6, h: y1 - y0 + 8 });
  const t = await launch(SRC);
  const [dx0, dy0, dx1, dy1] = b.delta; // grazed: a strip along its lower 40%
  // 'zeta' is erased where its ink is, 4 pt below its OCR text (as in a scan)
  await addPatches(t, 0, [around(b.alpha), around(b.gamma), around(b.epsilon), { x: dx0 - 2, y: dy1 - (dy1 - dy0) * 0.4, w: dx1 - dx0 + 4, h: (dy1 - dy0) * 0.4 + 2 }, around(b.zeta)]);
  const out = `${TMP}ls_s56.pdf`;
  await t.save(out);
  qpdfCheck(out);
  cleanNames(out);
  const text = pdftext(out);
  for (const w of ['alpha', 'gamma', 'epsilon', 'zeta']) if (text.includes(w)) throw new Error(`erased "${w}" still extractable`);
  for (const w of ['Visible', 'beta', 'Hidden', 'delta', 'Plain']) if (!text.includes(w)) throw new Error(`"${w}" lost`);

  // visible glyphs: one goes only when all it could paint is under the erase,
  // so an accent above the erase, a Type3 glyph's ink past its advance (also
  // sheared there by its FontMatrix) and an outline's stroke stay; removing one
  // from a TJ with a comment inside leaves the next glyph where it was
  const AB = { x: 43, y: 77, w: 29, h: 32 };
  for (const [file, patch] of [['struct_accent.pdf', { x: 38, y: 171, w: 40, h: 40 }], ['struct_type3.pdf', { x: 29, y: 85, w: 14, h: 17 }], ['struct_tjcomment.pdf', AB], ['struct_type3_shear.pdf', { x: 29, y: 83, w: 38, h: 18 }], ['struct_type3_skew.pdf', { x: 29, y: 83, w: 38, h: 19 }], ['struct_stroke.pdf', AB]]) {
    const src = new URL('../fixtures/' + file, import.meta.url).pathname, o = `${TMP}ls_s56_` + file;
    const t2 = await launch('test/fixtures/' + file);
    await addPatches(t2, 0, [patch]);
    await t2.save(o);
    await t2.close();
    qpdfCheck(o);
    const [moved] = diffShare(gsRender(src, 1, 144, `${TMP}ls_s56_a.png`), gsRender(o, 1, 144, `${TMP}ls_s56_b.png`), 0, [[patch.x * 2 - 2, patch.y * 2 - 2, patch.w * 2 + 4, patch.h * 2 + 4]]);
    if (moved > 0) throw new Error(`${file}: ink outside the erase lost (${(moved * 100).toFixed(3)}%)`);
    if (file === 'struct_tjcomment.pdf' && !/^B$/m.test(pdftext(o).trim())) throw new Error('struct_tjcomment.pdf: expected only B left, got ' + JSON.stringify(pdftext(o)));
  }
  console.log('ok hidden text under erases removed');
};
