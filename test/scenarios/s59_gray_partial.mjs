// Gray PNGs with an ICC profile save in the colors the app shows (8 and 16
// bit), and invisible OCR text is erased glyph by glyph: what an erase covers
// goes, what it only partly covers (half a word, the end of a line, gray
// print whose lower part and underline are erased) stays; rewriting ' and "
// moves nothing that follows.
import { execFileSync } from 'node:child_process';
import { qpdfCheck, gsRender, pixels, pdftext, addPatches, diffShare } from '../pdfcheck.mjs';
export default async ({ launch }) => {
  for (const depth of [8, 16]) {
    const t = await launch(`test/fixtures/struct_gray${depth}.png`);
    const app = await t.eval(() => Array.from(window.__ls.doc.pages[0].source.canvas.getContext('2d').getImageData(20, 20, 1, 1).data.slice(0, 3)));
    const out = `/tmp/ls_s59_${depth}.pdf`;
    await t.save(out);
    await t.close();
    qpdfCheck(out);
    const [saved] = pixels(gsRender(out, 1, 150, `/tmp/ls_s59_${depth}.png`), [[20, 20]]);
    console.log(depth, 'bit: app', app, 'saved', saved);
    if (app.some((v, i) => Math.abs(v - saved[i]) > 4)) throw new Error(`${depth}-bit gray: app shows ${app}, saved file shows ${saved}`);
  }
  const t = await launch('test/fixtures/struct_ocrline.pdf');
  const box = await t.eval(async () => {
    const { textOpBoxes } = await import('./js/pdfengine.js');
    const [b] = await textOpBoxes(window.__ls.doc.pages[0]);
    return [b.x0, b.y0, b.x1, b.y1];
  });
  // cover the first 80% of the line
  await addPatches(t, 0, [{ x: box[0] - 2, y: box[1] - 2, w: (box[2] - box[0]) * 0.8 + 2, h: box[3] - box[1] + 4 }]);
  const out = '/tmp/ls_s59_ocr.pdf';
  await t.save(out);
  qpdfCheck(out);
  const text = pdftext(out);
  if (!/seven/.test(text)) throw new Error('uncovered OCR words lost: ' + JSON.stringify(text.trim()));
  await t.close();

  // per glyph: erasing six of the seven words drops those, keeps the seventh
  const t2 = await launch('test/fixtures/struct_ocrline.pdf');
  const box2 = await t2.eval(async () => {
    const { textOpBoxes } = await import('./js/pdfengine.js');
    const [b] = await textOpBoxes(window.__ls.doc.pages[0]);
    return [b.x0, b.y0, b.x1, b.y1];
  });
  const w7 = execFileSync('pdftotext', ['-bbox', new URL('../fixtures/struct_ocrline.pdf', import.meta.url).pathname, '-']).toString().match(/xMin="([\d.]+)"[^>]*>seven</);
  await addPatches(t2, 0, [{ x: box2[0] - 2, y: box2[1] - 3, w: +w7[1] - 3 - box2[0], h: box2[3] - box2[1] + 6 }]);
  await t2.save('/tmp/ls_s59_seven.pdf');
  await t2.close();
  qpdfCheck('/tmp/ls_s59_seven.pdf');
  const seven = pdftext('/tmp/ls_s59_seven.pdf');
  if (!/seven/.test(seven) || /one|two|three|four|five|six/.test(seven)) throw new Error('per-glyph erase wrong: ' + JSON.stringify(seven.trim()));

  // the lower half of an OCR word and its ink erased: the word is still readable, so it stays
  const t3 = await launch('test/fixtures/struct_ocrink.pdf');
  const b3 = await t3.eval(async () => {
    const { textOpBoxes } = await import('./js/pdfengine.js');
    const [b] = await textOpBoxes(window.__ls.doc.pages[0]);
    return [b.x0, b.y0, b.x1, b.y1];
  });
  await addPatches(t3, 0, [{ x: b3[0] - 2, y: (b3[1] + b3[3]) / 2 - 1, w: b3[2] - b3[0] + 4, h: (b3[3] - b3[1]) / 2 + 4 }]);
  await t3.save('/tmp/ls_s59_half.pdf');
  await t3.close();
  if (!/SEARCHABLE/.test(pdftext('/tmp/ls_s59_half.pdf'))) throw new Error('half-erased OCR word removed');

  // gray print: its lower part and black underline erased, the upper gray part still shows
  const t4 = await launch('test/fixtures/struct_ocrgray.pdf');
  await addPatches(t4, 0, [{ x: 36, y: 200 - 108, w: 230, h: 16 }]); // pdf y 92..108
  await t4.save('/tmp/ls_s59_gray.pdf');
  await t4.close();
  if (!/KEEPWORD/.test(pdftext('/tmp/ls_s59_gray.pdf'))) throw new Error('OCR word over still-visible gray print removed');

  // ' and " (move to the next line, then show): rewriting them moves nothing else
  const SRCQ = new URL('../fixtures/struct_quote.pdf', import.meta.url).pathname;
  const t5 = await launch('test/fixtures/struct_quote.pdf');
  const patchQ = [{ x: 18, y: 30, w: 74, h: 36 }, { x: 18, y: 70, w: 74, h: 36 }]; // start of KEEPWORD and of QUOTED
  await addPatches(t5, 0, patchQ);
  await t5.save('/tmp/ls_s59_quote.pdf');
  await t5.close();
  qpdfCheck('/tmp/ls_s59_quote.pdf');
  const [movedQ] = diffShare(gsRender(SRCQ, 1, 72, '/tmp/ls_s59_q0.png'), gsRender('/tmp/ls_s59_quote.pdf', 1, 72, '/tmp/ls_s59_q1.png'), 0, patchQ.map((r) => [r.x - 1, r.y - 1, r.w + 2, r.h + 2]));
  const textQ = pdftext('/tmp/ls_s59_quote.pdf');
  if (movedQ > 0 || !/VISIBLE/.test(textQ)) throw new Error(`text after ' / " moved (${movedQ}): ${JSON.stringify(textQ.trim())}`);
  console.log('ok gray ICC + partial OCR erase');
};
