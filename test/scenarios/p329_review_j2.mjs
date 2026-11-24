// Review round 2 of W5-J (fc604d3), one check per finding:
//  M1 a click anywhere on an Organize thumbnail's body selects it and nothing else, at 900x600,
//     1440x900 and a narrow window, at every size (no hover control over the picture);
//  M2 a drag released over something lying on the list (the Find bar) moves nothing;
//  M3 locked jumps (page box, rail, sidebar, Find next/previous, keys) from far left and far
//     right place the page by one rule and nothing re-corrects them; a Find hit stays in view;
//  M4 a freshly opened mixed-width document shows its cover whole, the sidebar left, right,
//     hidden, narrowest and widest;
//  M5 a wheel over the rail updates the current page as the same wheel over the page does;
//  M6 a page drag held over the sidebar's head doesn't scroll the list;
//  minors: the sidebar follows after a rail wheel; a locked Shift-wheel moves nothing; the View
//  menu's sidebar check is the shared setting; docked right, the rail's last pixels are the
//  rail's; older: closing Organize without a choice leaves the view exactly where it was.
import { writeFileSync, rmSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
import { install, open as openGrid } from './lib_organize.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const bad = [];
const check = (c, m) => { if (c) return; if (process.env.P329_SOFT) (bad.push(m), console.log('CHECK FAILED: ' + m.slice(0, 300))); else throw new Error(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sized(name, sizes, words = []) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  sizes.forEach(([w, h], i) => {
    const pg = pdf.addPage([w, h]);
    pg.drawText(`Page ${i + 1}`, { x: 8, y: h - 20, size: 10, font });
    for (const wd of words) if (wd.page === i) pg.drawText(wd.text, { x: wd.x, y: wd.y, size: 10, font });
  });
  const f = TMP + name;
  writeFileSync(f, await pdf.save());
  return f;
}
const across = (t, i) => t.eval((i) => {
  const a = window.__ls, b = a.pageRectModel(i), v = document.getElementById('viewport'), r = v.getBoundingClientRect(), L = r.left + v.clientLeft, R = L + v.clientWidth;
  return { shown: Math.max(0, Math.min(b.right, R) - Math.max(b.left, L)), w: b.width, vw: v.clientWidth, sl: v.scrollLeft, gapL: b.left - L, gapR: R - b.right };
}, i);
const cur = (t) => t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current) + 1);

