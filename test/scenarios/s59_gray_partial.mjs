// Gray PNGs with an ICC profile save in the colors the app shows (8 and 16
// bit), and invisible OCR text an erase covers only partly stays searchable.
import { qpdfCheck, gsRender, pixels, pdftext, addPatches } from '../pdfcheck.mjs';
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
  console.log('ok gray ICC + partial OCR erase');
};
