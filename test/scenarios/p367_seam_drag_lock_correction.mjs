// W6 seam: j-nav's lock correcting the sideways position in the middle of an i-edit2 drag. Pages
// of mixed widths at 400%, the view at its left end: a typed box dragged from the widest page
// (792 pt) and wheeled up onto the narrowest (420 pt), which shows less than a third across, so
// locked the view moves sideways by itself under the still pointer (it must: the scenario fails
// if it doesn't); unlocked it stays. After every wheel the grab point of the preview is under
// the pointer; the release leaves the box exactly on the last preview. The same with the
// pointer's way leading over a sidebar that really scrolls (its own wheel, not the document's)
// and with the sidebar resized, moved and hidden from another window while the drag is live, the
// guides off and on (four edge lines on the box, across the view as it is then; none after).
import { makeMixed } from './lib_dragmatrix.mjs';
import { checkEdges, noLines } from './lib_guides.mjs';

export default async ({ launch }) => {
  const fails = [];
  const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${msg}`); if (!ok) fails.push(msg); };
  const t = await launch(await makeMixed(20));
  await t.eval(() => { window.__lsGuides.set(false); window.__ls.setZoom(4); });
  await t.idle(300);
  if (!(await t.eval(() => window.__lsSidebar.visible()))) await t.eval(() => window.__ls.run('sidebar.toggle'));
  await t.tool('addtext');
  await t.click(4, 60, 260);
  await t.type('Zebra');
  await t.key('Escape');
  await t.tool('move');
  const vp = () => t.eval(() => { const v = document.getElementById('viewport'); return { l: v.scrollLeft, t: v.scrollTop }; });
  const pv = () => t.eval(() => window.__lsDragMove.preview());
  const boxNow = () => t.eval(() => {
    const a = window.__ls;
    for (let i = 0; i < a.doc.pages.length; i++) { const o = a.doc.pages[i].objects.find((o) => o.kind === 'text'); if (o) { const p = a.toClient(i, o.x, o.y), q = a.toClient(i, o.x + o.w, o.y + o.h); return { page: i, left: p.x, top: p.y, width: q.x - p.x, height: q.y - p.y }; } }
  });
  // the four edge lines (w5-i): on the box as last placed, across the whole view as it is now
  const edges = async (what) => checkEdges(t, what, 4).then(() => check(true, `${what}: four edge lines on the box, across the view`), (e) => check(false, e.message));
  const start = async (lock, guides = false) => {
    await t.eval((g) => window.__lsGuides.set(g), guides);
    await t.eval((on) => window.__lsNav.setLock(on, false), lock);
    await t.eval(() => { const a = window.__ls; a.selectObject(null); a.scrollToPage(a.doc.pages[4], false, { x: 200, y: 260 }); });
    await t.idle(200);
    await t.eval(() => (document.getElementById('viewport').scrollLeft = 0));
    await t.idle(300);
    const b = await boxNow(), P = { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    await t.win.mouse.move(P.x, P.y);
    await t.win.mouse.down();
    const Q = { x: P.x + 40, y: P.y + 30 };
    await t.win.mouse.move(Q.x, Q.y, { steps: 5 });
    await t.win.waitForFunction(() => window.__lsDragMove.preview(), null, { timeout: 10000, polling: 20 });
    return Q;
  };
  const grabbed = async (Q, what, tol = 1) => {
    // (text stops at its page's edge, w5-i eef58cd: on an axis where it lies there it may leave the pointer)
    const p = await pv(), edge = await t.eval(() => { const L = window.__lsDragMove.last(), p = window.__ls.doc.pages[L?.page]; if (!p) return {}; const R = L.rect; return { x: R.x < 0.5 || p.width - R.x - R.w < 0.5, y: R.y < 0.5 || p.height - R.y - R.h < 0.5 }; });
    const e = p && Math.hypot(edge.x ? 0 : p.left + p.width / 2 - Q.x, edge.y ? 0 : p.top + p.height / 2 - Q.y);
    check(p && e < tol, `${what}: the preview under the pointer (${e?.toFixed(2)} px off)`);
    return p;
  };
  const release = async (what) => {
    // (the preview's middle as a place on its page: the release selects the box, the inspector
    // opens and the page is placed again beside it)
    const p = await t.eval(() => { const a = window.__ls, p = window.__lsDragMove.preview(), i = window.__lsDragMove.last().page, u = i >= 0 && a.views.get(a.doc.pages[i]).toUnits(p.left + p.width / 2, p.top + p.height / 2); return u && { page: i, x: u.x, y: u.y }; });
    await t.win.mouse.up();
    await t.idle(600);
    const b = await t.eval(() => { const a = window.__ls; for (let i = 0; i < a.doc.pages.length; i++) { const o = a.doc.pages[i].objects.find((o) => o.kind === 'text'); if (o) return { page: i, x: o.x + o.w / 2, y: o.y + o.h / 2, z: a.zoom }; } });
    const d = p && b && p.page === b.page && Math.hypot(p.x - b.x, p.y - b.y) * b.z;
    check(typeof d === 'number' && d < 1.5, `${what}: the box lies on the last preview: ${JSON.stringify([p, b])}`);
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(300);
  };

  for (const lock of [true, false]) {
    const tag = lock ? 'locked' : 'unlocked';
    let Q = await start(lock), moved = false;
    for (let i = 0; i < 12; i++) {
      const a = await vp();
      await t.win.mouse.wheel(0, -260);
      await t.win.waitForTimeout(200);
      const b = await vp();
      if (b.l !== a.l) moved = true;
      await grabbed(Q, `${tag} wheel ${i + 1}`);
      if ((await t.eval(() => window.__lsDragMove.last()?.page)) === 3 && i > 5) break;
    }
    check(moved === lock, `${tag}: the view ${lock ? 'moved' : 'stayed'} sideways during the drag`);
    check(await t.eval(() => !!window.__ls.drag), `${tag}: the drag is live`);
    // (unlocked the pointer ends beside the narrow page, over none: onto it for the release; over
    // no page with the box's own page off screen a release is cancelled by rule)
    Q = await t.eval(() => { const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(), e = a.views.get(a.doc.pages[3]).el.getBoundingClientRect(); const L = Math.max(r.left, e.left), R = Math.min(r.left + v.clientWidth, e.right), T = Math.max(r.top, e.top), B = Math.min(r.top + v.clientHeight, e.bottom); return { x: Math.round((L + R) / 2), y: Math.round((T + B) / 2) }; });
    await t.win.mouse.move(Q.x, Q.y, { steps: 5 });
    await grabbed(Q, `${tag}, onto the narrow page`);
    check((await t.eval(() => window.__lsDragMove.last()?.page)) === 3, `${tag}: the pointer is over the narrow page`);
    await release(tag);
  }
  for (const lock of [true, false]) {
    const tag = `${lock ? 'locked' : 'unlocked'}, over the sidebar`;
    const Q = await start(lock);
    const S = await t.eval(() => { const r = document.getElementById('thumbs').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    const s = () => t.eval(() => document.getElementById('thumbs').scrollTop);
    await t.win.mouse.move(S.x, S.y, { steps: 6 });
    const a = await vp(), a1 = await s();
    await t.win.mouse.wheel(0, 300);
    await t.win.waitForTimeout(300);
    const b = await vp(), b1 = await s();
    check(b1 !== a1 && b.l === a.l && b.t === a.t, `${tag}: its wheel scrolls its own list: ${a1} -> ${b1}, document ${JSON.stringify([a, b])}`);
    check(await t.eval(() => !!window.__ls.drag && !window.__lsSidebar.dnd().dragging), `${tag}: the drag is live, no page drag`);
    await t.win.mouse.move(Q.x, Q.y, { steps: 6 });
    await grabbed(Q, `${tag}, back`);
    await release(tag);
  }
  // another window's sidebar settings, as the shared storage reports them here
  for (const guides of [false, true]) for (const [key, value] of [['sideWidth', '420'], ['sideSide', 'right'], ['sideSide', 'left'], ['sideHidden', '1'], ['sideHidden', '0'], ['sideWidth', '140']]) {
    const Q = await start(true, guides);
    await t.eval(([k, v]) => window.dispatchEvent(new StorageEvent('storage', { key: k, newValue: v })), [key, value]);
    await t.win.waitForTimeout(400);
    const what = `another window: ${key} ${value} during the drag${guides ? ', guides on' : ''}`;
    const st = await t.eval(() => { const l = document.querySelector('.drag-layer').getBoundingClientRect(), v = document.getElementById('viewport'), r = v.getBoundingClientRect(); return { drag: !!window.__ls.drag, d: Math.max(Math.abs(l.left - r.left - v.clientLeft), Math.abs(l.width - v.clientWidth)) }; });
    check(st.drag && st.d < 1, `${what}: the drag is live, its layer over the page view (${JSON.stringify(st)})`);
    await grabbed(Q, what, guides ? 8 : 1); // (guides: a snap of up to 5 px on each axis)
    if (guides) await edges(what);
    // (a release with no page under the pointer is cancelled, w5-i r4: back over its page first)
    const R = await t.eval(([x, y]) => { const a = window.__ls; if (a.pageUnder(x, y)) return { x, y }; const r = document.getElementById('viewport').getBoundingClientRect(); for (let k = r.left + 100; k < r.right - 60; k += 20) if (a.pageUnder(k, y)) return { x: k, y }; }, [Q.x, Q.y]);
    await t.win.mouse.move(R.x, R.y, { steps: 5 });
    await grabbed(R, `${what}, over its page`, guides ? 8 : 1);
    if (guides) await edges(`${what}, over its page`);
    await release(what);
    await noLines(t, what).then(() => {}, (e) => check(false, e.message));
  }
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p367 ok');
};
