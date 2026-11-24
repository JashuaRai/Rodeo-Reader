// W5-I Part 3: alignment guides with snapping, for every drag that moves or resizes something
// on a page: a page block (Edit Text), a typed box (its outline), an object (Move tool), a
// corner handle, a text box's side handle, a marquee selection. The moving box's four edges are
// drawn across the view all along (p317); within 5 screen px of another thing's edge it snaps and
// the line of the snapped edge is stronger; Control suspends the snap; arrows
// never snap; nothing is left on screen after a drag or a cancel; the menu setting turns it off.
import { assert, grabPoint } from './lib_blocks.mjs';
import { showPage, boxesOf } from './lib_editboxes.mjs';

const objsOf = (t, i = 0) => t.eval((i) => window.__ls.doc.pages[i].objects.map((o) => ({ id: o.id, kind: o.kind, x: o.x, y: o.y, w: o.w, h: o.h, wrap: o.wrap || 0, ax: o.ax })), i);
const isSnapped = (l) => l.vertical && l.snapped;
const leftover = (t) => t.eval(() => document.querySelectorAll('.guides-layer, .guides-layer > div').length);

// press at `from` (page units), move by d (page units) in steps, look at the guides, then
// release (or cancel with Escape); ctrl: Control held after the press
async function guidedDrag(t, i, from, d, { ctrl = false, cancel = false, client = null } = {}) {
  const A = client || (await t.pt(i, from[0], from[1]));
  const z = await t.eval(() => window.__ls.zoom);
  await t.win.mouse.move(A.x, A.y);
  await t.win.mouse.down();
  if (ctrl) await t.win.keyboard.down('Control');
  await t.win.mouse.move(A.x + (d[0] * z) / 2, A.y + (d[1] * z) / 2, { steps: 4 });
  await t.win.mouse.move(A.x + d[0] * z, A.y + d[1] * z, { steps: 4 });
  await t.win.waitForTimeout(120);
  const shown = await t.eval(() => window.__lsGuides.shown());
  if (cancel) await t.win.keyboard.press('Escape');
  await t.win.mouse.up();
  if (ctrl) await t.win.keyboard.up('Control');
  await t.idle();
  return shown;
}

