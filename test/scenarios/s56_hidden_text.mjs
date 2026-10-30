// Invisible text (an OCR layer, in a form XObject or the page itself) under an
// erase is dropped from the saved file like visible text, also when the erase
// sits a little off the line (OCR layers do); invisible words the erase only
// grazes stay searchable.
import { execFileSync } from 'node:child_process';
import { qpdfCheck, cleanNames, pdftext, addPatches } from '../pdfcheck.mjs';
const SRC = new URL('../fixtures/struct_ocrform.pdf', import.meta.url).pathname;
// word boxes (points from the top) from pdftotext
const boxes = () => {
  const html = execFileSync('pdftotext', ['-bbox', SRC, '-']).toString();
  return Object.fromEntries([...html.matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]+)</g)].map((m) => [m[5], m.slice(1, 5).map(Number)]));
};
export default async ({ launch }) => {
  const b = boxes();
  const around = ([x0, y0, x1, y1]) => ({ x: x0 - 3, y: y0 - 4, w: x1 - x0 + 6, h: y1 - y0 + 8 });
  const t = await launch(SRC);
  const [dx0, dy0, dx1, dy1] = b.delta;
  // 'zeta' is covered like an OCR layer sits under a scanned line: shifted down by a third of its height
  const [zx0, zy0, zx1, zy1] = b.zeta, zh = zy1 - zy0;
  await addPatches(t, 0, [around(b.alpha), around(b.gamma), around(b.epsilon), { x: dx0 - 2, y: dy0 - 4, w: (dx1 - dx0) * 0.3, h: dy1 - dy0 + 8 }, { x: zx0 - 3, y: zy0 + zh / 3, w: zx1 - zx0 + 6, h: zh }]);
  const out = '/tmp/ls_s56.pdf';
  await t.save(out);
  qpdfCheck(out);
  cleanNames(out);
  const text = pdftext(out);
  for (const w of ['alpha', 'gamma', 'epsilon', 'zeta']) if (text.includes(w)) throw new Error(`erased "${w}" still extractable`);
  for (const w of ['Visible', 'beta', 'Hidden', 'delta', 'Plain']) if (!text.includes(w)) throw new Error(`"${w}" lost`);
  console.log('ok hidden text under erases removed');
};
