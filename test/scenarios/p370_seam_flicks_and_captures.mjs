// W6 seam: a drag ends where the button comes up (fix/marquee-pickup) and the text editor's drag
// selection goes on past the text (fix/editor-selection), with i-edit2's moves (the drop is the
// last frame, one with no page under it cancels, Shift keeps one axis) and j-nav's lock, rail and
// sidebar. At 100% and 212%, locked and not:
// (moves measured on the page: a release selects the box, and the inspector that opens moves the
// page across the view.)
// - a flick of a typed box (by the Move tool and by its outline) whose release lies past its only
//   move, or that has no move but the release: the box moved by exactly the press-to-release
//   vector; with Shift, along the larger axis only; released over the rail or the sidebar, with no
//   move there before, nothing moved, no page drag, no preview or line left;
// - a marquee flicked from the gutter onto the page selects what it reaches; a press and drag that
//   starts on the rail or on the sidebar's head draws nothing on the page;
// - a selection dragged out of the open editor over the rail or a thumbnail: to the line's end
//   (or start) on that side, the editor still open, the current page and the pages' order as
//   before, no page drag; typing then replaces what was selected.
import { mouse } from './lib_marquee.mjs';
import { noLines } from './lib_guides.mjs';
import { makeMixed } from './lib_dragmatrix.mjs';

