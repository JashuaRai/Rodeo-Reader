// A marquee or lasso started off the page (its gutter, the margin above it, the gap between two
// pages, a couple of px outside its edge) selects the part of the page it goes over, and one that
// ends there too. (Before: a press off every page started nothing: no rectangle, no selection.)
// A plain click there still only ends the selection, and ⇧ or ⌥ keep it to add or subtract.
import { mouse } from './lib_marquee.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  for (const file of ['scanned.pdf', 'scanned_page.jpg']) {
    const t = await launch('test/fixtures/' + file, { userData: TMP + 'profile-p381' });
    const m = await mouse(t);
    await t.eval(() => window.__ls.inspector?.pinned() || window.__ls.run('view.inspector')); // (pinned, in this scenario's own profile: the page stays put while a selection comes and goes, w6)
    await t.idle(200);
    for (const z of [0.25, 0.5, 1]) {
      await m.zoom(z);
      const g = await t.eval(() => { const v = document.getElementById('viewport').getBoundingClientRect(), p = window.__ls.pageRect(0); return { v: { l: v.left, t: v.top, r: v.right, b: v.bottom }, l: p.left, t: p.top, r: p.right, b: p.bottom }; });
      const mid = [Math.max(g.l, g.v.l) + 80, g.t + 80], far = [mid[0] + 60, mid[1] + 50];
      const cases = { '8 px above the page': [[mid[0], g.t - 8], far] };
      if (g.l - 30 > g.v.l) Object.assign(cases, {
        '2 px left of the page': [[g.l - 2, mid[1]], far],
        'up and left of its corner': [[g.l - 12, g.t - 12], far],
        'the left gutter': [[g.l - 25, mid[1]], far],
        'the left gutter, going up': [[g.l - 25, far[1]], mid],
        'the right gutter, going left': [[g.r + 20, far[1]], mid],
      });
      if (g.b + 14 < g.v.b && g.r + 14 < g.v.r) Object.assign(cases, {
        'below its corner, to the top left': [[g.r + 12, g.b + 12], mid],
        'all of it, corner to corner outside': [[g.l - 10, g.t - 10], [g.r + 10, g.b + 10]],
      });
      for (const [name, [a, b]] of Object.entries(cases))
        for (const steps of [[0.25, 0.5, 0.75, 1], [1], []]) {
          await m.fresh();
          const e = await m.rect(0, a, b);
          await m.drag(a, b, steps);
          await m.done();
          const s = await m.sel(), what = `${file} zoom ${z}: from ${name}, moves at ${JSON.stringify(steps)}`;
          assert(s, what + ': no selection');
          assert(s.page === 0 && m.off(s, e) <= 1 / z + 1, `${what}: ${JSON.stringify({ s, e })}`);
          assert(await t.eval(() => window.__ls.current === window.__ls.doc.pages[0]), what + ': the page is current');
        }
      console.log(file, z, Object.keys(cases).length * 3, 'drags');
    }
    if (file === 'scanned.pdf') {
      // the gap between pages 1 and 2, down into 2 and up into 1
      await m.zoom(0.5);
      const g = await t.eval(() => { const p = window.__ls.pageRect(0), q = window.__ls.pageRect(1); return { x: (p.left + p.right) / 2, y: (p.bottom + q.top) / 2 }; });
      for (const [dy, page] of [[90, 1], [-90, 0]]) {
        await m.fresh();
        const a = [g.x, g.y], b = [g.x + 80, g.y + dy], e = await m.rect(page, a, b);
        await m.drag(a, b);
        await m.done();
        const s = await m.sel();
        assert(s && s.page === page && m.off(s, e) < 3, `the gap, ${dy}: ${JSON.stringify({ s, e })}`);
      }
      // the lasso around the page's corner, from outside
      await m.fresh('lasso');
      const p0 = await m.client(0, 0, 0);
      await m.path([[p0[0] - 10, p0[1] - 10], [p0[0] + 70, p0[1] - 10], [p0[0] + 70, p0[1] + 60], [p0[0] - 10, p0[1] + 60], [p0[0] - 10, p0[1] + 58]]);
      await m.done();
      const l = await m.sel(), le = await m.rect(0, p0, [p0[0] + 70, p0[1] + 60]);
      assert(l && l.page === 0 && m.off(l, le) < 3, 'lasso from outside: ' + JSON.stringify({ l, le }));
      // ⌥ from the gutter subtracts, ⇧ adds
      await m.fresh();
      const A = await m.client(0, 40, 100), B = await m.client(0, 300, 300);
      await m.drag(A, B);
      await m.done();
      const out = [p0[0] - 12, A[1] - 8];
      await m.drag(out, await m.client(0, 140, 320), [0.5, 1], 1);
      await m.done();
      const sub = await m.sel();
      assert(sub && Math.abs(sub.x - 140) < 3 && Math.abs(sub.x + sub.w - 300) < 3, '⌥ from the gutter: ' + JSON.stringify(sub));
      await m.drag([p0[0] - 12, A[1]], await m.client(0, 120, 140), [0.5, 1], 8);
      await m.done();
      const add = await m.sel();
      assert(add && add.x < 1 && Math.abs(add.x + add.w - 300) < 3, '⇧ from the gutter: ' + JSON.stringify(add));
      // a click there ends the selection, starts nothing
      await m.drag(out, out, []);
      await m.done();
      assert(!(await m.sel()) && !(await t.eval(() => !!window.__ls.drag)), 'a click in the gutter ends the selection');
      // a drag that never touches the page: nothing
      await m.drag([p0[0] - 30, A[1]], [p0[0] - 6, B[1]]);
      await m.done();
      assert(!(await m.sel()), 'a drag in the gutter alone');
      // Escape while it is drawn
      await m.ev('mousePressed', out, 1);
      await m.ev('mouseMoved', B, 1);
      await t.win.keyboard.press('Escape');
      await m.ev('mouseReleased', B, 0);
      await m.done();
      assert(!(await m.sel()), 'Escape on a drawing from the gutter');
      // the keyboard goes to the page: Delete erases what was drawn, also from the page box
      await t.eval(() => document.querySelector('#nav-page-box').focus());
      await m.drag(out, B);
      await m.done();
      await t.win.keyboard.press('Backspace');
      await t.idle();
      assert((await t.eval(() => window.__ls.doc.pages[0].layers.length)) === 1, 'Delete after a drawing from the gutter');
      await t.eval(() => window.__ls.run('undo'));
      await t.idle();
      // the picture: lifted from a drag that started outside, then moved and erased like any other
      await m.drag(out, B);
      await m.done();
      const s = await m.sel(), at = await m.client(0, s.x + s.w / 2, s.y + s.h / 2);
      await m.drag(at, [at[0] + 20, at[1] + 60]);
      await t.idle();
      assert((await t.eval(() => window.__ls.doc.pages[0].objects.length)) === 1, 'moved');
    }
    const bad = t.errors().filter((l) => !/willReadFrequently/.test(l));
    assert(!bad.length, bad.join('\n'));
    await t.close();
  }
};
