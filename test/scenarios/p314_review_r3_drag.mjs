// W5-I review round 3, findings 4 to 7 (D_ONLY=n runs one). Each fails on 2d8ea2e. What is on
// screen during the drag is compared with the result by screenshots (ink and its centre), so the
// check doesn't depend on how the preview is built.
// 4 a block dragged from page 8 onto page 9 (a page group boundary) shows its words all the way
// 5 a square dropped on a page turned 90 degrees lands where its preview was
// 6 a wheel scroll with the pointer still: page 1's snap goes when the pointer is over page 2,
//   and the drop lands where the preview was
// 7 the pointer in the gutter between pages: no snap (the four lines follow the box)
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
import { assert, grabPoint } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';
import { blockLanded } from './lib_dragmatrix.mjs';
import { checkEdges, snappedLines } from './lib_guides.mjs';

const on = (n) => !process.env.D_ONLY || process.env.D_ONLY.split(',').includes(String(n));
async function twoPages(file, lines) {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  for (const L of lines) {
    const p = d.addPage([612, 792]);
    for (const [s, x, y] of L) p.drawText(s, { x, y: 792 - y, size: 12, font: f });
  }
  writeFileSync(file, await d.save());
  return file;
}
const square = (t, i, x, y) => t.eval(async ([i, x, y]) => {
  const c = document.createElement('canvas');
  c.width = c.height = 80;
  c.getContext('2d').fillRect(0, 0, 80, 80);
  await window.__ls.features.addImageObject(c, 40, 40, { page: window.__ls.doc.pages[i], x, y });
}, [i, x, y]);
// the ink (dark, not a guide's green) in a client rectangle: amount and centre
async function ink(t, r) {
  const png = await t.win.screenshot({ clip: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.w), height: Math.round(r.h) } });
  return t.eval(async (b64) => {
    const im = new Image();
    im.src = 'data:image/png;base64,' + b64;
    await im.decode();
    const c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d');
    g.drawImage(im, 0, 0);
    const d = g.getImageData(0, 0, im.width, im.height).data;
    let m = 0, cx = 0, cy = 0;
    for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) {
      const i = (y * im.width + x) * 4;
      if (d[i + 1] > d[i] + 60 || d[i + 2] > d[i] + 60) continue; // (a guide's green, a frame's or a selection's blue)
      const k = Math.max(0, 200 - (d[i] + d[i + 1] + d[i + 2]) / 3);
      (m += k), (cx += k * x), (cy += k * y);
    }
    return { m, cx: cx / m, cy: cy / m };
  }, png.toString('base64'));
}
const guidesShown = async (t) => ((await snappedLines(t)).length ? [await t.eval(() => window.__lsDragMove.last().page)] : []); // (the page an edge is snapped on)
const restOn = async (t, i, x, y) => {
  await t.move(i, x, y);
  await t.move(i, x + 1, y);
  await t.win.waitForFunction(([i, x]) => window.__lsGuides.collect(i).xs.some((v) => Math.abs(v - x) < 0.5), [i, x - 20], { timeout: 8000, polling: 50 });
};
async function sameAfterRelease(t, what, clip, { place = true } = {}) {
  if (process.env.D_SHOTS) await t.win.screenshot({ path: `/tmp/lp-d-${what.split(' ')[0]}-before.png`, clip: { x: Math.round(clip.x), y: Math.round(clip.y), width: Math.round(clip.w), height: Math.round(clip.h) } });
  // (the moving box's lines lie over its edges: not in this picture)
  const lines = (v) => t.eval((v) => { const l = document.querySelector('.guides-layer'); if (l) l.style.visibility = v; }, v);
  await lines('hidden');
  const before = await ink(t, clip);
  await lines('');
  await t.win.mouse.up();
  await t.idle(300);
  await t.key('Escape'); // (no selection handles over it)
  await t.idle(200);
  const after = await ink(t, clip);
  if (process.env.D_SHOTS) await t.win.screenshot({ path: `/tmp/lp-d-${what.split(' ')[0]}-after.png`, clip: { x: Math.round(clip.x), y: Math.round(clip.y), width: Math.round(clip.w), height: Math.round(clip.h) } });
  console.log(`${what}: ink ${before.m.toFixed(0)} -> ${after.m.toFixed(0)}, centre moved ${(after.cx - before.cx).toFixed(2)}, ${(after.cy - before.cy).toFixed(2)} px`);
  assert(before.m > 0.2 * after.m, `${what}: nothing of it showed during the drag (${before.m.toFixed(0)} vs ${after.m.toFixed(0)} after)`);
  if (place) assert(Math.abs(after.m / before.m - 1) < 0.2 && Math.hypot(after.cx - before.cx, after.cy - before.cy) < 0.6, `${what}: the drop isn't where the preview was`);
}
export default async ({ launch }) => {
  if (on(4)) {
    const file = TMP + 'p314_nine.pdf';
    const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < 9; i++) {
      const p = d.addPage([612, 792]);
      if (i === 7) p.drawText('Follow the moving sentence', { x: 200, y: 792 - 600, size: 14, font: f });
      p.drawText(`Page ${i + 1}`, { x: 60, y: 760, size: 10, font: f });
    }
    writeFileSync(file, await d.save());
    const t = await launch(file);
    await t.eval(() => window.__ls.setZoom(0.5));
    await t.idle(400);
    await t.tool('text');
    const b = (await showPage(t, 7)).find((x) => x.ids && x.w > 100);
    const g = await grabPoint(t, 7, b);
    const A = await t.pt(7, g[0], g[1]);
    await t.win.mouse.move(A.x, A.y);
    await t.win.mouse.down();
    const B = await t.eval(() => window.__ls.toClient(8, 343.5, 220));
    await t.win.mouse.move((A.x + B.x) / 2, (A.y + B.y) / 2, { steps: 5 });
    await t.win.mouse.move(B.x, B.y, { steps: 5 });
    await t.idle(300);
    assert((await t.eval((p) => window.__ls.pageAtPoint(p.x, p.y), B)) === 8, '4: setup: the pointer over page 9');
    const z = await t.eval(() => window.__ls.zoom);
    const src = await t.eval((id) => { const l = window.__ls.doc.pages[7]._textModel.lines.find((x) => x.id === id); return { x: l.x, base: l.baseline }; }, b.ids[0]);
    const last = await t.eval(() => window.__lsDragMove?.last() || null);
    await sameAfterRelease(t, '4 page 8 -> 9', { x: B.x - (g[0] - b.x) * z - 4, y: B.y - 4, w: b.w * z + 8, h: b.h * z + 14 }, { place: false });
    if (last) await blockLanded(t, '4 page 8 -> 9', { ...src, box: b }, last, 8);
    await t.close();
  }
  if (on(5)) {
    const t = await launch(await twoPages(TMP + 'p314_rot.pdf', [[['A printed line', 250, 300]], [['A printed line on page two', 332, 300]]]));
    await t.eval(async () => { const a = window.__ls; await a.features.pageOps.rotatePages([a.doc.pages[1]], 90); });
    await t.idle(300);
    await t.eval(() => window.__ls.setZoom(0.5));
    await t.idle(400);
    await t.eval(() => window.__lsGuides.set(true));
    await t.tool('move');
    await restOn(t, 1, 352, 296);
    await square(t, 0, 100, 100);
    const A = await t.pt(0, 120, 120);
    await t.win.mouse.move(A.x, A.y);
    await t.win.mouse.down();
    const B = await t.eval(() => window.__ls.toClient(1, 360, 140));
    await t.win.mouse.move((A.x + B.x) / 2, (A.y + B.y) / 2, { steps: 5 });
    await t.win.mouse.move(B.x, B.y, { steps: 5 });
    await t.idle(300);
    await sameAfterRelease(t, '5 onto a turned page', { x: B.x - 30, y: B.y - 30, w: 60, h: 60 });
    await t.close();
  }
  if (on(6)) {
    const t = await launch(await twoPages(TMP + 'p314_scroll.pdf', [[['A printed line', 250, 300]], [['Another printed line', 330, 300]]]));
    await t.eval(() => window.__ls.setZoom(1));
    await t.idle(300);
    await t.eval(() => window.__lsGuides.set(true));
    await t.tool('move');
    await restOn(t, 0, 270, 296);
    await square(t, 0, 100, 100);
    const A = await t.pt(0, 120, 120);
    await t.win.mouse.move(A.x, A.y);
    await t.win.mouse.down();
    const B = await t.eval(() => window.__ls.toClient(0, 272, 700));
    await t.win.mouse.move((A.x + B.x) / 2, (A.y + B.y) / 2, { steps: 5 });
    await t.win.mouse.move(B.x, B.y, { steps: 5 });
    await t.idle(200);
    assert((await guidesShown(t)).includes(0), '6: setup: page 1 shows the x 250 guide');
    await t.win.mouse.wheel(0, 285);
    await t.idle(400);
    const over = await t.eval((p) => window.__ls.pageAtPoint(p.x, p.y), B);
    assert(over === 1, '6: setup: the pointer is over page 2 after the scroll: ' + over);
    const shown = await guidesShown(t);
    await checkEdges(t, '6 over page 2', 0);
    assert(shown.every((p) => p === 1), '6: guides still on the page the pointer left: ' + JSON.stringify(shown));
    await sameAfterRelease(t, '6 scrolled onto page 2', { x: B.x - 30, y: B.y - 30, w: 60, h: 60 });
    await t.close();
  }
  if (on(7)) {
    const t = await launch(await twoPages(TMP + 'p314_gutter.pdf', [[['A printed line', 250, 300]], []]));
    await t.eval(() => window.__ls.setZoom(0.5));
    await t.idle(300);
    await t.eval(() => window.__lsGuides.set(true));
    await t.tool('move');
    await restOn(t, 0, 270, 296);
    await square(t, 0, 100, 100);
    const A = await t.pt(0, 120, 120);
    await t.win.mouse.move(A.x, A.y);
    await t.win.mouse.down();
    const B = await t.eval(() => window.__ls.toClient(0, 272, 788));
    await t.win.mouse.move(B.x, B.y, { steps: 8 });
    await t.idle(200);
    assert((await guidesShown(t)).includes(0), '7: setup: the x 250 guide on page 1');
    await t.win.mouse.move(B.x, B.y + 9, { steps: 3 }); // (into the gutter, 4.5 pt below page 1 at 50%)
    await t.idle(200);
    assert((await t.eval((p) => window.__ls.pageAtPoint(p.x, p.y + 9), B)) === -1, '7: setup: the pointer over no page');
    const shown = await guidesShown(t);
    await checkEdges(t, '7 in the gutter', 0);
    await t.win.mouse.up();
    await t.idle();
    assert(!shown.length, '7: a guide shown with the pointer in the gutter: ' + JSON.stringify(shown));
    await t.close();
  }
  console.log('ok');
};