export default async ({ launch }) => {
  const fails = [];
  const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${msg}`); if (!ok) fails.push(msg); };
  const t = await launch(await makeMixed(8));
  const m = await mouse(t);
  if (!(await t.eval(() => window.__lsSidebar.visible()))) await t.eval(() => window.__ls.run('sidebar.toggle'));
  await t.eval(() => window.__lsGuides.set(false));
  await t.tool('addtext');
  await t.click(0, 120, 330);
  await t.type('Zebra crossing');
  await t.key('Escape');
  await t.tool('move');
  const obj = () => t.eval(() => { const a = window.__ls, o = a.doc.pages[0].objects.find((o) => o.kind === 'text'); if (!o) return null; const p = a.toClient(0, o.x, o.y), q = a.toClient(0, o.x + o.w, o.y + o.h); return { l: p.x, t: p.y, r: q.x, b: q.y, x: o.x * a.zoom, y: o.y * a.zoom }; });
  const mid = (sel) => t.eval((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height * 0.4)]; }, sel);
  const ids = () => t.eval(() => window.__ls.doc.pages.map((p) => p.id).join());
  const ids0 = await ids();
  const clean = async (what) => {
    const s = await t.eval(() => ({ drag: !!window.__ls.drag, pd: window.__lsSidebar.dnd().dragging, pv: !!window.__lsDragMove.preview(), layer: window.__lsDragMove.layerCount() }));
    check(!s.drag && !s.pd && !s.pv && !s.layer, `${what}: nothing of a drag left: ${JSON.stringify(s)}`);
    await noLines(t, what).catch((e) => check(false, e.message));
    check((await ids()) === ids0, `${what}: the pages in their order`);
  };

  for (const lock of [true, false]) for (const z of [1, 2.12]) {
    await t.eval((on) => window.__lsNav.setLock(on, false), lock);
    await m.zoom(z);
    await t.idle(200);
    for (const by of ['move', 'outline']) {
      for (const [how, steps, mods] of [['past its only move', [0.3], 0], ['with no move', [], 0], ['Shift, past its only move', [0.3], 8]]) {
        const what = `${lock ? 'locked' : 'unlocked'} ${z * 100}% by ${by}, ${how}`;
        await t.eval(() => window.__ls.run('deselect'));
        await t.tool(by === 'move' ? 'move' : 'text');
        await t.idle(by === 'move' ? 60 : 300);
        const o = await obj();
        const a = by === 'move' ? [(o.l + o.r) / 2, (o.t + o.b) / 2] : [(o.l + o.r) / 2, o.t - 5.5];
        if (by === 'outline') { await t.win.mouse.move(a[0], a[1]); await t.idle(100); }
        const d = [64, 40];
        await m.drag(a, [a[0] + d[0], a[1] + d[1]], steps, mods);
        await m.done();
        await t.idle(250);
        const n = await obj(), w = mods ? [d[0], 0] : d;
        check(n && Math.abs(n.x - o.x - w[0]) < 1 && Math.abs(n.y - o.y - w[1]) < 1, `${what}: moved ${JSON.stringify(n && [n.x - o.x, n.y - o.y].map((v) => +v.toFixed(2)))}, want ${JSON.stringify(w)}`);
        await clean(what);
        await t.eval(() => window.__ls.run('undo'));
        await t.idle(150);
      }
      for (const [over, at] of [['the rail', await mid('#page-rail')], ['the sidebar', await mid('#thumbs')]]) {
        const what = `${lock ? 'locked' : 'unlocked'} ${z * 100}% by ${by}, flicked onto ${over}`;
        await t.tool(by === 'move' ? 'move' : 'text');
        await t.idle(by === 'move' ? 60 : 300);
        const o = await obj(), a = by === 'move' ? [(o.l + o.r) / 2, (o.t + o.b) / 2] : [(o.l + o.r) / 2, o.t - 5.5];
        if (by === 'outline') { await t.win.mouse.move(a[0], a[1]); await t.idle(100); }
        await m.drag(a, at, [0.05]);
        await m.done();
        await t.idle(250);
        const n = await obj();
        check(n && Math.abs(n.x - o.x) < 0.6 && Math.abs(n.y - o.y) < 0.6, `${what}: not moved: ${JSON.stringify([o, n])}`);
        await clean(what);
      }
    }
  }

  // a marquee flicked from the gutter, and presses that begin on the rail or the sidebar's head
  await t.eval(() => window.__lsNav.setLock(true, false));
  await m.zoom(0.5);
  await t.idle(200);
  // (where page 1 lies once the inspector has opened or closed for what was there before)
  const at0 = () => t.eval(() => { const r = window.__ls.pageRect(0); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; });
  let pr = await at0();
  for (const steps of [[], [0.4]]) {
    await m.fresh();
    await t.idle(600);
    pr = await at0();
    const a = [pr.left - 20, pr.top + 60], b = [pr.left + 120, pr.top + 160], e = await m.rect(0, a, b);
    await m.drag(a, b, steps);
    await m.done();
    const s = await m.sel();
    check(s && m.off(s, e) <= 3, `a marquee flicked from the gutter (moves at ${JSON.stringify(steps)}): ${JSON.stringify({ s, e })}`);
  }
  for (const [from, at] of [['the rail', [(await mid('#page-rail'))[0], pr.top + 100]], ['the sidebar', await t.eval(() => { const r = document.querySelector('#thumbs').getBoundingClientRect(); return [r.left + 4, r.bottom - 6]; })]]) {
    await m.fresh();
    await t.idle(600);
    pr = await at0();
    await m.drag(at, [pr.left + 150, pr.top + 180], [0.3, 0.7, 1]);
    await m.done();
    check(!(await m.sel()), `a drag that began on ${from} draws no selection`);
    await clean(`begun on ${from}`);
  }

  // the editor's selection dragged out over the rail and over a thumbnail
  await m.zoom(1);
  await t.idle(200);
  for (const [over, sel] of [['the rail', '#page-rail'], ['a thumbnail', '#thumbs']]) {
    await t.tool('text');
    const o = await obj();
    await t.win.mouse.click((o.l + o.r) / 2, (o.t + o.b) / 2);
    await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 10000, polling: 30 });
    await t.idle(200);
    const R = await t.eval(() => { const r = document.querySelector('.text-editor').getBoundingClientRect(); return { l: r.left, r: r.right, y: (r.top + r.bottom) / 2 }; });
    const cur0 = await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current));
    const at = await mid(sel), x0 = R.l + (R.r - R.l) * 0.5;
    const side = at[0] > x0 ? 'end' : 'start'; // (the page list is on the right in the Bench layout, on the left before it)
    await t.win.mouse.move(x0, R.y);
    await t.win.mouse.down();
    await t.win.mouse.move(at[0], R.y, { steps: 12 });
    await t.win.waitForTimeout(150);
    const mid1 = await t.eval(() => ({ s: getSelection().toString(), pd: window.__lsSidebar.dnd().dragging, drag: !!window.__ls.drag }));
    await t.win.mouse.up();
    await t.idle(250);
    const s = await t.eval(() => ({ open: window.__ls.editor.isOpen, sel: getSelection().toString(), cur: window.__ls.doc.pages.indexOf(window.__ls.current), text: document.querySelector('.text-editor')?.textContent }));
    const full = 'Zebra crossing';
    check(!mid1.pd && s.open && s.sel.length > 0 && (side === 'end' ? full.endsWith(s.sel) : full.startsWith(s.sel)) && s.sel.length < full.length, `dragged out over ${over}: selected to the line's ${side}: ${JSON.stringify([mid1, s])}`);
    check(s.cur === cur0, `dragged out over ${over}: the current page stays (${cur0} -> ${s.cur})`);
    await t.win.keyboard.type('Q');
    await t.idle(100);
    const after = await t.eval(() => document.querySelector('.text-editor')?.textContent);
    check(after === (side === 'end' ? full.slice(0, full.length - s.sel.length) + 'Q' : 'Q' + full.slice(s.sel.length)), `dragged out over ${over}: typing replaces it: ${JSON.stringify(after)}`);
    await t.key('Escape');
    await t.eval(() => (document.getElementById('viewport').focus(), window.__ls.run('undo')));
    await t.idle(250);
    await clean(`dragged out over ${over}`);
  }
  const errs = t.errors();
  check(!errs.length, 'no errors: ' + errs.join('\n').slice(0, 300));
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p370 ok');
};
