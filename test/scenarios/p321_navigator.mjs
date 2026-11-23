// The right-edge navigator: ▲ [n] N ▼, zoom in, zoom out, Fit Width, the lock, floating at
// the right edge of the document view, low. Its page box is a third PageField: every case the
// title-bar and status-bar boxes are tested for (p293), on it. It is placed in the view's
// client area (not over the scrollbar or the right-hand panel), faint until the pointer is
// near, takes no clicks beside it, follows a fast scroll through 1,300 pages at once, and is
// hidden with no document and while the Organize grid is open.
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const ID = 'nav-page-box';

const state = (t) => t.eval(() => {
  const a = window.__ls, nb = document.getElementById('nav-page-box'), tb = document.getElementById('tb-page-box'), nav = document.getElementById('page-nav');
  return {
    cur: a.doc ? a.doc.pages.indexOf(a.current) + 1 : 0, nb: nb.value, tb: tb.value, count: document.getElementById('nav-page-count').textContent,
    shown: !nav.hidden && getComputedStyle(nav).display !== 'none',
    focus: document.activeElement?.id || document.activeElement?.tagName, toast: document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent,
  };
});
const typeIn = async (t, text, key = 'Enter') => {
  await t.eval((id) => document.getElementById(id).focus(), ID);
  await t.eval((id) => document.getElementById(id).select(), ID);
  await t.win.keyboard.type(text);
  if (key) await t.win.keyboard.press(key);
  await t.idle(150);
};
const navRect = (t) => t.eval(() => { const r = document.getElementById('page-nav').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height }; });

