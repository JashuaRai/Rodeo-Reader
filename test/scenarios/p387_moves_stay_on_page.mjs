// Where a moved thing may lie (dragmove.js boundTo), one rule for a placed image, a typed box, the
// page's own block and a lifted piece, within a page, to another page and to another tab: wholly
// inside the page under the pointer; it stops at the edge, in the preview and in the drop, and the
// saved file shows all of it. A drop where no page is changes nothing anywhere.
// (Before: an image carried to another tab and dropped at its page's edge was refused after it had
// left its own page, and lost; dropped beside the page, it landed in the middle of it; a square
// dropped over the edge showed whole and was saved cropped.)
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
import { assert, grabPoint } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';
import { mouse } from './lib_marquee.mjs';

async function make(name, pages) {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  for (const [w, h, rot] of pages) {
    const p = d.addPage([w, h]);
    if (rot) p.setRotation(degrees(rot));
    p.drawText('A printed block of the page', { x: 200, y: h - 420, size: 12, font: f });
    p.drawText('with a second line', { x: 200, y: h - 435, size: 12, font: f });
  }
  writeFileSync(TMP + name, await d.save());
  return TMP + name;
}
export default async ({ launch }) => {
  const one = await make('p387_a.pdf', [[612, 792], [612, 792]]), two = await make('p387_b.pdf', [[612, 792], [300, 400, 90]]);
  const t = await launch(one), m = await mouse(t);
  await t.eval((f) => window.__ls.openPath(f), two);
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc === window.__ls.tabs[1].doc);
  await t.idle(300);
  await t.eval(() => window.__lsGuides.set(false)); // (no snapping)
  const near = (a, b, e = 0.6) => Math.abs(a - b) <= e;
  const square = (x, y, w = 24, h = w) => t.eval(async ([x, y, w, h]) => {
    const a = window.__ls, c = document.createElement('canvas');
    c.width = w * 4;
    c.height = h * 4;
    c.getContext('2d').fillRect(0, 0, w * 4, h * 4);
    await a.features.addImageObject(c, w, h, { page: a.doc.pages[0], x, y });
    const o = a.doc.pages[0].objects.at(-1);
    a.selectObject(a.doc.pages[0], o);
    return o.id;
  }, [x, y, w, h]);
  const objs = (tab = 0, page = 0) => t.eval(([i, p]) => window.__ls.tabs[i].doc.pages[p].objects.map((o) => ({ kind: o.kind, x: o.x, y: o.y, w: o.w, h: o.h })), [tab, page]);
  const all = () => t.eval(() => JSON.stringify(window.__ls.tabs.map((t) => [t.doc.pages.map((p) => [p.layers.length, p.objects.map((o) => [o.id, o.x ?? o.ax, o.y])]), (t === window.__ls.tabs.find((q) => q.doc === window.__ls.doc) ? window.__ls.history : t.history).undoStack.length])));
  const front = async (i) => { await t.eval((i) => window.__ls.doc === window.__ls.tabs[i].doc || window.__ls.showTab(i), i); await t.win.waitForFunction((i) => window.__ls.doc === window.__ls.tabs[i].doc, i); await t.idle(150); };
  const reset = async (tool = 'move', z = 1) => {
    for (const i of [1, 0]) { await front(i); await t.eval(() => { const a = window.__ls; a.run('deselect'); while (a.history.undoStack.length) a.history.undo(); a.current = a.doc.pages[0]; a.setZoom(1); a.scrollToPage(a.doc.pages[0], false); }); }
    await m.zoom(z);
    await m.fresh(tool);
  };
  const press = async (p) => { await m.ev('mouseMoved', p, 0); await m.ev('mousePressed', p, 1); };
  const to = async (p, mods = 0) => { await m.ev('mouseMoved', p, 1, mods); await t.win.waitForTimeout(30); };
  const drop = async (p, mods = 0) => { await m.ev('mouseReleased', p, 0, mods); await t.idle(150); };
  const carry = async (tab) => {
    const c = await t.eval((i) => { const r = document.querySelectorAll('#tabs .tab')[i].getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, tab);
    await to(c);
    await t.win.waitForFunction((i) => window.__ls.doc === window.__ls.tabs[i].doc, tab, { timeout: 10000, polling: 30 });
    await t.idle(150);
  };
  const preview = () => t.eval(() => window.__lsDragMove.preview());
  const box = (p, r) => t.eval(([p, r]) => { const a = window.__ls, q = a.toClient(p, r.x, r.y), s = a.toClient(p, r.x + r.w, r.y + r.h); return { left: Math.min(q.x, s.x), top: Math.min(q.y, s.y), width: Math.abs(s.x - q.x), height: Math.abs(s.y - q.y) }; }, [p, r]);
  const samePlace = (a, b, e = 1.2) => near(a.left, b.left, e) && near(a.top, b.top, e) && near(a.width, b.width, e) && near(a.height, b.height, e);

  // 1. carried to the other tab, 1 pt inside its page's right edge, grabbed 6 px left of the square
  await reset();
  await square(180, 210);
  let A = await m.client(0, 174, 222);
  await press(A);
  await to([A[0] + 30, A[1] + 20]);
  await carry(1);
  let E = await m.client(0, 611, 300);
  await to([E[0] - 60, E[1]]);
  await to(E);
  let pv = await preview();
  assert(pv && samePlace(pv, await box(0, { x: 588, y: 288, w: 24, h: 24 })), '1: the preview at the edge in the other tab: ' + JSON.stringify(pv));
  await drop(E);
  let a0 = await objs(0), a1 = await objs(1);
  assert(!a0.length && a1.length === 1 && near(a1[0].x, 588) && near(a1[0].y, 288), '1: landed at the edge: ' + JSON.stringify({ a0, a1 }));
  assert(!(await t.eval(() => window.__lsDragMove.layerCount())), '1: nothing left in the layer');
  await t.eval(() => window.__ls.run('undo'));
  await front(0);
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert((await objs(0)).length === 1 && !(await objs(1)).length, '1: one Undo in each tab puts it back');

  // 2. the same carry dropped 28 px beside the page, over the tool rail, and released by Escape
  for (const where of ['gutter', 'rail', 'escape']) for (const kind of ['image', 'piece', 'copy']) {
    await reset(kind === 'piece' ? 'marquee' : 'move');
    if (kind === 'piece') {
      await m.drag(await m.client(0, 195, 405), await m.client(0, 380, 445));
      await m.done();
      A = await m.client(0, 250, 420);
    } else {
      await square(180, 210);
      A = await m.client(0, 190, 222);
    }
    const s0 = await all(), sel0 = JSON.stringify(await m.sel());
    await m.ev('mouseMoved', A, 0);
    await m.ev('mousePressed', A, 1, kind === 'copy' ? 1 : 0);
    await to([A[0] + 30, A[1] + 20]);
    await carry(1);
    const g = await t.eval(() => { const r = window.__ls.pageRect(0); return [r.left - 28, r.top + 190]; });
    const R = where === 'rail' ? [20, 500] : g;
    await to([g[0] + 200, g[1]]);
    assert(await preview(), `2 ${where} ${kind}: a preview over the page`);
    await to(R);
    if (where === 'escape') await t.win.keyboard.press('Escape');
    await drop(R);
    assert((await all()) === s0, `2 ${where} ${kind}: something changed: ${await all()} was ${s0}`);
    await front(0);
    assert(JSON.stringify(await m.sel()) === sel0, `2 ${where} ${kind}: the selection is back`);
  }
  // dropped on the tab itself: the middle of its current page, as before
  await reset();
  await square(180, 210);
  A = await m.client(0, 192, 222);
  await press(A);
  await to([A[0] + 30, A[1] + 20]);
  const tab = await t.eval(() => { const r = document.querySelectorAll('#tabs .tab')[1].getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await to(tab);
  await drop(tab);
  await t.idle(200);
  a1 = await objs(1);
  assert(a1.length === 1 && near(a1[0].x, 294) && near(a1[0].y, 384), '2: on the tab itself: ' + JSON.stringify(a1));
  // a piece carried over: a copy, its own page as it was
  await reset('marquee');
  await m.drag(await m.client(0, 195, 405), await m.client(0, 380, 445));
  await m.done();
  A = await m.client(0, 250, 420);
  await press(A);
  await to([A[0] + 30, A[1] + 20]);
  await carry(1);
  E = await m.client(0, 4, 100);
  await to([E[0] + 90, E[1] + 20]);
  await to(E);
  pv = await preview();
  await drop(E);
  a1 = await objs(1);
  // (its words are text, 5 and 4 inside the selection: p440)
  assert(a1.length === 1 && a1[0].kind === 'text' && near(a1[0].x, 5) && near(a1[0].y, 89) && samePlace(pv, await box(0, { x: 0, y: 85, w: 185, h: 40 })), '2: a piece at the left edge of the other tab: ' + JSON.stringify({ a1, pv }));
  assert(!(await objs(0)).length && (await t.eval(() => window.__ls.tabs[0].doc.pages[0].layers.length)) === 0, '2: its own page untouched');

  // 3. over each edge of its page: every kind, at 100 and 300%; what shows is what is saved
  for (const z of [1, 3]) for (const kind of ['image', 'note', 'block', 'piece']) for (const side of ['left', 'top', 'right', 'bottom']) {
    await reset('move', z);
    let o = null, grab = null;
    if (kind === 'image') {
      await square(150, 395);
      grab = [162, 407];
    } else if (kind === 'note') {
      await t.tool('addtext');
      await t.click(0, 150, 400);
      await t.type('A typed note');
      await t.key('Escape');
      await t.key('Escape');
      await t.idle();
      await t.tool('move');
      o = (await objs(0))[0];
      grab = [o.x + o.w / 2, o.y + o.h / 2];
    } else if (kind === 'block') {
      await t.tool('text');
      await t.pt(0, 250, 420);
      const b = (await showPage(t, 0)).find((x) => x.ids);
      grab = await grabPoint(t, 0, b);
    } else {
      await m.fresh('marquee');
      await t.drag(0, [[195, 405], [380, 445]]);
      grab = [250, 420];
    }
    const start = await t.pt(0, ...grab);
    await press([start.x, start.y]);
    await to([start.x + 12, start.y + 9]);
    // the page's edge in the view, the pointer 1 unit inside it
    const q = { left: [1, 420], right: [611, 420], top: [300, 1], bottom: [300, 791] }[side];
    await t.eval(([x, y]) => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(), c = window.__ls.toClient(0, x, y); v.scrollBy(c.x < r.left + 60 ? c.x - r.left - 60 : c.x > r.right - 80 ? c.x - r.right + 80 : 0, c.y < r.top + 40 ? c.y - r.top - 60 : c.y > r.bottom - 60 ? c.y - r.bottom + 80 : 0); }, q);
    await t.win.waitForTimeout(120);
    const Q = await m.client(0, ...q);
    await to([Q[0] + (side === 'left' ? 20 : side === 'right' ? -20 : 0), Q[1] + (side === 'top' ? 20 : side === 'bottom' ? -20 : 0)]);
    await to(Q);
    const last = await t.eval(() => window.__lsDragMove.last());
    const what = `3 ${kind} over the ${side} edge at ${z * 100}%`;
    const r = last.rect, at = { left: r.x, top: r.y, right: 612 - r.x - r.w, bottom: 792 - r.y - r.h };
    assert(last.page === 0 && Math.min(...Object.values(at)) > -0.001 && near(at[side], 0, kind === 'block' ? 9 : kind === 'note' ? 0.101 : 0.01), `${what}: the preview: ${JSON.stringify({ last, at })}`);
    await drop(Q);
    if (kind === 'block') await t.win.waitForFunction(() => window.__ls.doc.pages[0].objects.length, null, { timeout: 20000 });
    await t.idle(200);
    o = (await objs(0))[0];
    const [ix, iy] = kind === 'piece' ? [5, 4] : [0, 0]; // (the words in the selection, p440)
    assert(o && near(o.x - ix, r.x, 2.5) && near(o.y - iy, r.y, 2.5), `${what}: landed where it showed: ${JSON.stringify({ o, r })}`);
    if (kind === 'image' && z === 1) {
      const file = `${TMP}p387_saved_${side}.pdf`;
      await t.save(file);
      await t.eval((f) => window.__ls.openPath(f), file);
      await t.win.waitForFunction(() => window.__ls.tabs.length === 3 && window.__ls.doc === window.__ls.tabs[2].doc);
      await t.idle(300);
      const ink = await t.eval(async () => {
        const R = await import('./js/render.js'), p = window.__ls.doc.pages[0], c = await R.areaRegion(p, { x: 0, y: 0, w: 612, h: 792 }, 1, { objects: true }), d = c.getContext('2d').getImageData(0, 0, 612, 792).data;
        let x0 = 999, x1 = -1, y0 = 999, y1 = -1;
        for (let y = 0; y < 792; y++) for (let x = 0; x < 612; x++) if (d[(y * 612 + x) * 4] < 60 && !(x > 195 && x < 390 && y > 400 && y < 450)) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
        return [x1 - x0 + 1, y1 - y0 + 1];
      });
      assert(ink[0] >= 23 && ink[0] <= 25 && ink[1] >= 23 && ink[1] <= 25, `${what}: the saved file shows ${ink} of 24 x 24`);
      await t.eval(() => window.__ls.run('closeTab'));
      await t.win.waitForFunction(() => window.__ls.tabs.length === 2);
    }
  }
  // 4. onto the next page's edge (a turned, smaller page), and back
  await reset();
  await front(1);
  await t.eval(() => { const a = window.__ls; a.setZoom(0.5); a.scrollToPage(a.doc.pages[0], false); });
  await t.idle(300);
  await t.eval(() => window.__lsGuides.set(false));
  await square(150, 600);
  A = await m.client(0, 162, 612);
  await press(A);
  await to([A[0] + 10, A[1] + 10]);
  for (const q of [[2, 200], [398, 200], [200, 2], [200, 298]]) {
    const P = await t.eval(([x, y]) => { const a = window.__ls, r = a.pageRect(1); return [r.left + x * 0.5, r.top + y * 0.5]; }, q);
    await to(P);
    const L = await t.eval(() => window.__lsDragMove.last()), pg = await t.eval(() => [window.__ls.doc.pages[1].width, window.__ls.doc.pages[1].height]);
    assert(L.page === 1 && L.rect.x >= -0.001 && L.rect.y >= -0.001 && L.rect.x + 24 <= pg[0] + 0.001 && L.rect.y + 24 <= pg[1] + 0.001, '4: on the turned page: ' + JSON.stringify({ q, L, pg }));
    if (q[0] === 200 && q[1] === 298) await drop(P);
  }
  const p1 = await objs(1, 1);
  assert(p1.length === 1, '4: landed on page 2: ' + JSON.stringify(p1));

  // 5. Shift: on its line, on its own page, wherever the pointer is; it stops at the edge
  for (const [P, want] of [[[286, -10], [276, 36]], [[900, 60], [588, 36]], [[-300, 30], [0, 36]]]) {
    await reset();
    await square(180, 36);
    A = await m.client(0, 190, 48);
    await press(A);
    const B = [A[0] + P[0] - 190, A[1] + P[1] - 48];
    const inView = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return [r.left, r.right, r.top]; });
    const Bc = [Math.min(Math.max(B[0], 2), 1438), Math.max(B[1], 2)];
    await to([A[0] + (Bc[0] > A[0] ? 20 : -20), A[1]], 8);
    await to(Bc, 8);
    pv = await preview();
    assert(samePlace(pv, await box(0, { x: want[0], y: want[1], w: 24, h: 24 })), `5: the preview, Shift to ${P}: ` + JSON.stringify({ pv, want, inView }));
    await drop(Bc, 8);
    const o = (await objs(0))[0];
    assert(near(o.x, want[0]) && o.y === 36, `5: Shift to ${P}: ` + JSON.stringify(o));
  }
  // 6. arrows and Duplicate stop at the edge too
  await reset();
  await square(586, 764);
  await t.win.keyboard.press('Shift+ArrowRight');
  await t.win.keyboard.press('Shift+ArrowDown');
  await t.idle();
  let o = (await objs(0))[0];
  assert(near(o.x, 588, 0.01) && near(o.y, 768, 0.01), '6: arrows: ' + JSON.stringify(o));
  await t.eval(() => window.__ls.run('duplicate'));
  await t.idle();
  o = (await objs(0)).at(-1);
  assert(near(o.x, 588, 0.01) && near(o.y, 768, 0.01), '6: Duplicate: ' + JSON.stringify(o));
  // 7. one larger than the page covers it: it keeps to the page's edges
  await reset();
  await square(0, 100, 700, 50);
  A = await m.client(0, 300, 120);
  await press(A);
  await to([A[0] + 20, A[1]]);
  await to([A[0] + 200, A[1] + 30]);
  await drop([A[0] + 200, A[1] + 30]);
  o = (await objs(0))[0];
  assert(o.x <= 0.01 && o.x + o.w >= 611.9, '7: wider than the page: ' + JSON.stringify(o));
  const bad = t.errors().filter((l) => !/willReadFrequently/.test(l));
  assert(!bad.length, bad.join('\n'));
  await t.close();
};
