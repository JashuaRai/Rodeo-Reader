// The user's report on 04553b6: with the lock on, showing the sidebar left the page's left part cut
// off and out of reach. When the view's width or left edge changes (the sidebar shown, hidden,
// resized, moved; the right panel; Find's results; the window; coming back to a tab), the current
// page is placed across again: centred if it fits, else its left edge stays in view (the same page
// point at the view's left edge if the user had moved sideways), the right part cut off; the same
// page, the same height, and no snap at the next wheel. Lock on and off, 1440 x 900 and 2000 px
// wide, mid-document, two windows. The lock never traps: the horizontal scrollbar is always drawn
// and draggable, Fit Width is one click on the rail.
import { rmSync } from 'node:fs';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const bad = [];
const check = (c, m) => { if (c) return; if (process.env.P333_SOFT) (bad.push(m), console.log('CHECK FAILED: ' + m.slice(0, 330))); else throw new Error(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (w) => w.evaluate(() => {
  const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(), i = a.doc.pages.indexOf(a.current), b = a.pageRectModel(i), L = r.left + v.clientLeft;
  return { cur: i + 1, gap: b.left - L, gapR: L + v.clientWidth - b.right, w: b.width, vw: v.clientWidth, top: b.top - r.top, sl: v.scrollLeft, max: v.scrollWidth - v.clientWidth, vl: r.left };
});
const r1 = (s) => JSON.stringify(Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Math.round(v * 10) / 10])));
function judge(name, s0, s1) {
  const fits = s1.w <= s1.vw, why = `${name}: ${r1(s0)} -> ${r1(s1)}`;
  check(s1.cur === s0.cur, 'the same page is current: ' + why);
  check(Math.abs(s1.top - s0.top) <= 1.5, 'the vertical place is kept: ' + why);
  if (fits) check(Math.abs(s1.gap - s1.gapR) <= 2, 'a page that fits is centred: ' + why);
  else if (s0.gap >= -0.5) check(s1.gap >= -0.5 && s1.gap <= Math.max(32, s0.gap) + 1 && s1.gapR < 1, 'the page\'s left edge is in view, the right part cut off: ' + why);
  else check(Math.abs(s1.gap - s0.gap) <= 1.5 || Math.abs(s1.sl - s1.max) <= 1, 'moved sideways before: the same page point at the view\'s left edge: ' + why);
}
export default async ({ launch }) => {
  const file = await makeBig(TMP + 'vec100.pdf', 100, { scanEvery: 0 });
  for (const [W, H] of [[1440, 900], [2000, 1100]]) {
    const userData = TMP + 'profile-p333';
    rmSync(userData, { recursive: true, force: true });
    const t = await launch(file, { userData });
    await t.win.setViewportSize({ width: W, height: H });
    await t.idle(300);
    const ev = (fn, arg) => t.eval(fn, arg), run = (c) => ev((c) => window.__ls.run(c), c);
    const wheelStays = async (name) => {
      const p = await ev(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      await t.win.mouse.move(p.x, p.y);
      const a = await read(t.win);
      await t.win.mouse.wheel(0, 60);
      await t.idle(220);
      const b = await read(t.win);
      await t.win.mouse.wheel(0, -60);
      await t.idle(220);
      const c = await read(t.win);
      check(Math.abs(b.sl - a.sl) <= 0.5 && Math.abs(c.sl - a.sl) <= 0.5, `the next wheel does not snap sideways, ${name}: ` + [a.sl, b.sl, c.sl]);
    };
    for (const lock of [true, false]) {
      for (const at of ['page 1', 'page 50 + 150 px']) {
        // a zoom at which the page fits with 40 px to spare while the sidebar is hidden
        await ev(([lock, at]) => {
          const a = window.__ls;
          window.__lsNav.setLock(lock, false);
          if (window.__lsSidebar.shown()) a.run('sidebar.toggle');
        }, [lock, at]);
        await t.idle(200);
        await ev((at) => {
          const a = window.__ls, v = document.getElementById('viewport');
          a.run('sidebar.left');
          a.setZoom((v.clientWidth - 40) / 612);
          a.goToPage(at === 'page 1' ? 1 : 50);
        }, at);
        await t.idle(300);
        if (at !== 'page 1') (await ev(() => document.getElementById('viewport').scrollBy(0, 150)), await t.idle(200));
        // (centred, as a reader leaves it)
        await ev(() => { const v = document.getElementById('viewport'); v.scrollLeft = (v.scrollWidth - v.clientWidth) / 2; });
        await t.idle(200);
        const steps = {
          'sidebar shown on the left': () => run('sidebar.toggle'),
          'sidebar at its widest': () => ev(() => window.__ls.setSideWidth(520)),
          'sidebar back to 132': () => ev(() => window.__ls.setSideWidth(132)),
          'sidebar moved to the right': () => run('sidebar.right'),
          'sidebar at its widest on the right': () => ev(() => window.__ls.setSideWidth(520)),
          'sidebar moved back to the left': () => run('sidebar.left'),
          'sidebar 132 again': () => ev(() => window.__ls.setSideWidth(132)),
          'Find\'s results list': () => run('search.results'),
          'the thumbnails again': () => ev(() => window.__ls.features.showSidebarTab('thumbs')),
          'right panel closed': () => ev(() => (document.getElementById('panel').hidden = true)),
          'right panel open': () => ev(() => (document.getElementById('panel').hidden = false)),
          'window 150 px narrower': () => t.win.setViewportSize({ width: W - 150, height: H }),
          'window 150 px wider': () => t.win.setViewportSize({ width: W, height: H }),
          'sidebar hidden': () => run('sidebar.toggle'),
        };
        let s0 = await read(t.win);
        check(s0.w <= s0.vw && s0.gap > 0, `(setup) the page just fits: ` + r1(s0));
        let cut = 0;
        for (const [name, go] of Object.entries(steps)) {
          await go();
          await t.idle(260);
          const s1 = await read(t.win), what = `${W} px, lock ${lock ? 'on' : 'off'}, ${at}: ${name}`;
          judge(what, s0, s1);
          if (s1.w > s1.vw) cut++;
          if (['sidebar shown on the left', 'sidebar moved to the right', 'right panel open', 'window 150 px narrower', 'sidebar hidden'].includes(name)) await wheelStays(what);
          s0 = await read(t.win);
        }
        check(cut > 5, '(setup) the page did not fit in most steps: ' + cut);
        await run('search.close');
        // the user moved sideways first (the left edge 90 px out of view): that page point stays at the view's left edge
        await run('sidebar.toggle');
        await t.idle(260);
        await ev(() => { const a = window.__ls, v = document.getElementById('viewport'); a.setZoom(a.zoom * 1.25); });
        await t.idle(260);
        await ev(() => { const a = window.__ls, v = document.getElementById('viewport'), b = a.pageRectModel(a.doc.pages.indexOf(a.current)); v.scrollLeft += b.left - v.getBoundingClientRect().left + 90; });
        await t.idle(200);
        s0 = await read(t.win);
        check(Math.abs(s0.gap + 90) <= 1.5, '(setup) moved sideways: ' + r1(s0));
        for (const [name, go] of [['sidebar widest', () => ev(() => window.__ls.setSideWidth(520))], ['sidebar 132', () => ev(() => window.__ls.setSideWidth(132))], ['sidebar right', () => run('sidebar.right')], ['sidebar left', () => run('sidebar.left')], ['window narrower', () => t.win.setViewportSize({ width: W - 150, height: H })], ['window wider', () => t.win.setViewportSize({ width: W, height: H })], ['sidebar hidden', () => run('sidebar.toggle')]]) {
          await go();
          await t.idle(260);
          const s1 = await read(t.win);
          judge(`${W} px, lock ${lock ? 'on' : 'off'}, ${at}, moved sideways: ${name}`, s0, s1);
          s0 = s1;
        }
        await wheelStays(`${W} px, lock ${lock ? 'on' : 'off'}, ${at}, moved sideways`);
      }
    }
    // never trapped: lock on, the page wider than the view: the scrollbar is drawn whatever the
    // system's setting, and its thumb moves the view; Fit Width, one click on the rail
    await ev(() => { window.__lsNav.setLock(true, false); const a = window.__ls; if (!window.__lsSidebar.shown()) a.run('sidebar.toggle'); });
    await t.idle(250);
    await ev(() => { const a = window.__ls, v = document.getElementById('viewport'); a.setZoom((v.clientWidth * 1.4) / 612); a.goToPage(50); v.scrollLeft = 0; });
    await t.idle(300);
    const bar = await ev(() => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(), st = getComputedStyle(v, '::-webkit-scrollbar'); return { h: v.offsetHeight - v.clientHeight, css: st.height, x: r.left + (v.clientWidth / v.scrollWidth) * v.clientWidth * 0.5, y: r.bottom - (v.offsetHeight - v.clientHeight) / 2, hit: document.elementFromPoint(r.left + 100, r.bottom - 4)?.id }; });
    await t.win.mouse.move(bar.x, bar.y);
    await t.win.mouse.down();
    await t.win.mouse.move(bar.x + 120, bar.y, { steps: 6 });
    await t.win.mouse.up();
    await t.idle(250);
    const moved = await read(t.win);
    check(bar.h >= 10 && parseFloat(bar.css) >= 10 && bar.hit === 'viewport' && moved.sl > 60, `${W} px: the horizontal scrollbar is drawn (not left to the system's setting) and draggable: ` + JSON.stringify({ bar, sl: moved.sl }));
    await t.win.click('#page-nav [data-cmd="zoomFitWidth"]');
    await t.idle(300);
    const fw = await read(t.win);
    check(Math.abs(fw.w - (fw.vw - 64)) <= 1.5 && Math.abs(fw.gap - fw.gapR) <= 2, `${W} px: Fit Width on the rail: the whole page's width in view: ` + r1(fw));

    // coming back to a tab after the sidebar was shown in another one
    await ev(() => { const a = window.__ls; if (window.__lsSidebar.shown()) a.run('sidebar.toggle'); });
    await t.idle(250);
    await ev(() => { const a = window.__ls, v = document.getElementById('viewport'); a.setZoom((v.clientWidth - 40) / 612); a.goToPage(50); v.scrollLeft = 12; });
    await t.idle(250);
    const tab0 = await read(t.win);
    await ev((f) => window.__ls.openPath(f), new URL('../fixtures/clean_mixed.pdf', import.meta.url).pathname);
    await t.win.waitForFunction(() => window.__ls.doc?.pages.length === 2, null, { timeout: 20000 });
    await run('sidebar.toggle');
    await t.idle(300);
    await ev(() => window.__ls.showTab(0));
    await t.idle(400);
    judge(`${W} px: back to a tab after the sidebar was shown in another`, tab0, await read(t.win));
    await run('sidebar.toggle');
    await t.idle(250);

    // two windows: the sidebar's setting applies to both, each re-places its own page
    const next = t.app.waitForEvent('window');
    await t.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((m) => m.label === 'File').submenu.items.find((i) => i.label === 'New Window').click());
    const w2 = await next;
    await w2.waitForFunction(() => !!window.__ls?.features, null, { timeout: 15000 });
    await w2.setViewportSize({ width: W, height: H });
    const other = await makeBig(TMP + 'vec60.pdf', 60, { scanEvery: 0 });
    await (await t.app.browserWindow(w2)).evaluate((w, f) => w.webContents.send('open-path', f), other);
    await w2.waitForFunction(() => window.__ls.doc?.pages.length === 60, null, { timeout: 20000 });
    await sleep(600);
    for (const [w, n] of [[t.win, 40], [w2, 20]]) await w.evaluate((n) => { const a = window.__ls, v = document.getElementById('viewport'); window.__lsNav.setLock(true, false); a.setZoom((v.clientWidth - 40) / 612); a.goToPage(n); v.scrollLeft = 12; }, n);
    await sleep(400);
    for (const name of ['shown', 'widest', 'right', 'hidden']) {
      const b1 = await read(t.win), b2 = await read(w2);
      if (name === 'widest') await ev(() => window.__ls.setSideWidth(520, true));
      else await run(name === 'right' ? 'sidebar.right' : 'sidebar.toggle');
      await sleep(600);
      const a1 = await read(t.win), a2 = await read(w2);
      judge(`${W} px, two windows, sidebar ${name}, the window that changed it`, b1, a1);
      judge(`${W} px, two windows, sidebar ${name}, the other window`, b2, a2);
      if (name === 'shown') check(a2.vw < b2.vw - 100, 'the other window\'s view got narrower too: ' + r1(a2));
    }
    await ev(() => { window.__ls.run('sidebar.left'); window.__ls.setSideWidth(132, true); });
    await (await t.app.browserWindow(w2)).evaluate((w) => w.destroy());
    await sleep(200);
    const e = t.errors();
    await t.close();
    assert(!e.length, 'console errors: ' + e.join('\n'));
  }
  if (bad.length) throw new Error(bad.length + ' checks failed:\n' + bad.join('\n'));
};