export default async ({ launch }) => {
  const file = await makeBig(TMP + 'big1300.pdf', 1300);
  const t = await launch(file, { timeout: 60000 });
  await t.idle();
  let s = await state(t);
  assert(s.shown && s.nb === '1' && s.count === '1300', 'shown: page 1, 1300: ' + JSON.stringify(s));
  // where it is: in the view's client area at the right edge, low; narrow
  const geo = await t.eval(() => {
    const v = document.getElementById('viewport'), r = v.getBoundingClientRect(), n = document.getElementById('page-nav').getBoundingClientRect(), p = document.getElementById('panel').getBoundingClientRect();
    return { vRight: r.left + v.clientLeft + v.clientWidth, vBottom: r.top + v.clientTop + v.clientHeight, vTop: r.top, n: { l: n.left, r: n.right, t: n.top, b: n.bottom, w: n.width }, panelLeft: p.left };
  });
  assert(geo.n.r <= geo.vRight - 4 && geo.n.r >= geo.vRight - 20 && geo.n.b <= geo.vBottom - 8 && geo.n.b >= geo.vBottom - 30 && geo.n.t > geo.vTop + 100, 'at the right edge of the view, low: ' + JSON.stringify(geo));
  assert(geo.n.w <= 48 && geo.n.r <= geo.panelLeft, 'narrow, off the right-hand panel: ' + JSON.stringify(geo));
  const parts = await t.eval(() => [...document.getElementById('page-nav').children].map((e) => e.dataset.cmd || e.dataset.step || e.id || e.className));
  assert(parts.join() === '-1,nav-page-box,nav-page-count,1,nav-sep,zoomIn,zoomOut,zoomFitWidth,view.lockSideways', 'its parts in order: ' + parts);
  // faint until the pointer is near
  const r0 = await navRect(t);
  await t.win.mouse.move(r0.left - 300, r0.top);
  await t.idle(50);
  const op1 = await t.eval(() => getComputedStyle(document.getElementById('page-nav')).opacity);
  await t.win.mouse.move(r0.left - 30, r0.top + 10);
  await t.idle(250);
  const op2 = await t.eval(() => getComputedStyle(document.getElementById('page-nav')).opacity);
  assert(+op1 < 0.7 && +op2 === 1, 'faint far away, opaque near: ' + [op1, op2]);
  // no clicks beside it: zoomed in, the page is under its left edge; a press 2 px beside it is the page's
  await t.eval(() => window.__ls.setZoom(1.6));
  await t.idle(300);
  const beside = await t.eval(() => {
    const n = document.getElementById('page-nav').getBoundingClientRect(), y = n.top + n.height / 2;
    const at = (x) => document.elementFromPoint(x, y);
    return { left: !!at(n.left - 2).closest('#viewport') && !at(n.left - 2).closest('#page-nav'), above: !!document.elementFromPoint(n.left + 10, n.top - 3).closest('#viewport'), page: !!at(n.left - 2).closest('.page') };
  });
  assert(beside.left && beside.above && beside.page, 'a point beside it belongs to the page under it: ' + JSON.stringify(beside));
  await t.tool('lasso');
  const before = await t.eval(() => !!window.__ls.sel);
  await t.win.mouse.move(r0.left - 6, r0.top + 20);
  await t.win.mouse.down();
  await t.win.mouse.move(r0.left - 40, r0.top + 60, { steps: 3 });
  await t.win.mouse.move(r0.left - 70, r0.top + 20, { steps: 3 });
  await t.win.mouse.up();
  await t.idle();
  assert(!before && (await t.eval(() => !!window.__ls.sel)), 'a lasso started 6 px beside it draws on the page');
  await t.eval(() => window.__ls.run('deselect'));
  await t.tool('move');
  await t.eval(() => window.__ls.run('zoomFit'));
  await t.idle(200);

  // Enter jumps at once
  await typeIn(t, '1100');
  await t.win.waitForFunction(() => window.__ls.views.get(window.__ls.doc.pages[1099])?.paintedAt > 0, null, { timeout: 10000, polling: 10 });
  s = await state(t);
  assert(s.cur === 1100 && s.nb === '1100' && s.tb === '1100' && s.focus === 'viewport', 'Enter: page 1100, every box, focus on the page: ' + JSON.stringify(s));
  const top = await t.eval(() => window.__ls.toClient(1099, 0, 0).y - document.getElementById('viewport').getBoundingClientRect().top);
  assert(Math.abs(top - 24) < 2, 'the page top where every jump puts it: ' + top);
  // the title-bar box moves it too
  await t.eval(() => document.getElementById('tb-page-box').focus());
  await t.eval(() => document.getElementById('tb-page-box').select());
  await t.win.keyboard.type('7');
  await t.win.keyboard.press('Enter');
  await t.idle(150);
  s = await state(t);
  assert(s.cur === 7 && s.nb === '7', 'the title-bar box: the navigator shows 7: ' + JSON.stringify(s));
  // a click selects the number; Escape puts it back
  const c = await t.eval(() => { const r = document.getElementById('nav-page-box').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left + r.width * 0.25, r: r.left + r.width * 0.8 }; });
  await t.win.mouse.click(c.x, c.y);
  const sel = await t.eval(() => { const e = document.getElementById('nav-page-box'); return [e.selectionStart, e.selectionEnd, e.value.length, document.activeElement === e]; });
  assert(sel[0] === 0 && sel[1] === sel[2] && sel[3], 'a click selects the whole number: ' + sel);
  await t.win.keyboard.type('55');
  await t.win.keyboard.press('Escape');
  await t.idle(100);
  s = await state(t);
  assert(s.cur === 7 && s.nb === '7' && s.focus === 'viewport', 'Escape: the number back: ' + JSON.stringify(s));
  // bad numbers
  for (const bad of ['abc', '5000', '0', '', '0x10', '21.6', '1e1', '-3']) {
    await typeIn(t, bad);
    s = await state(t);
    assert(s.cur === 7 && s.nb === '7', `"${bad}": stays on page 7: ` + JSON.stringify(s));
    if (bad) assert(s.toast === `No page ${bad}. This file has 1300 pages.`, `"${bad}": the toast: ` + s.toast);
  }
  // a second click on the focused field selects again
  await typeIn(t, '23');
  await t.win.mouse.click(c.l, c.y);
  await t.win.keyboard.type('2');
  await t.win.mouse.click(c.r, c.y);
  await t.win.keyboard.type('4');
  await t.win.keyboard.press('Enter');
  await t.idle(200);
  assert((await state(t)).cur === 4, 'click, 2, click, 4, Enter: page 4');
  await typeIn(t, '7');
  // ↑ ↓ and the arrows
  await t.eval(() => document.getElementById('nav-page-box').focus());
  for (const k of ['ArrowDown', 'ArrowDown', 'ArrowUp']) (await t.win.keyboard.press(k), await t.idle(100));
  s = await state(t);
  assert(s.cur === 8 && s.nb === '8', '↓ ↓ ↑: page 8: ' + JSON.stringify(s));
  await t.win.keyboard.press('Escape');
  await t.eval(() => document.querySelector('#page-nav .pg-step[data-step="1"]').click());
  await t.idle(200);
  assert((await state(t)).cur === 9, '▼: page 9');
  await t.eval(() => document.querySelector('#page-nav .pg-step[data-step="-1"]').click());
  await t.idle(200);
  assert((await state(t)).cur === 8, '▲: page 8');
  await t.eval(() => window.__ls.goToPage(1));
  await t.idle(200);
  assert(await t.eval(() => document.querySelector('#page-nav .pg-step[data-step="-1"]').disabled && !document.querySelector('#page-nav .pg-step[data-step="1"]').disabled), 'page 1: ▲ disabled');
  await t.eval(() => window.__ls.goToPage(8));
  await t.idle(200);
  // zoom buttons
  const z0 = await t.eval(() => window.__ls.zoom);
  await t.eval(() => document.querySelector('#page-nav [data-cmd="zoomIn"]').click());
  await t.idle(150);
  const z1 = await t.eval(() => window.__ls.zoom);
  await t.eval(() => document.querySelector('#page-nav [data-cmd="zoomOut"]').click());
  await t.idle(150);
  const z2 = await t.eval(() => window.__ls.zoom);
  assert(Math.abs(z1 - z0 * 1.25) < 1e-6 && Math.abs(z2 - z0) < 1e-6 && (await state(t)).cur === 8, 'zoom in / out from the navigator, same page: ' + [z0, z1, z2]);
  // focused with nothing typed: follows scrolling
  await t.eval(() => document.getElementById('nav-page-box').focus());
  await t.eval(() => document.getElementById('viewport').scrollBy(0, 792 * 2));
  await t.idle(400);
  s = await state(t);
  assert(s.focus === ID && s.nb === String(s.cur) && s.cur > 8, 'focused, nothing typed: follows the scroll: ' + JSON.stringify(s));
  await t.win.keyboard.press('Enter');
  await t.idle(200);
  assert((await state(t)).cur === s.cur, 'Enter on the followed number stays');
  // a text edit open: settled first
  await t.tool('text');
  await t.click(10, 100, 616);
  const wasOpen = await t.eval(() => !!window.__ls.editor.active);
  await typeIn(t, '40');
  s = await state(t);
  assert(wasOpen && s.cur === 40 && !(await t.eval(() => !!window.__ls.editor.active)), 'a text edit open: committed, then page 40: ' + JSON.stringify(s));
  await t.tool('move');
  // the Organize grid: the navigator is hidden while it is open
  await t.eval(() => window.__lsOrganize.open());
  await t.idle(300);
  assert(!(await state(t)).shown, 'hidden while the grid is open');
  await t.eval(() => window.__lsOrganize.close());
  await t.idle(300);
  assert((await state(t)).shown, 'back when it closes');
  // two tabs
  await t.eval((f) => window.__ls.openPath(f), new URL('../fixtures/clean_mixed.pdf', import.meta.url).pathname);
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc?.pages.length === 2, null, { timeout: 20000 });
  await t.idle(300);
  await typeIn(t, '2');
  s = await state(t);
  assert(s.count === '2' && s.nb === '2', 'second tab: 2 of 2: ' + JSON.stringify(s));
  await t.eval(() => window.__ls.run('page.goto'));
  await t.eval(() => document.getElementById('nav-page-box').focus());
  await t.win.keyboard.type('5');
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(400);
  s = await state(t);
  assert(s.count === '1300' && s.nb === '40', 'first tab again, a draft dropped: page 40 of 1300: ' + JSON.stringify(s));

  // following a fast scroll through 1,300 pages: 40 jumps, then a continuous scroll, the
  // navigator right at every frame; long tasks counted
  const perf = await t.eval(async () => {
    const a = window.__ls, v = document.getElementById('viewport'), nb = document.getElementById('nav-page-box');
    document.getElementById('viewport').focus();
    const long = [];
    const po = new PerformanceObserver((l) => l.getEntries().forEach((e) => long.push(e.duration)));
    po.observe({ entryTypes: ['longtask'] });
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    let wrong = 0, frames = 0, worst = 0;
    for (let k = 0; k < 40; k++) {
      a.goToPage(Math.round(1 + (k * 1299) / 39));
      await frame();
      frames++;
      if (nb.value !== String(a.doc.pages.indexOf(a.current) + 1)) wrong++;
    }
    v.scrollTop = 0;
    await frame();
    const t0 = performance.now();
    while (v.scrollTop + v.clientHeight < v.scrollHeight - 2) {
      const f0 = performance.now();
      v.scrollTop += 2400; // about three pages a frame
      await frame();
      worst = Math.max(worst, performance.now() - f0);
      frames++;
      if (nb.value !== String(a.doc.pages.indexOf(a.current) + 1)) wrong++;
    }
    const ms = performance.now() - t0;
    await new Promise((r) => setTimeout(r, 200));
    po.disconnect();
    return { wrong, frames, ms: Math.round(ms), worst: Math.round(worst), long: Math.round(Math.max(0, ...long)), longN: long.length };
  });
  console.log('navigator following 1300 pages:', JSON.stringify(perf));
  assert(perf.wrong === 0, 'the navigator shows the current page at every frame: ' + JSON.stringify(perf));
  assert(perf.long < 100, 'no long task over 100 ms: ' + JSON.stringify(perf));

  // no document: hidden
  await t.eval(() => window.__ls.features.runCommand('closeTab'));
  await t.idle(300);
  await t.eval(() => window.__ls.features.runCommand('closeTab'));
  await t.idle(300);
  s = await state(t);
  assert(!s.shown, 'no document: hidden: ' + JSON.stringify(s));
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));

  // the PageField states on this box (p293's transitions)
  {
    const t2 = await launch(file, { timeout: 60000 });
    const fieldState = () => t2.eval((id) => window.__lsPageFields.find((f) => f.id === id).state(), ID);
    const cur = () => t2.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current) + 1);
    const val = () => t2.eval((id) => document.getElementById(id).value, ID);
    const focusField = () => t2.eval((id) => { const e = document.getElementById(id); e.focus(); e.select(); }, ID);
    const ids = await t2.eval(() => window.__lsPageFields.map((f) => f.id).join());
    assert(['tb-page-box', 'page-box', 'nav-page-box'].every((id) => ids.split(',').includes(id)), 'the navigator box is one of the PageFields: ' + ids);
    await focusField();
    assert((await fieldState()) === 'showing', 'SHOWING to start');
    await t2.eval(() => document.getElementById('viewport').scrollBy(0, 792 * 2));
    await t2.idle(300);
    assert((await val()) === String(await cur()), 'SHOWING, focused: follows');
    await focusField();
    await t2.win.keyboard.type(String(await cur()));
    assert((await fieldState()) === 'draft', 'typing: DRAFT');
    const typed = await val();
    await t2.eval(() => document.getElementById('viewport').scrollBy(0, 792 * 2));
    await t2.idle(300);
    assert((await val()) === typed && (await fieldState()) === 'draft', 'DRAFT kept while the page changes');
    await t2.win.keyboard.press('Enter');
    await t2.idle(300);
    assert((await cur()) === Number(typed) && (await fieldState()) === 'showing', 'Enter: the jump, SHOWING');
    await focusField();
    await t2.win.keyboard.type('88');
    await t2.eval(() => document.getElementById('viewport').focus());
    await t2.idle(100);
    assert((await fieldState()) === 'showing' && (await val()) === String(await cur()), 'focus away: SHOWING');
    await focusField();
    await t2.eval((id) => { const e = document.getElementById(id); e.value = '99'; e.dispatchEvent(new Event('input', { bubbles: true })); }, ID);
    assert((await fieldState()) === 'showing', 'a programmatic input event: SHOWING');
    await focusField();
    const p0 = await cur();
    await t2.win.keyboard.type('5');
    await t2.win.keyboard.press('ArrowDown');
    await t2.idle(300);
    assert((await cur()) === p0 + 1 && (await fieldState()) === 'showing', 'ArrowDown in DRAFT: one page down');
    await t2.win.keyboard.press('ArrowDown');
    await t2.win.keyboard.press('ArrowDown');
    await t2.idle(300);
    assert((await cur()) === p0 + 3, 'two steps: two pages');
    await t2.win.keyboard.press('ArrowDown');
    await t2.win.keyboard.type('20');
    await t2.win.keyboard.press('Enter');
    await t2.idle(300);
    assert((await cur()) === 20, 'a step then a jump: the jump last');
    await focusField();
    await t2.win.keyboard.type('4');
    await t2.eval(() => window.__ls.run('blankPage'));
    await t2.idle(300);
    assert((await fieldState()) === 'showing' && (await t2.eval(() => document.getElementById('nav-page-count').textContent)) === '1301', 'the page count changed: SHOWING, 1301');
    await t2.eval(() => { const b = document.querySelector('#page-nav .pg-step[data-step="1"]'); b.click(); b.click(); });
    await t2.idle(300);
    const after = await cur();
    assert(after >= 3, '▼ twice: two pages');
    const e2 = t2.errors();
    await t2.close();
    assert(!e2.length, 'console errors: ' + e2.join('\n'));
  }
};
