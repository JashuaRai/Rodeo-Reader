// Normal Save drops the replaced text from the page content (not only covers
// it) and adds the new text as an invisible searchable layer. Text fully under
// an erased area is dropped too. Nothing else on the page moves.
import { qpdfCheck, cleanNames, gsRender, diffShare, pdftext, addPatches } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';
const SRC = 'test/fixtures/word_letter.pdf';
const root = new URL('../../', import.meta.url).pathname;
const words = (s) => new Set(s.split(/\s+/).filter(Boolean));
export default async ({ launch }) => {
  const t = await launch(SRC);
  await t.tool('text');
  await t.click(0, 130, 792 - 607);
  if (!(await t.selectText('Eleanor'))) throw new Error('"Eleanor" not in editor');
  await t.type('Margaret');
  await t.key('Escape');
  // erase the signer name line on page 2 (72.1,400.0 - 118.2,411.0 pt)
  await addPatches(t, 1, [{ x: 68, y: 792 - 415, w: 56, h: 19 }]);
  // everything an edit paints, in page units, to skip in the pixel comparison
  const edited = await t.eval(async () => {
    const { paintBounds } = await import('./js/render.js');
    return window.__ls.doc.pages.map((p) => [...p.layers, ...p.objects.map(paintBounds)].map((r) => [r.x, r.y, r.w, r.h]));
  });
  const out = `${TMP}ls_s53.pdf`;
  await t.save(out);
  qpdfCheck(out);
  cleanNames(out);
  const before = pdftext(root + SRC), after = pdftext(out);
  if (/Eleanor/.test(after)) throw new Error('replaced text "Eleanor" still extractable');
  if (!/Margaret Whitfield/.test(after)) throw new Error('new text "Margaret" not searchable:\n' + after.slice(0, 400));
  if (/Jashua/.test(after)) throw new Error('erased text "Jashua" still extractable');
  const lost = [...words(before)].filter((w) => !words(after).has(w) && !/Eleanor|Jashua|Rai/.test(w));
  if (lost.length) throw new Error('other text went missing: ' + lost.join(' '));
  // outside the edits the saved pages render exactly like the original
  const dpi = 100, k = dpi / 72;
  for (const i of [0, 1]) {
    const ignore = edited[i].map(([x, y, w, h]) => [Math.floor(x * k) - 2, Math.floor(y * k) - 2, Math.ceil(w * k) + 4, Math.ceil(h * k) + 4]);
    const [share] = diffShare(gsRender(root + SRC, i + 1, dpi, `${TMP}ls_s53_a${i}.png`), gsRender(out, i + 1, dpi, `${TMP}ls_s53_b${i}.png`), 64, ignore);
    if (share > 0.0005) throw new Error(`page ${i + 1}: ${(share * 100).toFixed(3)}% of pixels changed outside the edits`);
  }
  console.log('ok replaced text removed, new text searchable');
};
