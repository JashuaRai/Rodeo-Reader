// Save keeps an image object's own pixels: never enlarged when it's drawn big,
// capped at 600 dpi when it's drawn tiny, saved pixel for pixel in between.
import { newImages } from '../dpi.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const root = new URL('../..', import.meta.url).pathname;
export default async ({ launch }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  await t.eval(() => { const a = window.__ls; a.doc.pages = [a.doc.pages[0]]; a.current = a.doc.pages[0]; });
  await t.save(`${TMP}ls_s33_base.pdf`);
  await t.eval(async (path) => {
    const p = window.__ls.current;
    const f = await window.host.loadFile(path);
    const bmp = await createImageBitmap(new Blob([f.bytes], { type: f.mime }));
    const c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    p.objects = [{ kind: 'image', id: 1e6, canvas: c, orig: c, x: 10, y: 10, w: 400, h: 175, rot: 0, opacity: 1 }];
  }, root + 'test/fixtures/signature_clean.png');
  const res = {};
  for (const [label, k] of [['native', 1], ['big', 4], ['tiny', 0.1]]) {
    await t.eval((k) => { const o = window.__ls.current.objects[0]; window.__ls.current.objects = [{ ...o, w: 400 * k, h: 175 * k }]; }, k);
    await t.save(`${TMP}ls_s33_${label}.pdf`);
    const [img] = newImages(`${TMP}ls_s33_${label}.pdf`, `${TMP}ls_s33_base.pdf`);
    res[label] = { px: img.px, dpi: Math.round(img.dpi) };
  }
  console.log(JSON.stringify(res));
  assert(res.native.px[0] === 1600 && res.native.px[1] === 700, 'image not saved pixel for pixel');
  assert(res.big.px[0] === 1600 && res.big.px[1] === 700, 'image drawn big was enlarged: ' + res.big.px);
  assert(Math.abs(res.tiny.dpi - 600) <= 1 && res.tiny.px[0] < 1600, 'image drawn tiny not capped at 600 dpi');
  console.log('s33 ok');
};
