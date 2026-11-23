// W5-I screenshots for the report (synthetic fixtures only, hidden window, 1440 x 900), in
// /tmp/lp-shots-i/ (LP_SHOTS overrides): the tool column with Add Text, a typed block
// selected with its handles, a page block mid-drag with its lines on the invoice, a marquee
// selection mid-drag with its lines; 5 to 7: a small tick among a grid of small boxes (a form made
// here): free, in line with a column and a row, and between two pages.
import { mkdirSync, writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
import { assert, grabPoint } from './lib_blocks.mjs';
import { showPage, boxesOf } from './lib_editboxes.mjs';
import { checkEdges } from './lib_guides.mjs';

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
  assert(g3.length >= 4, 'the lines showed in shot 3');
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
  assert(g4.length >= 4, 'the lines showed in shot 4');
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));

  // 5 to 7. a form: rows and columns of small boxes with labels; a tick the size of a box
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  for (let k = 0; k < 2; k++) {
    const p = d.addPage([612, 792]);
    p.drawText('Weekly check sheet', { x: 60, y: 730, size: 16, font: f });
    for (let r = 0; r < 12; r++) {
      p.drawText(`Item ${r + 1}`, { x: 60, y: 686 - r * 26, size: 10, font: f });
      for (let c = 0; c < 6; c++) {
        p.drawRectangle({ x: 150 + c * 72, y: 682 - r * 26, width: 12, height: 12, borderColor: rgb(0.2, 0.2, 0.2), borderWidth: 0.8 });
        p.drawText(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][c], { x: 168 + c * 72, y: 685 - r * 26, size: 9, font: f });
      }
    }
  }
  const form = TMP + 'p307_form.pdf';
  writeFileSync(form, await d.save());
  const u = await launch(form);
  await u.eval(() => { window.__ls.setZoom(1); window.__lsGuides.set(true); });
  await u.idle(300);
  const tick = (x, y) => u.eval(async ([x, y]) => {
    const c = document.createElement('canvas');
    c.width = c.height = 48;
    const g = c.getContext('2d');
    (g.lineWidth = 7), (g.lineCap = 'round'), (g.strokeStyle = '#111');
    g.beginPath(), g.moveTo(7, 26), g.lineTo(19, 39), g.lineTo(41, 9), g.stroke();
    await window.__ls.features.addImageObject(c, 12, 12, { page: window.__ls.doc.pages[0], x, y });
  }, [x, y]);
  // (two ticks in their boxes: what the moved one lines up with)
  await tick(294, 98);
  await tick(438, 254);
  await tick(500, 420);
  await u.tool('move');
  await u.eval(() => window.__ls.selectObject(null));
  const S = await u.pt(0, 506, 426);
  await u.win.mouse.move(S.x, S.y);
  await u.win.mouse.down();
  const shotAt = async (i, x, y, name) => {
    const q = await u.eval(([i, x, y]) => window.__ls.toClient(i, x, y), [i, x, y]);
    await u.win.mouse.move(q.x, q.y, { steps: 6 });
    await u.win.waitForTimeout(250);
    const s = await checkEdges(u, name, 0);
    console.log(name, JSON.stringify(s.lines.map((l) => [l.side, +l.at.toFixed(1), l.snapped])));
    await u.win.screenshot({ path: dir + name + '.png', clip: vp });
    return s;
  };
  let sh = await shotAt(0, 400, 330, '5-tick-free');
  assert(sh.lines.length === 4 && !sh.lines.some((l) => l.snapped), 'shot 5: four lines, none snapped');
  sh = await shotAt(0, 302, 262, '6-tick-column-and-row');
  assert(sh.lines.some((l) => l.vertical && l.snapped) && sh.lines.some((l) => !l.vertical && l.snapped), 'shot 6: in line with a column and a row');
  await u.eval(() => (document.getElementById('viewport').scrollTop = 460));
  await u.idle(300);
  const gap = await u.eval(() => { const a = window.__ls, r = a.pageRect(0); return (r.bottom + a.pageRect(1).top) / 2 - a.toClient(0, 0, 0).y; });
  await shotAt(0, 302, gap, '7-tick-between-pages');
  await u.win.keyboard.press('Escape');
  await u.win.mouse.up();
  await u.idle();
  const e2 = u.errors();
  await u.close();
  assert(!e2.length, 'console errors: ' + e2.join('\n'));
};