export default async ({ launch }) => {
  // ---------- M1: thumbnail bodies, every size ----------
  {
    const file = await makeBig(TMP + 'vec60.pdf', 60, { scanEvery: 0 });
    const t = await launch(file);
    await t.idle();
    await install(t);
    await openGrid(t);
    for (const [W, H] of process.env.P329_NO_M1 ? [] : [[900, 600], [1440, 900], [640, 760]]) { // (P329_NO_M1: confirming the other checks on an older build)
      await t.win.setViewportSize({ width: W, height: H });
      await t.idle(200);
      for (let n = 4; n <= 12; n++) {
        await t.eval((n) => { window.__o.setAcross(n); const s = window.__o.scroller(); s.scrollTop = 0; window.__o.sync(); }, n);
        await t.idle(80);
        let fails = 0, first = '';
        for (const i of [0, 1, n + 1]) {
          const box = await t.eval((i) => { const e = [...document.querySelectorAll('.org-cell')].find((c) => c.querySelector('span').textContent === String(i + 1)); const r = e.querySelector('.org-box').getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; }, i);
          const pts = [[0.5, 0.5]];
          for (let a = 0; a < 5; a++) for (let b = 0; b < 5; b++) pts.push([0.1 + a * 0.2, 0.1 + b * 0.2]);
          for (const [fx, fy] of pts) {
            const x = box.l + box.w * fx, y = box.t + box.h * fy;
            await t.win.mouse.move(20, 70); // (from the strip above, as a person comes in)
            await t.win.mouse.move(x, y, { steps: 3 });
            if (await t.eval(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.org-check'), [x, y])) continue; // (the page's check, p426)
            await t.win.mouse.click(x, y);
            const st = await t.eval(() => ({ n: window.__ls.doc.pages.length, rot: window.__ls.doc.pages.some((p) => p.userRotation), sel: window.__o.sel().join(), menu: !!document.querySelector('.org-menu') }));
            if (st.n !== 60 || st.rot || st.sel !== String(i) || st.menu) {
              fails++;
              first ||= JSON.stringify({ W, H, n, i, fx, fy, st });
              await t.eval(() => { const a = window.__ls; while (a.history.canUndo?.() && (a.doc.pages.length !== 60 || a.doc.pages.some((p) => p.userRotation))) a.history.undo(); });
              if (st.menu) await t.win.keyboard.press('Escape');
            }
          }
        }
        check(!fails, `M1: ${W}x${H}, ${n} across: ${fails} clicks on a thumbnail body did more than select: ` + first);
        if (fails) await t.eval(async () => { const a = window.__ls; for (let k = 0; k < 6 && (a.doc.pages.length !== 60 || a.doc.pages.some((p) => p.userRotation)); k++) await a.commands.undo(); });
      }
    }
    await t.win.setViewportSize({ width: 1440, height: 900 });
    await t.idle(200);
    // the controls still work where they show (1440, 6 across): on their own strip, under the picture
    await t.eval(() => { window.__o.setAcross(6); const s = window.__o.scroller(); s.scrollTop = 0; window.__o.sync(); window.__o.setSel([]); });
    await t.idle(100);
    const c = await t.eval(() => window.__o.cellPoint(2));
    await t.win.mouse.move(c.x, c.y, { steps: 2 });
    await t.idle(50);
    const strip = await t.eval(() => { const h = window.__o.hoverEl(), b = [...document.querySelectorAll('.org-cell')].find((e) => e.querySelector('span').textContent === '3').querySelector('.org-box').getBoundingClientRect(), r = h.getBoundingClientRect(); return { shown: !h.hidden, below: r.top >= b.bottom - 0.5, r: [r.left, r.top, r.right, r.bottom] }; });
    check(strip.shown && strip.below, 'M1: at 6 across the controls show, below the picture: ' + JSON.stringify(strip));
    const rr = await t.eval(() => { const r = document.querySelector('.org-hover button[data-act="right"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await t.win.mouse.move(rr.x, rr.y, { steps: 3 });
    await t.win.mouse.click(rr.x, rr.y);
    await t.idle(200);
    check((await t.eval(() => window.__ls.doc.pages[2].userRotation)) === 90, 'M1: Rotate right on the strip still rotates page 3');
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(200);

    // ---------- M2: a release over the Find bar lying on the grid ----------
    await t.eval(() => { window.__o.setAcross(12); const s = window.__o.scroller(); s.scrollTop = 0; window.__o.sync(); window.__o.setSel([]); });
    await t.eval(() => window.__ls.run('search.find'));
    await t.idle(300);
    const fb = await t.eval(() => { const r = document.getElementById('find-bar').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.bottom - 3, onGrid: !!document.elementFromPoint(r.left + r.width / 2, r.bottom + 30)?.closest('#organize') }; });
    const ids0 = await t.eval(() => window.__ls.doc.pages.map((p) => p.id).join());
    const p1 = await t.eval(() => window.__o.cellPoint(0));
    await t.win.mouse.move(p1.x, p1.y);
    await t.win.mouse.down();
    await t.win.mouse.move(p1.x + 12, p1.y + 8, { steps: 3 });
    await t.win.mouse.move(fb.x, fb.y, { steps: 6 });
    const mk = await t.eval(() => document.querySelector('.org-marker').hidden);
    await t.win.mouse.up();
    await t.idle(300);
    check(fb.onGrid && mk && (await t.eval(() => window.__ls.doc.pages.map((p) => p.id).join())) === ids0, 'M2: a release on the Find bar over the grid: no marker, nothing moved');
    await t.eval(() => window.__ls.run('search.close'));
    await t.eval(() => window.__o.setAcross(6)); // (remembered: the default back for later scenarios)
    // ---------- older: closing Organize without a choice leaves the view where it was ----------
    await t.eval(() => window.__o.close());
    await t.idle(200);
    await t.eval(() => { window.__ls.setZoom(2.5); window.__ls.goToPage(10); });
    await t.idle(300);
    await t.eval(() => document.getElementById('viewport').scrollBy(0, 450));
    await t.idle(300);
    const v0 = await t.eval(() => [document.getElementById('viewport').scrollTop, document.getElementById('viewport').scrollLeft]);
    await openGrid(t);
    await t.eval(() => window.__o.close());
    await t.idle(300);
    const v1 = await t.eval(() => [document.getElementById('viewport').scrollTop, document.getElementById('viewport').scrollLeft]);
    check(v0.join() === v1.join(), 'older: Organize opened and closed without a choice: the view where it was: ' + JSON.stringify([v0, v1]));
    const e = t.errors();
    await t.close();
    assert(!e.length, 'console errors: ' + e.join('\n'));
  }

  // ---------- M3: locked jumps, one rule, nothing re-corrects; Find's hit in view ----------
  {
    const f3 = await sized('p329-mixed.pdf', [[1000, 792], [110, 792], [1000, 60], [430, 792], [1000, 792], [110, 792], [1000, 792]], [{ page: 2, text: 'needleReview', x: 875, y: 22 }, { page: 6, text: 'needleReview', x: 40, y: 400 }]);
    // the reviewer's three pages (page 3 is the last: it can't reach the top, so the page a third
    // of the way down after the jump is page 2): the rail box to 3, then Find's hit near its right edge
    {
      const f3a = await sized('p329-three.pdf', [[1000, 792], [110, 792], [1000, 60]], [{ page: 2, text: 'needleReview', x: 875, y: 22 }]);
      const t3 = await launch(f3a);
      await t3.idle();
      await t3.eval(() => { window.__ls.setZoom(2); window.__ls.goToPage(1); });
      await t3.idle(300);
      await t3.eval(() => (document.getElementById('viewport').scrollLeft = 0));
      await t3.idle(200);
      await t3.eval(() => { const e = document.getElementById('nav-page-box'); e.focus(); e.select(); });
      await t3.win.keyboard.type('3');
      await t3.win.keyboard.press('Enter');
      await t3.idle(400);
      const a3 = await across(t3, 2);
      check(a3.sl === 0 && a3.shown >= Math.min(a3.w, a3.vw / 3) - 1, 'M3: rail box to the last page 3 from far left: no sideways move: ' + JSON.stringify(a3));
      await t3.eval(() => { window.__ls.goToPage(1); document.getElementById('viewport').scrollLeft = 0; });
      await t3.idle(300);
      await t3.eval(() => window.__ls.run('search.find'));
      await t3.idle(200);
      await t3.win.keyboard.type('needleReview');
      await t3.idle(1500);
      const h = await t3.eval(() => { const a = window.__ls, c = a.toClient(2, 905, 0), v = document.getElementById('viewport'), r = v.getBoundingClientRect(); return { cur: a.doc.pages.indexOf(a.current) + 1, inX: c.x >= r.left + v.clientLeft && c.x <= r.left + v.clientLeft + v.clientWidth, x: c.x, R: r.left + v.clientLeft + v.clientWidth }; });
      check(h.cur === 3 && h.inX, 'M3: Find goes to page 3 and its hit near the right edge stays in view: ' + JSON.stringify(h));
      await t3.close();
    }
    const t = await launch(f3);
    await t.idle();
    await t.eval(() => { window.__ls.setZoom(2); window.__ls.goToPage(1); });
    await t.idle(300);
    // every way of jumping, from far left and far right: the page shows at least a third (all if
    // narrower), and the view only moves when it had to, by the least amount
    const ways = {
      rail: (n) => t.eval(() => { const e = document.getElementById('nav-page-box'); e.focus(); e.select(); }).then(async () => { await t.win.keyboard.type(String(n)); await t.win.keyboard.press('Enter'); }),
      sidebar: (n) => t.eval((n) => window.__ls.thumbEl(n - 1).dispatchEvent(new MouseEvent('click', { bubbles: true })), n),
      keys: async (n) => { await t.eval(() => document.getElementById('viewport').focus()); await t.win.keyboard.press('PageDown'); },
    };
    for (const [how, go] of Object.entries(ways)) {
      for (const start of ['left', 'right']) {
        for (const n of [2, 3, 4, 6, 7]) {
          await t.eval((p) => window.__ls.goToPage(p), how === 'keys' ? n - 1 : 1); // (PageDown: from the page before)
          await t.idle(150);
          await t.eval((start) => { const v = document.getElementById('viewport'); v.scrollLeft = start === 'left' ? 0 : v.scrollWidth; }, start);
          await t.idle(150);
          // where it would show with the sideways position as it is (its box at this scrollLeft)
          const pre = await across(t, n - 1);
          await go(n);
          await t.idle(300);
          const post = await across(t, n - 1), need = Math.min(post.w, post.vw / 3);
          check((await cur(t)) === n || n >= 6, `M3 ${how} from ${start} to ${n}: current ${await cur(t)}`);
          check(post.shown >= need - 1.5, `M3 ${how} from ${start} to ${n}: shows ${Math.round(post.shown)} of the ${Math.round(need)} needed: ` + JSON.stringify({ pre, post }));
          // (from a page of another width the view had not been moved off by hand, its place being 0
          // already: one that fits is centred, a wider one shows its left edge; p336)
          if (post.sl !== pre.sl && (post.w <= post.vw ? Math.abs(post.gapL - post.gapR) <= 1.5 : post.gapL >= -0.5 && post.gapL <= 32.5)) continue;
          if (pre.shown >= need - 0.5) check(post.sl === pre.sl, `M3 ${how} from ${start} to ${n}: it showed enough, yet the view moved: ` + JSON.stringify({ pre, post }));
          else check(Math.abs(post.shown - need) <= 2, `M3 ${how} from ${start} to ${n}: moved more than needed: ` + JSON.stringify({ pre, post }));
        }
      }
    }
    // Find: its hit near page 3's right edge is in view; next/previous to the other hit too
    await t.eval(() => { window.__ls.goToPage(1); document.getElementById('viewport').scrollLeft = 0; });
    await t.idle(200);
    await t.eval(() => window.__ls.run('search.find'));
    await t.idle(200);
    await t.win.keyboard.type('needleReview');
    await t.idle(1200);
    const hitIn = async (page, x) => t.eval(([page, x]) => { const a = window.__ls, c = a.toClient(page, x, 0), v = document.getElementById('viewport'), r = v.getBoundingClientRect(); return { inX: c.x >= r.left + v.clientLeft && c.x <= r.left + v.clientLeft + v.clientWidth, cur: a.doc.pages.indexOf(a.current) + 1 }; }, [page, x]);
    // (typing lands on the first match, page 3; Next goes to page 7, Next wraps to 3, Previous back to 7)
    for (const [cmd, page, x] of [[null, 2, 875 + 30], ['search.next', 6, 40 + 30], ['search.next', 2, 875 + 30], ['search.prev', 6, 40 + 30]]) {
      if (cmd) await t.eval((c) => window.__ls.run(c), cmd);
      await t.idle(500);
      const h = await hitIn(page, x);
      check(h.cur === page + 1, `M3 Find ${cmd || 'typed'}: its match's page ${page + 1} is current: ` + JSON.stringify(h));
      check(h.inX, `M3 Find ${cmd || 'typed'} to page ${page + 1}: the hit is in view across: ` + JSON.stringify(h));
    }
    await t.eval(() => window.__ls.run('search.close'));
    // minor: a locked Shift-wheel (diagonal) moves nothing
    await t.eval(() => window.__ls.goToPage(1));
    await t.idle(200);
    const sh = await t.eval(() => { const v = document.getElementById('viewport'), t0 = v.scrollTop, l0 = v.scrollLeft; v.dispatchEvent(new WheelEvent('wheel', { deltaX: 25, deltaY: 160, shiftKey: true, bubbles: true, cancelable: true })); return [v.scrollTop - t0, v.scrollLeft - l0]; });
    check(sh[0] === 0 && sh[1] === 0, 'minor: a locked Shift-wheel moves nothing: ' + sh);
    const e = t.errors();
    await t.close();
    assert(!e.length, 'console errors: ' + e.join('\n'));
  }

  // ---------- M4: a freshly opened mixed-width document shows its cover whole ----------
  if (!process.env.P329_NO_M4) {
    const f4 = await sized('p329-cover.pdf', [[240, 792], [1720, 792]]);
    const userData = TMP + 'profile-p329';
    rmSync(userData, { recursive: true, force: true });
    const t = await launch('test/fixtures/clean_mixed.pdf', { userData });
    await t.idle();
    for (const [label, setup] of [['left', 'sidebar.left'], ['right', 'sidebar.right'], ['hidden', 'sidebar.hide'], ['narrowest', 100], ['widest', 520]]) {
      await t.eval((s) => { const a = window.__ls; if (!window.__lsSidebar.shown()) a.run('sidebar.toggle'); a.run('sidebar.left'); a.setSideWidth(132); if (typeof s === 'number') a.setSideWidth(s); else a.run(s); }, setup);
      await t.idle(200);
      await t.eval((f) => window.__ls.openPath(f), f4);
      await t.win.waitForFunction(() => window.__ls.doc?.pages.length === 2 && window.__ls.views.get(window.__ls.doc.pages[0])?.paintedAt > 0, null, { timeout: 20000 });
      await t.idle(300);
      const c4 = await across(t, 0);
      check(Math.abs(c4.shown - c4.w) <= 1 && Math.abs(c4.gapL - c4.gapR) <= 1.5, `M4 sidebar ${label}: the cover shows whole, centred: ` + JSON.stringify(c4));
      await t.eval(() => window.__ls.features.runCommand('closeTab'));
      await t.idle(300);
    }
    await t.eval(() => { const a = window.__ls; if (!window.__lsSidebar.shown()) a.run('sidebar.toggle'); a.run('sidebar.left'); a.setSideWidth(132, true); });
    await t.close();
  }

  // ---------- M5, M6 and the sidebar minors ----------
  {
    const file = await makeBig(TMP + 'vec40.pdf', 40, { scanEvery: 0 });
    const t = await launch(file);
    await t.idle();
    // M5: 60%, page 4, wheel up ~350 px over the rail, then the same over the page
    const res = [];
    for (const where of ['page', 'rail']) {
      await t.eval(() => { window.__ls.setZoom(0.6); window.__ls.goToPage(4); });
      await t.idle(300);
      const pt = await t.eval((where) => { const e = document.getElementById(where === 'rail' ? 'page-rail' : 'viewport').getBoundingClientRect(); return { x: where === 'rail' ? e.left + e.width / 2 : e.right - 80, y: e.top + 150 }; }, where);
      await t.win.mouse.move(pt.x, pt.y);
      for (let k = 0; k < 7; k++) await t.win.mouse.wheel(0, -50);
      await t.idle(300);
      res.push(await cur(t));
    }
    check(res[0] === res[1] && res[0] !== 4, 'M5: a wheel over the rail updates the current page as over the page: ' + res);
    // minor: the sidebar scrolled by the user, 2.4 s, then a wheel over the rail: it follows again
    await t.eval(() => window.__ls.goToPage(1));
    await t.idle(200);
    const thC = await t.eval(() => { const r = document.getElementById('thumbs').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await t.win.mouse.move(thC.x, thC.y);
    await t.win.mouse.wheel(0, 2000);
    await t.idle(200);
    const rail = await t.eval(() => { const e = document.getElementById('page-rail').getBoundingClientRect(); return { x: e.left + e.width / 2, y: e.top + 150 }; });
    await t.win.mouse.move(rail.x, rail.y);
    await sleep(2400);
    for (let k = 0; k < 12; k++) (await t.win.mouse.wheel(0, 100), await t.idle(40));
    await t.idle(500);
    const f = await t.eval(() => { const a = window.__ls, th = document.getElementById('thumbs'), L = a.thumbLayout(), k = L.rowOf[a.doc.pages.indexOf(a.current)]; return { cur: a.doc.pages.indexOf(a.current) + 1, inView: L.tops[k] >= th.scrollTop - 1 && L.tops[k] + L.hs[k] <= th.scrollTop + th.clientHeight + 1 }; });
    check(f.cur > 1 && f.inView, 'minor: after a wheel over the rail the sidebar follows: ' + JSON.stringify(f));
    // M6: the list scrolled down, a thumbnail dragged and held over the sidebar's head: no scrolling
    await t.eval(() => { document.getElementById('thumbs').scrollTop = 1500; });
    await t.idle(200);
    const th = await t.eval(() => { const r = [...document.querySelectorAll('#thumbs .thumb')].map((e) => e.querySelector('canvas').getBoundingClientRect()).find((r) => r.top > 150 && r.bottom < 700); const h = document.getElementById('side-head').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, hy: h.top + h.height / 2 }; });
    await t.win.mouse.move(th.x, th.y);
    await t.win.mouse.down();
    await t.win.mouse.move(th.x, th.y - 20, { steps: 3 });
    await t.win.mouse.move(th.x, th.hy, { steps: 5 });
    const s0 = await t.eval(() => document.getElementById('thumbs').scrollTop);
    await sleep(600);
    const s1 = await t.eval(() => ({ st: document.getElementById('thumbs').scrollTop, mk: document.querySelector('#thumbs .pd-marker').hidden }));
    await t.win.keyboard.press('Escape');
    await t.win.mouse.up();
    check(s1.st === s0 && s1.mk, 'M6: held over the sidebar head: no marker, no scrolling: ' + JSON.stringify([s0, s1]));
    // minor: docked right, the rail's last 2 px take the wheel (not the sidebar's grip)
    await t.eval(() => window.__ls.run('sidebar.right'));
    await t.idle(300);
    const edge = await t.eval(() => { const r = document.getElementById('page-rail').getBoundingClientRect(); return { x: r.right - 2, y: r.top + 200, hit: document.elementFromPoint(r.right - 2, r.top + 200)?.closest('#page-rail') ? 1 : 0 }; });
    const tt0 = await t.eval(() => document.getElementById('viewport').scrollTop);
    await t.win.mouse.move(edge.x, edge.y);
    await t.win.mouse.wheel(0, 200);
    await t.idle(200);
    const tt1 = await t.eval(() => document.getElementById('viewport').scrollTop);
    check(edge.hit && tt1 - tt0 >= 199, 'minor: docked right, 2 px inside the rail\'s right edge: the rail, and the wheel scrolls: ' + JSON.stringify([edge, tt0, tt1]));
    await t.eval(() => window.__ls.run('sidebar.left'));
    // minor: two windows, the sidebar hidden, Find's results in one: the menu stays unchecked
    await t.eval(() => window.__ls.run('sidebar.toggle'));
    await t.idle(200);
    const next = t.app.waitForEvent('window');
    await t.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((m) => m.label === 'File').submenu.items.find((i) => i.label === 'New Window').click());
    const w2 = await next;
    await w2.waitForFunction(() => !!window.__ls?.features, null, { timeout: 15000 });
    await t.eval(() => window.__ls.run('search.results'));
    await sleep(500);
    const chk = await t.app.evaluate(({ Menu }) => { const v = Menu.getApplicationMenu().items.find((m) => m.label === 'View').submenu.items.find((i) => i.label === 'Page Sidebar'); return v.submenu.items.find((i) => i.label === 'Show Page Sidebar').checked; });
    const w2hidden = await w2.evaluate(() => document.getElementById('main').classList.contains('side-hidden'));
    check(chk === false && w2hidden, 'minor: Find showing the sidebar in one window leaves the shared check off: ' + JSON.stringify([chk, w2hidden]));
    await t.eval(() => { window.__ls.run('search.close'); window.__ls.run('sidebar.toggle'); });
    await (await t.app.browserWindow(w2)).evaluate((w) => w.destroy());
    await sleep(300);
    await t.close();
  }
  if (bad.length) throw new Error(bad.length + ' checks failed:\n' + bad.join('\n'));
};
