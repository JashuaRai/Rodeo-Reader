// The sideways lock (View ▸ Lock Sideways Scrolling, ⌥⌘L, the padlock on the rail): on by default; locked,
// wheel and two-finger deltas move the document only up and down, ←/→ and page jumps keep the
// sideways position, the Hand tool, Space-drag and the scrollbar still move it, a zoom that
// leaves the page narrower than the view centres it; unlocked, as before. Fit Width and Fit
// Page through the anchor rule. The setting is remembered across a relaunch.
import { rmSync } from 'node:fs';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

const vpState = (t) => t.eval(() => {
  const v = document.getElementById('viewport'), a = window.__ls;
  return { l: v.scrollLeft, t: v.scrollTop, sw: v.scrollWidth, cw: v.clientWidth, cur: a.doc.pages.indexOf(a.current) + 1, zoom: a.zoom };
});
const menuItem = (t, label) => t.app.evaluate(({ Menu }, label) => {
  const find = (items) => { for (const i of items) { if (i.label === label) return { checked: i.checked, type: i.type, acc: i.accelerator }; const s = i.submenu && find(i.submenu.items); if (s) return s; } };
  return find(Menu.getApplicationMenu().items);
}, label);
// the page box of page i against the viewport: left gap, right gap, width
const across = (t, i) => t.eval((i) => {
  const a = window.__ls, b = a.pageRectModel(i), v = document.getElementById('viewport'), r = v.getBoundingClientRect();
  return { left: b.left - r.left, right: r.left + v.clientWidth - b.right, w: b.width, cw: v.clientWidth };
}, i);

