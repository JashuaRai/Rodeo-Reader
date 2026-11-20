import { TMP } from '../tmp.mjs';
const ellipse = (cx, cy, rx, ry, n = 48) => Array.from({ length: n + 1 }, (_, i) => [cx + rx * Math.cos((i / n) * 2 * Math.PI), cy + ry * Math.sin((i / n) * 2 * Math.PI)]);
export default async ({ launch }) => {
  const t = await launch('test/fixtures/photo_sign.jpg');
  await t.shot('s7a_before');
  // 1) lasso the "OPEN" word on the sign and drag it up into the sky
  await t.tool('lasso');
  await t.drag(0, ellipse(775, 690, 230, 85));
  await t.dragTo(0, [775, 690], 0, [775, 300]);
  // 2) erase "MAPLE STREET BAKERY" on the awning band with a rectangle
  await t.tool('marquee');
  await t.drag(0, [[1520, 455], [2390, 548]]);
  await t.key('Backspace');
  // 3) remove brush across "Mon - Sat"
  await t.tool('heal');
  await t.eval(() => (window.__ls.opts.brush = 40));
  await t.drag(0, [[660, 1000], [700, 1000], [780, 1000], [860, 1000], [890, 1000]]);
  // 3b) erase a strip of brick next to the door, and a patch of sky
  await t.tool('marquee');
  await t.drag(0, [[1520, 640], [1600, 1100]]);
  await t.key('Backspace');
  await t.drag(0, [[200, 150], [500, 350]]);
  await t.key('Backspace');
  // 4) magic wand on the sign board, then copy/paste
  await t.tool('wand');
  await t.click(0, 470, 600);
  const sel = await t.eval(() => window.__ls.sel && { w: window.__ls.sel.mask.w, h: window.__ls.sel.mask.h });
  console.log('wand selection', JSON.stringify(sel));
  await t.shot('s7b_after');
  await t.save(`${TMP}ls_s7.jpg`);
  console.log(t.errors().join('\n'));
};
