// Undo and Redo show what they changed (the user: "it undoes what was done, but it does not bring
// me there"): the view goes to the changed area, the page is current, a brief mark lies on it and
// goes; a change already in view moves nothing. Edits of each kind on page 3 by real gestures, the
// view then at page 40; page operations in the page view, the sidebar and Organize; several pages;
// the sideways lock on a wide page; quick Undos; a held press; two windows; Reduce Motion.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { install, open as openGrid, labeled } from './lib_organize.mjs';
const bad = [];
const check = (c, m) => { if (c) return; if (process.env.P335_SOFT) (bad.push(m), console.log('CHECK FAILED: ' + m.slice(0, 400))); else throw new Error(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default async ({ launch }) => {
  // 60 pages, page 3 with text and page 45 wide (1500 pt)
  const file = TMP + 'p335-60.pdf';
  {
    const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < 60; i++) {
      const p = d.addPage(i === 44 ? [1500, 792] : [612, 792]);
      p.drawText(`Page ${i + 1}`, { x: 72, y: 700, size: 24, font: f });
      p.drawText('Synthetic line one of this page', { x: 72, y: 500, size: 14, font: f });
      p.drawText('Synthetic line two of this page', { x: 72, y: 200, size: 14, font: f });
    }
    writeFileSync(file, await d.save());
  }
  const t = await launch(file);
  await t.idle();
  await install(t);
  const w = t.win, m = w.mouse, k = w.keyboard;
  await t.eval(() => {
    const a = window.__ls;
    // page-current announcements, and what the view shows of a page area (units)
    window.__cur = [];
    a.features.on?.('page-current', (p) => window.__cur.push(a.doc.pages.indexOf(p) + 1));
    window.__view = () => { const v = document.getElementById('viewport'); return { t: v.scrollTop, l: v.scrollLeft, cur: a.doc.pages.indexOf(a.current) + 1 }; };
    window.__rect = (n, r) => { const b = a.pageRectModel(n - 1), z = a.zoom, v = document.getElementById('viewport'), vr = v.getBoundingClientRect(); const R = { left: b.left + r.x * z, top: b.top + r.y * z, right: b.left + (r.x + r.w) * z, bottom: b.top + (r.y + r.h) * z }; return { ...R, inView: R.top >= vr.top - 1.5 && R.bottom <= vr.top + v.clientHeight + 1.5 && R.left >= vr.left - 1.5 && R.right <= vr.left + v.clientWidth + 1.5, third: (R.top - vr.top) / v.clientHeight }; };
    // the marks on screen now, and whether they lie on a page area
    window.__marks = () => [...document.querySelectorAll('.change-mark')].map((e) => { const pg = e.closest('.page')?._view.page, r = e.getBoundingClientRect(); return { page: a.doc.pages.indexOf(pg) + 1, left: r.left, top: r.top, right: r.right, bottom: r.bottom, hit: document.elementsFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2).includes(e) }; });
    window.__object = (n, r) => { const p = a.doc.pages[n - 1], c = document.createElement('canvas'); c.width = c.height = 20; c.getContext('2d').fillStyle = '#c22'; c.getContext('2d').fillRect(0, 0, 20, 20); const o = { id: 1e6 + Math.floor(Math.random() * 1e6), kind: 'image', canvas: c, rot: 0, ...r }; a.history.push(); p.objects = [...p.objects, o]; a.refresh?.(p); a.features.refresh?.(p); return o.id; };
  });
  const idle = (ms = 150) => t.idle(ms);
  // (a wheel event ends a jump's hold, as the user's would; then the jump)
  const go = async (n, dy = 0) => { await t.eval(([n, dy]) => { window.__ls.goToPage(n); if (dy) document.getElementById('viewport').scrollTop += dy; }, [n, dy]); await idle(200); };
  const step = async (what) => {
    const r = await t.eval(async (what) => { await window.__ls.commands[what](); return { ...window.__view(), marks: window.__marks() }; }, what);
    await idle(150);
    return { ...r, after: await t.eval(() => window.__view()) };
  };
  const gone = async () => { await sleep(750); return t.eval(() => window.__marks().length === 0 && !document.querySelector('.changed')); };
  const near = (v, r) => v.left <= r.right + 8 && v.right >= r.left - 8 && v.top <= r.bottom + 8 && v.bottom >= r.top - 8;
  // after an edit on page 3 whose area is `area` (units, roughly): from page 40, Undo then Redo
  const roundTrip = async (name, area) => {
    for (const what of ['undo', 'redo']) {
      await go(40);
      const s = await step(what);
      const r = await t.eval((a) => window.__rect(3, a), area);
      check(s.cur === 3 && s.after.cur === 3 && r.inView, `${name}, ${what} from page 40: page 3 is current and the area is in view: ` + JSON.stringify([s.cur, s.after, r]));
      check(s.marks.length > 0 && s.marks.every((x) => x.page === 3 && !x.hit) && s.marks.some((x) => near(x, r)), `${name}, ${what}: a mark on the area, not in the way of a click: ` + JSON.stringify([s.marks, r]));
      check(s.t === s.after.t && s.l === s.after.l, `${name}, ${what}: it stays where it arrived: ` + JSON.stringify([s.t, s.after.t]));
      check(await gone(), `${name}, ${what}: the mark is gone afterwards`);
      // again with the change in view: not a pixel
      const v0 = await t.eval(() => window.__view());
      const s2 = await step(what === 'undo' ? 'redo' : 'undo');
      check(s2.after.t === v0.t && s2.after.l === v0.l && s2.after.cur === 3 && s2.marks.length > 0, `${name}: in view already, nothing scrolls, the mark shows: ` + JSON.stringify([v0, s2.after, s2.marks.length]));
      await step(what);
    }
  };
  const at = (n, x, y) => t.eval(([n, x, y]) => { const r = window.__rect(n, { x, y, w: 0, h: 0 }); return { x: r.left, y: r.top }; }, [n, x, y]);
  const drag = async (a, b) => { await m.move(a.x, a.y); await m.down(); await m.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 }); await m.move(b.x, b.y, { steps: 4 }); await m.up(); await idle(250); };
  const depth = () => t.eval(() => window.__ls.history.undoStack.length);
  await t.eval(() => window.__ls.setZoom(1.5));
  await idle(300);

  // ---------- edits of each kind ----------
  const mid = { x: 72, y: 280, w: 220, h: 20 };
  const toMid = async () => { await go(3); await t.eval(() => { const v = document.getElementById('viewport'); v.scrollTop += 250; }); await idle(400); };
  { // erase a selected region
    await toMid();
    await t.eval(() => window.__ls.setTool('marquee'));
    const d0 = await depth();
    await drag(await at(3, 65, 275), await at(3, 300, 300));
    await t.eval(() => window.__ls.commands.delete());
    await idle(400);
    check((await depth()) === d0 + 1, 'erase: one step');
    await roundTrip('erased region', { x: 70, y: 280, w: 200, h: 15 });
  }
  { // lift and move a region
    await toMid();
    await t.eval(async () => { const a = window.__ls; while (a.history.undoStack.length) await a.commands.undo(); a.setTool('marquee'); });
    await toMid();
    const d0 = await depth();
    await drag(await at(3, 65, 275), await at(3, 300, 300));
    await t.eval(() => window.__ls.liftSelection(false));
    await idle(300);
    const lifted = await t.eval(() => { const [o] = window.__ls.doc.pages[2].objects; return o && { x: o.x, y: o.y, w: o.w, h: o.h }; });
    check(lifted && (await depth()) === d0 + 1, 'lift: one step and an object: ' + JSON.stringify(lifted));
    await roundTrip('lifted region', lifted);
  }
  { // a typed box
    await toMid();
    await t.eval(() => { window.__ls.selectObject(null); window.__ls.setTool('addtext'); });
    const d0 = await depth(), p = await at(3, 350, 340);
    await m.click(p.x, p.y);
    await w.waitForFunction(() => document.activeElement?.closest('.text-editor'), null, { timeout: 8000 });
    await k.type('Typed here');
    await k.press('Escape');
    await idle(400);
    check((await depth()) > d0, 'typed box: a step');
    await roundTrip('typed box', { x: 352, y: 330, w: 40, h: 12 });
  }
  { // the page's own text edited
    await toMid();
    const p = await at(3, 120, 288);
    await t.eval(async () => { const a = window.__ls; a.selectObject(null); while (a.history.undoStack.length) await a.commands.undo(); });
    await toMid();
    await t.eval(() => window.__ls.setTool('text'));
    await m.click(p.x, p.y);
    await w.waitForFunction(() => document.activeElement?.closest('.text-editor'), null, { timeout: 8000 });
    await k.type('x');
    await k.press('Escape');
    await idle(600);
    check((await depth()) >= 1, 'text block: a step');
    await roundTrip('text block', mid);
  }
  { // an object: placed, moved by a drag, deleted, brought to the front
    await t.eval(() => window.__ls.setTool('move'));
    await toMid();
    await t.eval(() => window.__object(3, { x: 300, y: 320, w: 80, h: 60 }));
    await idle(300);
    await roundTrip('placed object', { x: 300, y: 320, w: 80, h: 60 });
    await toMid();
    const d0 = await depth();
    await drag(await at(3, 340, 350), await at(3, 440, 400));
    check((await depth()) === d0 + 1, 'object drag: one step');
    for (const [what, r] of [['undo', { x: 300, y: 320, w: 80, h: 60 }], ['redo', { x: 400, y: 370, w: 80, h: 60 }]]) {
      await go(40);
      const s = await step(what), b = await t.eval((r) => window.__rect(3, r), r);
      check(s.cur === 3 && b.inView && s.marks.length === 1 && near(s.marks[0], b), `moved object, ${what}: where it is now is in view and marked: ` + JSON.stringify([s.cur, b, s.marks]));
    }
    await toMid();
    await t.eval(() => { const a = window.__ls, o = a.doc.pages[2].objects.at(-1); a.selectObject(a.doc.pages[2], o); });
    await t.eval(() => window.__ls.commands.delete());
    await idle(200);
    await roundTrip('deleted object', { x: 400, y: 370, w: 80, h: 60 });
  }
  // the area: a third of the way down; taller than the view: its top
  {
    await go(3);
    await t.eval(() => window.__object(3, { x: 100, y: 600, w: 60, h: 30 }));
    await go(20);
    const s = await step('undo'), r = await t.eval(() => window.__rect(3, { x: 100, y: 600, w: 60, h: 30 }));
    check(s.cur === 3 && Math.abs(r.third - 1 / 3) < 0.01, 'a small area from above: a third of the way down: ' + JSON.stringify(r));
    await t.eval(() => window.__object(3, { x: 20, y: 10, w: 560, h: 770 }));
    await go(40);
    await step('undo');
    const r2 = await t.eval(() => window.__rect(3, { x: 20, y: 10, w: 560, h: 770 }));
    check(r2.third >= 0 && r2.third < 0.1, 'an area taller than the view: its top: ' + JSON.stringify(r2));
  }
  // a rotated page: the mark and the view on the turned place
  {
    await go(5);
    await t.eval(() => { window.__ls.commands.rotatePage(); });
    await idle(300);
    await t.eval(() => window.__object(5, { x: 80, y: 100, w: 50, h: 40 }));
    await go(40);
    const s = await step('undo');
    const c = await t.eval(() => { const b = window.__ls.pageRectModel(4), z = window.__ls.zoom, H = 792 * z; return { left: b.left + H - 140 * z, top: b.top + 80 * z, right: b.left + H - 100 * z, bottom: b.top + 130 * z }; });
    check(s.cur === 5 && s.marks.length === 1 && Math.abs(s.marks[0].left - c.left) < 2 && Math.abs(s.marks[0].top - c.top) < 2 && Math.abs(s.marks[0].right - c.right) < 2, 'a turned page: the mark on the turned place: ' + JSON.stringify([s.marks, c]));
    await go(40);
    const s2 = await step('undo');
    check(s2.cur === 5 && s2.marks.some((x) => x.page === 5), 'a rotation undone from page 40: page 5: ' + JSON.stringify([s2.cur, s2.marks]));
  }
  // the title bar's button and the keys, as the user has them
  {
    await t.eval(() => { window.__ls.setTool('move'); window.__object(3, { x: 200, y: 300, w: 60, h: 40 }); });
    await go(40);
    await w.click('[data-cmd="undo"]');
    await idle(300);
    let v = await t.eval(() => ({ ...window.__view(), n: window.__ls.doc.pages[2].objects.length }));
    check(v.cur === 3, 'the Undo button from page 40: page 3: ' + JSON.stringify(v));
    await go(40);
    await k.press('Meta+Shift+z');
    await idle(300);
    v = await t.eval(() => window.__view());
    check(v.cur === 3, 'Shift-Command-Z from page 40: page 3: ' + JSON.stringify(v));
    await go(40);
    await k.press('Meta+z');
    await idle(300);
    v = await t.eval(() => window.__view());
    check(v.cur === 3, 'Command-Z from page 40: page 3: ' + JSON.stringify(v));
    // once per step the current page is announced
    await go(40);
    await t.eval(() => { window.__cur.length = 0; });
    await step('redo');
    const heard = await t.eval(() => window.__cur);
    check(heard.join() === '3', 'page-current, once: ' + heard);
    await step('undo');
  }
  // ---------- several pages ----------
  {
    const many = () => t.eval(() => { const a = window.__ls; a.history.push(); for (let n = 6; n <= 12; n++) { const p = a.doc.pages[n - 1]; p.objects = [...p.objects, { id: 5e6 + n, kind: 'image', canvas: Object.assign(document.createElement('canvas'), { width: 4, height: 4 }), x: 60, y: 20, w: 200, h: 20, rot: 0 }]; } });
    await go(30);
    await many();
    let s = await step('undo');
    check(s.cur === 6, 'seven pages changed, seen from page 30: the first one: ' + s.cur);
    // the current page is one of them: its own change, scrolled to if it is off screen
    await go(9, 400);
    const v0 = await t.eval(() => window.__view()), r0 = await t.eval((c) => window.__rect(c, { x: 60, y: 20, w: 200, h: 20 }), 9);
    s = await step('redo');
    const r9 = await t.eval((c) => window.__rect(c, { x: 60, y: 20, w: 200, h: 20 }), 9);
    check(v0.cur === 9 && !r0.inView && s.after.cur === 9 && r9.inView && s.marks.some((x) => x.page === 9), 'the current page is one of them, its change above the view: the view goes to it, on that page: ' + JSON.stringify([v0, r0, s.after, r9]));
    const v9 = await t.eval(() => window.__view());
    s = await step('undo');
    check(s.after.t === v9.t && s.after.cur === 9, 'its change in view: nothing scrolls: ' + JSON.stringify([v9, s.after]));
  }
  // ---------- the sideways lock and a wide page ----------
  {
    if (!(await t.eval(() => window.__ls.lockX))) await t.eval(() => window.__ls.run('view.lockSideways'));
    await idle(200);
    await go(45);
    await t.eval(() => window.__object(45, { x: 1380, y: 300, w: 60, h: 40 }));
    await t.eval(() => window.__object(45, { x: 1300, y: 300, w: 60, h: 40 }));
    await go(40);
    const l0 = (await t.eval(() => window.__view())).l;
    const s = await step('undo'), r = await t.eval(() => window.__rect(45, { x: 1300, y: 300, w: 60, h: 40 }));
    check(s.cur === 45 && r.inView && s.l > l0, 'lock on, a change at the far right of a wide page: ' + JSON.stringify([s.cur, r, l0, s.l]));
    const vw = await t.eval(() => { const v = document.getElementById('viewport'), b = v.getBoundingClientRect(); return b.left + v.clientWidth; });
    check(Math.abs(vw - r.right - 24) < 2, 'sideways only as far as needed (its right edge 24 px inside): ' + JSON.stringify([vw, r.right]));
    // a change within the view across (as the view lies at page 42): no sideways movement
    await go(42);
    const x = await t.eval(() => { const v = document.getElementById('viewport').getBoundingClientRect(), b = window.__ls.pageRectModel(44); return Math.round((v.left + v.width / 2 - b.left) / window.__ls.zoom); });
    await t.eval((x) => window.__object(45, { x, y: 500, w: 40, h: 40 }), x);
    const v1 = await t.eval(() => window.__view());
    const s3 = await step('undo'), r3 = await t.eval((x) => window.__rect(45, { x, y: 500, w: 40, h: 40 }), x);
    check(v1.cur === 42 && x > 0 && x < 1460 && s3.cur === 45 && r3.inView && s3.l === v1.l, 'lock on, in view across: the sideways position stays: ' + JSON.stringify([x, v1, s3.cur, s3.l, r3]));
    await step('undo');
    await t.eval(() => { document.getElementById('viewport').scrollLeft = 0; });
  }
  // ---------- page operations ----------
  await t.eval(() => window.__ls.setZoom(1));
  await idle(300);
  const ids = () => t.eval(() => window.__ls.doc.pages.map((p) => p.id));
  const lists = () => t.eval(() => {
    const th = document.getElementById('thumbs').getBoundingClientRect(), g = window.__o.scroller().getBoundingClientRect(), a = window.__ls;
    const inside = (e, b) => { const r = e.getBoundingClientRect(); return r.top >= b.top - 1 && r.bottom <= b.bottom + 14; };
    return { side: [...document.querySelectorAll('#thumbs .thumb.changed')].map((e) => [a.doc.pages.indexOf(e._thumb.page) + 1, inside(e, th)]), grid: [...document.querySelectorAll('.org-cell.changed')].map((e) => [a.doc.pages.indexOf(e._page) + 1, inside(e, g)]) };
  });
  const listStep = async (what) => { const r = await t.eval(async (what) => { await window.__ls.commands[what](); await new Promise((r) => setTimeout(r, 30)); return { ...window.__view(), marks: window.__marks() }; }, what); return { ...r, lists: await lists() }; };
  {
    const i0 = await ids();
    // delete, in the page view and the sidebar
    await go(3);
    await t.eval(() => window.__ls.commands.deletePage());
    await idle(300);
    await go(50);
    let s = await listStep('undo');
    check(s.cur === 3 && (await ids()).join() === i0.join() && s.marks.some((x) => x.page === 3), 'a deleted page back, from page 50: it is shown: ' + JSON.stringify([s.cur, s.marks]));
    check(JSON.stringify(s.lists.side) === '[[3,true]]', 'and in the sidebar, marked: ' + JSON.stringify(s.lists));
    check(await gone(), 'its marks are gone afterwards');
    await go(50);
    s = await listStep('redo');
    check(s.cur === 3, 'the delete redone from far away: the page now in its place: ' + s.cur);
    await go(50);
    await listStep('undo');
    // the sidebar held by the user elsewhere: an Undo shows the page there all the same
    await t.eval(() => window.__ls.movePagesTo([window.__ls.doc.pages[3]], window.__ls.doc.pages[40]));
    await idle(300);
    check((await ids())[39] === i0[3], 'page 4 moved behind page 40');
    await go(20);
    s = await listStep('undo');
    check(s.cur === 4 && s.lists.side[0]?.[0] === 4 && s.lists.side[0][1], 'a move undone: the moved page, back as page 4: ' + JSON.stringify([s.cur, s.lists]));
    await go(20);
    s = await listStep('redo');
    check(s.cur === 40 && s.lists.side.length === 1 && s.lists.side[0][0] === 40, 'redone: at its place, page 40: ' + JSON.stringify([s.cur, s.lists]));
    await listStep('undo');
    // insert: undone, the page in its place; redone, the page
    await go(10);
    await t.eval(() => window.__ls.run('blankPage'));
    await idle(300);
    await go(50);
    s = await listStep('undo');
    check((await ids()).length === 60 && s.cur === 11, 'an insert undone: the page in its place: ' + s.cur);
    await go(50);
    s = await listStep('redo');
    check((await ids()).length === 61 && s.cur === 11 && s.marks.some((x) => x.page === 11), 'redone: the inserted page: ' + s.cur);
    await listStep('undo');
    await idle(200);
  }
  // Organize: a delete undone from far away
  {
    const i0 = await ids();
    await go(3);
    await t.eval(() => window.__ls.commands.deletePage());
    await idle(200);
    await go(50);
    await openGrid(t);
    await t.eval(() => { window.__o.setAcross(6); window.__o.scroller().scrollTop = 1e6; window.__o.sync(); });
    await idle(200);
    const s = await listStep('undo');
    check((await ids()).join() === i0.join() && JSON.stringify(s.lists.grid) === '[[3,true]]', 'in the grid, a deleted page back from far away: scrolled into view and marked: ' + JSON.stringify(s.lists));
    check(await gone(), "the grid's mark is gone afterwards");
    const top = await t.eval(() => window.__o.scroller().scrollTop);
    await listStep('redo');
    const s2 = await listStep('undo');
    check((await t.eval(() => window.__o.scroller().scrollTop)) === top && s2.lists.grid.length === 1, 'in the grid, in view already: it does not scroll: ' + top);
    check(await t.eval(() => !document.activeElement || document.activeElement.id !== 'viewport'), 'the grid keeps the keyboard');
    await t.eval(() => window.__o.close());
    await idle(300);
    check((await t.eval(() => window.__view().cur)) === 3, 'closing the grid: at that page: ' + (await t.eval(() => window.__view().cur)));
  }
  // ---------- ten quick Undos over different pages ----------
  {
    const pages = [2, 33, 7, 51, 12, 44, 18, 26, 5, 38];
    for (const n of pages) await t.eval((n) => window.__object(n, { x: 100, y: 300, w: 60, h: 40 }), n);
    await go(60);
    const s = await t.eval(async () => { const a = window.__ls; window.__cur.length = 0; await Promise.all(Array.from({ length: 10 }, () => a.commands.undo())); return { ...window.__view(), marks: window.__marks() }; });
    check(s.cur === 2 && s.marks.length === 1 && s.marks[0].page === 2, 'ten quick Undos: the last one wins, one mark: ' + JSON.stringify(s));
    await idle(300);
    const after = await t.eval(() => ({ ...window.__view(), seen: window.__rect(2, { x: 100, y: 300, w: 60, h: 40 }).inView }));
    check(after.cur === 2 && after.t === s.t && after.seen, 'and it stays there: ' + JSON.stringify(after));
    // one by one, each step is followed at once
    for (let i = pages.length - 1; i >= 0; i--) {
      const r = await step('redo');
      const n = pages[pages.length - 1 - i];
      check(r.cur === n && r.after.cur === n, `redo ${pages.length - i}: page ${n}: ` + r.cur);
    }
    for (let i = 0; i < 10; i++) await t.eval(() => window.__ls.commands.undo());
  }
  // ---------- a held press: the view is the hand's ----------
  {
    await t.eval(() => window.__object(2, { x: 100, y: 300, w: 60, h: 40 }));
    await go(30);
    const p = await t.eval(() => { const r = document.getElementById('side-head').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 10 }; });
    await m.move(p.x, p.y);
    await m.down();
    const v0 = await t.eval(() => window.__view());
    const s = await step('undo');
    check(s.after.t === v0.t && s.after.cur === 30, 'a press held: nothing scrolls: ' + JSON.stringify([v0, s.after]));
    await m.up();
    await idle(200);
    check((await t.eval(() => window.__view().t)) === v0.t, 'nor at its release');
    await step('redo');
    await step('undo');
  }
  // ---------- Reduce Motion: a still mark, gone as soon ----------
  {
    await w.emulateMedia({ reducedMotion: 'reduce' });
    await t.eval(() => window.__object(2, { x: 100, y: 300, w: 60, h: 40 }));
    const r = await t.eval(async () => { await window.__ls.commands.undo(); const e = document.querySelector('.change-mark'); return e && { anim: getComputedStyle(e).animationName, n: e.getAnimations().length }; });
    check(r && r.anim === 'none' && r.n === 0, 'Reduce Motion: no animation: ' + JSON.stringify(r));
    check(await gone(), 'and gone afterwards');
    await w.emulateMedia({ reducedMotion: 'no-preference' });
  }
  // ---------- two windows: only the one in front moves ----------
  {
    const next = t.app.waitForEvent('window');
    await t.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((x) => x.label === 'File').submenu.items.find((i) => i.label === 'New Window').click());
    const w2 = await next;
    await w2.waitForFunction(() => !!window.__ls?.features, null, { timeout: 15000 });
    const other = await labeled(TMP + 'p335-other.pdf', 'Other', 30);
    await w2.evaluate((f) => window.__ls.openPath(f), other);
    await w2.waitForFunction(() => window.__ls.doc?.pages.length === 30, null, { timeout: 20000 });
    const there = () => w2.evaluate(() => ({ t: document.getElementById('viewport').scrollTop, cur: window.__ls.doc.pages.indexOf(window.__ls.current) + 1, marks: document.querySelectorAll('.change-mark').length }));
    await w2.evaluate(() => { const a = window.__ls; a.history.push(); a.doc.pages[1].objects = [{ id: 9e6, kind: 'image', canvas: Object.assign(document.createElement('canvas'), { width: 4, height: 4 }), x: 60, y: 20, w: 200, h: 20, rot: 0 }]; a.goToPage(20); });
    await t.eval(() => window.__object(2, { x: 100, y: 300, w: 60, h: 40 }));
    await go(30);
    await sleep(300);
    const o0 = await there();
    const s = await step('undo');
    check(s.cur === 2 && JSON.stringify(await there()) === JSON.stringify(o0), 'two windows: the other one stays: ' + JSON.stringify([o0, await there()]));
    const v0 = await t.eval(() => window.__view());
    await w2.evaluate(() => window.__ls.commands.undo());
    await sleep(200);
    check((await there()).cur === 2 && JSON.stringify(await t.eval(() => window.__view())) === JSON.stringify(v0), 'and the other way round: ' + JSON.stringify([await there(), v0]));
    await (await t.app.browserWindow(w2)).evaluate((x) => x.destroy());
    await sleep(300);
  }
  const errs = t.errors();
  await t.close();
  check(!errs.length, 'console errors: ' + errs.join('\n'));
  if (bad.length) throw new Error(bad.length + ' checks failed:\n' + bad.join('\n'));
};
