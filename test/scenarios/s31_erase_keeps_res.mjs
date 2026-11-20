// Erasing (or healing) a little of a lifted piece keeps the piece's own
// resolution: it's baked into the page pixel for pixel, only the erased spot
// is filled.
import { placedImages } from '../dpi.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  const piece = await t.eval(async () => {
    const a = window.__ls, p = a.doc.pages[0];
    a.doc.pages = [p];
    a.current = p;
    const { maskFromRect } = await import('./js/raster.js');
    a.setSelection(p, maskFromRect(272, 288, 1060, 112)); // the dark-blue heading
    const o = await a.liftSelection(true);
    return { px: [o.canvas.width, o.canvas.height], w: o.w, h: o.h };
  });
  console.log('piece', piece);
  assert(piece.px[0] === 2120 && piece.px[1] === 224, 'heading not lifted at 576 dpi: ' + piece.px);
  // a 1x1 pt erase on the piece's corner
  const after = await t.eval(async () => {
    const a = window.__ls, p = a.current;
    const { maskFromRect } = await import('./js/raster.js');
    a.setSelection(p, maskFromRect(272, 288, 4, 4));
    await a.eraseSelection();
    return { objects: p.objects.length, layers: p.layers.map((l) => ({ px: [l.canvas.width, l.canvas.height], w: l.w, h: l.h })) };
  });
  console.log('after erase', JSON.stringify(after));
  assert(after.objects === 0, 'piece not baked');
  const baked = after.layers.find((l) => Math.abs(l.w - piece.w) < 0.01 && Math.abs(l.h - piece.h) < 0.01);
  assert(baked && baked.px[0] === 2120 && baked.px[1] === 224, 'baked piece lost resolution: ' + JSON.stringify(after.layers));
  const small = after.layers.filter((l) => l !== baked);
  assert(small.length === 1 && small[0].w * small[0].h < 400, 'erase patch is not just the erased spot');
  await t.save(`${TMP}ls_s31.pdf`);
  const imgs = placedImages(`${TMP}ls_s31.pdf`).images;
  console.log('saved', JSON.stringify(imgs.map((i) => [i.px, Math.round(i.dpi)])));
  assert(imgs.some((i) => i.px[0] === 2120 && i.px[1] === 224 && Math.abs(i.dpi - 576) < 1), 'saved heading is not 2120x224 at 576 dpi');
  // healing over a lifted piece: same
  await t.eval(async () => {
    const a = window.__ls, p = a.current;
    p.layers = [];
    const { maskFromRect } = await import('./js/raster.js');
    a.setSelection(p, maskFromRect(272, 288, 1060, 112));
    await a.liftSelection(true);
  });
  await t.tool('heal');
  await t.drag(0, [[69, 73], [70, 73]]);
  const healed = await t.eval(() => window.__ls.current.layers.map((l) => [l.canvas.width, l.canvas.height]));
  console.log('after heal', JSON.stringify(healed));
  assert(healed.some(([w, h]) => w === 2120 && h === 224), 'heal baked the piece at lower resolution');
  console.log('s31 ok');
};
