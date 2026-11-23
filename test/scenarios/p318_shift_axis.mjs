// W5-I: Shift during a move keeps it to one axis. Each kind (an object, a typed box, a page's own
// block, a marquee piece), at 100 and 300%, on an upright page and one turned 90 degrees, with Shift
// down from the start (before the press where that press starts a move; a marquee's Shift-press adds
// to the selection, so there once it moves), pressed mid-drag, and pressed then let go mid-drag. At
// every step the four lines lie on the box (checkEdges; the held axis never snaps and its lines stay
// where they were) and the preview equals the drop; the drop differs from the start on one axis
// only, exactly zero on the other; the saved file agrees; Undo restores the page. Also: the axis
// chosen again with hysteresis; the pointer in the gutter and over the next page (the box stays on
// its own page); Shift with Control (no snap); the page scrolled out of the view (cancelled); a
// Control press after a Shift press keeps the axis. (S_ONLY=n/zoom runs one.)
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
import { assert, grabPoint, pageState } from './lib_blocks.mjs';
import { boxesOf, showPage } from './lib_editboxes.mjs';
import { checkEdges, linesNow, noLines } from './lib_guides.mjs';

async function makeFile() {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  for (let k = 0; k < 2; k++) {
    const p = d.addPage([612, 792]);
    ['Carried along the row', 'two lines of it'].forEach((s, i) => p.drawText(s, { x: 120, y: 600 - i * 15, size: 12, font: f }));
    p.drawText('Elsewhere', { x: 420, y: 300, size: 12, font: f });
  }
  const file = TMP + 'p318.pdf';
  writeFileSync(file, await d.save());
  return file;
}
const image = (t, x, y, s = 30) => t.eval(async ([x, y, s]) => {
  const c = document.createElement('canvas');
  c.width = c.height = 60;
  c.getContext('2d').fillRect(0, 0, 60, 60);
  await window.__ls.features.addImageObject(c, s, s, { page: window.__ls.doc.pages[0], x, y });
  return window.__ls.doc.pages[0].objects.at(-1).id;
}, [x, y, s]);
// the exact position of object `id` (a text's anchor and top), as hex bits
const exact = (t, id) => t.eval((id) => {
  const o = window.__ls.doc.pages[0].objects.find((o) => o.id === id);
  const bits = (v) => [...new Uint8Array(new Float64Array([v]).buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return o && { x: bits(o.kind === 'text' ? o.ax : o.x), y: bits(o.y), nx: o.kind === 'text' ? o.ax : o.x, ny: o.y };
}, id);
const last = (t) => t.eval(() => window.__lsDragMove.last());

export default async ({ launch }) => {
  const file = await makeFile();
  let drags = 0;
  for (const turned of [0, 90]) for (const zoom of [1, 3]) {
    if (process.env.S_ONLY && process.env.S_ONLY !== `${turned}/${zoom}`) continue;
    const t = await launch(file);
    if (turned) await t.eval(async (r) => { const a = window.__ls; await a.features.pageOps.rotatePages([a.doc.pages[0]], r); }, turned);
    await t.eval((z) => { window.__ls.setZoom(z); window.__lsGuides.set(true); }, zoom);
    await t.idle(400);
    const sq = await image(t, 200, 260);
    await t.tool('addtext');
    await t.click(0, 160, 330);
    await t.type('Typed words');
    await t.key('Escape');
    await t.key('Escape');
    await t.idle();
    const boxes = await showPage(t, 0), note = boxes.find((b) => b.obj), block = boxes.filter((b) => b.ids).sort((a, b) => b.ids.length - a.ids.length)[0];
    // where an unmoved take of the page's own block / a lifted piece lies (what a zero move gives)
    const kinds = {
      object: { tool: 'move', id: () => sq, grab: async () => { const o = await exact(t, sq); return [o.nx + 15, o.ny + 15]; }, see: () => t.pt(0, 215, 275) },
      'typed box': { tool: 'text', id: () => note.obj, grab: () => grabPoint(t, 0, note), see: () => t.pt(0, note.x + note.w / 2, note.y) },
      'page block': { tool: 'text', grab: () => grabPoint(t, 0, block), see: () => t.pt(0, block.x + block.w / 2, block.y) },
      'marquee piece': { tool: 'marquee', grab: async () => { await t.drag(0, [[block.x - 4, block.y - 4], [block.x + 60, block.y + 24]]); return [block.x + 30, block.y + 10]; }, see: () => t.pt(0, block.x + 30, block.y + 10) },
    };
    // a drag: press at G, move by (dx, dy) screen px in steps; returns the last frame before the release
    const go = async (what, K, dx, dy, when) => {
      await t.tool(K.tool);
      await t.idle(100);
      await K.see();
      await t.idle(150);
      const G = await K.grab();
      assert(G, `${what}: a grab point`);
      const A = await t.pt(0, ...G);
      const addPress = K.tool === 'marquee'; // (there a Shift-press adds to the selection)
      if (when === 'start' && !addPress) await t.win.keyboard.down('Shift');
      await t.win.mouse.move(A.x, A.y);
      await t.win.mouse.down();
      if (when === 'start' && addPress) await t.win.keyboard.down('Shift');
      const N = 12;
      let lock = null, L0 = null;
      for (let k = 1; k <= N; k++) {
        await t.win.mouse.move(A.x + (dx * k) / N, A.y + (dy * k) / N);
        await t.win.waitForTimeout(25);
        if (k === 5 && when !== 'start') {
          await t.win.keyboard.down('Shift');
          await t.idle(50);
          const L = await last(t);
          assert(L.locked, `${what}: Shift pressed with the pointer still holds an axis at once`);
        }
        if (k === 9 && when === 'letgo') {
          await t.win.keyboard.up('Shift');
          await t.idle(50);
          const L = await last(t);
          assert(!L.locked, `${what}: Shift let go with the pointer still frees the box at once`);
        }
        const L = await last(t);
        if (!L) continue;
        await checkEdges(t, `${what} step ${k}`, 0);
        const on = when === 'start' || (when === 'mid' && k >= 5) || (when === 'letgo' && k >= 5 && k < 9);
        assert(!!L.locked === on, `${what} step ${k}: ${L.locked ? 'held' : 'free'}`);
        if (on) {
          // (the held axis' lines stay where they were at the start: exactly)
          lock = L.locked;
          const lines = (await linesNow(t)).filter((l) => (L.locked === 'x' ? ['l', 'r'] : ['t', 'b']).includes(l.side)).map((l) => [l.side, l.at]);
          L0 ||= lines;
          if (JSON.stringify(L0.map((l) => l[0])) === JSON.stringify(lines.map((l) => l[0]))) assert(JSON.stringify(L0) === JSON.stringify(lines), `${what} step ${k}: the held axis' lines moved: ${JSON.stringify(L0)} -> ${JSON.stringify(lines)}`);
        }
      }
      await t.idle(60);
      return { L: await last(t), lock, A };
    };
    const letUp = async () => {
      await t.win.mouse.up();
      await t.idle(60);
      await t.win.keyboard.up('Shift');
      await t.idle(200);
    };
    for (const [name, K] of Object.entries(kinds)) {
      for (const [dx, dy, dir] of [[70, 40, 'across'], [35, 66, 'down']]) for (const when of ['start', 'mid', 'letgo']) {
        const what = `${turned} deg ${zoom * 100}% ${name} ${dir} Shift ${when}`;
        const s0 = await pageState(t, 0), u0 = await t.eval(() => window.__ls.history.undoStack.length);
        const before = K.id ? await exact(t, K.id()) : null;
        const { L } = await go(what, K, dx, dy, when);
        const box0 = name === 'page block' ? block : null;
        await letUp();
        await noLines(t, `${what} after`);
        const s1 = await pageState(t, 0), fresh = s1.objs.find((o) => !s0.objs.some((p) => p.id === o.id));
        const id = K.id ? K.id() : fresh?.id;
        assert(id != null, `${what}: nothing landed`);
        const now = await exact(t, id), o = s1.objs.find((p) => p.id === id);
        // the preview's last box is where it landed
        const R = L.rect, bx = K.id || name === 'marquee piece' ? o : null;
        if (bx && name !== 'typed box') assert(Math.abs(bx.x - R.x) < 0.01 && Math.abs(bx.y - R.y) < 0.01, `${what}: landed at ${bx.x},${bx.y}, the preview at ${R.x},${R.y}`);
        if (when !== 'letgo') {
          // the held coordinate: exactly the start's
          const screenAcross = dir === 'across', heldY = screenAcross === (turned % 180 === 0);
          assert(L.locked === (heldY ? 'y' : 'x'), `${what}: held ${L.locked}`);
          if (before) assert(heldY ? now.y === before.y && now.x !== before.x : now.x === before.x && now.y !== before.y, `${what}: not exactly on its axis: ${JSON.stringify([before, now])}`);
          else {
            const frame0 = box0 ? { x: box0.x, y: box0.y } : null;
            if (frame0) assert(heldY ? R.y === frame0.y : R.x === frame0.x, `${what}: the block's box isn't exactly at its start: ${JSON.stringify([frame0, R])}`);
          }
        }
        // the saved file: the words at the drop
        if (zoom === 1 && when === 'mid' && name === 'page block') {
          const out = TMP + 'p318_out.pdf';
          await t.save(out);
          // (the text's own matrix in the file: where its baseline starts, not a font's box)
          const read = async (f) => {
            const u = await launch(f);
            const m = await u.eval(async () => { const tc = await window.__ls.doc.pages[0].pdfPage.getTextContent(); const it = tc.items.find((x) => x.str.startsWith('Carried')); return it && [it.transform[4], it.transform[5]]; });
            await u.close();
            return m;
          };
          const a = await read(out), b = await read(file), moved = [Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])], held = L.locked === 'y' ? 1 : 0;
          console.log(`${what}: saved baseline ${a} was ${b}`);
          assert(moved[held] < 0.005 && moved[1 - held] > 20, `${what}: saved at ${a}, was ${b}`);
        }
        for (let g = 0; g < 4 && (await t.eval(() => window.__ls.history.undoStack.length)) > u0; g++) {
          await t.eval(() => window.__ls.run('undo'));
          await t.idle(60);
        }
        assert(JSON.stringify(await pageState(t, 0)) === JSON.stringify(s0), `${what}: Undo didn't restore the page`);
        await t.eval(() => window.__ls.run('deselect'));
        if (K.tool === 'text') await boxesOf(t, 0);
        drags++;
      }
    }
    if (zoom === 1 && !turned) {
      const K = kinds.object, start = await exact(t, sq);
      // the axis chosen again, with hysteresis
      await t.tool('move');
      await t.eval(() => window.__ls.selectObject(null));
      const A = await t.pt(0, 215, 275);
      const press = async () => { await t.win.mouse.move(A.x, A.y); await t.win.mouse.down(); };
      const to = async (x, y) => { await t.win.mouse.move(A.x + x, A.y + y); await t.win.waitForTimeout(40); return last(t); };
      await t.win.keyboard.down('Shift');
      await press();
      await to(20, 6);
      assert((await to(40, 30)).locked === 'y', 'axis: across');
      assert((await to(40, 43)).locked === 'y', 'axis: 3 px past the diagonal keeps it');
      assert((await to(40, 46)).locked === 'x', 'axis: 6 px past changes it');
      assert((await to(43, 41)).locked === 'x', 'axis: back 2 px past keeps the new one');
      let L = await to(60, 40);
      assert(L.locked === 'y' && L.rect.y === start.ny, 'axis: and back, exactly on the row');
      // a Control press after Shift keeps the axis, and turns the snap off
      await t.win.keyboard.down('Control');
      await t.idle(60);
      L = await last(t);
      assert(L.locked === 'y' && L.rect.y === start.ny && Math.abs(L.rect.x - (start.nx + 60)) < 0.02, 'Shift and Control: on the axis, not snapped: ' + JSON.stringify(L.rect));
      await checkEdges(t, 'Shift and Control', 0, { ctrl: true });
      await t.win.keyboard.up('Control');
      await t.idle(60);
      // the free axis snaps: near the page's centre
      const c = (306 - 15 - start.nx) + 3;
      L = await to(c, 20);
      assert(L.locked === 'y' && Math.abs(L.rect.x + 15 - 306) < 0.02 && L.rect.y === start.ny, 'the free axis snaps onto the page centre: ' + JSON.stringify(L.rect));
      await t.win.keyboard.press('Escape');
      await t.win.mouse.up();
      await t.win.keyboard.up('Shift');
      await t.idle();
      assert((await exact(t, sq)).x === start.x, 'Escape: nothing moved');
      // into the gutter and over the next page: it stays on its own page; let go there, it is on page 1
      await t.eval(() => window.__ls.setZoom(0.5));
      await t.eval(() => (document.getElementById('viewport').scrollTop = 0));
      await t.idle(400);
      const B = await t.pt(0, 215, 275), over = await t.eval(() => window.__ls.toClient(1, 240, 100)), gut = await t.eval(() => { const a = window.__ls, p = a.toClient(0, 240, 792), q = a.toClient(1, 240, 0); return { x: p.x, y: (p.y + q.y) / 2 }; });
      await t.win.mouse.move(B.x, B.y);
      await t.win.mouse.down();
      await t.win.mouse.move(B.x + 10, B.y + 20, { steps: 3 });
      await t.win.keyboard.down('Shift');
      for (const p of [gut, over]) {
        await t.win.mouse.move(p.x, p.y, { steps: 6 });
        await t.idle(80);
        L = await last(t);
        await checkEdges(t, 'Shift off its page', 0);
        assert(L.page === 0 && L.locked === 'x' && L.rect.x === start.nx && L.rect.y + 15 <= 792.01, 'Shift: it stays on its own page: ' + JSON.stringify(L));
      }
      await t.win.keyboard.up('Shift');
      await t.idle(80);
      L = await last(t);
      assert(L.page === 1 && !L.locked, 'Shift let go over page 2: it is there: ' + JSON.stringify(L));
      await t.win.keyboard.down('Shift');
      await t.idle(80);
      L = await last(t);
      await t.win.mouse.up();
      await t.win.keyboard.up('Shift');
      await t.idle();
      const e = await exact(t, sq);
      assert(e && e.x === start.x && Math.abs(e.ny - L.rect.y) < 1e-9 && !(await pageState(t, 1)).objs.length, 'dropped over page 2 with Shift: on page 1, on its column: ' + JSON.stringify(e));
      await t.eval(() => window.__ls.run('undo'));
      await t.idle();
      // its page scrolled out of the view: cancelled
      const s0 = await pageState(t, 0);
      await t.win.mouse.move(B.x, B.y);
      await t.win.mouse.down();
      await t.win.mouse.move(B.x + 10, B.y + 20, { steps: 3 });
      await t.win.keyboard.down('Shift');
      await t.eval(() => window.__ls.setZoom(2));
      await t.idle(300);
      await t.eval(() => (document.getElementById('viewport').scrollTop = 1e6));
      await t.idle(400);
      const shown = await t.eval(() => window.__ls.pageOnScreen(window.__ls.doc.pages[0]));
      await t.win.mouse.up();
      await t.win.keyboard.up('Shift');
      await t.idle();
      assert(!shown, 'setup: page 1 out of the view');
      assert(JSON.stringify(await pageState(t, 0)) === JSON.stringify(s0), 'Shift with its page out of the view: cancelled');
      void K;
    }
    const errs = t.errors();
    await t.close();
    assert(!errs.length, `console errors: ${errs.join('\n')}`);
  }
  console.log(`ok (${drags} drags)`);
};
