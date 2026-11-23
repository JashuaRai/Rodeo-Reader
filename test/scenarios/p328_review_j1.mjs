// Review round 1 of W5-J (b366f57), one check per finding:
//  1 a sidebar drag released over the document moves nothing; 2 Undo / Redo during a page drag
//  (sidebar and grid) only end it; 4/5 the lock's one sideways rule, by scrolling and by
//  jumping; 6 the grid's page box steps in the grid; 7 hover controls inside their cell at every
//  size, never retargeted from their own controls; 8 the locked wheel adds up fractions, takes
//  lines and pages, ignores Shift+wheel, keeps pinch zoom; 9 the lock and the sidebar are one
//  setting across windows; 10 a double-click on a hover control opens no page; 11 the
//  navigator is "back at the document"; 12 docking keeps a remembered "hidden"; 13 the sidebar
//  follows a reorder of the current page. (3, the navigator's rail: p321.)
import { writeFileSync, rmSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
import { install, open as openGrid, dragTo } from './lib_organize.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
// P328_SOFT=1 (confirming the checks on an older build): every failed check is collected, not thrown
const bad = [];
const check = (c, m) => { if (c) return; if (process.env.P328_SOFT) (bad.push(m), console.log('CHECK FAILED: ' + m.slice(0, 300))); else throw new Error(m); };
const step = async (name, fn) => { try { await fn(); } catch (e) { if (!process.env.P328_SOFT) throw e; bad.push(name + ': ' + e.message); console.log('CHECK FAILED: ' + name + ': ' + e.message.slice(0, 300)); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function widths(name, ws) {
  const pdf = await PDFDocument.create();
  for (const w of ws) pdf.addPage([w, 792]).drawText('Page', { x: 20, y: 700 });
  const f = TMP + name;
  writeFileSync(f, await pdf.save());
  return f;
}
// page i's box against the viewport's client area
const across = (t, i) => t.eval((i) => {
  const a = window.__ls, b = a.pageRectModel(i), v = document.getElementById('viewport'), r = v.getBoundingClientRect(), L = r.left + v.clientLeft, R = L + v.clientWidth;
  return { shown: Math.max(0, Math.min(b.right, R) - Math.max(b.left, L)), w: b.width, vw: v.clientWidth, sl: v.scrollLeft, left: b.left - L };
}, i);

export default async ({ launch }) => {
  const file = await makeBig(TMP + 'big40.pdf', 40);
  const userData = TMP + 'profile-p328';
  rmSync(userData, { recursive: true, force: true });
  const t = await launch(file, { userData });
  await t.idle();
  const ids = () => t.eval(() => window.__ls.doc.pages.map((p) => p.id));
  const thumb = (i) => t.eval((i) => { const c = window.__ls.thumbEl(i).querySelector('canvas'); c.scrollIntoView({ block: 'nearest' }); const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, bottom: r.bottom - 6 }; }, i);
  const vpMid = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });

  // 1. released over the document, at the height of thumbnail 4's lower half: nothing moves
  const ids0 = await ids();
  let a = await thumb(0), b = await thumb(3);
  await t.win.mouse.move(a.x, a.y);
  await t.win.mouse.down();
  await t.win.mouse.move(a.x + 3, a.y + 10, { steps: 3 });
  await t.win.mouse.move(b.x, b.bottom, { steps: 4 });
  const markerOn = await t.eval(() => !document.querySelector('#thumbs .pd-marker').hidden);
  await t.win.mouse.move(vpMid.x, b.bottom, { steps: 6 });
  const markerOff = await t.eval(() => document.querySelector('#thumbs .pd-marker').hidden);
  await t.win.mouse.up();
  await t.idle(300);
  check(markerOn && markerOff && (await ids()).join() === ids0.join(), '1: a release over the document moves nothing (the marker goes off the list): ' + JSON.stringify([markerOn, markerOff, (await ids()).slice(0, 5)]));

  // 2. Undo / Redo during a sidebar drag, then during a grid drag: they only end it
  await t.eval(() => window.__ls.run('rotatePage'));
  await t.idle(200);
  for (const how of ['key', 'menu']) {
    await t.eval(() => (document.getElementById('thumbs').scrollTop = 0));
    b = await thumb(4);
    a = await thumb(2);
    await t.win.mouse.move(a.x, a.y);
    await t.win.mouse.down();
    await t.win.mouse.move(a.x + 3, a.y + 10, { steps: 3 });
    await t.win.mouse.move(b.x, b.y, { steps: 3 });
    check(await t.eval(() => window.__lsSidebar.dnd().dragging), `2 (${how}): the drag is live before Undo`);
    if (how === 'key') await t.win.keyboard.press('Meta+z');
    else await t.app.evaluate(({ Menu, BrowserWindow }) => Menu.getApplicationMenu().items.find((m) => m.label === 'Edit').submenu.items.find((i) => i.label === 'Undo').click(undefined, BrowserWindow.getAllWindows()[0]));
    await t.idle(150);
    const st = await t.eval(() => ({ rot: window.__ls.doc.pages[0].userRotation, dragging: window.__lsSidebar.dnd().dragging }));
    await t.win.mouse.up();
    await t.idle(200);
    check(st.rot === 90 && !st.dragging && (await ids()).join() === ids0.join(), `2: Undo (${how}) during a sidebar drag ends it, undoes nothing, moves nothing: ` + JSON.stringify(st));
  }
  await install(t);
  await openGrid(t);
  {
    const c = await t.eval(() => window.__o.cellPoint(4));
    await t.win.mouse.move(c.x, c.y);
    await t.win.mouse.down();
    await t.win.mouse.move(c.x + 12, c.y + 8, { steps: 3 });
    await t.app.evaluate(({ Menu, BrowserWindow }) => Menu.getApplicationMenu().items.find((m) => m.label === 'Edit').submenu.items.find((i) => i.label === 'Undo').click(undefined, BrowserWindow.getAllWindows()[0]));
    await t.idle(150);
    const rot = await t.eval(() => window.__ls.doc.pages[0].userRotation);
    await t.win.mouse.up();
    await t.idle(200);
    check(rot === 90 && (await ids()).join() === ids0.join(), '2: menu Undo during a grid drag ends it, undoes nothing');
  }
  // 6. the grid's page box: Enter selects there; ↓ steps in the grid, which stays open
  await t.eval(() => window.__o.close());
  await t.eval(() => window.__ls.goToPage(2));
  await t.idle(200);
  await openGrid(t);
  await t.eval(() => { const e = document.getElementById('org-page-box'); e.focus(); e.select(); });
  await t.win.keyboard.type('20');
  await t.win.keyboard.press('Enter');
  await t.idle(150);
  await t.eval(() => { const e = document.getElementById('org-page-box'); e.focus(); e.select(); });
  await t.win.keyboard.press('ArrowDown');
  await t.idle(150);
  await t.win.keyboard.press('ArrowDown');
  await t.idle(150);
  await t.win.keyboard.press('ArrowUp');
  await t.idle(150);
  let g = await t.eval(() => ({ open: window.__o.isOpen(), sel: window.__o.sel(), cur: window.__ls.doc.pages.indexOf(window.__ls.current) + 1, v: document.getElementById('org-page-box').value }));
  check(g.open && g.sel.join() === '20' && g.cur === 2 && g.v === '21', '6: ↓ ↓ ↑ in the grid box: page 21 selected in the grid, still open, the document on page 2: ' + JSON.stringify(g));
  // 10. a double-click on a hover control: two quarter turns, the grid stays open
  const hoverOn = async (i) => { const c = await t.eval((i) => window.__o.cellPoint(i), i); await t.win.mouse.move(c.x - 4, c.y); await t.win.mouse.move(c.x, c.y, { steps: 2 }); await t.idle(50); };
  const ctl = (k) => t.eval((k) => { const r = document.querySelector(`.org-hover button[data-act="${k}"]`).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, r: { l: r.left, t: r.top, ri: r.right, b: r.bottom } }; }, k);
  await t.eval(() => window.__o.setSel([]));
  await hoverOn(1);
  const rr = await ctl('right');
  await t.win.mouse.dblclick(rr.x, rr.y);
  await t.idle(400);
  g = await t.eval(() => ({ open: window.__o.isOpen(), rot: window.__ls.doc.pages[1].userRotation }));
  check(g.open && g.rot === 180, '10: double-click on Rotate Right: 180°, the grid stays open: ' + JSON.stringify(g));
  await t.eval(() => window.__ls.run('undo'));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(200);
  // 7. at a 900 px window, every size: the controls, where they show, inside their own cell and
  // under the picture (review r2: never over it); onto them: same page; too narrow: none
  await t.win.setViewportSize({ width: 900, height: 800 });
  await t.idle(300);
  for (const n of [12, 9, 6, 4]) {
    await t.eval((n) => window.__o.setAcross(n), n);
    await t.idle(200);
    await hoverOn(1);
    if ((await t.eval(() => window.__o.hover())) === -1) {
      check(await t.eval(() => window.__o.geo().cellW - 8 < 82), `7: ${n} across: no controls although the cell has room`);
      continue;
    }
    const box = await t.eval(() => { const cell = [...document.querySelectorAll('.org-cell')].find((e) => e.querySelector('span').textContent === '2'), c = cell.getBoundingClientRect(), b = cell.querySelector('.org-box').getBoundingClientRect(), h = window.__o.hoverEl().getBoundingClientRect(); return { cell: [c.left, c.top, c.right, c.bottom], box: b.bottom, h: [h.left, h.top, h.right, h.bottom] }; });
    const inside = box.h[0] >= box.cell[0] - 0.5 && box.h[2] <= box.cell[2] + 0.5 && box.h[1] >= box.box - 0.5 && box.h[3] <= box.cell[3] + 0.5;
    check(inside, `7: ${n} across: the controls inside page 2's cell, under its picture: ` + JSON.stringify(box));
    for (const k of ['left', 'right', 'del', 'more']) {
      const c = await ctl(k);
      await t.win.mouse.move(c.x, c.y, { steps: 3 });
      const hv = await t.eval(() => window.__o.hover());
      const hit = await t.eval(([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.dataset.act, [c.x, c.y]);
      check(hv === 1 && hit === k, `7: ${n} across, onto ${k}: still page 2's control: ` + JSON.stringify([hv, hit]));
    }
  }
  await t.eval(() => window.__o.setAcross(6));
  await t.win.setViewportSize({ width: 1440, height: 900 });
  await t.idle(300);
  // 13. page 1 dragged to the end in the grid; closed: the sidebar shows it
  await t.eval(() => { window.__ls.goToPage(1); });
  await t.idle(200);
  await openGrid(t);
  await t.eval(() => window.__o.setSel([]));
  await t.eval(() => { const s = window.__o.scroller(); s.scrollTop = 0; window.__o.sync(); });
  await dragTo(t, 0, 6); // (a gap in view)
  await t.eval(async () => { const a = window.__ls; await a.movePagesTo([a.doc.pages[5]], null); }); // (then to the end)
  await t.idle(300);
  await t.eval(() => window.__o.close());
  await t.idle(500);
  g = await t.eval(() => { const a = window.__ls, th = document.getElementById('thumbs'), L = a.thumbLayout(), i = a.doc.pages.indexOf(a.current), k = L.rowOf[i]; return { i, inView: L.tops[k] >= th.scrollTop - 1 && L.tops[k] + L.hs[k] <= th.scrollTop + th.clientHeight + 1 }; });
  check(g.i === 39 && g.inView, '13: the current page moved to the end: its thumbnail in view: ' + JSON.stringify(g));
  await t.eval(() => window.__ls.run('undo'));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);
  // 11. the sidebar scrolled by the user, 2.4 s, then the navigator's Next: following again
  await t.eval(() => window.__ls.goToPage(1));
  await t.idle(200);
  const thC = await t.eval(() => { const r = document.getElementById('thumbs').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await t.win.mouse.move(thC.x, thC.y);
  await t.win.mouse.wheel(0, 2000);
  await t.idle(200);
  await t.win.mouse.move(vpMid.x, vpMid.y);
  await sleep(2400);
  const nx = await t.eval(() => { const r = document.querySelector('#page-nav .pg-step[data-step="1"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await t.win.mouse.click(nx.x, nx.y);
  await t.idle(500);
  g = await t.eval(() => { const a = window.__ls, th = document.getElementById('thumbs'), L = a.thumbLayout(), k = L.rowOf[a.doc.pages.indexOf(a.current)]; return { cur: a.doc.pages.indexOf(a.current) + 1, inView: L.tops[k] >= th.scrollTop - 1 && L.tops[k] + L.hs[k] <= th.scrollTop + th.clientHeight + 1 }; });
  check(g.cur === 2 && g.inView, '11: the navigator\'s Next after 2.4 s: the sidebar follows: ' + JSON.stringify(g));
  // 12. hidden; Find's results show it; docked right meanwhile: "hidden" is kept
  await t.eval(() => window.__ls.run('sidebar.toggle'));
  await t.idle(200);
  await t.eval(() => window.__ls.run('search.results'));
  await t.idle(300);
  const tempShown = await t.eval(() => window.__lsSidebar.visible() && !window.__lsSidebar.shown());
  await t.eval(() => window.__ls.run('sidebar.right'));
  await t.idle(200);
  const st12 = await t.eval(() => ({ hidden: localStorage.getItem('sideHidden'), side: localStorage.getItem('sideSide') }));
  check(tempShown && st12.hidden === '1' && st12.side === 'right', '12: docking while Find shows it keeps the remembered "hidden": ' + JSON.stringify([tempShown, st12]));
  await t.eval(() => { window.__ls.run('search.close'); window.__ls.run('sidebar.left'); if (!window.__lsSidebar.shown()) window.__ls.run('sidebar.toggle'); }); // (commands run a microtask later: one toggle)
  await t.idle(300);

  // 9. a second window: the lock and the sidebar follow the window that changes them
  const next = t.app.waitForEvent('window');
  await t.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((m) => m.label === 'File').submenu.items.find((i) => i.label === 'New Window').click());
  const w2 = await next;
  await w2.waitForFunction(() => !!window.__ls?.features, null, { timeout: 15000 });
  await w2.evaluate(() => window.__ls.run('view.lockSideways'));
  await sleep(400);
  let s9 = await t.eval(() => ({ lock: window.__ls.lockX, btn: document.querySelector('#page-nav .lock-btn').classList.contains('on') }));
  const menu9 = await t.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((m) => m.label === 'View').submenu.items.find((i) => i.label === 'Lock Sideways Scrolling').checked);
  check(s9.lock === false && !s9.btn && menu9 === false, '9: the lock turned off in the second window: off in the first, the menu unchecked: ' + JSON.stringify([s9, menu9]));
  await w2.evaluate(() => { window.__ls.run('view.lockSideways'); window.__ls.run('sidebar.right'); window.__ls.setSideWidth(260, true); });
  await sleep(500);
  s9 = await t.eval(() => ({ lock: window.__ls.lockX, right: document.getElementById('main').classList.contains('side-right'), w: document.getElementById('main').style.getPropertyValue('--side-w') }));
  check(s9.lock && s9.right && s9.w === '260px', '9: docked right and 260 px in the second window: the first too: ' + JSON.stringify(s9));
  await w2.evaluate(() => window.__ls.run('sidebar.toggle'));
  await sleep(400);
  s9 = await t.eval(() => ({ hidden: document.getElementById('main').classList.contains('side-hidden'), menu: null }));
  check(s9.hidden, '9: hidden in the second window: hidden in the first');
  await w2.evaluate(() => { window.__ls.run('sidebar.toggle'); window.__ls.run('sidebar.left'); window.__ls.setSideWidth(132, true); });
  await sleep(400);
  await (await t.app.browserWindow(w2)).evaluate((w) => w.destroy());
  await sleep(300);
  const e1 = t.errors();
  await t.close();
  assert(!e1.length, 'console errors: ' + e1.join('\n'));

  // 4. a 1000 pt page then a 220 pt one; Actual Size, Control-wheel to ~300% 96 px inside the
  // view's left edge, wheel straight down one page: page 2 shows across a third of the view (all
  // of it: it is narrower than that) when it becomes current
  const f4 = await widths('p328-1000-220.pdf', [1000, 220, 1000, 220]);
  const t4 = await launch(f4);
  await t4.idle();
  await t4.eval(() => window.__ls.run('zoom100'));
  await t4.idle(200);
  const v4 = await t4.eval(() => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(); return { x: r.left + v.clientLeft + 96, y: r.top + 200 }; });
  await t4.win.mouse.move(v4.x, v4.y);
  for (let k = 0; k < 11; k++) await t4.win.mouse.wheel(0, -10, { modifiers: ['Control'] }).catch(() => {});
  await t4.idle(300);
  if ((await t4.eval(() => window.__ls.zoom)) < 2) {
    // (Control-wheel by dispatch where the driver can't hold Control on the wheel)
    await t4.eval(([x, y]) => { const v = document.getElementById('viewport'); for (let k = 0; k < 11; k++) v.dispatchEvent(new WheelEvent('wheel', { deltaY: -10, ctrlKey: true, clientX: x, clientY: y, bubbles: true, cancelable: true })); }, [v4.x, v4.y]);
    await t4.idle(300);
  }
  const z4 = await t4.eval(() => window.__ls.zoom);
  await t4.win.mouse.move(v4.x + 300, v4.y);
  const h1 = await t4.eval(() => window.__ls.pageRectModel(1).top - window.__ls.pageRectModel(0).top);
  for (let k = 0; k < Math.ceil(h1 / 200); k++) { await t4.win.mouse.wheel(0, 200); await t4.idle(30); }
  await t4.idle(300);
  const p4 = await across(t4, 1), cur4 = await t4.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current) + 1);
  check(z4 > 2.5 && cur4 === 2 && p4.shown >= Math.min(p4.w, p4.vw / 3) - 1, `4: locked, scrolled down into page 2 at ${Math.round(z4 * 100)}%: it shows across ${Math.round(p4.shown)} of ${Math.round(p4.w)} px: ` + JSON.stringify(p4));
  // the least move: it shows from its nearer edge, no more than needed
  check(Math.abs(p4.shown - Math.min(p4.w, p4.vw / 3)) <= 2, '4: moved by the least amount: ' + JSON.stringify(p4));
  // 8. the wheel, locked on a page wider than the view: fractions add up, lines and pages,
  // Shift+wheel ignored, pinch zoom kept
  await t4.eval(() => window.__ls.goToPage(1));
  await t4.idle(300);
  let top0 = await t4.eval(() => document.getElementById('viewport').scrollTop);
  for (let k = 0; k < 20; k++) await t4.win.mouse.wheel(0, 0.375);
  await t4.idle(200);
  let top1 = await t4.eval(() => document.getElementById('viewport').scrollTop);
  check(top1 - top0 >= 6.5, '8: twenty 0.375 px deltas move the view about 7.5 px: ' + (top1 - top0));
  const lines = await t4.eval(() => { const v = document.getElementById('viewport'), t0 = v.scrollTop; v.dispatchEvent(new WheelEvent('wheel', { deltaY: 3, deltaMode: 1, bubbles: true, cancelable: true })); const l = v.scrollTop - t0; const t1 = v.scrollTop; v.dispatchEvent(new WheelEvent('wheel', { deltaY: 1, deltaMode: 2, bubbles: true, cancelable: true })); return { l, p: v.scrollTop - t1, h: v.clientHeight }; });
  check(Math.abs(lines.l - 120) <= 1 && Math.abs(lines.p - lines.h) <= 1, '8: three lines 120 px, a page a view: ' + JSON.stringify(lines));
  const sl0 = await t4.eval(() => [document.getElementById('viewport').scrollLeft, document.getElementById('viewport').scrollTop]);
  await t4.win.keyboard.down('Shift');
  await t4.win.mouse.wheel(0, 200);
  await t4.win.keyboard.up('Shift');
  await t4.idle(200);
  const sl1 = await t4.eval(() => [document.getElementById('viewport').scrollLeft, document.getElementById('viewport').scrollTop]);
  check(sl1[0] === sl0[0], '8: Shift+wheel does not move sideways when locked: ' + JSON.stringify([sl0, sl1]));
  const zp = await t4.eval(() => { const a = window.__ls, z0 = a.zoom, v = document.getElementById('viewport'), r = v.getBoundingClientRect(); v.dispatchEvent(new WheelEvent('wheel', { deltaY: -20, ctrlKey: true, clientX: r.left + 200, clientY: r.top + 200, bubbles: true, cancelable: true })); return [z0, a.zoom]; });
  check(zp[1] > zp[0], '8: pinch (Control-wheel) still zooms: ' + zp);
  await t4.close();

  // 5. 1000 pt and 430 pt pages at 200%, page 1, scrollLeft 0, page 2 already shows across a
  // third: a jump to it leaves the sideways position alone; a jump to a page that shows less
  // moves by the least amount
  const f5 = await widths('p328-1000-430.pdf', [1000, 430, 1000, 430, 1000]);
  const t5 = await launch(f5);
  await t5.idle();
  await t5.eval(() => { window.__ls.setZoom(2); window.__ls.goToPage(1); });
  await t5.idle(300);
  await t5.eval(() => (document.getElementById('viewport').scrollLeft = 0));
  await t5.idle(200);
  const before5 = await across(t5, 1);
  await t5.eval(() => window.__ls.goToPage(2));
  await t5.idle(300);
  const after5 = await across(t5, 1);
  check(before5.shown >= before5.vw / 3 && after5.sl === before5.sl, '5: a jump to a page already a third in view: no sideways move: ' + JSON.stringify([before5, after5]));
  await t5.eval(() => { window.__ls.goToPage(3); });
  await t5.idle(200);
  await t5.eval(() => (document.getElementById('viewport').scrollLeft = 0));
  await t5.idle(200);
  await t5.eval(() => (document.getElementById('viewport').scrollLeft = document.getElementById('viewport').scrollWidth));
  await t5.idle(200);
  const b5 = await across(t5, 3);
  await t5.eval(() => window.__ls.goToPage(4));
  await t5.idle(300);
  const a5 = await across(t5, 3);
  if (b5.shown < Math.min(b5.w, b5.vw / 3) - 1) assert(Math.abs(a5.shown - Math.min(a5.w, a5.vw / 3)) <= 2, '5: a jump to a page that showed less: moved by the least amount: ' + JSON.stringify([b5, a5]));
  else assert(a5.sl === b5.sl, '5: no move when it already shows a third: ' + JSON.stringify([b5, a5]));
  const e5 = t5.errors();
  await t5.close();
  assert(!e5.length, 'console errors: ' + e5.join('\n'));
  if (bad.length) throw new Error(bad.length + ' checks failed:\n' + bad.join('\n'));
};
