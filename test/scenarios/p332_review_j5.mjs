// Review round 5 of W5-J (1665553), one check per item:
//  1 a page or Finder drag is over the moment anything else takes the stage (another button, a
//    context click, a dialog, Find, a command, a key, the window's blur), in the grid and the
//    sidebar: the marker goes at once, the release (and its click) does nothing; a Finder drop is
//    refused until it leaves the list and comes back; a gap whose marker lies under a menu or Find
//    takes no drop; 2 a release over a menu moves nothing;
//  3 a Hand or Space pan released with its last move doesn't snap when its scroll event comes late;
//  minors: Delete works right after Undo; "open this page" is timed from press to press;
//  older: ↑/↓ scroll right after a jump from a click outside the page view; Control-click on a
//  picture is a context click (selects, opens the menu, never toggles).
import { writeFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
import { install, open as openGrid, labeled } from './lib_organize.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const bad = [];
const check = (c, m) => { if (c) return; if (process.env.P332_SOFT) (bad.push(m), console.log('CHECK FAILED: ' + m.slice(0, 300))); else throw new Error(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default async ({ launch }) => {
  const two = await labeled(TMP + 'p332two.pdf', 'Twofile', 2);
  const t = await launch(await labeled(TMP + 'p332-100.pdf', 'Page', 100));
  await t.idle();
  await install(t);
  const w = t.win, m = w.mouse, cdp = await w.context().newCDPSession(w);
  const ids = () => t.eval(() => window.__ls.doc.pages.map((p) => p.id).join());
  const ids0 = await ids();
  const right = async (x, y) => {
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'right', buttons: 3, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'right', buttons: 1, clickCount: 1 });
  };
  const file = (type, p) => cdp.send('Input.dispatchDragEvent', { type, x: p.x, y: p.y, data: { items: [], files: [two], dragOperationsMask: 1 } });
  const restore = async () => { await t.eval(async (want) => { const a = window.__ls; for (let k = 0; k < 4 && a.doc.pages.map((p) => p.id).join() !== want; k++) await a.commands.undo(); }, ids0); await t.idle(150); };

  // ---------- 1: the marker wholly under a menu (Finder file, 12 across) ----------
  await openGrid(t);
  await t.eval(() => { window.__o.setAcross(12); window.__o.scroller().scrollTop = 0; window.__o.sync(); });
  await t.idle(200);
  const raw = await t.eval(() => { const o = window.__o, r = o.scroller().getBoundingClientRect(), a = o.geo(), p = o.gapPos(16, false); return { right: { x: r.left + p.x - 30, y: r.top + p.y - a.rowH + 10 + a.boxH - 2 }, drop: { x: r.left + p.x - 40, y: r.top + p.y + 10 + Math.round(a.boxH / 2) } }; });
  await m.click(raw.right.x, raw.right.y, { button: 'right' });
  await file('dragEnter', raw.drop);
  await file('dragOver', raw.drop);
  await file('drop', raw.drop);
  await t.idle(500);
  check((await ids()) === ids0, '1: a file dropped where a menu covers the whole marker: nothing inserted');
  await restore();
  await w.keyboard.press('Escape');
  if (!(await t.eval(() => window.__o.isOpen()))) await openGrid(t);

  // ---------- 1: whatever takes the stage cancels a page drag, grid and sidebar ----------
  const takers = {
    'right button': (p) => right(p.x + 10, p.y - 10),
    'a context click': () => t.eval(() => document.body.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }))),
    'a dialog': () => t.eval(() => void window.__ls.features.askText('Question')),
    Find: () => t.eval(() => window.__ls.run('search.find')),
    'a command': () => t.eval(() => window.__ls.run('zoomIn')),
    'a key': () => w.keyboard.press('x'),
    'the window losing focus': () => t.eval(() => window.dispatchEvent(new Event('blur'))),
  };
  for (const where of ['grid', 'sidebar']) {
    if (where === 'grid') await t.eval(() => { window.__o.setAcross(6); window.__o.scroller().scrollTop = 0; window.__o.sync(); window.__o.setSel([]); });
    else {
      await t.eval(() => { window.__o.close(); });
      await t.idle(200);
      await t.eval(() => { window.__ls.goToPage(1); document.getElementById('thumbs').scrollTop = 0; });
    }
    await t.idle(200);
    for (const [name, take] of Object.entries(takers)) {
      const pts = await t.eval((where) => {
        const c = (i) => { if (where === 'grid') return window.__o.cellPoint(i); const r = window.__ls.thumbEl(i).querySelector('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
        return { a: c(2), b: c(where === 'grid' ? 4 : 0) };
      }, where);
      const dnd = () => t.eval((where) => { const d = where === 'grid' ? window.__o.dnd() : window.__lsSidebar.dnd(); return { dragging: d.dragging, marker: !d.marker.hidden }; }, where);
      await m.move(pts.a.x, pts.a.y);
      await m.down();
      await m.move(pts.a.x + 8, pts.a.y - 8, { steps: 3 });
      await m.move(pts.b.x + 20, pts.b.y + 20, { steps: 4 });
      const before = await dnd(), cur0 = await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current));
      await take(pts.b);
      await t.idle(120);
      const after = await dnd();
      await m.move(pts.b.x + 24, pts.b.y + 24, { steps: 2 });
      const moved = await dnd();
      await m.move(pts.a.x, pts.a.y, { steps: 2 }); // (released over the page it was pressed on: no click either)
      await m.up();
      await t.idle(200);
      await t.eval(() => { document.querySelectorAll('.org-menu, .ctx-menu').forEach((x) => x.remove()); window.__ls.run('search.close'); });
      if (await t.eval(() => !!document.querySelector('.modal-bg'))) await w.keyboard.press('Escape');
      await t.idle(100);
      check(before.dragging && before.marker && !after.dragging && !after.marker && !moved.dragging && !moved.marker && (await ids()) === ids0, `1 ${where}, ${name} during a page drag: over at once, the marker gone, the release does nothing: ` + JSON.stringify({ before, after, moved }));
      if (where === 'sidebar') check((await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current))) === cur0, `1 sidebar, ${name}: the release made no click on the thumbnail`);
      await restore();
      if (where === 'grid' && !(await t.eval(() => window.__o.isOpen()))) await openGrid(t);
    }
  }
  // Undo during a drag still only ends it (both places: p328); a file drag: refused once Find opened, until it leaves and re-enters
  await openGrid(t);
  await t.eval(() => { window.__o.setAcross(6); window.__o.scroller().scrollTop = 0; window.__o.sync(); });
  await t.idle(200);
  const fp = await t.eval(() => window.__o.gapPoint(8));
  await file('dragEnter', fp);
  await file('dragOver', fp);
  const s1 = await t.eval(() => window.__o.dnd().shown);
  await t.eval(() => window.__ls.run('search.find'));
  await t.idle(200);
  await file('dragOver', fp);
  const s2 = await t.eval(() => ({ shown: window.__o.dnd().shown, marker: !window.__o.dnd().marker.hidden }));
  await file('drop', fp);
  await t.idle(500);
  check(s1 === 8 && s2.shown == null && !s2.marker && (await ids()) === ids0, '1 a Finder drag: Find opened meanwhile, no marker, the drop refused: ' + JSON.stringify({ s1, s2 }));
  await restore();
  await t.eval(() => window.__ls.run('search.close'));
  await file('dragEnter', fp);
  await file('dragOver', fp);
  await t.eval(() => window.__ls.run('search.find'));
  await t.idle(150);
  await t.eval(() => window.__ls.run('search.close'));
  const refused = await t.eval(() => window.__o.dnd().refused);
  await file('dragOver', { x: 700, y: 20 }); // (off the list: the title bar)
  await file('dragOver', { x: 700, y: 22 });
  const left = await t.eval(() => window.__o.dnd().refused);
  await file('dragOver', fp); // (Chromium enters on the first, drags over on the next)
  await file('dragOver', fp);
  const s3 = await t.eval(() => window.__o.dnd().shown);
  await file('drop', fp);
  await w.waitForFunction(() => window.__ls.doc.pages.length === 102, null, { timeout: 15000 }).catch(() => {});
  await t.idle(200);
  check(refused && !left && s3 === 8 && (await t.eval(() => window.__ls.doc.pages.findIndex((p) => p.source.key !== window.__ls.doc.pages[0].source.key))) === 8, '1 a Finder drag that left the list and came back drops again: ' + JSON.stringify({ refused, left, s3 }));
  await restore();

  // ---------- 2: the release lands on a menu, with no move in between ----------
  await t.eval(() => { window.__o.scroller().scrollTop = 0; window.__o.sync(); window.__o.setSel([]); });
  await t.idle(150);
  const from = await t.eval(() => window.__o.cellPoint(0)), to = await t.eval(() => window.__o.cellPoint(3));
  await m.move(from.x, from.y);
  await m.down();
  await m.move(to.x, to.y, { steps: 5 });
  await right(to.x - 14, to.y - 14);
  await m.up();
  await t.idle(300);
  check((await ids()) === ids0, '2: a menu opened mid-drag, the release on it without a move: nothing moved');
  await restore();
  await w.keyboard.press('Escape');
  // second line of defence, with the cancel out of the way: a cover put under the release point
  // (and, another time, over the marker) by something that announces nothing
  for (const over of ['the release point', 'the marker']) {
    if (!(await t.eval(() => window.__o.isOpen()))) await openGrid(t);
    await t.eval(() => { window.__o.scroller().scrollTop = 0; window.__o.sync(); window.__o.setSel([]); });
    await m.move(from.x, from.y);
    await m.down();
    await m.move(to.x, to.y, { steps: 5 });
    await t.eval(([over, p]) => {
      const r = window.__o.dnd().marker.getBoundingClientRect(), c = document.createElement('div');
      c.id = '__cover';
      c.style.cssText = `position:fixed;z-index:90;background:#333;${over === 'the marker' ? `left:${r.left - 3}px;top:${r.top - 3}px;width:${r.width + 6}px;height:${r.height + 6}px` : `left:${p.x - 6}px;top:${p.y - 6}px;width:12px;height:12px`}`;
      document.body.appendChild(c);
    }, [over, to]);
    await m.up();
    await t.idle(300);
    await t.eval(() => document.getElementById('__cover')?.remove());
    check((await ids()) === ids0, `2: something over ${over} at the release: nothing moved`);
    await restore();
  }

  // ---------- minors: Delete right after Undo; press-to-press timing ----------
  await t.eval(() => { window.__o.scroller().scrollTop = 0; window.__o.sync(); window.__o.setSel([]); });
  const c6 = await t.eval(() => window.__o.cellPoint(5));
  await m.move(c6.x, c6.y, { steps: 2 });
  await t.idle(60);
  const del = await t.eval(() => { const b = document.querySelector('.org-hover [data-act=del]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
  const count = (k) => w.waitForFunction((k) => window.__ls.doc.pages.length === k, k, { polling: 10, timeout: 2000 }).then(() => true, () => false);
  await m.move(del.x, del.y);
  await m.click(del.x, del.y);
  await count(99);
  await m.move(del.x + 2, del.y);
  await m.click(del.x + 2, del.y);
  await sleep(60);
  const n2 = await t.eval(() => window.__ls.doc.pages.length);
  await t.eval(() => window.__ls.run('undo'));
  await count(100);
  await m.move(del.x, del.y);
  await m.click(del.x, del.y);
  check(n2 === 99 && (await count(99)), 'minor: Delete, its suppressed second press, Undo, Delete again at once: the page goes: ' + n2);
  await restore();
  const p6 = await t.eval(() => window.__o.cellPoint(5));
  await sleep(600);
  await m.move(p6.x, p6.y);
  await m.down();
  await sleep(650);
  await m.up();
  await sleep(100);
  await m.click(p6.x, p6.y);
  await t.idle(200);
  check(await t.eval(() => window.__o.isOpen()), 'minor: a 650 ms press, then a click 100 ms later: no open');
  if (!(await t.eval(() => window.__o.isOpen()))) await openGrid(t);

  // ---------- older: Control-click on a picture (macOS) ----------
  if (process.platform === 'darwin') {
    await sleep(600);
    const c3 = await t.eval(() => window.__o.cellPoint(2));
    for (const start of [[], [2], [2, 3]]) {
      await t.eval((s) => window.__o.setSel(s), start);
      await m.move(c3.x, c3.y);
      await w.keyboard.down('Control');
      await m.click(c3.x, c3.y);
      await w.keyboard.up('Control');
      await t.idle(150);
      const st = await t.eval(() => ({ sel: window.__o.sel().join(), menu: !!document.querySelector('.org-menu'), open: window.__o.isOpen() }));
      check(st.sel === (start.length ? start.join() : '2') && st.menu && st.open, `older: Control-click on page 3 with [${start}] selected: selected, the menu open, nothing toggled: ` + JSON.stringify(st));
      await w.keyboard.press('Escape');
      await t.idle(60);
      if (!(await t.eval(() => window.__o.isOpen()))) await openGrid(t);
    }
  }
  await t.eval(() => window.__o.close());
  await t.idle(200);

  // ---------- older: the keyboard goes to the page view after a jump from a click outside it ----------
  for (const kind of ['sidebar', 'organize', 'rail button', 'toolbar button']) {
    await t.eval(() => { const a = window.__ls; a.setZoom(2); a.goToPage(1); document.getElementById('viewport').focus(); document.getElementById('thumbs').scrollTop = 0; });
    await t.idle(150);
    if (kind === 'organize') {
      await openGrid(t);
      await t.eval(() => { window.__o.scroller().scrollTop = 0; window.__o.sync(); });
      const c = await t.eval(() => window.__o.cellPoint(2));
      await m.dblclick(c.x, c.y);
    } else if (kind === 'sidebar') {
      const c = await t.eval(() => { const r = window.__ls.thumbEl(1).querySelector('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      await m.click(c.x, c.y);
    } else await w.click(kind === 'rail button' ? '#page-nav .pg-step[data-step="1"]' : '#tb-pages .pg-step[data-step="1"]');
    await t.idle(250);
    const b = await t.eval(() => ({ st: document.getElementById('viewport').scrollTop, focus: document.activeElement.id || document.activeElement.tagName, cur: window.__ls.doc.pages.indexOf(window.__ls.current) + 1 }));
    await w.keyboard.press('ArrowDown');
    await t.idle(250);
    const st = await t.eval(() => document.getElementById('viewport').scrollTop);
    check(b.cur > 1 && b.focus === 'viewport' && st > b.st, `older: ArrowDown right after a jump by the ${kind}: the page view scrolls: ` + JSON.stringify({ b, st }));
  }
  // a text field the user is typing in keeps the keyboard (a jump by code meanwhile; Find's bar)
  await w.click('#tb-page-box');
  await w.keyboard.type('7');
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[4], false));
  check((await t.eval(() => document.activeElement.id)) === 'tb-page-box', 'older: a jump meanwhile leaves a page box being typed in its focus');
  await w.keyboard.press('Escape');
  const e1 = t.errors();
  await t.close();
  assert(!e1.length, 'console errors: ' + e1.join('\n'));

  // ---------- 3: a pan released with its last move ----------
  {
    const pdf = await PDFDocument.create();
    for (let i = 0; i < 40; i++) pdf.addPage(i === 0 ? [792, 612] : [612, 792]);
    const fpan = TMP + 'p332-pan.pdf';
    writeFileSync(fpan, await pdf.save());
    const tp = await launch(fpan);
    await tp.idle();
    await tp.win.setViewportSize({ width: 900, height: 600 });
    await tp.idle(300);
    const c2 = await tp.win.context().newCDPSession(tp.win);
    const send = (type, x, y, button, buttons) => c2.send('Input.dispatchMouseEvent', { type, x, y, button, buttons, ...(type !== 'mouseMoved' && { clickCount: 1 }) });
    await tp.eval(() => window.__ls.setZoom(3));
    const snaps = [];
    for (const how of ['hand', 'space']) {
      for (let i = 0; i < 6; i++) {
        const g = await tp.eval((how) => {
          const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect();
          a.setTool(how === 'hand' ? 'hand' : 'move');
          a.goToPage(1);
          v.scrollLeft = 65;
          v.scrollTop = Math.ceil(a.pageRectModel(1).top - r.top + v.scrollTop - v.clientHeight / 3) - 48;
          return { x: r.left + Math.max(50, v.clientWidth / 2), y: r.top + 120 };
        }, how);
        await sleep(120);
        const l0 = await tp.eval(() => document.getElementById('viewport').scrollLeft);
        if (how === 'space') await tp.win.keyboard.down('Space');
        await send('mouseMoved', g.x, g.y, 'none', 0);
        await send('mousePressed', g.x, g.y, 'left', 1);
        await Promise.all([send('mouseMoved', g.x + 110, g.y - 90, 'none', 1), send('mouseReleased', g.x + 110, g.y - 90, 'left', 0)]);
        if (how === 'space') await tp.win.keyboard.up('Space');
        await sleep(200);
        const a = await tp.eval(() => ({ l: document.getElementById('viewport').scrollLeft, cur: window.__ls.doc.pages.indexOf(window.__ls.current) + 1 }));
        if (l0 !== 65 || a.l !== 0 || a.cur !== 2) snaps.push({ how, i, l0, a });
      }
    }
    check(!snaps.length, '3: a fast pan released with its last move stays where the hand left it: ' + JSON.stringify(snaps.slice(0, 3)));
    await tp.close();
  }
  if (bad.length) throw new Error(bad.length + ' checks failed:\n' + bad.join('\n'));
};
