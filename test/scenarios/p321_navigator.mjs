// The right-edge navigator, Acrobat's order: [n], N, ▲, ▼, Fit Width, zoom in, the percentage (Fit
// Page), zoom out, the lock, at the lower end of its own rail, the window's outermost column at the right (the view
// ends where it begins: no page under it at any zoom, a wheel over it scrolls the document, and it
// stays where it is when the left panel narrows). Its page box is the page view's one PageField.
// It follows a fast scroll through 1,300 pages at once, is hidden while the Organize grid is
// open, and gone with no document.
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const ID = 'nav-page-box';

const state = (t) => t.eval(() => {
  const a = window.__ls, nb = document.getElementById('nav-page-box'), nav = document.getElementById('page-nav');
  return {
    cur: a.doc ? a.doc.pages.indexOf(a.current) + 1 : 0, nb: nb.value, count: document.getElementById('nav-page-count').textContent,
    shown: nav.getClientRects().length > 0 && getComputedStyle(nav).visibility !== 'hidden',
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
  assert(s.shown && s.nb === '1' && s.count === '1300', 'shown: page 1 of 1300: ' + JSON.stringify(s));
  // its own rail at the right edge of the document area: the view ends where the rail begins
  // (no page is ever under it), full height, the controls at its lower end, off the panel
  const geo = await t.eval(() => {
    const v = document.getElementById('viewport'), r = v.getBoundingClientRect(), rail = document.getElementById('page-rail').getBoundingClientRect(), n = document.getElementById('page-nav').getBoundingClientRect(), p = document.getElementById('panel').getBoundingClientRect();
    return { vRight: r.right, vTop: r.top, vBottom: r.bottom, rail: { l: rail.left, r: rail.right, t: rail.top, b: rail.bottom, w: rail.width }, n: { t: n.top, b: n.bottom }, panelRight: p.right, side: document.getElementById('sidebar').getBoundingClientRect().right, right: innerWidth, last: document.getElementById('main').lastElementChild.id };
  });
  assert(Math.abs(geo.rail.l - geo.side) <= 0.5 && geo.vRight < geo.rail.l && geo.rail.w === 80 && geo.rail.r === geo.right && geo.panelRight < geo.vRight, 'the rail the outermost column, 80 px, the page list beside it, the properties left of the view: ' + JSON.stringify(geo));
  // the left panel narrowed, the page list hidden: the rail, and the page box with it, stays where it is
  const boxAt = () => t.eval(() => { const r = document.getElementById('nav-page-box').getBoundingClientRect(), p = document.getElementById('page-rail').getBoundingClientRect(); return [r.left, r.top, p.left, p.right].join(); });
  const at0 = await boxAt();
  for (const cmd of ['view.inspector', 'sidebar.toggle', 'search.results']) {
    for (let k = 0; k < (cmd === 'search.results' ? 1 : 2); k++) {
      await t.eval((c) => window.__ls.run(c), cmd);
      await t.idle(300);
      assert((await boxAt()) === at0, `${cmd}: the page box and the rail stay where they are: ` + [at0, await boxAt()]);
    }
  }
  await t.eval(() => { window.__ls.run('search.close'); document.querySelector('.side-tab[data-side=thumbs]').click(); });
  await t.idle(300);
  assert(Math.abs(geo.rail.t - geo.vTop) <= 1 && Math.abs(geo.rail.b - geo.vBottom) <= 1 && geo.n.b <= geo.rail.b - 6 && geo.n.b >= geo.rail.b - 30 && geo.n.t > geo.rail.t + 200, 'full height, the controls at the lower end: ' + JSON.stringify(geo));
  const parts = await t.eval(() => [...document.getElementById('page-nav').children].map((g) => [...g.children].map((e) => e.dataset.cmd || e.dataset.step || e.id || e.className).join()).join('|'));
  assert(parts === 'nav-page-box,nav-page-count,-1,1|zoomFitWidth,zoomIn,zoomFit,zoomOut|view.lockSideways', 'its groups in order: ' + parts);
  // sizes: 52 x 42 px buttons with 22 px icons, a 52 x 38 px box at 17 px that shows four digits
  // whole, the count at 13 px; all of it reachable in a short window (900 x 600; below that the
  // spacing shrinks, then the rail scrolls)
  const size = await t.eval(() => {
    const btns = [...document.querySelectorAll('#page-nav .nav-btn:not(.small)')].map((b) => { const r = b.getBoundingClientRect(), s = b.querySelector('svg').getBoundingClientRect(); return [r.width, r.height, s.width]; });
    const box = document.getElementById('nav-page-box'), r = box.getBoundingClientRect(), v = box.value;
    box.value = '1300';
    const fits = box.scrollWidth <= box.clientWidth;
    box.value = v;
    return { btns, box: [r.width, r.height, getComputedStyle(box).fontSize], fits, count: getComputedStyle(document.getElementById('nav-page-count')).fontSize };
  });
  assert(size.btns.length === 6 && size.btns.every(([w, h, s]) => w === 52 && h === 42 && s === 22) && size.box.join() === '52,38,17px' && size.fits && size.count === '13px', 'the rail\'s sizes: ' + JSON.stringify(size));
  await t.eval(() => window.__ls.goToPage(5)); // (both steps on: a disabled one lets a press through to the rail)
  await t.idle(200);
  for (const [W, H] of [[900, 600], [900, 420], [900, 300]]) {
    await t.win.setViewportSize({ width: W, height: H });
    await t.idle(200);
    const reach = await t.eval(() => {
      const rail = document.getElementById('page-rail'), out = [];
      for (const e of document.querySelectorAll('#page-nav .nav-btn, #nav-page-box')) { e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); out.push(!!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('#page-rail') && e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))); }
      const scrolls = rail.scrollHeight > rail.clientHeight + 1, wide = rail.scrollWidth > rail.clientWidth + 1;
      rail.scrollTop = 0;
      return { out, scrolls, wide };
    });
    assert(reach.out.every(Boolean) && !reach.wide && reach.scrolls === (H < 500), `${W} x ${H}: every control of the rail can be reached: ` + JSON.stringify(reach));
  }
  await t.win.setViewportSize({ width: 1440, height: 900 });
  await t.idle(300);
  // zoomed in: still nothing of a page under the rail, and a wheel over the rail scrolls the document
  for (const z of [2, 2.5]) {
    await t.eval((z) => window.__ls.setZoom(z), z);
    await t.idle(300);
    const r = await t.eval(() => {
      const rail = document.getElementById('page-rail').getBoundingClientRect(), pts = [];
      for (let y = rail.top + 5; y < rail.bottom; y += 37) for (const x of [rail.left + 1, rail.left + 23, rail.right - 2]) pts.push(document.elementFromPoint(x, y)?.closest('#page-rail') ? 1 : 0);
      return { all: pts.every(Boolean), x: rail.left + 23, y: rail.top + 80 };
    });
    assert(r.all, `${z * 100}%: every point of the rail is the rail's, none a page's`);
    const top0 = await t.eval(() => document.getElementById('viewport').scrollTop);
    await t.win.mouse.move(r.x, r.y);
    await t.win.mouse.wheel(0, 300);
    await t.idle(150);
    const top1 = await t.eval(() => document.getElementById('viewport').scrollTop);
    assert(Math.abs(top1 - top0 - 300) <= 1, `${z * 100}%: a wheel over the rail scrolls the document 300 px: ` + [top0, top1]);
  }
  // a lasso started 4 px left of the rail (and of the view's scrollbar) draws on the page
  await t.tool('lasso');
  const rl = await t.eval(() => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(); return { x: r.left + v.clientLeft + v.clientWidth - 4, y: r.top + 300 }; });
  await t.win.mouse.move(rl.x, rl.y);
  await t.win.mouse.down();
  await t.win.mouse.move(rl.x - 40, rl.y + 40, { steps: 3 });
  await t.win.mouse.move(rl.x - 70, rl.y, { steps: 3 });
  await t.win.mouse.up();
  await t.idle();
  assert(await t.eval(() => !!window.__ls.sel), 'a lasso 4 px left of the view\'s right edge draws on the page');
  await t.eval(() => window.__ls.run('deselect'));
  await t.tool('move');
  await t.eval(() => window.__ls.run('zoomFit'));
  await t.idle(200);

  // Enter jumps at once
  await typeIn(t, '1100');
  await t.win.waitForFunction(() => window.__ls.views.get(window.__ls.doc.pages[1099])?.paintedAt > 0, null, { timeout: 10000, polling: 10 });
  s = await state(t);
  assert(s.cur === 1100 && s.nb === '1100' && s.focus === 'viewport', 'Enter: page 1100, focus on the page: ' + JSON.stringify(s));
  const top = await t.eval(() => window.__ls.toClient(1099, 0, 0).y - document.getElementById('viewport').getBoundingClientRect().top);
  assert(Math.abs(top - 24) < 2, 'the page top where every jump puts it: ' + top);
  await typeIn(t, '7');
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
  // the tooltip and the accessible name say the whole of it
  const name = await t.eval(() => { const e = document.getElementById('nav-page-box'); return [e.title, e.getAttribute('aria-label')]; });
  assert(name[0] === 'Page 7 of 1300' && name[1] === name[0], 'its name: ' + name);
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
  assert(await t.eval(() => getComputedStyle(document.getElementById('page-rail')).visibility === 'hidden'), 'hidden while the grid is open');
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
  assert(!s.shown && (await t.eval(() => getComputedStyle(document.getElementById('page-rail')).display)) === 'none', 'no document: the rail is gone: ' + JSON.stringify(s));
  // a file opened into the empty window is laid out with the rail already there: fitted, centred
  await t.eval((f) => window.__ls.openPath(f), new URL('../fixtures/clean_mixed.pdf', import.meta.url).pathname);
  await t.win.waitForFunction(() => window.__ls.doc?.pages.length === 2, null, { timeout: 20000 });
  await t.idle(400);
  const fit = await t.eval(() => { const a = window.__ls, b = a.pageRectModel(0), v = document.getElementById('viewport'), r = v.getBoundingClientRect(); return { l: b.left - r.left, r: r.left + v.clientWidth - b.right }; });
  assert(Math.abs(fit.l - fit.r) <= 1 && fit.l >= 0, 'opened after the rail came: the page centred in the view: ' + JSON.stringify(fit));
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
    assert(ids.split(',').includes('nav-page-box'), 'the navigator box is one of the PageFields: ' + ids);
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
