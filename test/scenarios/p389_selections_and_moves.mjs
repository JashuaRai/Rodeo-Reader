// Selections and moves, the review's open findings (lasso-review-batch-B, fleet B): a lasso from off
// the page, tool keys and Shift during or before a move, Escape, the grab band in the gutter, the
// cursor, the moving picture while a lift is pending, guide lines (a zoom, a baseline), one page-edge
// rule for pictures and text (handles, turning, the inspector, paste, a signature), scrollbars.
// (S_ONLY=1,4 runs some sections.) Every failure is listed, then the scenario fails.
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
import { mouse } from './lib_marquee.mjs';
import { showPage, boxesOf } from './lib_editboxes.mjs';
import { grabPoint } from './lib_blocks.mjs';

const ONLY = process.env.S_ONLY?.split(',').map(Number);
async function make() {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), B = await d.embedFont(StandardFonts.HelveticaBold);
  for (const rot of [0, 0, 90]) {
    const p = d.addPage([612, 792]);
    if (rot) p.setRotation(degrees(rot));
    p.drawText('Diagnosis:', { x: 72, y: 700, size: 11, font: B });
    p.drawText('a made-up value beside its label', { x: 140, y: 700, size: 11, font: f });
    p.drawText('A second block of the page, further down', { x: 72, y: 520, size: 14, font: f });
    p.drawText('Edge', { x: 3, y: 400, size: 12, font: f }); // (its box within 8 px of the page's edge)
    for (let i = 0; i < 5; i++) p.drawRectangle({ x: 160, y: 120 + i * 24, width: 12, height: 12, borderWidth: 1 });
  }
  writeFileSync(TMP + 'p389.pdf', await d.save());
  return TMP + 'p389.pdf';
}
export default async ({ launch }) => {
  const t = await launch(await make(), { userData: TMP + 'profile-p389' }), m = await mouse(t);
  await t.eval(() => window.__ls.inspector?.pinned() || window.__ls.run('view.inspector')); // (the page stays put)
  await t.idle(200);
  const bad = [];
  const ok = (c, what) => c || (bad.push(what), console.log('  FAIL', what));
  const near = (a, b, e = 0.6) => Math.abs(a - b) <= e;
  const square = (x, y, w = 24, h = w, page = 0) => t.eval(async ([x, y, w, h, i]) => {
    const a = window.__ls, c = document.createElement('canvas');
    c.width = Math.round(w * 4);
    c.height = Math.round(h * 4);
    c.getContext('2d').fillRect(0, 0, c.width, c.height);
    const tool = a.tool;
    await a.features.addImageObject(c, w, h, { page: a.doc.pages[i], x, y });
    a.setTool(tool);
    const o = a.doc.pages[i].objects.at(-1);
    a.selectObject(a.doc.pages[i], o);
    return o.id;
  }, [x, y, w, h, page]);
  // a typed box, its text's start at x, y
  const typed = async (x, y, s) => {
    await t.eval(() => window.__ls.setTool('addtext'));
    const P = await m.client(0, x, y);
    await m.drag(P, P, []);
    await t.win.waitForFunction(() => window.__ls.editor.isOpen);
    await t.win.waitForTimeout(150);
    await t.type(s);
    await t.eval(() => { const a = window.__ls; a.commitText(); a.setTool('move'); });
    await t.idle(60);
    await t.eval(() => { const a = window.__ls, p = a.doc.pages[0]; a.selectObject(p, p.objects.at(-1)); });
  };
  const objs = (i = 0) => t.eval((i) => window.__ls.doc.pages[i].objects.map((o) => ({ id: o.id, kind: o.kind, x: o.x, y: o.y, w: o.w, h: o.h, rot: o.rot || 0 })), i);
  const bounds = (i = 0) => t.eval(async (i) => { const { objectBounds } = await import('./js/render.js'); return objectBounds(window.__ls.doc.pages[i].objects.at(-1)); }, i);
  const inPage = (b, W = 612, H = 792) => b.x >= -0.05 && b.y >= -0.05 && b.x + b.w <= W + 0.05 && b.y + b.h <= H + 0.05;
  const st = () => t.eval(() => { const a = window.__ls; return { sel: !!a.sel, obj: a.selObj?.id || null, tool: a.tool, drag: !!a.drag, undo: a.history.undoStack.length }; });
  const reset = async (tool = 'move', z = 1, p = 0) => {
    if (await t.eval(() => window.__ls.editor.isOpen)) { await t.win.keyboard.press('Escape'); await t.idle(50); }
    await t.eval(() => { const a = window.__ls; a.run('deselect'); while (a.history.undoStack.length) a.history.undo(); });
    await t.eval(() => window.__lsGuides.set(false)); // (no snapping, but where a section asks)
    await m.zoom(z, p);
    await m.fresh(tool);
    await m.ev('mouseMoved', [5, 5], 0);
  };
  const press = async (p, mods = 0) => { await m.ev('mouseMoved', p, 0, mods); await m.ev('mousePressed', p, 1, mods); };
  const to = async (p, mods = 0) => { await m.ev('mouseMoved', p, 1, mods); await t.win.waitForTimeout(30); };
  const drop = async (p, mods = 0) => { await m.ev('mouseReleased', p, 0, mods); await m.done(); await t.idle(60); };
  const go = async (a, b, mods = 0) => { await press(a, mods); await to([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], mods); await to(b, mods); await drop(b, mods); };
  const cursor = (p) => t.eval(([x, y]) => getComputedStyle(document.elementFromPoint(x, y)).cursor, p);
  const sections = {
    // a lasso flicked from beside page 1 over the gap onto page 2: its stroke and area miss page 1
    async 1() {
      await reset('lasso', 0.5);
      const g = await t.eval(() => { const a = window.__ls, v = document.getElementById('viewport'); v.scrollTop += a.pageRect(0).bottom - v.getBoundingClientRect().top - 300; return 0; });
      await t.idle(300);
      const r = await t.eval(() => { const p = window.__ls.pageRect(0), q = window.__ls.pageRect(1); return { l: p.left, b: p.bottom, l2: q.left, t2: q.top }; });
      const S = [r.l - 45, r.b - 10];
      await m.path([S, [r.l2 + 35, r.t2 + 50], [r.l2 + 100, r.t2 + 85], [r.l2 + 30, r.t2 + 90], [r.l2 + 30, r.t2 + 90]]);
      await m.done();
      let s = await m.sel();
      ok(s && s.page === 1 && s.x < 40 && s.x + s.w > 150, '1: a lasso from beside page 1 onto page 2: ' + JSON.stringify(s));
      // round a page's corner, its stroke never on the page
      await m.fresh('lasso');
      await m.path([[r.l2 - 30, r.t2 + 40], [r.l2 - 30, r.t2 - 4], [r.l2 + 60, r.t2 - 4], [r.l2 + 60, r.t2 - 3]]);
      await m.done();
      s = await m.sel();
      ok(s && s.page === 1 && s.x < 1 && s.y < 1, '1: a lasso round a corner: ' + JSON.stringify(s));
    },
    // a tool key during a move cancels it and chooses the tool; a text tool ends the selection too
    async 2() {
      for (const [kind, key, tool] of [['object', 'h', 'hand'], ['object', 'T', 'addtext'], ['handle', 'm', 'marquee'], ['piece', 'h', 'hand'], ['piece', 't', 'text'], ['block', 'v', 'move'], ['drawing', 'l', 'lasso']]) {
        await reset(kind === 'piece' || kind === 'drawing' ? 'marquee' : kind === 'block' ? 'text' : 'move');
        let A;
        if (kind === 'piece') {
          await m.drag(await m.client(0, 90, 80), await m.client(0, 300, 130));
          await m.done();
          A = await m.client(0, 150, 100);
        } else if (kind === 'drawing') A = await m.client(0, 90, 80);
        else if (kind === 'block') {
          await showPage(t, 0);
          const b = (await boxesOf(t, 0)).find((b) => b.kind === 'text' && Math.abs(b.y - 262) < 12);
          A = await m.client(0, ...(await grabPoint(t, 0, b)));
        } else {
          await square(180, 245, 30);
          await t.idle(60);
          A = kind === 'handle' ? await t.eval(() => { const r = document.querySelector('.sel-box [data-h="se"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }) : await m.client(0, 195, 260);
        }
        const s0 = await t.eval(() => JSON.stringify(window.__ls.doc.pages.map((p) => [p.layers.length, p.objects.map((o) => [o.x, o.y, o.w])]))), u0 = await st();
        await press(A);
        await to([A[0] + 60, A[1] + 15]);
        await to([A[0] + 120, A[1] + 30]);
        ok((await st()).drag, `2 ${kind} ${key}: a drag is under way`);
        await t.win.keyboard.press(key === 'T' ? 'Shift+T' : key);
        const now = await st();
        ok(!now.drag && now.tool === tool, `2 ${kind} ${key}: ended, ${tool} chosen: ` + JSON.stringify(now));
        await drop([A[0] + 120, A[1] + 30]);
        await t.idle(200);
        const s1 = await t.eval(() => JSON.stringify(window.__ls.doc.pages.map((p) => [p.layers.length, p.objects.map((o) => [o.x, o.y, o.w])]))), u1 = await st();
        ok(s1 === s0 && u1.undo === u0.undo && u1.tool === tool && !(await t.eval(() => window.__lsDragMove.layerCount())), `2 ${kind} ${key}: as it was: ` + JSON.stringify([s0, s1, u0, u1]));
        if (kind === 'piece') ok(u1.sel === (tool !== 'text'), `2 ${kind} ${key}: the selection ${tool === 'text' ? 'ends with a text tool' : 'is back'}`);
        if (kind === 'object') ok(u1.obj ? tool !== 'addtext' : tool === 'addtext', `2 ${kind} ${key}: the object selection`);
      }
      // a key held since before the press is no choice
      await reset();
      await square(180, 245, 30);
      const A = await m.client(0, 195, 260);
      await t.win.keyboard.down('v');
      await press(A);
      await to([A[0] + 60, A[1] + 15]);
      await t.win.keyboard.down('v');
      ok((await st()).drag, '2: a held key repeats: the drag goes on');
      await t.win.keyboard.up('v');
      await drop([A[0] + 60, A[1] + 15]);
    },
    // Shift held at the press: a floated piece moves along one axis; a raw selection is added to
    async 3() {
      for (const tool of ['marquee', 'lasso', 'wand']) {
        await reset('marquee');
        await m.drag(await m.client(0, 90, 80), await m.client(0, 140, 128));
        await m.done();
        await t.eval(() => window.__ls.run('liftMove'));
        await t.idle(100);
        if (!(await objs()).length) { await t.eval(() => window.__ls.selCmd('liftMove', window.__ls.sel)); await t.idle(200); }
        await t.eval((x) => window.__ls.setTool(x), tool);
        const A = await m.client(0, 105, 100);
        await go(A, [A[0] + 80, A[1] + 39], 8);
        const o = (await objs())[0], s = await m.sel();
        ok(o && near(o.x, 170, 1) && near(o.y, 80, 1) && !s, `3 ${tool}: Shift moves the floated piece along one axis: ` + JSON.stringify({ o, s }));
      }
      await reset('marquee');
      await m.drag(await m.client(0, 90, 80), await m.client(0, 140, 128));
      await m.done();
      const A = await m.client(0, 105, 100);
      await go(A, [A[0] + 80, A[1] + 39], 8);
      const s = await m.sel();
      ok(s && near(s.w, 95, 2) && !(await objs()).length, '3: Shift adds to a raw selection: ' + JSON.stringify(s));
    },
    // Escape while drawing from the gutter: the earlier selection stays; a click there ends it
    async 4() {
      for (const tool of ['marquee', 'lasso']) for (const was of ['pixels', 'object']) {
        await reset(tool);
        if (was === 'pixels') {
          await m.fresh('marquee');
          await m.drag(await m.client(0, 90, 90), await m.client(0, 190, 150));
          await m.done();
          await t.eval((x) => window.__ls.setTool(x), tool);
        } else await square(180, 245);
        const s0 = JSON.stringify(await m.sel()), o0 = (await st()).obj;
        const A = await m.client(0, -25, 285), B = await m.client(0, 110, 380);
        await press(A);
        await to([A[0] + 60, A[1] + 30]);
        await to(B);
        await t.win.keyboard.press('Escape');
        await drop(B);
        ok(JSON.stringify(await m.sel()) === s0 && (await st()).obj === o0, `4 ${tool} ${was}: Escape keeps it: ` + JSON.stringify([s0, await m.sel(), o0, await st()]));
        await go(A, A);
        ok(!(await m.sel()) && !(await st()).obj, `4 ${tool} ${was}: a click in the gutter ends it`);
      }
    },
    // 8 px round a selected thing are its grab band, in the gutter too, and the cursor says so
    async 5() {
      for (const [p, rot] of [[0, 0], [2, 90]]) for (const tool of ['move', 'lasso', 'marquee', 'wand']) {
        await reset(tool, 1, p);
        await square(2, 200, 24, 24, p);
        await t.idle(80);
        // 7 px left of it, off the page (a turned page: above it)
        const A = await m.client(p, -5, 212), B = await m.client(p, 80, 250);
        await m.ev('mouseMoved', A, 0);
        await t.win.waitForTimeout(60);
        ok((await cursor(A)) === 'move', `5 ${tool} page ${p}: the move cursor beside the page: ` + (await cursor(A)));
        await go(A, B);
        const o = (await objs(p))[0];
        ok(o && near(o.x, 87) && near(o.y, 238), `5 ${tool} page ${p}: moved from the gutter: ` + JSON.stringify(o));
      }
      // 12 px beside the page is nobody's
      await reset('move');
      await square(2, 200);
      const F = await m.client(0, -8, 212);
      await m.ev('mouseMoved', F, 0);
      await t.win.waitForTimeout(60);
      ok((await cursor(F)) !== 'move', '5: no move cursor 10 px away');
      await go(F, F);
      ok(!(await st()).obj, '5: a click there deselects');
      // a pixel selection at the page's edge
      await reset('marquee');
      await m.drag(await m.client(0, -20, 300), await m.client(0, 120, 360));
      await m.done();
      const A = await m.client(0, -5, 330);
      await go(A, [A[0] + 60, A[1] + 40]);
      let o = (await objs())[0];
      ok(o && near(o.x, 60, 1.5) && near(o.y, 340, 1.5), '5: a selection at the edge moved from the gutter: ' + JSON.stringify(o));
      // a printed block at the page's edge, by its outline
      await reset('text');
      await showPage(t, 0);
      const b = (await boxesOf(t, 0)).find((b) => b.kind === 'text' && b.x < 5);
      ok(!!b, '5: setup: a block at the edge');
      const E = await m.client(0, -3, b.y + b.h / 2);
      await m.ev('mouseMoved', E, 0);
      await t.win.waitForTimeout(80);
      ok((await cursor(E)) === 'move', '5: the move cursor at a block beside the page: ' + (await cursor(E)));
      await go(E, [E[0] + 100, E[1] + 40]);
      await t.idle(200);
      o = (await objs())[0];
      ok(o && near(o.x, b.x + 100, 8) && near(o.y, b.y + 40, 8), '5: a block moved from the gutter: ' + JSON.stringify({ o, b }));
    },
    // the cursor over a placed tick that is not selected: what a press would do there
    async 6() {
      for (const [tool, over, bare] of [['lasso', 'move', 'crosshair'], ['marquee', 'move', 'crosshair'], ['move', 'move', 'auto']]) {
        await reset(tool);
        await square(170, 145, 10);
        await t.eval(() => window.__ls.selectObject(null));
        const A = await m.client(0, 176, 149), F = await m.client(0, 300, 300);
        await m.ev('mouseMoved', F, 0);
        await t.win.waitForTimeout(40);
        const c0 = await cursor(F);
        await m.ev('mouseMoved', A, 0);
        await t.win.waitForTimeout(40);
        ok((await cursor(A)) === over && c0 === bare, `6 ${tool}: the cursor over it ${await cursor(A)}, beside it ${c0}`);
        if (tool !== 'move') {
          await m.ev('mouseMoved', A, 0, 8); // (Shift: a press there draws)
          await t.win.waitForTimeout(40);
          ok((await cursor(A)) === bare, `6 ${tool}: with Shift: ` + (await cursor(A)));
        }
        const B = await m.client(0, 215, 190);
        await go(A, B);
        const o = (await objs())[0];
        ok(near(o.x, 209) && near(o.y, 186), `6 ${tool}: it moves: ` + JSON.stringify(o));
      }
    },
    // the moving picture shows from the first frame, while the lift is still being cut
    async 7() {
      for (const z of [0.5, 1, 3]) {
        await reset('marquee', z);
        await t.eval(() => (document.getElementById('viewport').scrollLeft = 0));
        await t.idle(400);
        await m.drag(await m.client(0, 60, 70), await m.client(0, 200, 110));
        await m.done();
        await t.eval(async () => { const { testGates } = await import('./js/render.js'); let free; const hold = new Promise((r) => (free = r)); window.__free = () => { testGates.work = null; free(); }; testGates.work = () => hold; });
        const A = await m.client(0, 130, 90), B = [A[0] + 55, A[1] + 69];
        await press(A);
        await to([A[0] + 20, A[1] + 20]);
        await to(B);
        const shot = () => t.eval(() => {
          const c = document.querySelector('.drag-layer .drag-preview canvas');
          if (!c) return null;
          const g = document.createElement('canvas');
          g.width = 14;
          g.height = 4;
          const x = g.getContext('2d');
          x.fillStyle = '#fff';
          x.fillRect(0, 0, 14, 4);
          x.imageSmoothingQuality = 'high';
          x.drawImage(c, 0, 0, 14, 4);
          const r = c.getBoundingClientRect();
          return { box: [r.left, r.top, r.width, r.height].map(Math.round), ink: [...x.getImageData(0, 0, 14, 4).data].filter((_, i) => i % 4 === 0).map((v) => 255 - v) };
        });
        const p1 = await shot();
        ok(p1 && p1.ink.some((v) => v > 20), `7 at ${z}: a picture while the lift is pending: ` + JSON.stringify(p1?.box));
        ok(!(await objs()).length, `7 at ${z}: setup: not lifted yet`);
        await t.eval(() => window.__free());
        await t.win.waitForFunction(() => window.__ls.doc.pages[0].objects.length === 1, null, { timeout: 8000, polling: 20 });
        await t.win.waitForTimeout(60);
        const p2 = await shot();
        const off = p1 && p2 ? p1.ink.reduce((n, v, i) => n + Math.abs(v - p2.ink[i]), 0) / Math.max(1, p2.ink.reduce((n, v) => n + v, 0)) : 9;
        ok(p1 && p2 && p1.box.every((v, i) => Math.abs(v - p2.box[i]) <= 1) && off < 0.35, `7 at ${z}: the lifted picture takes its place: ` + JSON.stringify([p1?.box, p2?.box, off]));
        await drop(B);
        const o = (await objs())[0];
        ok(o && near(o.x, 60 + 55 / z, 1.5) && near(o.y, 70 + 69 / z, 1.5), `7 at ${z}: landed: ` + JSON.stringify(o));
      }
    },
    // a zoom during a move that changes the scrollbars: the lines span the view as it is now
    async 8() {
      await reset('move', 0.5, 2);
      await t.eval(() => window.__lsGuides.set(true));
      await square(100, 100, 40, 40, 2);
      await t.idle(60);
      const A = await m.client(2, 120, 120);
      await press(A);
      await to([A[0] + 30, A[1] + 30]);
      for (const z of [0.9, 0.5, 1.4, 0.6]) {
        await t.eval((z) => window.__ls.setZoom(z), z);
        await t.win.waitForTimeout(120);
        const r = await t.eval(() => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(); return { l: r.left + v.clientLeft, r: r.left + v.clientLeft + v.clientWidth, t: r.top + v.clientTop, b: r.top + v.clientTop + v.clientHeight, lines: window.__lsGuides.shown() }; });
        const wrong = r.lines.filter((l) => (l.vertical ? Math.abs(l.from - r.t) + Math.abs(l.to - r.b) : Math.abs(l.from - r.l) + Math.abs(l.to - r.r)) > 1);
        ok(r.lines.length >= 4 && !wrong.length, `8 at ${z}: the lines span the view: ` + JSON.stringify({ r: [r.l, r.r, r.t, r.b], wrong }));
      }
      await t.win.keyboard.press('Escape');
      await drop(A);
      await t.eval(() => window.__ls.run('deselect'));
    },
    // one page-edge rule: no handle, turn, number, paste or stamp leaves a picture or a text off its page
    async 9() {
      const handle = (h) => t.eval((h) => { const r = document.querySelector(`.sel-box [data-h="${h}"]`).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, h);
      for (const kind of ['picture', 'text']) for (const [x, y, h, dx, dy] of [[540, 300, 'se', 260, 260], [540, 300, 'ne', 260, -260], [30, 300, 'sw', -260, 200], [30, 300, 'nw', -260, -200], [300, 740, 'se', 200, 160], [300, 12, 'ne', 160, -160]]) for (const mods of kind === 'picture' ? [0, 8] : [0]) {
        await reset('move');
        if (kind === 'picture') await square(x, y, 40, 30);
        else await typed(x, y + 12, 'Note 12');
        await t.eval(([x, y]) => { const v = document.getElementById('viewport'), a = window.__ls, c = a.toClient(0, x, y), r = v.getBoundingClientRect(); v.scrollTop += c.y - r.top - 380; }, [x, y]);
        await t.idle(80);
        const b0 = await bounds(), H = await handle(h);
        await go(H, [H[0] + dx, H[1] + dy], mods);
        const b = await bounds();
        ok(inPage(b) && b.w > b0.w * 1.02, `9 ${kind} at ${x},${y} ${h} ${mods}: grown to the edge: ` + JSON.stringify({ b0, b }));
        ok(Math.abs(h.includes('w') ? b.x + b.w - b0.x - b0.w : b.x - b0.x) < 0.6 && Math.abs(h.includes('n') ? b.y + b.h - b0.y - b0.h : b.y - b0.y) < 0.6, `9 ${kind} at ${x},${y} ${h} ${mods}: the other corner stays: ` + JSON.stringify({ b0, b }));
        if (kind === 'picture' && !mods) ok(near(b.w / b.h, 40 / 30, 0.01), `9 ${kind} ${h}: its proportions`);
      }
      // turned at the edge, and a turned one resized
      await reset('move');
      await square(560, 300, 50, 10);
      await t.idle(80);
      let R = await handle('rot');
      await go(R, [R[0] + 200, R[1] + 80]);
      let o = (await objs())[0];
      ok(o.rot > 40 && inPage(await bounds()), '9: turned at the edge: ' + JSON.stringify([o, await bounds()]));
      await reset('move');
      await square(300, 6, 80, 12);
      await t.idle(80);
      R = await handle('rot');
      await go(R, [R[0] + 200, R[1] + 60]);
      ok(inPage(await bounds()), '9: turned at the top: ' + JSON.stringify(await bounds()));
      R = await handle('se');
      await go(R, [R[0] - 300, R[1] + 300]);
      ok(inPage(await bounds()), '9: a turned one resized: ' + JSON.stringify(await bounds()));
      // the inspector's numbers
      for (const [f, v] of [['x', 5000], ['x', -300], ['y', 900], ['y', -50], ['w', 4000], ['h', 3000], ['rot', 90]]) {
        await reset('move');
        await square(520, 700, 80, 60);
        await t.idle(80);
        const had = await t.eval(([f, v]) => { const i = document.querySelector(`#panel [data-f="${f}"]`); if (!i) return false; i.value = v; i.dispatchEvent(new Event('change', { bubbles: true })); return true; }, [f, v]);
        await t.idle(80);
        if (had) ok(inPage(await bounds()), `9: inspector ${f} = ${v}: ` + JSON.stringify(await bounds()));
        else console.log('  (no inspector field', f + ')');
      }
      // a signature stamped, a picture put and an object pasted at the page's corner
      await reset('move');
      await t.eval(() => { const a = window.__ls, c = document.createElement('canvas'); c.width = 300; c.height = 100; c.getContext('2d').fillRect(0, 0, 300, 100); a.signatures.push((a.activeSig = { id: 'p389', canvas: c, png: c.toDataURL() })); a.setTool('sign'); });
      const C = await m.client(0, 4, 6);
      await m.ev('mouseMoved', C, 0);
      await t.win.waitForTimeout(60);
      const ghost = await t.eval(() => { const g = document.querySelector('.ghost'); return g && [parseFloat(g.style.left), parseFloat(g.style.top)]; });
      await go(C, C);
      await t.idle(150);
      ok(inPage(await bounds()), '9: a signature at the corner: ' + JSON.stringify(await bounds()));
      const g = await bounds();
      ok(ghost && near(ghost[0], g.x) && near(ghost[1], g.y), '9: its ghost shows the same place: ' + JSON.stringify([ghost, g]));
      await reset('move');
      await square(600, 780, 60);
      ok(inPage(await bounds()), '9: a picture put at the corner: ' + JSON.stringify(await bounds()));
      await reset('move');
      await square(300, 300, 90, 8);
      await t.eval(() => { const a = window.__ls, p = a.doc.pages[0], o = p.objects[0]; p.objects = [{ ...o, rot: 90 }]; a.selectObject(p, p.objects[0]); });
      await t.eval(() => window.__ls.copySelection());
      await t.idle(100);
      const E = await m.client(0, 300, 3);
      await m.ev('mouseMoved', E, 0);
      await t.eval(async () => { const c = window.__ls.testClip; await window.__ls.pasteFrom({ imageBlob: c.png ? new Blob([c.png], { type: 'image/png' }) : null, text: c.text }); });
      await t.idle(150);
      ok((await objs()).length === 2 && inPage(await bounds()), '9: a turned picture pasted at the top: ' + JSON.stringify(await bounds()));
      // one that hangs over already goes no further and does not leap back at an arrow along the edge
      for (const x of [600, -12]) {
        await reset('move');
        await square(300, 300);
        await t.eval((x) => { const a = window.__ls, p = a.doc.pages[0]; p.objects = [{ ...p.objects[0], x }]; a.refresh?.(p); a.selectObject(p, p.objects[0]); document.getElementById('viewport').focus(); }, x);
        await t.win.keyboard.press('ArrowUp');
        await t.idle(80);
        o = (await objs())[0];
        ok(near(o.x, x, 0.01) && near(o.y, 299, 0.01), `9: an arrow on one hanging over at ${x}: ` + JSON.stringify(o));
      }
    },
    // a text whose baseline snaps shows the line it snapped to
    async 10() {
      for (const shift of [0, 8]) {
        await reset('move');
        await typed(330, 300, 'gap');
        await t.eval(() => window.__lsGuides.set(true));
        await t.idle(100);
        // (the label's printed baseline is at y 92: the text runs are read while the pointer rests)
        await m.ev('mouseMoved', await m.client(0, 400, 400), 0);
        await t.win.waitForTimeout(900);
        const base = await t.eval(async () => { const { layoutText } = await import('./js/render.js'); const o = window.__ls.doc.pages[0].objects[0]; return { off: layoutText(o).baseOff, x: o.x, y: o.y, w: o.w, h: o.h }; });
        const A = await m.client(0, base.x + base.w / 2, base.y + base.h / 2), dy = 92 - (base.y + base.off) + 2;
        await press(A);
        await to([A[0], A[1] + dy / 2]);
        if (shift) await t.win.keyboard.down('Shift');
        let L = null, hit = null;
        // (slowly past it: the place where the baseline is what snaps)
        for (let k = -4; k <= 4 && !hit; k += 1) {
          await to([A[0] + (shift ? 0 : 3), A[1] + dy + k], shift);
          L = await t.eval(() => ({ r: window.__lsDragMove.last(), lines: window.__lsGuides.shown() }));
          const at = L.r.rect.y + base.off;
          if (Math.abs(at - 92) < 0.02) hit = L;
        }
        const y = (await m.client(0, 0, 92))[1];
        ok(hit, `10 shift ${shift}: setup: the baseline snapped: ` + JSON.stringify(L?.r));
        if (hit) ok(hit.lines.some((l) => !l.vertical && l.snapped && Math.abs(l.at - y) <= 1), `10 shift ${shift}: the baseline's own line: ` + JSON.stringify([y, hit.lines]));
        if (shift) await t.win.keyboard.up('Shift');
        await t.win.keyboard.press('Escape');
        await drop(A);
      }
    },
    // a scrollbar press only scrolls
    async 11() {
      const bar = () => t.eval(() => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(); return [r.left + v.clientLeft + v.clientWidth + 5, r.top + v.clientHeight * 0.5]; });
      for (const tool of ['move', 'marquee', 'wand']) {
        await reset(tool);
        if (tool === 'move') await square(100, 100);
        else { await m.fresh('marquee'); await m.drag(await m.client(0, 90, 90), await m.client(0, 190, 150)); await m.done(); await t.eval((x) => window.__ls.setTool(x), tool); }
        const b = await st(), P = await bar();
        await go(P, P);
        const a = await st();
        ok(a.sel === b.sel && a.obj === b.obj && (b.sel || b.obj), `11 ${tool}: the selection stays: ` + JSON.stringify([b, a]));
      }
      await reset('addtext');
      const P = await m.client(0, 300, 300);
      await m.drag(P, P, []);
      await t.win.waitForFunction(() => window.__ls.editor.isOpen);
      await t.win.waitForTimeout(150);
      await t.type('still open');
      await t.eval(() => { document.getElementById('viewport').scrollTop += 5; });
      const Q = await bar();
      await go(Q, Q);
      ok(await t.eval(() => window.__ls.editor.isOpen && document.querySelector('.text-editor').textContent === 'still open'), '11: the open editor stays');
      await t.win.keyboard.press('Escape');
      await t.idle(60);
    },
  };
  // the selection's bar near the page's and the view's edge: every command can be pressed
  sections[12] = async () => {
    for (const z of [0.3, 1.02, 1.8]) for (const [x0, x1] of [[560, 600], [480, 560], [10, 50]]) {
      await reset('marquee', z);
      await t.eval((x) => { const a = window.__ls, v = document.getElementById('viewport'), c = a.toClient(0, x, 90), r = v.getBoundingClientRect(); if (c.x > r.right - 80) v.scrollLeft += c.x - r.right + 80; const d = a.toClient(0, x - 40, 90); if (d.x < r.left + 20) v.scrollLeft -= r.left - d.x + 60; }, x1);
      await t.idle(100);
      await m.drag(await m.client(0, x0, 90), await m.client(0, x1, 150));
      await m.done();
      await t.idle(200);
      const r = await t.eval(() => [...document.querySelectorAll('.sel-bar button')].filter((b) => b.getClientRects().length).map((b) => { const r = b.getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return [b.textContent || 'more', Math.round(r.left), Math.round(r.right), !!e && b.contains(e)]; }));
      ok(r.length === 4 && r.every((b) => b[3]), `12 at ${z}, ${x0}: ` + JSON.stringify(r));
    }
  };
  for (const [n, run] of Object.entries(sections)) {
    if (ONLY && !ONLY.includes(+n)) continue;
    const was = bad.length;
    try { await run(); } catch (e) { bad.push(`${n}: ${e.stack}`); console.log('  FAIL', n, e.stack.split('\n').slice(0, 4).join(' | ')); await t.eval(() => { const a = window.__ls; a.drag = null; }).catch(() => {}); await m.ev('mouseReleased', [5, 5], 0); await t.idle(100); }
    console.log(n, bad.length === was ? 'ok' : 'FAILED');
  }
  bad.push(...t.errors().filter((l) => !/willReadFrequently/.test(l)));
  if (bad.length) throw new Error(bad.length + ' failures:\n' + bad.join('\n'));
  await t.close();
};
