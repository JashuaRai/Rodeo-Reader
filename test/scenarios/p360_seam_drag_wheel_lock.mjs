// W6 seam: a block drag (i-edit2's dragmove frame runs on every scroll) with a wheel scroll in
// the middle of it, with j-nav's sideways lock on and off, at 212% (pages wider than the view).
// For each: the drag lives through the wheel; locked, a diagonal wheel moves the view only up
// and down, unlocked both ways; the preview keeps its place under the pointer (its offset from
// the pointer is the same before and after the scroll); the pointer over the navigator's rail
// and a wheel there scroll the document and leave the drag alone; over the page sidebar a wheel
// scrolls the sidebar only and starts no page drag; back over the page, the release lands the
// block where the last preview showed it (the pointer's page point less the grab offset).
import { assert, grabPoint } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';

const vpState = (t) => t.eval(() => { const v = document.getElementById('viewport'); return { l: v.scrollLeft, t: v.scrollTop }; });
const centre = (t, sel) => t.eval((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
const preview = (t) => t.eval(() => window.__lsDragMove.preview());

export default async ({ launch }) => {
  const fails = [];
  const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${msg}`); if (!ok) fails.push(msg); };
  const t = await launch('test/fixtures/clean_mixed.pdf');
  await t.eval(() => window.__ls.setZoom(2.12));
  await t.idle(300);
  await t.tool('text');
  await t.eval(() => window.__lsGuides.set(false)); // (exact positions; guides are p305's)
  if (!(await t.eval(() => window.__lsSidebar.visible()))) await t.eval(() => window.__ls.run('sidebar.toggle'));
  await t.idle(300);
  const boxes = await showPage(t, 1);
  const b = boxes.filter((x) => x.kind === 'text' && x.ids?.length >= 2).sort((p, q) => p.y - q.y)[0];
  assert(b, 'a block of lines on page 2');
  const grab = await grabPoint(t, 1, b);
  assert(grab, 'its outline grabs it');
  const s0 = await t.eval(() => window.__ls.doc.pages[1].objects.length);

  for (const lock of [true, false]) {
    const tag = lock ? 'locked' : 'unlocked';
    await t.eval((on) => window.__lsNav.setLock(on, false), lock);
    await t.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[1], false));
    await t.idle(200);
    await t.eval(() => (document.getElementById('viewport').scrollLeft = 120));
    await t.idle(200);
    const A = await t.pt(1, grab[0], grab[1]);
    await t.win.mouse.move(A.x, A.y);
    await t.win.mouse.down();
    let P = { x: A.x + 30, y: A.y + 20 };
    await t.win.mouse.move(P.x, P.y, { steps: 5 });
    await t.win.waitForFunction(() => window.__lsDragMove.preview(), null, { timeout: 10000, polling: 20 });
    const pv0 = await preview(t), v0 = await vpState(t);
    const off = { x: pv0.left - P.x, y: pv0.top - P.y };
    // a diagonal wheel over the page, mid-drag
    await t.win.mouse.wheel(140, 160);
    await t.win.waitForTimeout(300);
    const v1 = await vpState(t), pv1 = await preview(t);
    check(await t.eval(() => !!window.__ls.drag), `${tag}: the drag lives through the wheel`);
    check(v1.t > v0.t + 100, `${tag}: the wheel scrolled down: ${JSON.stringify([v0, v1])}`);
    check(lock ? v1.l === v0.l : v1.l > v0.l + 100, `${tag}: sideways ${lock ? 'held' : 'moved'}: ${JSON.stringify([v0, v1])}`);
    // (text stops at its page's edge, w5-i eef58cd: on an axis where it lies there it may leave the pointer)
    const edge = await t.eval(() => { const L = window.__lsDragMove.last(), p = window.__ls.doc.pages[L.page], R = L.rect, at = (v, w) => v < 0.5 || w < 0.5; return { x: !!p && at(R.x, p.width - R.x - R.w), y: !!p && at(R.y, p.height - R.y - R.h) }; });
    check(pv1 && (edge.x || Math.abs(pv1.left - P.x - off.x) < 1.5) && (edge.y || Math.abs(pv1.top - P.y - off.y) < 1.5), `${tag}: the preview stays under the pointer: ${JSON.stringify([off, pv1 && { x: pv1.left - P.x, y: pv1.top - P.y }])}`);

    // over the navigator's rail: a wheel scrolls the document, the drag goes on
    const R = await centre(t, '#page-rail');
    await t.win.mouse.move(R.x, R.y, { steps: 4 });
    const v2 = await vpState(t);
    await t.win.mouse.wheel(0, 120);
    await t.win.waitForTimeout(300);
    const v3 = await vpState(t);
    check(await t.eval(() => !!window.__ls.drag), `${tag}: the drag lives over the rail`);
    check(v3.t > v2.t + 60, `${tag}: a wheel over the rail scrolls the document: ${JSON.stringify([v2, v3])}`);

    // over the page sidebar: its own scroll, no page drag
    const S = await centre(t, '#thumbs');
    await t.win.mouse.move(S.x, S.y, { steps: 4 });
    const th0 = await t.eval(() => document.getElementById('thumbs').scrollTop), v4 = await vpState(t);
    await t.win.mouse.wheel(0, 200);
    await t.win.waitForTimeout(300);
    const th1 = await t.eval(() => document.getElementById('thumbs').scrollTop), v5 = await vpState(t);
    check(await t.eval(() => !!window.__ls.drag && !window.__lsSidebar.dnd().dragging && document.querySelector('#thumbs .pd-marker')?.hidden !== false), `${tag}: over the sidebar the block drag goes on and no page drag starts`);
    check(v5.t === v4.t && v5.l === v4.l, `${tag}: a wheel over the sidebar leaves the document: ${JSON.stringify([v4, v5])}`);
    console.log(`  (${tag}: sidebar scrolled ${th0} -> ${th1})`);

    // back over the page, a last wheel, the release
    P = { x: A.x + 60, y: A.y + 40 };
    await t.win.mouse.move(P.x, P.y, { steps: 5 });
    await t.win.mouse.wheel(lock ? 200 : -60, -90);
    await t.win.waitForTimeout(300);
    const last = await t.eval(() => window.__lsDragMove.last());
    const pv = await preview(t);
    const u = await t.eval(([x, y]) => { const h = window.__ls.pageUnder(x, y); return h && { page: window.__ls.doc.pages.indexOf(h.page), x: h.u.x, y: h.u.y }; }, [P.x, P.y]);
    check(u && last && last.page === u.page, `${tag}: the last frame is on the page under the pointer: ${JSON.stringify([last?.page, u?.page])}`);
    check(pv && last?.screen && Math.abs(pv.left - last.screen.left) < 1 && Math.abs(pv.top - last.screen.top) < 1, `${tag}: the preview shows the last frame`);
    await t.win.mouse.up();
    await t.idle();
    const objs = await t.eval(() => window.__ls.doc.pages.map((p, i) => p.objects.filter((o) => o.kind === 'text').map((o) => ({ i, x: o.x, y: o.y }))).flat());
    const o = objs.find((x) => x.i === u?.page);
    const end = last && (() => { const R = last.rect; return R.x < 0.5 || Math.abs(R.x + R.w - 612) < 0.5; })(); // (stopped at the page's side)
    check(o && u && (end || Math.abs(o.x - (b.x + u.x - grab[0])) < 4) && Math.abs(o.y - (b.y + u.y - grab[1])) < 4, `${tag}: dropped where the last preview was: ${JSON.stringify([o, u && { x: b.x + u.x - grab[0], y: b.y + u.y - grab[1] }])}`);
    check(last && o && Math.abs(o.x - last.rect.x) < 4 && Math.abs(o.y - last.rect.y) < 4, `${tag}: the object is at the last frame's rectangle: ${JSON.stringify([o, last?.rect])}`);
    await t.eval(() => window.__ls.run('undo'));
    await t.idle();
    check((await t.eval(() => window.__ls.doc.pages[1].objects.length)) === s0, `${tag}: Undo puts it back`);
  }
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p360 ok');
};
