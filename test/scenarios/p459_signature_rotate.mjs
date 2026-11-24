// Turning a placed signature by its round handle: about its centre, live, following the pointer, from
// where the handle was taken; Shift to 15 degrees; the Rotate slider and field follow as it turns, and
// typing in the field turns it. A turned one resizes by its corners (the opposite corner stays put, the
// shape is kept), moves with its turn, is saved as it shows, and Undo takes each back. On a turned page
// too, near the page's top, and for a small one. Every drag ends as a real hand's does (upLate).
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { assert } from './lib_editboxes.mjs';
import { signSetup, signState } from './lib_sign.mjs';
import { TMP } from '../tmp.mjs';

const rad = (d) => (d * Math.PI) / 180, turn = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
const corner = (o, c) => { // (a corner of the turned box, page units)
  const a = rad(o.rot), dx = (c.includes('w') ? -o.w : o.w) / 2, dy = (c.includes('n') ? -o.h : o.h) / 2;
  return [o.x + o.w / 2 + dx * Math.cos(a) - dy * Math.sin(a), o.y + o.h / 2 + dx * Math.sin(a) + dy * Math.cos(a)];
};
const mid = (o) => [o.x + o.w / 2, o.y + o.h / 2];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export default async ({ launch }) => {
  const { file, userData } = await signSetup('p459');
  const t = await launch(file, { userData });
  await t.win.waitForFunction(() => window.__ls.signatures.length === 2, null, { timeout: 8000 });
  const sel = async () => (await signState(t)).sel;
  const place = async (page, at) => { await t.win.click('#tools [data-tool=sign]'); await t.win.click('#panel [data-sid=sigA]'); await t.move(page, at[0] - 9, at[1]); await t.click(page, ...at); const s = await sel(); assert(s && (await signState(t)).tool === 'move', 'placed and selected'); return s; };
  const handle = (h) => t.eval((h) => { const e = document.querySelector(`.sel-box [data-h=${h}]`), r = e.getBoundingClientRect(), p = { x: r.left + r.width / 2, y: r.top + r.height / 2 }; return { ...p, hit: document.elementFromPoint(p.x, p.y) === e }; }, h);
  const panel = () => t.eval(() => { const r = document.querySelector('#panel [data-f=rot]'); return { range: +r.value, field: +r.closest('.slide').querySelector('.val').value, box: getComputedStyle(document.querySelector('.sel-box')).transform }; });
  // the angle the selection box shows, degrees
  const shown = async () => { const m = (await panel()).box.match(/-?[\d.e-]+/g); return m ? (Math.atan2(+m[1], +m[0]) * 180) / Math.PI : 0; };
  // drag from client point a through the points, checking on the way; the last point's release is late
  const drag = async (a, pts, { shift = false, each = null } = {}) => {
    await t.win.mouse.move(a.x, a.y);
    await t.win.mouse.down();
    if (shift) (await t.win.keyboard.down('Shift'), (t.heldMods = 8));
    for (const q of pts) {
      await t.win.mouse.move(q.x, q.y, { steps: 4 });
      await t.win.waitForTimeout(60);
      await each?.(q);
    }
    const e = pts.at(-1);
    await t.upLate(e.x, e.y);
    if (shift) (await t.win.keyboard.up('Shift'), (t.heldMods = 0));
    await t.idle(200);
  };
  // page point of angle `deg` (0 = straight up) round `c`, r units out
  const round = (page, c, deg, r) => t.pt(page, c[0] + r * Math.sin(rad(deg)), c[1] - r * Math.cos(rad(deg)));

  // ---- by the handle: live, following the pointer, the panel too
  const o0 = await place(0, [300, 380]), c = mid(o0);
  let h = await handle('rot');
  assert(h.hit, 'the round handle takes the press');
  const pts = [];
  for (const d of [10, 25, 40, 62]) pts.push({ ...(await round(0, c, d, 60)), d });
  await drag(h, pts, { each: async ({ d }) => {
    const p = await panel();
    assert(turn(await shown(), d) < 1.5, `live at ${d}: shown ${await shown()}`);
    assert(Math.abs(p.range - d) <= 1.5 && Math.abs(p.field - d) <= 1.5, `the panel follows at ${d}: ` + JSON.stringify(p));
  } });
  let o = await sel();
  assert(turn(o.rot, 62) < 1.5 && dist(mid(o), c) < 0.01 && o.w === o0.w && o.h === o0.h, 'turned about its centre, the late release kept: ' + JSON.stringify(o));
  let p = await panel();
  assert(Math.abs(p.range - 62) <= 1.5 && Math.abs(p.field - 62) <= 1.5, 'the panel after it: ' + JSON.stringify(p));
  // on round, past 180 to the other side, the handle where the turn put it
  h = await handle('rot');
  assert(h.hit, 'the handle of the turned one');
  await drag(h, [await round(0, c, 110, 70), await round(0, c, 170, 70), await round(0, c, 235, 70)]);
  o = await sel();
  assert(turn(o.rot, 235) < 1.5 && dist(mid(o), c) < 0.01, 'and on to 235: ' + JSON.stringify(o));
  assert(Math.abs((await panel()).field + 125) <= 1.5, 'as -125 in the panel: ' + JSON.stringify(await panel()));
  // Undo, Undo: back to 62, then to 0
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(150);
  const rot0 = () => t.eval(() => window.__ls.doc.pages[0].objects[0]?.rot);
  assert(turn(await rot0(), 62) < 1.5, 'Undo: 62 again');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(150);
  assert((await rot0()) === 0, 'Undo: straight again');
  await t.click(0, ...c);
  // Shift: 15 degrees
  h = await handle('rot');
  await drag(h, [await round(0, c, 20, 60), await round(0, c, 39, 60)], { shift: true });
  o = await sel();
  assert(o.rot === 45, 'Shift: 45: ' + o.rot);
  // typed
  const type = async (v) => { await t.win.fill('#panel .slide:has([data-f=rot]) .val', String(v)); await t.win.keyboard.press('Enter'); await t.idle(200); };
  await type(-30);
  o = await sel();
  assert(turn(o.rot, -30) < 0.01 && dist(mid(o), c) < 0.01 && turn(await shown(), -30) < 0.1, 'typed -30: ' + JSON.stringify(o));
  await t.click(0, 480, 640); // (Undo in the field is the field's own)
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(150);
  assert((await rot0()) === 45, 'its own Undo step');
  await t.click(0, ...c);
  // taken off its middle, and a press with a hair of travel: it doesn't jump to the pointer's angle
  await type(0);
  h = await handle('rot');
  await drag({ x: h.x + 5, y: h.y }, [{ x: h.x + 6, y: h.y }]);
  assert(turn((await sel()).rot, 0) < 2, 'taken off its middle: no jump: ' + (await sel()).rot);

  // Escape while turning: as it was, the panel too
  h = await handle('rot');
  await t.win.mouse.move(h.x, h.y);
  await t.win.mouse.down();
  const q = await round(0, c, 70, 60);
  await t.win.mouse.move(q.x, q.y, { steps: 4 });
  await t.win.waitForTimeout(60);
  assert(Math.abs((await panel()).field - 70) < 4, 'turning: ' + JSON.stringify(await panel()));
  await t.key('Escape');
  await t.win.mouse.up();
  await t.idle(150);
  assert(turn((await sel()).rot, 0) < 2 && Math.abs((await panel()).field) < 2, 'Escape: as it was: ' + JSON.stringify([await sel(), await panel()]));

  // ---- a turned one's corners, its move
  await type(35);
  for (const [k, opp] of [['se', 'nw'], ['nw', 'se'], ['ne', 'sw'], ['sw', 'ne']]) {
    o = await sel();
    const from = await handle(k), far = corner(o, opp), at = corner(o, k), out = k === 'se' || k === 'ne' ? 1.35 : 0.8;
    assert(from.hit, `${k}: the handle of the turned one`);
    const z = await t.eval(() => window.__ls.zoom), d = [(at[0] - far[0]) * (out - 1) * z, (at[1] - far[1]) * (out - 1) * z];
    await drag(from, [{ x: from.x + d[0] / 2, y: from.y + d[1] / 2 }, { x: from.x + d[0], y: from.y + d[1] }]);
    const n = await sel();
    assert(dist(corner(n, opp), far) < 0.05, `${k}: the opposite corner stays put: ` + JSON.stringify([far, corner(n, opp)]));
    assert(Math.abs(n.w / n.h - o0.w / o0.h) < 0.001 && n.rot === o.rot, `${k}: shape and turn kept: ` + JSON.stringify(n));
    assert(Math.abs(n.w / o.w - out) < 0.03, `${k}: ${out} times the size: ` + n.w / o.w);
  }
  o = await sel();
  const from = await t.pt(0, ...mid(o)), to = { x: from.x - 60, y: from.y - 70 };
  await drag(from, [{ x: from.x - 30, y: from.y - 40 }, to]);
  let n = await sel();
  assert(n.rot === o.rot && n.w === o.w && dist(mid(n), mid(o)) > 50, 'moved with its turn: ' + JSON.stringify(n));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(150);
  n = await t.eval(() => { const q = window.__ls.doc.pages[0].objects[0]; return { x: q.x, y: q.y, w: q.w, h: q.h, rot: q.rot }; });
  assert(dist(mid(n), mid(o)) < 0.01 && n.rot === o.rot, 'Undo: where it was: ' + JSON.stringify(n));

  // ---- near the page's top, where the handle lies over the page's edge; a small one; a turned page
  for (const [what, pageNo, at, setup] of [
    ['at the top edge', 1, [300, 30], null],
    ['small', 1, [300, 400], (a) => { const q = a.selObj.page, x = q.objects.find((y) => y.id === a.selObj.id); q.objects = q.objects.map((y) => (y === x ? { ...y, w: 30, h: 10 } : y)); a.features.refresh(q); a.selectObject(q, q.objects.find((y) => y.id === x.id)); }],
    ['on a page turned right', 2, [300, 400], null],
  ]) {
    if (pageNo === 2) { await t.eval(() => { window.__ls.goToPage(3); window.__ls.run('rotatePage'); }); await t.idle(500); assert((await t.eval(() => window.__ls.doc.pages[2].userRotation)) === 90, 'page 3 turned'); }
    await place(pageNo, at);
    if (setup) { await t.eval(`(${setup})(window.__ls)`); await t.idle(200); }
    const s = await sel(), m = mid(s);
    await t.eval(([i, c]) => { const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(); v.scrollBy(0, a.toClient(i, ...c).y - r.top - 350); }, [pageNo, m]); // (the whole turn in view)
    await t.idle(300);
    h = await handle('rot');
    assert(h.hit, `${what}: the handle takes the press: ` + JSON.stringify(h));
    await drag(h, [await round(pageNo, m, 20, 60), await round(pageNo, m, 50, 60)]);
    n = await sel();
    assert(turn(n.rot, 50) < 1.5, `${what}: turned 50: ` + JSON.stringify(n));
    assert(what === 'at the top edge' || dist(mid(n), m) < 0.01, `${what}: about its centre: ` + JSON.stringify([m, mid(n)]));
  }

  // ---- saved as it shows: the heavy mark is at the turned left end
  await t.eval(() => { const a = window.__ls, q = a.doc.pages[0]; a.selectObject(null); q.objects = q.objects.map((x) => ({ ...x, x: 225, y: 355, w: 150, h: 50, rot: 120 })); a.features.refresh(q); });
  await t.idle(200);
  const out = TMP + 'p459_saved.pdf';
  await t.save(out);
  execFileSync('pdftoppm', ['-r', '72', '-f', '1', '-l', '1', '-singlefile', out, TMP + 'p459_saved']);
  const ppm = readFileSync(TMP + 'p459_saved.ppm'), [, W] = ppm.subarray(0, 20).toString('latin1').match(/^P6\s+(\d+)\s+(\d+)\s+\d+\s/), off = ppm.length - W * 792 * 3;
  const dark = (x, y) => { const i = off + (Math.round(y) * W + Math.round(x)) * 3; return ppm[i + 1] < 120; };
  const along = (d) => [300 + d * Math.cos(rad(120)), 380 + d * Math.sin(rad(120))];
  const left = along(-66), right = along(66); // (the mark's middle at the left end; the same place at the right end)
  assert(dark(...left) && !dark(right[0], right[1] + 8) && !dark(230, 380), 'saved turned: the mark at ' + left);
  const e = t.errors();
  await t.close();
  assert(!e.length, 'console errors: ' + e.join('\n'));
};
