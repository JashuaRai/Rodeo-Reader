// W6 seam: j-nav's page hold (r6) consumes a key pressed while a page of the sidebar is held,
// its release included; i-edit2's drag follows Shift (one axis) and Control (no snap) as they go
// down and up, the pointer still. Shift (Control) pressed during a page press, the page let go,
// then a typed box dragged with the key still down: letting go of the key with the pointer still
// shows the box at the pointer again (the same as when the key went down in the drag itself), and
// the release lands what the preview shows.
import { makeMixed } from './lib_dragmatrix.mjs';

export default async ({ launch }) => {
  const fails = [];
  const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${msg}`); if (!ok) fails.push(msg); };
  const t = await launch(await makeMixed(6));
  if (!(await t.eval(() => window.__lsSidebar.visible()))) await t.eval(() => window.__ls.run('sidebar.toggle'));
  await t.tool('addtext');
  await t.click(0, 300, 300);
  await t.type('Zebra');
  await t.key('Escape');
  await t.tool('move');
  const box = () => t.eval(() => { const a = window.__ls, o = a.doc.pages[0].objects.find((o) => o.kind === 'text'), p = a.toClient(0, o.x, o.y), q = a.toClient(0, o.x + o.w, o.y + o.h); return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, u: { x: o.x + o.w / 2, y: o.y + o.h / 2 } }; });
  const pv = () => t.eval(() => { const p = window.__lsDragMove.preview(); return p && { x: p.left + p.width / 2, y: p.top + p.height / 2 }; });
  for (const held of [false, true]) {
    const what = held ? 'Shift pressed while a page was held' : 'Shift pressed in the drag';
    if (held) {
      const th = await t.eval(() => { const r = window.__ls.thumbEl(1).querySelector('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      await t.win.mouse.move(th.x, th.y);
      await t.win.mouse.down();
      await t.win.keyboard.down('Shift');
      await t.win.mouse.up();
      await t.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[0], false));
      await t.idle(200);
    }
    const c = await box();
    await t.win.mouse.move(c.x, c.y);
    await t.win.mouse.down();
    await t.win.mouse.move(c.x + 20, c.y + 6, { steps: 3 });
    if (!held) await t.win.keyboard.down('Shift');
    const Q = { x: c.x + 90, y: c.y + 45 };
    await t.win.mouse.move(Q.x, Q.y, { steps: 5 });
    let p = await pv();
    check(p && Math.abs(p.y - c.y) < 1 && Math.abs(p.x - Q.x) < 8, `${what}: Shift holds the row: ${JSON.stringify([p, Q, c])}`);
    await t.win.keyboard.up('Shift');
    await t.win.waitForTimeout(200);
    p = await pv();
    const pu = p && (await t.eval(([x, y]) => { const a = window.__ls, u = a.views.get(a.doc.pages[0]).toUnits(x, y); return { x: u.x, y: u.y }; }, [p.x, p.y])), cu = c.u;
    check(p && Math.abs(p.y - Q.y) < 8 && Math.abs(p.x - Q.x) < 8, `${what}: let go with the pointer still, the box is at the pointer: ${JSON.stringify([p, Q])}`);
    await t.win.mouse.up();
    await t.idle(300);
    // (on its page: the release selects the box, the inspector opens and the page is placed again)
    const d = (await box()).u;
    check(pu && Math.hypot(d.x - pu.x, d.y - pu.y) < 1, `${what}: the release lands what the preview showed: ${JSON.stringify([d, pu])}`);
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(200);
    check(Math.hypot((await box()).u.x - cu.x, (await box()).u.y - cu.y) < 1, `${what}: Undo`);
  }
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p369 ok');
};
