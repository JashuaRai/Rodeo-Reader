// The anchor rule for layout changes (app.js captureAnchor / applyAnchor / relayout),
// measured in pixels from the DOM: before an action the anchor page A is the current page
// if any of it is in the viewport, else the first page with any part in it (a pointer
// zoom: the page under the pointer); its reference point is the pointer, else the
// viewport's top edge if A's top is above it, else A's top edge (and across: the pointer,
// else the viewport's centre if A spans it, else the middle of A's visible part). After
// the action that point of A is where it was, within 2 px (unless the scroll range stops
// it); a deleted A gives way to the next page left (else the one before), top at the same
// height. The current page is visible on both axes, every page in the viewport is painted,
// and page-current fires at most once per action, with the final answer. A matrix at the
// end runs the actions at zooms where pages are wider than the viewport, scrolled fully
// left, centred and fully right, each after a click on a partly visible page, each alone
// and (the undoable ones) followed at once by Undo.
import { PDFDocument, degrees } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

// test-side measurement, in the page (DOM boxes of the pages in view)
const MEASURE = () => {
  window.__orig = new Map(window.__ls.doc.pages.map((p, i) => [p, i + 1]));
  window.__pc = [];
  window.__off?.();
  window.__off = window.__ls.features.on('page-current', (p) => window.__pc.push(window.__orig.get(p) ?? -1));
  const vrect = () => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(); const left = r.left + v.clientLeft, top = r.top + v.clientTop; return { left, top, right: left + v.clientWidth, bottom: top + v.clientHeight, width: v.clientWidth, height: v.clientHeight }; };
  const meets = (b, vr) => b.bottom > vr.top && b.top < vr.bottom && b.right > vr.left && b.left < vr.right;
  const boxOf = (p) => { const el = window.__ls.views.get(p)?.el; return el?.isConnected ? el.getBoundingClientRect() : null; };
  const inView = () => { const vr = vrect(); return window.__ls.doc.pages.filter((p) => { const b = boxOf(p); return b && b.height > 0 && meets(b, vr); }); };
  window.__anchorBefore = (pointer) => {
    const a = window.__ls, vr = vrect(), shown = inView();
    let A = null;
    if (pointer) A = shown.find((p) => { const b = boxOf(p); return pointer.y >= b.top && pointer.y < b.bottom && pointer.x >= b.left && pointer.x < b.right; });
    A ??= shown.includes(a.current) ? a.current : shown[0];
    if (!A) return (window.__A = null), (window.__pc = []), null; // (nothing in view: only the general checks)
    const b = boxOf(A);
    const ay = pointer ? pointer.y : Math.max(vr.top, b.top);
    let ax = pointer ? pointer.x : vr.left + vr.width / 2;
    if (!pointer && (ax < b.left || ax >= b.right)) ax = (Math.max(b.left, vr.left) + Math.min(b.right, vr.right)) / 2;
    window.__A = { A, order: a.doc.pages.slice(), fy: (ay - b.top) / b.height, fx: (ax - b.left) / b.width, ay: ay - vr.top, ax: (ax - vr.left) / vr.width, cur: a.current, gap: b.left - vr.left, pw: b.width, vw: vr.width, ow: document.getElementById('viewport').offsetWidth, ol: vr.left };
    window.__pc = [];
    return window.__orig.get(A);
  };
  window.__unpainted = () => inView().filter((p) => { const v = window.__ls.views.get(p); return !(v.paintedAt && v.base.width > 1); }).map((p) => window.__orig.get(p) ?? -1);
  // a click target: the middle of the visible part of a page only partly in the viewport
  // (else of the first page in it)
  window.__partClick = () => {
    const vr = vrect(), shown = inView();
    const part = shown.find((p) => { const b = boxOf(p); return b.top < vr.top || b.bottom > vr.bottom || b.left < vr.left || b.right > vr.right; }) || shown[0];
    if (!part) return null;
    const b = boxOf(part);
    return { x: (Math.max(b.left, vr.left) + Math.min(b.right, vr.right)) / 2, y: (Math.max(b.top, vr.top) + Math.min(b.bottom, vr.bottom)) / 2, page: window.__orig.get(part) };
  };
  window.__anchorAfter = () => {
    const a = window.__ls, s = window.__A, vr = vrect(), v = document.getElementById('viewport');
    if (!s) { const shown = inView().map((p) => window.__orig.get(p) ?? -1); return { empty: true, unpainted: window.__unpainted(), shown, dy: 0, dx: 0, cur: (window.__orig.get(a.current) ?? -1), curShown: !shown.length || shown.includes((window.__orig.get(a.current) ?? -1)), events: window.__pc.slice() }; }
    let A = s.A, fy = s.fy;
    if (!a.doc.pages.includes(A)) {
      const i = s.order.indexOf(A);
      A = s.order.slice(i + 1).find((p) => a.doc.pages.includes(p)) || s.order.slice(0, i).reverse().find((p) => a.doc.pages.includes(p));
      fy = 0;
    }
    const b = boxOf(A);
    const dy = b ? b.top + fy * b.height - (vr.top + s.ay) : null, over = b && Math.abs(b.width - s.pw) <= 0.5 && A === s.A && (v.offsetWidth !== s.ow || Math.abs(vr.left - s.ol) >= 0.5);
    // (the view's own box changed, the sidebar or the window, and only that: the page is placed
    // across again, W5-J p333: centred if it fits, else its left edge where it was from the view's
    // left edge, at most 32 px if it fit before; a left edge out of view: the same page point there)
    const gap = !over ? null : b.width <= vr.width ? (vr.width - b.width) / 2 : s.gap < 0 || s.pw > s.vw ? Math.min(s.gap, (vr.width * 2) / 3) : Math.min(s.gap, 32);
    const dx = !b ? null : over ? b.left - vr.left - gap : b.left + s.fx * b.width - (vr.left + s.ax * vr.width);
    const maxT = v.scrollHeight - v.clientHeight, maxL = v.scrollWidth - v.clientWidth;
    const stopY = (dy < 0 && v.scrollTop <= 0.5) || (dy > 0 && v.scrollTop >= maxT - 0.5), stopX = (dx < 0 && v.scrollLeft <= 0.5) || (dx > 0 && v.scrollLeft >= maxL - 0.5);
    const shown = inView().map((p) => window.__orig.get(p) ?? -1);
    return { unpainted: window.__unpainted(), anchor: window.__orig.get(A), dy: dy == null ? null : Math.round(dy * 10) / 10, dx: dx == null ? null : Math.round(dx * 10) / 10, stopY, stopX, shown, cur: (window.__orig.get(a.current) ?? -1), curShown: shown.includes((window.__orig.get(a.current) ?? -1)), events: window.__pc.slice() };
  };
};

