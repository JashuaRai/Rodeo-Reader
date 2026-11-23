// A drag ends where the button comes up. A quick flick can end past its last move event, or have
// none at all: the marquee's rectangle (and the lasso's path) reach the release, at every diagonal
// and zoom, also when the page scrolled under a still pointer; moving the selection does too.
// (Before: the release's own position was never read. No move at all: no selection, nothing drawn.
// A release past the last move: a rectangle cut short.)
// The rule for too small a drag stays: under 3 screen px on an axis nothing is selected.
import { mouse } from './lib_marquee.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  for (const [file, turn] of [['word_letter.pdf'], ['scanned.pdf'], ['scanned_page.jpg'], ['scanned.pdf', true]]) {
    const t = await launch('test/fixtures/' + file);
    const m = await mouse(t);
    if (turn) { await t.eval(() => window.__ls.run('rotatePage')); await t.idle(500); }
    let n = 0;
    for (const z of [0.5, 1, 2.12, 3]) {
      await m.zoom(z);
      const o = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(), p = window.__ls.pageRect(0); return [Math.max(r.left, p.left) + 12, Math.max(r.top, p.top) + 12]; });
      for (const [w, h] of [[8, 8], [70, 22], [260, 180]])
        for (const [i, j] of [[0, 0], [1, 1], [1, 0], [0, 1]]) // where it starts; the release is the opposite corner
          for (const steps of [[], [0.02], [0.3, 0.6], [1]]) {
            const a = [o[0] + i * w, o[1] + j * h], b = [o[0] + (1 - i) * w, o[1] + (1 - j) * h];
            await m.fresh();
            const e = await m.rect(0, a, b);
            await m.drag(a, b, steps);
            await m.done();
            const s = await m.sel(), what = `${file}${turn ? ' turned' : ''} zoom ${z} ${w}x${h} from corner ${i}${j}, moves at ${JSON.stringify(steps)}`;
            assert(s, `${what}: no selection`);
            assert(m.off(s, e) <= 1 / z + 0.5 / s.ws + 0.6, `${what}: off by ${m.off(s, e).toFixed(1)} units: ${JSON.stringify({ s, e })}`);
            n++;
          }
    }
    console.log(file, turn ? 'turned' : '', n, 'drags');
    if (file === 'scanned.pdf' && !turn) {
      await m.zoom(1);
      const A = await m.client(0, 90, 90), B = [A[0] + 240, A[1] + 110];
      // the lasso: three corners, the last one only at the release
      await m.fresh('lasso');
      await m.path([A, [B[0], A[1]], B]);
      await m.done();
      const L = await m.sel(), le = await m.rect(0, A, B);
      assert(L && m.off(L, le) < 3, 'lasso to the release point: ' + JSON.stringify({ L, le }));
      // the page scrolled under a still pointer, then the release
      await m.fresh();
      const ua = await m.units(0, A);
      await m.ev('mouseMoved', A, 0);
      await m.ev('mousePressed', A, 1);
      await m.ev('mouseMoved', B, 1);
      const top = await t.eval(() => document.getElementById('viewport').scrollTop);
      await t.eval(() => (document.getElementById('viewport').scrollTop += 120));
      await t.win.waitForFunction((v) => document.getElementById('viewport').scrollTop === v + 120, top, { polling: 20 });
      await t.win.waitForTimeout(200);
      const ub = await m.units(0, B);
      await m.ev('mouseReleased', B, 0);
      await m.done();
      const sc = await m.sel();
      assert(sc && m.off(sc, { x: ua.x, y: ua.y, w: ub.x - ua.x, h: ub.y - ua.y }) < 1.5, 'scrolled during the drag: ' + JSON.stringify({ sc, ua, ub }));
      await t.eval((v) => (document.getElementById('viewport').scrollTop = v), top);
      await t.win.waitForTimeout(200);
      // the selection moved by a flick with no move event
      await m.fresh();
      await m.drag(A, B);
      await m.done();
      const at = [A[0] + 120, A[1] + 50];
      await m.drag(at, [at[0] + 33, at[1] + 217], []);
      await t.idle();
      const obj = await t.eval(() => { const o = window.__ls.doc.pages[0].objects; return o.length === 1 && { x: o[0].x, y: o[0].y }; });
      // (guides may snap it by 5 px)
      assert(obj && Math.abs(obj.x - (le.x + 33)) < 6 && Math.abs(obj.y - (le.y + 217)) < 6, 'a flick of the selection: ' + JSON.stringify({ obj, le }));
      await t.eval(() => window.__ls.run('undo'));
      await t.idle();
      // a click, and a drag under 3 px: nothing selected, what was selected is dropped, nothing half done
      for (const d of [[0, 0], [2, 2], [60, 1]]) {
        await m.fresh();
        await m.drag(A, B);
        await m.done();
        const c = [A[0], A[1] + 300];
        await m.drag(c, [c[0] + d[0], c[1] + d[1]], []);
        await m.done();
        const st = await t.eval(() => ({ sel: !!window.__ls.sel, drag: !!window.__ls.drag, objs: window.__ls.doc.pages[0].objects.length, undo: window.__ls.history.undoStack.length }));
        assert(!st.sel && !st.drag && !st.objs && !st.undo, `a drag of ${d}: ` + JSON.stringify(st));
      }
      // a click with a brush stroke is still a dot, a click on a piece still moves nothing
      await m.fresh();
      await m.drag(A, B);
      await m.done();
      await m.drag(at, [at[0], at[1] + 250]);
      await t.idle();
      const before = await t.eval(() => ({ o: window.__ls.doc.pages[0].objects[0], n: window.__ls.history.undoStack.length }));
      const oc = await m.client(0, before.o.x + before.o.w / 2, before.o.y + before.o.h / 2);
      await m.drag(oc, oc, []);
      await t.idle();
      const after = await t.eval(() => ({ o: window.__ls.doc.pages[0].objects[0], n: window.__ls.history.undoStack.length }));
      assert(after.o.x === before.o.x && after.o.y === before.o.y && after.n === before.n, 'a click on a piece');
    }
    const bad = t.errors().filter((l) => !/willReadFrequently/.test(l));
    assert(!bad.length, bad.join('\n'));
    await t.close();
  }
};
