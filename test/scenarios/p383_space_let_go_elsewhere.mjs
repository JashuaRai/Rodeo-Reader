// Space held for a pan and let go in another app's window (its key-up never reaches this one):
// the next marquee drag draws, it does not pan. (Before: Space stayed held, so every drag panned
// the page until Space was pressed again.)
import { mouse } from './lib_marquee.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/scanned.pdf');
  const m = await mouse(t);
  await m.zoom(2);
  await m.fresh();
  const A = [500, 300], B = [760, 480];
  const top = () => t.eval(() => document.getElementById('viewport').scrollTop);
  await t.win.mouse.click(400, 500);
  await t.win.keyboard.down(' ');
  let s0 = await top();
  await m.drag(B, A);
  await m.done();
  assert((await top()) === s0 + 180 && !(await m.sel()), 'setup: Space pans');
  // (the window loses the focus while the hand holds the page: the pan goes on to its release)
  await m.ev('mouseMoved', B, 0);
  await m.ev('mousePressed', B, 1);
  await m.ev('mouseMoved', [B[0], B[1] - 20], 1);
  await t.eval(() => window.dispatchEvent(new Event('blur')));
  await m.ev('mouseMoved', [B[0], B[1] - 50], 1);
  s0 = await top();
  await m.ev('mouseReleased', [B[0], B[1] - 90], 0);
  await m.done();
  assert((await top()) === s0 + 40, 'the pan under way went on: ' + [s0, await top()]);
  assert(!(await t.eval(() => document.getElementById('viewport').classList.contains('panning'))), 'the pan cursor is gone');
  const e = await m.rect(0, A, B);
  s0 = await top();
  await m.drag(A, B);
  await m.done();
  const s = await m.sel();
  assert(s && m.off(s, e) < 1 && (await top()) === s0, 'the marquee after it: ' + JSON.stringify({ s, e }));
  await t.win.keyboard.up(' ');
  await t.close();
};