export default async ({ launch }) => {
  const t = await launch('test/fixtures/invoice.pdf');
  await t.eval(() => window.__lsGuides.set(true));
  const z = await t.eval(() => window.__ls.zoom);
  const px = (n) => n / z;
  // two typed boxes at different places (Add Text)
  await t.tool('addtext');
  await t.click(0, 120, 640);
  await t.type('Left edge here');
  await t.key('Escape');
  await t.click(0, 300, 720);
  await t.type('Moving box');
  await t.key('Escape');
  await t.key('Escape'); // (Edit Text)
  let [A, B] = await objsOf(t);
  await boxesOf(t, 0);

  // 1. a typed box by its outline (Edit Text): its left edge 3 px from A's left edge snaps onto it
  const bb = (await t.eval(() => window.__lsEditBoxes.boxes(0))).find((x) => x.obj === B.id);
  const g1 = await grabPoint(t, 0, bb);
  assert(g1, 'B has an outline');
  const want = [A.x - B.x + px(3), 37];
  let shown = await guidedDrag(t, 0, g1, want);
  let B2 = (await objsOf(t)).find((o) => o.id === B.id);
  assert(shown.some(isSnapped), 'a vertical guide while B lines up with A: ' + JSON.stringify(shown));
  assert(Math.abs(B2.x - A.x) < 0.01, `typed box: snapped onto A's left edge: ${B2.x} vs ${A.x}`);
  assert((await leftover(t)) === 0, 'nothing left after the drag');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  // the same drag with Control: no guide, no snap (it lands 3 px off)
  await boxesOf(t, 0);
  shown = await guidedDrag(t, 0, g1, want, { ctrl: true });
  B2 = (await objsOf(t)).find((o) => o.id === B.id);
  assert(shown.length === 4 && !shown.some((l) => l.snapped) && Math.abs(B2.x - A.x - px(3)) < px(1), `Control: no guide, no snap: ${JSON.stringify(shown)} ${B2.x - A.x}`);
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  // a cancelled drag (Escape) leaves nothing either, and the box where it was
  await boxesOf(t, 0);
  await guidedDrag(t, 0, g1, want, { cancel: true });
  assert((await leftover(t)) === 0 && (await objsOf(t)).find((o) => o.id === B.id).x === B.x, 'Escape: nothing left, nothing moved');

  // 2. the page's own block (Edit Text): guides show, and the drop differs from the Control drop
  //    by the snap (at most 5 px)
  const blocks = (await showPage(t, 0)).filter((x) => x.ids);
  // (one whose drop by another's left edge stays on the page: text stops at its edge, p322)
  const W = await t.eval(() => window.__ls.doc.pages[0].width);
  const [pb, other] = blocks.sort((a, c) => c.w - a.w).flatMap((p) => blocks.filter((x) => x !== p && Math.abs(x.x - p.x) > 20 && x.x + p.w < W - 15).map((x) => [p, x]))[0];
  const gp = await grabPoint(t, 0, pb);
  const dPage = [other.x - pb.x + px(2), 30];
  shown = await guidedDrag(t, 0, gp, dPage);
  const snapX = (await objsOf(t)).find((o) => o.kind === 'text' && o.id !== A.id && o.id !== B.id).x;
  assert(shown.some(isSnapped), 'page block: a vertical guide: ' + JSON.stringify(shown));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  await showPage(t, 0);
  await guidedDrag(t, 0, gp, dPage, { ctrl: true });
  const freeX = (await objsOf(t)).find((o) => o.kind === 'text' && o.id !== A.id && o.id !== B.id).x;
  // (it snaps to the nearest line within 5 px, which may be another feature than that edge)
  assert(Math.abs(freeX - snapX) > 1e-3 && Math.abs(freeX - snapX) <= px(5) + 0.01, `page block: the snap moved the drop by at most 5 px: ${freeX - snapX}`);
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();

  // 3. arrows never snap: B nudged 1 pt right of a place 1 pt from A's edge
  await boxesOf(t, 0);
  await t.click(0, g1[0], g1[1]);
  assert((await t.eval(() => window.__lsBlocks.selected()))?.id === B.id, 'B selected');
  await t.key('ArrowRight');
  await t.idle(200);
  assert(Math.abs((await objsOf(t)).find((o) => o.id === B.id).x - B.x - 1) < 1e-6, 'an arrow moves exactly 1 pt (no snap)');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();

  // 4. the Move tool: an object drag snaps (B's left onto A's), and a corner handle snaps
  await t.tool('move');
  shown = await guidedDrag(t, 0, [B.x + B.w / 2, B.y + B.h / 2], [A.x - B.x + px(2), 0]); // (from the right: a page block's edge lies 4 px left of A's)
  B2 = (await objsOf(t)).find((o) => o.id === B.id);
  assert(shown.some(isSnapped) && Math.abs(B2.x - A.x) < 0.01, `Move tool: snapped: ${B2.x} vs ${A.x} ${JSON.stringify(shown)}`);
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  // an image object, its se corner dragged near A's right edge
  await t.eval(async () => {
    const c = document.createElement('canvas');
    c.width = c.height = 40;
    const g = c.getContext('2d');
    g.fillStyle = '#c33';
    g.fillRect(0, 0, 40, 40);
    await window.__ls.features.addImageObject(c, 40, 40, { page: window.__ls.doc.pages[0], x: 100, y: 520 });
  });
  await t.idle();
  const im = (await objsOf(t)).find((o) => o.kind === 'image');
  await t.click(0, im.x + im.w / 2, im.y + im.h / 2);
  const se = await t.eval(() => { const r = document.querySelector('.sel-box .h.se').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  const right = A.x + A.w;
  shown = await guidedDrag(t, 0, null, [right - (im.x + im.w) - px(3), 0], { client: se });
  const im2 = (await objsOf(t)).find((o) => o.id === im.id);
  // (aspect kept: the snap that moves the corner least sets the scale, r1)
  // (the lines before the release: the four edges of the box as it landed; only the moved corner's snap)
  const c0 = await t.eval(([x, y]) => window.__ls.toClient(0, x, y), [im2.x, im2.y]), c1 = await t.eval(([x, y]) => window.__ls.toClient(0, x, y), [im2.x + im2.w, im2.y + im2.h]);
  for (const l of shown) assert(Math.abs(l.at - { l: c0.x, r: c1.x, t: c0.y, b: c1.y }[l.side]) <= 0.6, `corner handle: line ${l.side} at ${l.at}, the box ${JSON.stringify([c0, c1])}`);
  assert(shown.length === 4 && shown.some((l) => l.snapped) && shown.every((l) => !l.snapped || ['r', 'b'].includes(l.side)), 'corner handle: the snapped edge: ' + JSON.stringify(shown));
  void right;
  assert((await leftover(t)) === 0, 'nothing left after the resize');
  // 5. a text box's side handle (Move tool): A's wrap edge dragged near B's right edge snaps onto it
  await t.click(0, A.x + A.w / 2, A.y + A.h / 2);
  const eh = await t.eval(() => { const r = document.querySelector('.sel-box .h.e').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  const Bright = B.x + B.w;
  shown = await guidedDrag(t, 0, null, [Bright - (A.x + A.w) + px(1), 0], { client: eh });
  const Aw = (await objsOf(t)).find((o) => o.id === A.id);
  assert(shown.some(isSnapped) && Math.abs(Aw.ax + Aw.wrap - Bright) < 0.05, `side handle: the wrap edge snapped onto B's right edge: ${Aw.ax + Aw.wrap} vs ${Bright} ${JSON.stringify(shown)}`);
  assert((await leftover(t)) === 0, 'nothing left after the side handle');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();

  // 6. a marquee selection moved: guides show, the selection's edge snaps; Control: neither
  await t.tool('marquee');
  const pieceX = async () => (await objsOf(t)).find((x) => x.kind === 'image' && x.id !== im.id)?.x;
  await t.drag(0, [[60, 400], [140, 440]]);
  shown = await guidedDrag(t, 0, [100, 420], [A.x - 60 - px(2), 120]);
  assert(shown.some(isSnapped), 'marquee move: a vertical guide: ' + JSON.stringify(shown));
  const snapped = await pieceX();
  assert((await leftover(t)) === 0, 'nothing left after the selection move');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  await t.drag(0, [[60, 400], [140, 440]]);
  shown = await guidedDrag(t, 0, [100, 420], [A.x - 60 - px(2), 120], { ctrl: true });
  const free = await pieceX();
  assert(shown.length === 4 && !shown.some((l) => l.snapped), 'marquee move with Control: no snap');
  // (the selection snapped to the nearest line within 5 px: A's edge 2 px away, or a closer one)
  assert(snapped != null && free != null && Math.abs(snapped - free) > 1e-3 && Math.abs(snapped - free) <= px(5) + 0.01, `marquee move: snapped by at most 5 px: ${snapped} vs ${free}`);
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();

  // 7. View ▸ Snap to Guides off: no guide, no snap
  await t.eval(() => window.__ls.run('guides.toggle'));
  assert(!(await t.eval(() => window.__lsGuides.on())), 'the setting is off');
  await t.tool('move');
  shown = await guidedDrag(t, 0, [B.x + B.w / 2, B.y + B.h / 2], [A.x - B.x + px(2), 0]);
  B2 = (await objsOf(t)).find((o) => o.id === B.id);
  assert(!shown.length && Math.abs(B2.x - A.x - px(2)) < px(1), 'setting off: no guide, no snap');
  const checked = await t.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label === 'View').submenu.items.find((i) => i.label === 'Snap to Guides').checked);
  assert(checked === false, 'the menu check follows');
  await t.eval(() => window.__ls.run('guides.toggle'));
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  // (remembered: a new window starts with the setting as it was left: on)
  const t2 = await launch('test/fixtures/invoice.pdf');
  assert(await t2.eval(() => window.__lsGuides.on()), 'remembered: on');
  await t2.close();
};
