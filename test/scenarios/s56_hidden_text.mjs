// Invisible text (an OCR layer, in a form XObject or the page itself) under an
// erase is dropped from the saved file like visible text, also when the OCR
// text sits a little off the scanned ink that was erased; invisible words the
// erase only grazes stay searchable.
import { execFileSync } from 'node:child_process';
import { qpdfCheck, cleanNames, pdftext, addPatches } from '../pdfcheck.mjs';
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
  const out = '/tmp/ls_s56.pdf';
  await t.save(out);
  qpdfCheck(out);
  cleanNames(out);
  const text = pdftext(out);
  for (const w of ['alpha', 'gamma', 'epsilon', 'zeta']) if (text.includes(w)) throw new Error(`erased "${w}" still extractable`);
  for (const w of ['Visible', 'beta', 'Hidden', 'delta', 'Plain']) if (!text.includes(w)) throw new Error(`"${w}" lost`);
  console.log('ok hidden text under erases removed');
};