export default async ({ launch }) => {
  const file = await makeBig(TMP + 'big600.pdf', 600);
  const userData = TMP + 'profile-p320';
  rmSync(userData, { recursive: true, force: true });
  const t = await launch(file, { userData });
  await t.idle();
  const lockOn = () => t.eval(() => [window.__ls.lockX, [...document.querySelectorAll('.lock-btn')].map((b) => b.classList.contains('on') && b.getAttribute('aria-pressed') === 'true')]);
  let [lx, btns] = await lockOn();
  assert(lx === true && btns.length === 1 && btns.every(Boolean), 'locked by default, the padlock on: ' + JSON.stringify([lx, btns]));
  let m = await menuItem(t, 'Lock Sideways Scrolling');
  assert(m?.type === 'checkbox' && m.checked === true && /Alt\+L$/.test(m.acc), 'View ▸ Lock Sideways Scrolling, checked, ⌥⌘L: ' + JSON.stringify(m));
  assert((await t.eval(() => document.querySelector('#page-nav .lock-btn').title)) === 'Lock sideways scrolling (⌥⌘L)', 'tooltip');
  m = await menuItem(t, 'Fit Width');
  assert(/\+2$/.test(m?.acc || ''), 'View ▸ Fit Width, ⌘2: ' + JSON.stringify(m));

  // 212%: the page is wider than the view
  await t.eval(() => window.__ls.setZoom(2.12));
  await t.idle(300);
  await t.eval(() => window.__ls.goToPage(40));
  await t.idle(300);
  await t.eval(() => (document.getElementById('viewport').scrollLeft = 120));
  await t.idle(100);
  let s = await vpState(t);
  assert(s.sw > s.cw + 100 && s.l === 120, 'zoomed in: a sideways range, at 120: ' + JSON.stringify(s));
  const c = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await t.win.mouse.move(c.x, c.y);
  // diagonal, sideways only, and a run of small drifting deltas (a trackpad gesture)
  await t.win.mouse.wheel(140, 300);
  await t.idle(150);
  let s2 = await vpState(t);
  assert(s2.l === 120 && s2.t > s.t + 250, 'locked, diagonal wheel: down only: ' + JSON.stringify([s, s2]));
  await t.win.mouse.wheel(-200, 0);
  await t.win.mouse.wheel(200, 0);
  for (let i = 0; i < 12; i++) await t.win.mouse.wheel(i % 3 ? 9 : -4, 25);
  await t.idle(150);
  let s3 = await vpState(t);
  assert(s3.l === 120 && s3.t > s2.t + 250, 'locked, sideways and drifting deltas: down only: ' + JSON.stringify([s2, s3]));
  // keys: ← → don't move it, ↓ scrolls down, page jumps keep it
  await t.eval(() => document.getElementById('viewport').focus());
  for (const k of ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'ArrowDown', 'PageDown', 'PageUp', 'End', 'Home']) {
    await t.win.keyboard.press(k);
    await t.idle(80);
    s = await vpState(t);
    assert(s.l === 120, `locked, ${k}: sideways stays: ` + JSON.stringify(s));
  }
  await t.eval(() => window.__ls.goToPage(300));
  await t.idle(150);
  s = await vpState(t);
  assert(s.l === 120 && s.cur === 300, 'locked, a jump to 300: sideways stays: ' + JSON.stringify(s));
  await t.eval(() => window.__ls.run('page.goto', 450));
  await t.eval(() => document.getElementById('nav-page-box').focus());
  await t.win.keyboard.type('451');
  await t.win.keyboard.press('Enter');
  await t.idle(200);
  s = await vpState(t);
  assert(s.l === 120 && s.cur === 451, 'locked, the navigator box: sideways stays: ' + JSON.stringify(s));
  // the Hand tool and Space-drag still move both ways
  await t.tool('hand');
  await t.win.mouse.move(c.x, c.y);
  await t.win.mouse.down();
  await t.win.mouse.move(c.x - 60, c.y - 40, { steps: 4 });
  await t.win.mouse.up();
  await t.idle(150);
  s2 = await vpState(t);
  assert(s2.l === 180 && Math.abs(s2.t - (s.t + 40)) <= 1, 'locked, Hand tool: both ways: ' + JSON.stringify([s, s2]));
  await t.tool('move');
  await t.win.keyboard.down(' ');
  await t.win.mouse.move(c.x, c.y);
  await t.win.mouse.down();
  await t.win.mouse.move(c.x + 30, c.y, { steps: 3 });
  await t.win.mouse.up();
  await t.win.keyboard.up(' ');
  await t.idle(150);
  s3 = await vpState(t);
  assert(s3.l === 150, 'locked, Space-drag: sideways: ' + JSON.stringify(s3));
  // the horizontal scrollbar: dragged when it has a thumb (classic scrollbars), else its own
  // scroll (scrollLeft) stands and nothing puts it back
  const bar = await t.eval(() => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(); return { h: v.offsetHeight - v.clientHeight - v.clientTop * 2, y: r.top + v.clientTop + v.clientHeight, x: r.left + v.clientLeft, w: v.clientWidth, sw: v.scrollWidth, l: v.scrollLeft }; });
  if (bar.h >= 6) {
    const thumbX = bar.x + (bar.l / bar.sw) * bar.w + 10;
    await t.win.mouse.move(thumbX, bar.y + bar.h / 2);
    await t.win.mouse.down();
    await t.win.mouse.move(thumbX + 50, bar.y + bar.h / 2, { steps: 4 });
    await t.win.mouse.up();
  } else await t.eval(() => (document.getElementById('viewport').scrollLeft = 260));
  await t.idle(150);
  s = await vpState(t);
  assert(s.l > 150 + 20, 'locked, the scrollbar moves sideways: ' + JSON.stringify([bar, s]));
  const lBar = s.l;
  await t.win.mouse.move(c.x, c.y);
  await t.win.mouse.wheel(80, 200);
  await t.idle(150);
  assert((await vpState(t)).l === lBar, 'locked: the wheel keeps where the scrollbar put it');

  // zoom across the "page wider than the view" boundary
  await t.eval(() => window.__ls.run('zoom100'));
  await t.idle(200);
  let a = await across(t, (await vpState(t)).cur - 1);
  s = await vpState(t);
  assert(a.w < a.cw && Math.abs(a.left - a.right) <= 1 && s.sw === s.cw, 'locked, zoomed out to 100%: the page centred: ' + JSON.stringify([a, s]));
  await t.eval(() => window.__ls.setZoom(2.12));
  await t.idle(200);
  s = await vpState(t);
  assert(s.sw > s.cw, 'zoomed in again: a sideways range');
  await t.eval(() => window.__ls.run('zoomOut'));
  await t.eval(() => window.__ls.run('zoomOut'));
  await t.idle(200);
  a = await across(t, (await vpState(t)).cur - 1);
  assert(a.w < a.cw && Math.abs(a.left - a.right) <= 1, 'locked, ⌘− twice to a page narrower than the view: centred: ' + JSON.stringify(a));

  // Fit Width and Fit Page
  const cur0 = (await vpState(t)).cur;
  await t.eval(() => window.__ls.run('zoomFitWidth'));
  await t.idle(200);
  a = await across(t, cur0 - 1);
  s = await vpState(t);
  assert(Math.abs(a.w - (a.cw - 64)) <= 1 && Math.abs(a.left - 32) <= 1 && s.cur === cur0, 'Fit Width: the page fills the view, centred, same page: ' + JSON.stringify([a, s]));
  await t.eval(() => window.__ls.run('zoomFit'));
  await t.idle(200);
  const fp = await t.eval((i) => { const a = window.__ls, b = a.pageRectModel(i), v = document.getElementById('viewport'); return { h: b.height, vh: v.clientHeight, cur: a.doc.pages.indexOf(a.current) + 1 }; }, cur0 - 1);
  assert(fp.h <= fp.vh - 60 && fp.cur === cur0, 'Fit Page: the page fits in height, same page: ' + JSON.stringify(fp));
  // the title-bar and navigator buttons
  await t.eval(() => document.getElementById('fit-width-btn').click());
  await t.idle(200);
  assert(Math.abs((await across(t, cur0 - 1)).w - ((await across(t, cur0 - 1)).cw - 64)) <= 1, 'the title-bar Fit Width button');
  await t.eval(() => window.__ls.run('zoomFit'));
  await t.eval(() => document.querySelector('#page-nav [data-cmd="zoomFitWidth"]').click());
  await t.idle(200);
  assert(Math.abs((await across(t, cur0 - 1)).w - ((await across(t, cur0 - 1)).cw - 64)) <= 1, 'the navigator Fit Width button');

  // unlocked (the navigator's padlock): as before
  await t.eval(() => window.__ls.setZoom(2.12));
  await t.idle(200);
  await t.eval(() => document.querySelector('#page-nav .lock-btn').click());
  await t.idle(100);
  [lx, btns] = await lockOn();
  assert(lx === false && btns.every((b) => !b) && (await menuItem(t, 'Lock Sideways Scrolling')).checked === false, 'unlocked: padlocks off, menu unchecked');
  await t.eval(() => (document.getElementById('viewport').scrollLeft = 100));
  await t.win.mouse.move(c.x, c.y);
  await t.win.mouse.wheel(150, 0);
  await t.idle(200);
  s = await vpState(t);
  assert(s.l > 150, 'unlocked: the wheel moves sideways: ' + JSON.stringify(s));
  await t.eval(() => document.getElementById('viewport').focus());
  const l0 = s.l;
  await t.win.keyboard.press('ArrowLeft');
  await t.idle(200);
  assert((await vpState(t)).l < l0, 'unlocked: ← scrolls sideways');
  await t.eval(() => (document.getElementById('viewport').scrollLeft = 0));
  await t.idle(100);
  await t.eval(() => window.__ls.goToPage(200));
  await t.idle(100);
  const ae = await across(t, 199);
  assert(Math.abs(ae.left) <= 1, 'unlocked, a jump: the page\'s nearer edge at the view\'s edge, as before: ' + JSON.stringify(ae));
  const e1 = t.errors();
  await t.close();
  assert(!e1.length, 'console errors: ' + e1.join('\n'));

  // remembered
  const t2 = await launch(file, { userData });
  assert((await t2.eval(() => window.__ls.lockX)) === false && (await menuItem(t2, 'Lock Sideways Scrolling')).checked === false, 'off is remembered');
  await t2.app.evaluate(({ Menu, BrowserWindow }) => {
    const find = (items) => { for (const i of items) { if (i.label === 'Lock Sideways Scrolling') return i; const s = i.submenu && find(i.submenu.items); if (s) return s; } };
    find(Menu.getApplicationMenu().items).click(undefined, BrowserWindow.getAllWindows()[0]);
  });
  await t2.idle(200);
  assert((await t2.eval(() => window.__ls.lockX)) === true, 'the menu item turns it on');
  await t2.close();
  const t3 = await launch(file, { userData });
  assert((await t3.eval(() => window.__ls.lockX)) === true, 'on is remembered');
  const e3 = t3.errors();
  await t3.close();
  assert(!e3.length, 'console errors: ' + e3.join('\n'));
};