export default async ({ launch }) => {
  const bad = [];
  const check = (c, m) => c || bad.push(m);
  // one action, measured: `act` runs in the test, then the page settles
  // `anchor: false`: a jump, or an action and its Undo together (only the general checks)
  const measured = async (t, what, act, { pointer = null, want = null, wait = 500, anchor: pin = true } = {}) => {
    const anchor = await t.eval((p) => window.__anchorBefore(p), pointer);
    await act();
    await t.idle(wait);
    await t.win.waitForFunction(() => !window.__unpainted().length, null, { timeout: 8000, polling: 100 }).catch(() => {});
    const r = await t.eval(() => window.__anchorAfter());
    const okY = !pin || (r.dy != null && (Math.abs(r.dy) <= 2 || r.stopY)), okX = !pin || (r.dx != null && (Math.abs(r.dx) <= 2 || r.stopX));
    const okCur = r.curShown && (want == null || r.cur === want);
    const okEv = r.events.length <= 1 && (!r.events.length || r.events[0] === r.cur);
    check(okY && okX && okCur && okEv && (r.empty || r.shown.length) && !r.unpainted.length, `${what}: ` + JSON.stringify({ anchorBefore: anchor, ...r }));
    return r;
  };
  const go = async (t, n) => { await t.eval((n) => window.__ls.goToPage(n), n); await t.idle(400); };
  const zoom = async (t, z) => { await t.eval((z) => window.__ls.setZoom(z), z); await t.idle(300); };

  // ---- 80 letter pages
  const file = await makeBig(TMP + 'big80.pdf', 80, { scanEvery: 0 });
  const t = await launch(file);
  await t.eval(() => window.__lsNav.setLock(false, false)); // (the anchor rule alone: the sideways lock's centring is p320's)
  await t.idle();
  await t.eval(MEASURE);
  await zoom(t, 1);
  // rotate all after a jump to 60, and its undo
  await go(t, 60);
  await measured(t, 'rotate all after a jump to 60', () => t.eval(() => { const a = window.__ls; a.setPageSelection(a.doc.pages.slice()); return a.run('rotatePage'); }), { want: 60 });
  await measured(t, 'undo of the rotation', () => t.eval(() => window.__ls.run('undo')), { want: 60 });
  // (an Undo or Redo of a page operation goes to the first page it changed, p335: page 1 here; pages
  // it took away: the page now in their place, 21 and 67)
  // move 1-20 to the end after a jump to 60, and its undo
  await go(t, 60);
  await measured(t, 'move 1-20 to the end', () => t.eval(() => { const a = window.__ls; return a.movePagesTo(a.doc.pages.slice(0, 20), null); }), { want: 60 });
  await measured(t, 'undo of the move', () => t.eval(() => window.__ls.run('undo')), { want: 1, anchor: false });
  // delete 1-20 after a jump to 80, undo, redo, undo
  await go(t, 80);
  await measured(t, 'delete 1-20 after a jump to 80', () => t.eval(() => { const a = window.__ls; a.setPageSelection(a.doc.pages.slice(0, 20)); return a.run('deletePage'); }), { want: 80 });
  await measured(t, 'undo of the delete', () => t.eval(() => window.__ls.run('undo')), { want: 1, anchor: false });
  await measured(t, 'redo of the delete', () => t.eval(() => window.__ls.run('redo')), { want: 21 });
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(400);
  // an insert elsewhere doesn't move the view: page 40 shown, a blank page after 66
  await go(t, 40);
  await measured(t, 'insert blank after an off-screen page 66', () => t.eval(() => { const a = window.__ls; a.setPageSelection([a.doc.pages[65]]); return a.run('blankPage'); }), { want: 40 });
  await measured(t, 'undo of the blank page', () => t.eval(() => window.__ls.run('undo')), { want: 67, anchor: false });
  // keyboard / menu zoom at 18%: page 40's anchor stays put, three times
  await zoom(t, 0.18);
  await go(t, 40);
  for (let k = 1; k <= 3; k++) await measured(t, `Zoom In ${k} from 18% at page 40`, () => t.eval(() => window.__ls.run('zoomIn')), { want: 40 });
  await measured(t, 'Zoom Out', () => t.eval(() => window.__ls.run('zoomOut')), { want: 40 });
  await measured(t, 'Actual Size', () => t.eval(() => window.__ls.run('zoom100')), { want: 40 });
  // Fit Page at 18% after a jump to 40: one page-current, page 40
  await zoom(t, 0.18);
  await go(t, 40);
  await measured(t, 'Fit Page at 18% after a jump to 40', () => t.eval(() => window.__ls.run('zoomFit')), { want: 40 });
  // sidebar and window resizes
  await zoom(t, 1);
  await go(t, 30);
  await measured(t, 'sidebar 132 -> 300', () => t.eval(() => window.__ls.setSideWidth(300)), { want: 30 });
  await measured(t, 'sidebar 300 -> 132', () => t.eval(() => window.__ls.setSideWidth(132)), { want: 30 });
  const size0 = await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()).getSize());
  await measured(t, 'window narrower and shorter', () => t.app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()).setSize(s[0] - 300, s[1] - 200), size0), { want: 30 });
  await measured(t, 'window back', () => t.app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()).setSize(s[0], s[1]), size0), { want: 30 });
  await t.close();

  // ---- 43 mixed sizes, every third page rotated
  const mixed = TMP + 'mixed43.pdf';
  const d = await PDFDocument.create();
  const sizes = [[612, 792], [300, 450], [720, 500], [460, 1100]];
  for (let i = 0; i < 43; i++) {
    const pg = d.addPage(sizes[i % 4]);
    if (i % 3 === 0) pg.setRotation(degrees(90));
    pg.drawText(`page ${i + 1}`, { x: 40, y: 40, size: 24 });
  }
  writeFileSync(mixed, await d.save());
  const t2 = await launch(mixed);
  await t2.eval(() => window.__lsNav.setLock(false, false)); // (the anchor rule alone: the sideways lock's centring is p320's)
  await t2.idle();
  await t2.eval(MEASURE);
  // delete the last two pages at 25% after a jump to 42: page 41 takes page 42's place
  await zoom(t2, 0.25);
  await go(t2, 42);
  await measured(t2, 'delete 42-43 at 25%', () => t2.eval(() => { const a = window.__ls; a.setPageSelection(a.doc.pages.slice(41, 43)); return a.run('deletePage'); }), { want: 41 });
  await t2.eval(() => window.__ls.run('undo'));
  await t2.idle(400);
  await t2.eval(MEASURE);
  // rotate page 40 at 10%
  await zoom(t2, 0.1);
  await go(t2, 40);
  await measured(t2, 'rotate page 40 at 10%', () => t2.eval(() => { const a = window.__ls; a.setPageSelection([a.doc.pages[39]]); return a.run('rotatePage'); }), { want: 40 });
  await measured(t2, 'undo of that rotation', () => t2.eval(() => window.__ls.run('undo')), { want: 40 });
  // 300%, page 22, scrolled 150 px across, sidebar 132 -> 520: page 22 stays in view
  await zoom(t2, 3);
  await go(t2, 22);
  await t2.eval(() => { document.getElementById('viewport').scrollLeft = 150; });
  await t2.idle(300);
  await t2.eval(() => (window.__pc = []));
  await measured(t2, 'sidebar 132 -> 520 at 300%, scrolled across', () => t2.eval(() => window.__ls.setSideWidth(520)), { want: 22 });
  await t2.eval(() => window.__ls.setSideWidth(132));
  await t2.idle(300);
  // pointer zoom from 25% over page 21 after a jump to 20: each wheel event on its own
  await zoom(t2, 0.25);
  await go(t2, 20);
  const m = await t2.eval(() => { const b = window.__ls.pageRect(20); return { x: b.left + b.width / 2, y: b.top + 90 }; });
  await t2.win.mouse.move(m.x, m.y);
  for (let k = 0; k < 18 && (await t2.eval(() => window.__ls.zoom)) < 1.5; k++) {
    await measured(t2, `wheel zoom step ${k + 1} over page 21`, async () => {
      await t2.win.keyboard.down('Control');
      await t2.win.mouse.wheel(0, -20);
      await t2.win.keyboard.up('Control');
    }, { pointer: m, wait: 120 });
  }
  await t2.idle(500);
  const r4 = await t2.eval(() => window.__anchorAfter());
  check(r4.shown.length === 1 && r4.shown[0] === 21 && r4.cur === 21, 'after the wheel zoom over 21: ' + JSON.stringify(r4));
  // a tab switch away and back puts the view back by the anchor rule
  await zoom(t2, 0.5);
  await go(t2, 30);
  const small = new URL('../fixtures/invoice.pdf', import.meta.url).pathname;
  await t2.eval((p) => window.__ls.openPath(p), small);
  await t2.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.views.get(window.__ls.current)?.paintedAt);
  await t2.eval(() => window.__ls.showTab(0));
  await t2.idle(300);
  const back1 = await t2.eval(() => window.__orig.get(window.__ls.current));
  check(back1 === 30, 'current page after coming back to the tab: ' + back1);
  await measured(t2, 'away and back', async () => {
    await t2.eval(() => window.__ls.showTab(1));
    await t2.idle(300);
    await t2.eval(() => (window.__pc = [])); // (the events of coming back only)
    await t2.eval(() => window.__ls.showTab(0));
  }, { want: 30 });
  await t2.close();

  // ---- the matrix: mixed sizes at 200% and 300%, scrolled left / centred / right
  const t3 = await launch(mixed);
  await t3.eval(() => window.__lsNav.setLock(false, false)); // (the anchor rule alone: the sideways lock's centring is p320's)
  await t3.idle();
  await t3.eval(MEASURE);
  const cdp = await t3.win.context().newCDPSession(t3.win);
  const emulate = (w, h) => cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await emulate(1280, 860);
  const undoAfter = async () => { await t3.eval(() => window.__ls.run('undo')); await t3.idle(300); await t3.eval(MEASURE); };
  // the page's own actions (so an action and its Undo run in one task)
  await t3.eval(() => {
    const a = window.__ls;
    window.__acts = {
      'Zoom In': () => a.run('zoomIn'),
      'Zoom Out': () => a.run('zoomOut'),
      'rotate the current page': () => (a.setPageSelection([a.current]), a.run('rotatePage')),
      'delete the current page': () => (a.setPageSelection([a.current]), a.run('deletePage')),
      'insert a blank page after the current one': () => (a.setPageSelection([]), a.run('blankPage')),
      'move the current page to the end': () => a.movePagesTo([a.current], null),
      'sidebar 132 -> 360': () => a.setSideWidth(360),
    };
  });
  const inPage = (name, undo = false) => () => t3.eval(([n, undo]) => { window.__acts[n](); if (undo) window.__ls.run('undo'); }, [name, undo]);
  const actions = [
    ['Zoom In', inPage('Zoom In'), false],
    ['Zoom Out', inPage('Zoom Out'), false],
    ['rotate the current page', inPage('rotate the current page'), true],
    ['delete the current page', inPage('delete the current page'), true],
    ['insert a blank page after the current one', inPage('insert a blank page after the current one'), true],
    ['move the current page to the end', inPage('move the current page to the end'), true],
    ['sidebar 132 -> 360', inPage('sidebar 132 -> 360'), false],
    ['a shorter, narrower window', () => emulate(1100, 700), false],
  ];
  for (const z of [2, 3]) {
    for (const h of ['left', 'centre', 'right']) {
      const setup = async () => {
        await emulate(1280, 860);
        await t3.eval(([z, h]) => {
          const a = window.__ls, vp = document.getElementById('viewport');
          a.setSideWidth(132);
          a.setZoom(z);
          a.goToPage(20);
          vp.scrollLeft = h === 'left' ? 0 : h === 'right' ? vp.scrollWidth - vp.clientWidth : (vp.scrollWidth - vp.clientWidth) / 2;
        }, [z, h]);
        await t3.idle(400);
        await t3.eval(() => { document.getElementById('viewport').scrollTop += 300; }); // (a page cut by an edge)
        await t3.idle(300);
        const c = await t3.eval(() => window.__partClick());
        await t3.tool('move');
        if (c) await t3.win.mouse.click(c.x, c.y);
        await t3.idle(300);
        return c;
      };
      for (const [name, act, undoable] of actions) {
        const c = await setup();
        // (Insert Blank after a page in view shows the new page: a jump, not the anchor rule)
        await measured(t3, `${z * 100}% ${h}, clicked page ${c?.page}: ${name}`, act, { anchor: !/blank/.test(name) });
        if (undoable) await undoAfter();
        if (undoable) {
          const c2 = await setup();
          await measured(t3, `${z * 100}% ${h}, clicked page ${c2?.page}: ${name}, then Undo at once`, inPage(name, true), { anchor: false, wait: 700 });
        }
      }
      const c = await setup();
      await measured(t3, `${z * 100}% ${h}, clicked page ${c?.page}: Go to Page 33`, () => t3.eval(() => window.__ls.goToPage(33)), { anchor: false, want: 33 });
    }
  }
  await emulate(1280, 860);
  assert(!bad.length, bad.join('\n'));
  const errs = [...t3.errors()].filter((e) => !/Warning: /.test(e));
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
