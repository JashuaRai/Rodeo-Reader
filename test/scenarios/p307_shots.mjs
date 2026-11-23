// W5-I screenshots for the report (synthetic fixtures only, hidden window, 1440 x 900), in
// /tmp/lp-shots-i/ (LP_SHOTS overrides): the tool column with Add Text, a typed block
// selected with its handles, a page block mid-drag with guides on the invoice, a marquee
// selection mid-drag with guides.
import { mkdirSync } from 'node:fs';
import { assert, grabPoint } from './lib_blocks.mjs';
import { showPage, boxesOf } from './lib_editboxes.mjs';

export default async ({ launch }) => {
  const dir = process.env.LP_SHOTS || '/tmp/lp-shots-i/';
  mkdirSync(dir, { recursive: true });
  const t = await launch('test/fixtures/invoice.pdf');
  await t.eval(() => window.__lsGuides.set(true));
  const vp = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; });
  // 1. the tool column, Add Text chosen
  await t.tool('addtext');
  const tools = await t.eval(() => { const r = document.getElementById('tools').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: Math.min(r.height, 520) }; });
  await t.win.screenshot({ path: dir + '1-tool-column.png', clip: tools });
  // 2. a typed box, selected by its outline (Edit Text), with its side handles
  await showPage(t, 0);
  await t.click(0, 330, 690);
  await t.type('Approved for payment');
  await t.key('Escape');
  await t.key('Escape');
  const tb = (await boxesOf(t, 0)).find((b) => b.obj);
  const g = await grabPoint(t, 0, tb);
  await t.click(0, g[0], g[1]);
  assert((await t.eval(() => window.__lsBlocks.selected()))?.shown, 'selected');
  await t.win.mouse.move(vp.x + 5, vp.y + 5);
  await t.idle(200);
  await t.win.screenshot({ path: dir + '2-block-selected.png', clip: vp });
  await t.key('Escape');
  // 3. a page block mid-drag, its left edge lining up with another block (guides)
  const boxes = (await boxesOf(t, 0)).filter((b) => b.ids);
  // (the payment terms paragraph, lined up with the BILL TO block's left edge)
  const pb = boxes.filter((b) => b.ids.length > 1).sort((a, c) => c.y - a.y)[0];
  const target = boxes.filter((b) => b.ids.length > 1 && b.x > pb.x + 100).sort((a, c) => a.y - c.y)[0];
  const gp = await grabPoint(t, 0, pb);
  const z = await t.eval(() => window.__ls.zoom);
  const A = await t.pt(0, gp[0], gp[1]);
  await t.win.mouse.move(A.x, A.y);
  await t.win.mouse.down();
  const dx = (target.x - pb.x + 1.5 / z) * z, dy = -50 * z;
  await t.win.mouse.move(A.x + dx / 2, A.y + dy / 2, { steps: 5 });
  await t.win.mouse.move(A.x + dx, A.y + dy, { steps: 5 });
  await t.win.waitForTimeout(300);
  const g3 = await t.eval(() => window.__lsGuides.shown());
  await t.win.screenshot({ path: dir + '3-block-drag-guides.png', clip: vp });
  await t.win.keyboard.press('Escape');
  await t.win.mouse.up();
  await t.idle();
  console.log('block drag guides:', JSON.stringify(g3));
  assert(g3.length > 0, 'guides showed in shot 3');
  // 4. a marquee selection mid-drag
  await t.tool('marquee');
  // (the payment terms paragraph selected, carried up and right, its left edge near the
  // BILL TO block's)
  await t.drag(0, [[pb.x - 3, pb.y - 3], [pb.x + pb.w + 3, pb.y + pb.h + 3]]);
  const M = await t.pt(0, pb.x + 20, pb.y + pb.h / 2);
  await t.win.mouse.move(M.x, M.y);
  await t.win.mouse.down();
  await t.win.mouse.move(M.x + 60, M.y - 40, { steps: 5 });
  await t.win.mouse.move(M.x + (target.x - pb.x + 3) * z + 1, M.y - 150 * z, { steps: 5 });
  await t.win.waitForFunction(() => !window.__ls.sel && document.querySelector('.drag-layer .drag-preview canvas'), null, { timeout: 10000, polling: 50 }); // (lifted, its preview following the pointer, dragmove.js)
  await t.win.mouse.move(M.x + (target.x - pb.x + 3) * z, M.y - 150 * z);
  await t.win.waitForTimeout(300);
  const g4 = await t.eval(() => window.__lsGuides.shown());
  await t.win.screenshot({ path: dir + '4-marquee-drag-guides.png', clip: vp });
  await t.win.keyboard.press('Escape');
  await t.win.mouse.up();
  await t.idle();
  console.log('marquee drag guides:', JSON.stringify(g4));
  assert(g4.length > 0, 'guides showed in shot 4');
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
