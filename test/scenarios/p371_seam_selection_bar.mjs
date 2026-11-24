// W6 seam: ui/redesign's bar under a marquee, lasso or wand selection, with the marquee's presses
// and releases (fix/marquee-pickup), i-edit2's moves and tools and j-nav's lock and page drags.
// At 100% and 212%, locked:
// - a press on the bar draws nothing, keeps the selection and starts no drag; a press and drag
//   from inside the selection next to the bar moves the selection by exactly its vector (a flick
//   too), the bar hidden while it lasts, nothing of the drag left; Undo puts it back;
// - a new marquee that starts beside the bar and one that passes over it select what they reach;
// - a wheel over the bar scrolls the document as over the page (locked: only down), the bar still
//   on its selection;
// - choosing a text tool ends the selection and the bar; a page drag in the sidebar leaves both;
// - rotating and deleting the page with the bar up, Undo: no bar on a page without a selection.
import { mouse } from './lib_marquee.mjs';
import { noLines } from './lib_guides.mjs';

export default async ({ launch }) => {
  const fails = [];
  const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${msg}`); if (!ok) fails.push(msg); };
  const t = await launch('test/fixtures/clean_mixed.pdf');
  const m = await mouse(t);
  if (!(await t.eval(() => window.__lsSidebar.visible()))) await t.eval(() => window.__ls.run('sidebar.toggle'));
  await t.eval(() => { window.__lsGuides.set(false); window.__lsNav.setLock(true, false); });
  const bar = () => t.eval(() => { const b = document.querySelector('.sel-bar'); if (!b?.isConnected || b.hidden) return null; const r = b.getBoundingClientRect(); return r.width ? { l: r.left, t: r.top, r: r.right, b: r.bottom } : null; });
  const st = () => t.eval(() => ({ drag: !!window.__ls.drag, objs: window.__ls.doc.pages.map((p) => p.objects.length).join(), layers: window.__ls.doc.pages.map((p) => p.layers.length).join(), undo: window.__ls.history.undoStack.length }));
  const settle = async () => { await m.done(); await t.idle(600); };
  const select = async () => {
    await m.fresh();
    await t.idle(600);
    const a = await m.client(0, 80, 100), b = await m.client(0, 220, 160);
    await m.drag(a, b);
    await settle();
    return m.sel();
  };
  for (const z of [1, 2.12]) {
    await m.zoom(z);
    await t.eval(() => { window.__ls.lockX = false; document.getElementById('viewport').scrollLeft = 0; window.__ls.lockX = true; }); // (a page wider than the view: its left part)
    await t.idle(300);
    const tag = `${z * 100}%`;
    let s = await select(), r = await bar();
    check(s && r, `${tag}: a selection and its bar: ${JSON.stringify([s, r])}`);
    if (!s || !r) continue;
    const s0 = JSON.stringify(s), st0 = JSON.stringify(await st());
    // a press (and a small drag) on the bar, between its buttons and at its edges
    for (const p of [[r.l + 3, r.t + 3], [r.r - 3, (r.t + r.b) / 2], [(r.l + r.r) / 2, r.b - 2]]) {
      await m.drag(p, [p[0] + 1, p[1] + 60], [0.5, 1]);
      await settle();
      check(JSON.stringify(await m.sel()) === s0 && JSON.stringify(await st()) === st0, `${tag}: a press and drag begun on the bar changes nothing (${p.map(Math.round)})`);
    }
    // a wheel over the bar
    const v0 = await t.eval(() => { const v = document.getElementById('viewport'); return { l: v.scrollLeft, t: v.scrollTop }; });
    await t.win.mouse.move(r.l + 8, r.b - 3);
    await t.win.mouse.wheel(60, 40);
    await t.idle(500);
    const v1 = await t.eval(() => { const v = document.getElementById('viewport'); return { l: v.scrollLeft, t: v.scrollTop }; });
    check(v1.t > v0.t && v1.l === v0.l, `${tag}: a wheel over the bar scrolls down only: ${JSON.stringify([v0, v1])}`);
    const q = await m.client(0, s.x, s.y + s.h), rb = await bar();
    check(rb && Math.abs(rb.l - q[0]) < 4 && (rb.t > q[1] || rb.b < q[1]), `${tag}: the bar still on its selection: ${JSON.stringify([rb, q])}`);
    // the selection moved, from right beside the bar; a drag and a flick
    for (const steps of [[0.2, 0.5, 1], [0.3], []]) {
      s = await select();
      const c = await m.client(0, s.x + s.w / 2, s.y + s.h - 2), d = [50, 36];
      const u0 = await t.eval(() => window.__ls.history.undoStack.length);
      await m.drag(c, [c[0] + d[0], c[1] + d[1]], steps);
      await settle();
      const o = await t.eval(() => { const o = window.__ls.doc.pages[0].objects.at(-1); return o && { x: o.x, y: o.y, w: o.w, h: o.h }; });
      check(o && Math.abs(o.x + o.w / 2 - (s.x + s.w / 2 + d[0] / z)) < 3 && Math.abs(o.y + o.h / 2 - (s.y + s.h / 2 + d[1] / z)) < 3, `${tag}: the selection moved from beside the bar, moves at ${JSON.stringify(steps)}: ${JSON.stringify([s, o])}`);
      const left = await t.eval(() => ({ pv: !!window.__lsDragMove.preview(), layer: window.__lsDragMove.layerCount(), drag: !!window.__ls.drag }));
      check(!left.pv && !left.layer && !left.drag, `${tag}: nothing of the drag left: ${JSON.stringify(left)}`);
      await noLines(t, tag).catch((e) => check(false, e.message));
      for (let k = 0; k < 4 && (await t.eval(() => window.__ls.history.undoStack.length)) > u0; k++) { await t.eval(() => window.__ls.run('undo')); await t.idle(200); }
      const now = await st();
      check(now.objs === '0,0' && now.layers === '0,0', `${tag}: Undo puts it back: ${JSON.stringify(now)}`);
    }
    // a marquee beside the bar, and one over it
    s = await select();
    r = await bar();
    if (r) for (const [what, a, b] of [['beside the bar', [r.r + 12, r.t + 6], [r.r + 90, r.t + 70]], ['over the bar', [r.l - 14, r.t - 60], [r.r + 10, r.b + 14]]]) {
      const e0 = [await m.units(0, a), await m.units(0, b)];
      await m.drag(a, b, [0.5, 1], 8); // (Shift: adds, so the press is never a move of the selection)
      await settle();
      const n = await m.sel();
      check(n && n.x + n.w >= Math.max(e0[0].x, e0[1].x) - 3 && n.y + n.h >= Math.max(e0[0].y, e0[1].y) - 3, `${tag}: a marquee ${what} is added: ${JSON.stringify([n, e0])}`);
    }
    // a page drag in the sidebar, then a text tool
    s = await select();
    const th = await t.eval(() => { const r = window.__ls.thumbEl(1).querySelector('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await t.win.mouse.move(th.x, th.y);
    await t.win.mouse.down();
    await t.win.mouse.move(th.x + 4, th.y - 14, { steps: 3 });
    await t.win.keyboard.press('Escape');
    await t.win.mouse.up();
    await t.idle(500);
    check(!!(await m.sel()) && !!(await bar()), `${tag}: a cancelled page drag leaves the selection and its bar`);
    await t.tool('text');
    await t.idle(500);
    check(!(await m.sel()) && !(await bar()), `${tag}: a text tool ends both`);
  }
  // page operations with the bar up
  await m.zoom(1);
  for (const cmd of ['rotatePage', 'deletePage']) {
    await select();
    check(!!(await bar()), `${cmd}: the bar is up first`);
    await t.eval((c) => { const a = window.__ls; a.setPageSelection([a.doc.pages[0]]); a.run(c); }, cmd);
    await t.idle(600);
    const b = await bar(), s = await m.sel();
    check(!!b === !!s, `${cmd}: a bar only with a selection: ${JSON.stringify([s, b])}`);
    await t.eval(() => (document.getElementById('viewport').focus(), window.__ls.run('undo')));
    await t.idle(600);
    check(!!(await bar()) === !!(await m.sel()), `${cmd} undone: a bar only with a selection`);
  }
  const errs = t.errors();
  check(!errs.length, 'no errors: ' + errs.join('\n').slice(0, 300));
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p371 ok');
};
