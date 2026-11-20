// Gray PNGs with an ICC profile save in the colors the app shows (8 and 16
// bit), and invisible OCR text is erased glyph by glyph: what an erase covers
// goes, what it only partly covers (half a word, the end of a line, gray
// print whose lower part and underline are erased, pale print, a line just
// above an erased one, also on a rotated tesseract-OCR'd scan) stays, a word
// erased off a band goes; rewriting ' and "
// moves nothing that follows.
import { execFileSync } from 'node:child_process';
import { qpdfCheck, gsRender, pixels, pdftext, addPatches, diffShare } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';
export default async ({ launch }) => {
  for (const depth of [8, 16]) {
    const t = await launch(`test/fixtures/struct_gray${depth}.png`);
    const app = await t.eval(() => Array.from(window.__ls.doc.pages[0].source.canvas.getContext('2d').getImageData(20, 20, 1, 1).data.slice(0, 3)));
    const out = `${TMP}ls_s59_${depth}.pdf`;
    await t.save(out);
    await t.close();
    qpdfCheck(out);
    const [saved] = pixels(gsRender(out, 1, 150, `${TMP}ls_s59_${depth}.png`), [[20, 20]]);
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
  const out = `${TMP}ls_s59_ocr.pdf`;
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
  await t2.save(`${TMP}ls_s59_seven.pdf`);
  await t2.close();
  qpdfCheck(`${TMP}ls_s59_seven.pdf`);
  const seven = pdftext(`${TMP}ls_s59_seven.pdf`);
  if (!/seven/.test(seven) || /one|two|three|four|five|six/.test(seven)) throw new Error('per-glyph erase wrong: ' + JSON.stringify(seven.trim()));

  // the lower half of an OCR word and its ink erased: the word is still readable, so it stays
  const t3 = await launch('test/fixtures/struct_ocrink.pdf');
  const b3 = await t3.eval(async () => {
    const { textOpBoxes } = await import('./js/pdfengine.js');
    const [b] = await textOpBoxes(window.__ls.doc.pages[0]);
    return [b.x0, b.y0, b.x1, b.y1];
  });
  await addPatches(t3, 0, [{ x: b3[0] - 2, y: (b3[1] + b3[3]) / 2 - 1, w: b3[2] - b3[0] + 4, h: (b3[3] - b3[1]) / 2 + 4 }]);
  await t3.save(`${TMP}ls_s59_half.pdf`);
  await t3.close();
  if (!/SEARCHABLE/.test(pdftext(`${TMP}ls_s59_half.pdf`))) throw new Error('half-erased OCR word removed');

  // gray print: its lower part and black underline erased, the upper gray part still shows
  const t4 = await launch('test/fixtures/struct_ocrgray.pdf');
  await addPatches(t4, 0, [{ x: 36, y: 200 - 108, w: 230, h: 16 }]); // pdf y 92..108
  await t4.save(`${TMP}ls_s59_gray.pdf`);
  await t4.close();
  if (!/KEEPWORD/.test(pdftext(`${TMP}ls_s59_gray.pdf`))) throw new Error('OCR word over still-visible gray print removed');

  // ' and " (move to the next line, then show): rewriting them moves nothing else
  const SRCQ = new URL('../fixtures/struct_quote.pdf', import.meta.url).pathname;
  const t5 = await launch('test/fixtures/struct_quote.pdf');
  const patchQ = [{ x: 18, y: 30, w: 74, h: 36 }, { x: 18, y: 70, w: 74, h: 36 }]; // start of KEEPWORD and of QUOTED
  await addPatches(t5, 0, patchQ);
  await t5.save(`${TMP}ls_s59_quote.pdf`);
  await t5.close();
  qpdfCheck(`${TMP}ls_s59_quote.pdf`);
  const [movedQ] = diffShare(gsRender(SRCQ, 1, 72, `${TMP}ls_s59_q0.png`), gsRender(`${TMP}ls_s59_quote.pdf`, 1, 72, `${TMP}ls_s59_q1.png`), 0, patchQ.map((r) => [r.x - 1, r.y - 1, r.w + 2, r.h + 2]));
  const textQ = pdftext(`${TMP}ls_s59_quote.pdf`);
  if (movedQ > 0 || !/VISIBLE/.test(textQ)) throw new Error(`text after ' / " moved (${movedQ}): ${JSON.stringify(textQ.trim())}`);

  // OCR lines over ink: the lower line erased, the upper one (close above) stays;
  // pale print whose lower part and underline are erased stays; a word erased
  // off a gray band goes (the band is background, not ink)
  for (const [file, patch, keep, gone] of [
    ['struct_ocrlines.pdf', { x: 38, y: 85, w: 240, h: 23 }, 'UPPERLINE', 'LOWERLINE'],
    ['struct_ocrskew.pdf', { x: 38, y: 85, w: 240, h: 23 }, 'UPPERLINE', 'LOWERLINE'], // pale, skewed OCR above
    ['struct_ocrlight.pdf', { x: 36, y: 92, w: 230, h: 16 }, 'KEEPWORD', null],
    ['struct_ocrband.pdf', { x: 38, y: 78, w: 240, h: 23 }, null, 'REMOVEWORD'],
    // (a reviewer's test: scanned pale line just above an erased black one)
    ['struct_ocrnear_8.pdf', { x: 38, y: 97, w: 100, h: 16 }, 'KEEPWORD', 'REMOVEWORD'],
    ['struct_ocrnear_11.pdf', { x: 38, y: 97, w: 100, h: 16 }, 'KEEPWORD', 'REMOVEWORD'],
  ]) {
    const t6 = await launch(`test/fixtures/${file}`);
    await addPatches(t6, 0, [patch]);
    const o6 = `${TMP}ls_s59_${file}`;
    await t6.save(o6);
    await t6.close();
    const tx = pdftext(o6);
    if (keep && !tx.includes(keep)) throw new Error(`${file}: still-visible "${keep}" removed`);
    if (gone && tx.includes(gone)) throw new Error(`${file}: erased "${gone}" still extractable`);
  }

  // a tesseract OCR layer on a /Rotate 270 page: erasing one line takes its
  // words and leaves every word of the line next to it
  const ROT = new URL('../fixtures/struct_ocrrot.pdf', import.meta.url).pathname;
  const lines = [...execFileSync('pdftotext', ['-bbox-layout', ROT, '-']).toString().matchAll(/<line xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">/g)]
    .map((m) => m.slice(1, 5).map(Number)).filter(([x0, y0, x1, y1]) => y1 - y0 > 2 * (x1 - x0)).sort((a, b) => a[0] - b[0]);
  const k = lines.findIndex((l, i) => i && l[0] - lines[i - 1][2] < 20 && Math.min(l[3], lines[i - 1][3]) - Math.max(l[1], lines[i - 1][1]) > 20);
  const [keepL, eraseL] = [lines[k - 1], lines[k]];
  const wordsOf = (f) => [...execFileSync('pdftotext', ['-bbox', f, '-']).toString().matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]+)</g)].map((m) => [...m.slice(1, 5).map(Number), m[5]]);
  const t7 = await launch('test/fixtures/struct_ocrrot.pdf');
  await addPatches(t7, 0, [{ x: eraseL[0] - 1, y: eraseL[1] - 1, w: eraseL[2] - eraseL[0] + 2, h: eraseL[3] - eraseL[1] + 2 }]);
  await t7.save(`${TMP}ls_s59_rot.pdf`);
  await t7.close();
  const before = wordsOf(ROT), after = wordsOf(`${TMP}ls_s59_rot.pdf`);
  const within = (w, l) => w[0] >= l[0] - 0.5 && w[2] <= l[2] + 0.5 && w[1] >= l[1] - 0.5 && w[3] <= l[3] + 0.5;
  const there = (w) => after.some((a) => a[4] === w[4] && Math.abs(a[0] - w[0]) < 2 && Math.abs(a[1] - w[1]) < 2);
  const lost = before.filter((w) => within(w, keepL) && !there(w)).length;
  const left = before.filter((w) => within(w, eraseL) && there(w)).length;
  if (lost || left) throw new Error(`rotated OCR: ${lost} word(s) of the line beside the erase lost, ${left} erased word(s) left`);
  console.log('ok gray ICC + partial OCR erase');
};
