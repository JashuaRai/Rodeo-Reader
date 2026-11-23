// Review round 4 of W5-J (9cf5d7d), one check per item:
//  1 a gap counts only while its marker is drawn inside the visible list: a file or a page
//    released where the marker would lie below the list's bottom edge goes nowhere;
//  2 "open this page" only from two plain presses: a quick ⌘-click or ⇧-click on the page just
//    clicked is the selection's (⌘ deselects, ⇧ keeps it), click / ⌘-click / click opens nothing;
//  3 two windows agree on the sidebar width (a one-page and a 100-page document);
//  older: Find Next / Previous make the match's page current even when no scroll was needed;
//  added while r4 ran: A a fresh narrow cover's horizontal scrollbar drag stands; B a release
//  under Find that came up over a still drag moves nothing; C a menu never opens over its
//  trigger (double-click on More: no picker); D Delete pressed twice with a 2 px move deletes
//  one page; E the sidebar's clipped marker; F a triple click's third press is swallowed.
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
import { install, open as openGrid, labeled } from './lib_organize.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const bad = [];
const check = (c, m) => { if (c) return; if (process.env.P331_SOFT) (bad.push(m), console.log('CHECK FAILED: ' + m.slice(0, 300))); else throw new Error(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default async ({ launch }) => {
  const two = await labeled(TMP + 'p331two.pdf', 'Twofile', 2);
  const file = await makeBig(TMP + 'vec100.pdf', 100, { scanEvery: 0 });
  const t = await launch(file);
  await t.idle();
  await install(t);
  await openGrid(t);
  // 1. eight across; the fifth row's top 6 px showing at the bottom; the pointer 8 px from the
  // left, 4 px above the bottom (in that row's top padding: its marker lies below the edge)
  await t.eval(() => window.__o.setAcross(8));
  const place = () => t.eval(() => { const s = window.__o.scroller(), G = window.__o.geo(); s.scrollTop = 16 + 4 * G.rowH - s.clientHeight + 6; window.__o.sync(); const r = s.getBoundingClientRect(); return { x: r.left + 8, y: r.top + s.clientTop + s.clientHeight - 4 }; });
  let at = await place();
  await t.idle(150);
  await t.eval(() => { if (document.getElementById('__drop')) return; const i = Object.assign(document.createElement('input'), { type: 'file', multiple: true, id: '__drop' }); i.style.display = 'none'; document.body.appendChild(i); });
  await t.win.setInputFiles('#__drop', [two]);
  const fd = await t.eval((at) => {
    const dt = new DataTransfer();
    for (const f of document.getElementById('__drop').files) dt.items.add(f);
    const o = { dataTransfer: dt, bubbles: true, cancelable: true, clientX: at.x, clientY: at.y }, el = document.elementFromPoint(at.x, at.y);
    el.dispatchEvent(new DragEvent('dragover', o));
    const m = document.querySelector('.org-marker'), shown = !m.hidden;
    el.dispatchEvent(new DragEvent('drop', o));
    return { shown };
  }, at);
  await t.idle(800);
  check(!fd.shown && (await t.eval(() => window.__ls.doc.pages.length)) === 100, '1: a file released where its marker would be below the list: no marker, nothing inserted: ' + JSON.stringify(fd));
  // the same for a page drag: pressed on page 1 (scrolled to), then held at that point (the edge
  // scrolling may bring the row in: then the marker shows and the drop is where it shows)
  const ids0 = await t.eval(() => window.__ls.doc.pages.map((p) => p.id).join());
  await t.eval(() => { const s = window.__o.scroller(), G = window.__o.geo(); s.scrollTop = 16 + 4 * G.rowH - s.clientHeight + 6; window.__o.sync(); });
  const src = await t.eval(() => { const s = window.__o.scroller(), G = window.__o.geo(), r = window.__o.scroller().getBoundingClientRect(), g = window.__o.geo(); const y = r.top + 16 + 3 * G.rowH + 10 + G.boxH / 2 - s.scrollTop; return { x: r.left + g.x0 + g.cellW / 2, y }; });
  await t.win.mouse.move(src.x, src.y);
  await t.win.mouse.down();
  await t.win.mouse.move(src.x + 10, src.y + 10, { steps: 3 });
  at = await t.eval(() => { const s = window.__o.scroller(), r = s.getBoundingClientRect(); return { x: r.left + 8, y: r.top + s.clientTop + s.clientHeight - 4 }; });
  await t.win.mouse.move(at.x, at.y, { steps: 4 });
  // released there: a move happens only to a gap whose marker was on screen at the release (the
  // edge scrolling may have brought the row in by then); read at the release itself
  await t.eval(() => window.addEventListener('pointerup', () => { const d = window.__o.dnd(); window.__atUp = { shown: d.shown, on: !!d.markerOnScreen?.(), moved: window.__ls.doc.pages[24]?.id }; }, { capture: true, once: true }));
  await t.win.mouse.up();
  await t.idle(300);
  const pd = await t.eval(() => window.__atUp);
  const ids1 = await t.eval(() => window.__ls.doc.pages.map((p) => p.id).join());
  check(ids1 === ids0 || (pd.shown != null && pd.on), '1: a page released where its marker would be below the list: moved only to a marker on screen: ' + JSON.stringify(pd));
  if (ids1 !== ids0) await t.eval(() => window.__ls.run('undo'));

  // 2. modified second presses are the selection's
  await t.eval(() => { window.__o.setAcross(6); const s = window.__o.scroller(); s.scrollTop = 0; window.__o.sync(); window.__o.setSel([]); });
  await t.idle(150);
  const p6 = await t.eval(() => window.__o.cellPoint(5));
  for (const [mod, want] of [['Meta', ''], ['Shift', '5']]) {
    await t.eval(() => window.__o.setSel([]));
    await t.win.mouse.move(p6.x, p6.y);
    await t.win.mouse.click(p6.x, p6.y);
    await t.win.keyboard.down(mod);
    await t.win.mouse.click(p6.x, p6.y);
    await t.win.keyboard.up(mod);
    await t.idle(200);
    const st = await t.eval(() => ({ open: window.__o.isOpen(), sel: window.__o.sel().join() }));
    check(st.open && st.sel === want, `2: click then ${mod}-click on page 6: the grid stays open, the selection ${want ? 'keeps it' : 'drops it'}: ` + JSON.stringify(st));
    if (!st.open) await openGrid(t);
  }
  // click, ⌘-click, click: no open
  await t.eval(() => window.__o.setSel([]));
  await t.win.mouse.click(p6.x, p6.y);
  await t.win.keyboard.down('Meta');
  await t.win.mouse.click(p6.x, p6.y);
  await t.win.keyboard.up('Meta');
  await t.win.mouse.click(p6.x, p6.y);
  await t.idle(200);
  check(await t.eval(() => window.__o.isOpen()), '2: click, ⌘-click, click: the grid stays open');
  // a triple click opens once (the first two), and the third press lands on the page view
  await t.win.mouse.click(p6.x, p6.y, { clickCount: 1 });
  await t.win.mouse.click(p6.x, p6.y, { clickCount: 2 });
  await t.win.mouse.click(p6.x, p6.y, { clickCount: 3 });
  await t.idle(300);
  check(!(await t.eval(() => window.__o.isOpen())) && (await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current))) === 5, '2: a triple click opens page 6 once');
  await sleep(100);
  const e1 = t.errors();
  await t.close();
  assert(!e1.length, 'console errors: ' + e1.join('\n'));

  // 3. two windows agree on the sidebar width: a one-page and a 100-page document
  const one = await labeled(TMP + 'p331one.pdf', 'Onefile', 1);
  const t3 = await launch(one);
  await t3.idle();
  await t3.eval(() => window.__ls.setSideWidth(132, true));
  const next = t3.app.waitForEvent('window');
  await t3.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((m) => m.label === 'File').submenu.items.find((i) => i.label === 'New Window').click());
  const w2 = await next;
  await w2.waitForFunction(() => !!window.__ls?.features, null, { timeout: 15000 });
  await (await t3.app.browserWindow(w2)).evaluate((w, f) => w.webContents.send('open-path', f), file);
  await w2.waitForFunction(() => window.__ls.doc?.pages.length === 100, null, { timeout: 20000 });
  await sleep(500);
  const g = await t3.eval(() => { const r = document.getElementById('side-grip').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 200 }; });
  await t3.win.mouse.move(g.x, g.y);
  await t3.win.mouse.down();
  await t3.win.mouse.move(g.x - 65, g.y, { steps: 5 });
  await t3.win.mouse.up();
  await sleep(500);
  const w = await t3.eval(() => ({ w: Math.round(document.getElementById('sidebar').getBoundingClientRect().width), stored: localStorage.getItem('sideWidth') }));
  const w2w = await w2.evaluate(() => Math.round(document.getElementById('sidebar').getBoundingClientRect().width));
  check(w.w === w2w && String(w.w) === w.stored, '3: a one-page and a 100-page window agree on the narrowest width, and it is what is saved: ' + JSON.stringify({ w, w2w }));
  await t3.eval(() => window.__ls.setSideWidth(132, true));
  await (await t3.app.browserWindow(w2)).evaluate((w) => w.destroy());
  await sleep(200);
  await t3.close();

  // older: three 612 x 160 pt pages with the same word; 125%; Next, Next, Previous: the page box follows
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 3; i++) pdf.addPage([612, 160]).drawText('NeedleTest', { x: 60, y: 130, size: 12, font });
  const f4 = TMP + 'p331-find.pdf';
  writeFileSync(f4, await pdf.save());
  const t4 = await launch(f4);
  await t4.idle();
  await t4.eval(() => { window.__ls.setZoom(1.25); window.__ls.goToPage(1); });
  await t4.idle(300);
  await t4.eval(() => window.__ls.run('search.find'));
  await t4.idle(200);
  await t4.win.keyboard.type('NeedleTest');
  await t4.idle(1500);
  const seen = [];
  for (const c of ['search.next', 'search.next', 'search.prev']) {
    await t4.eval((c) => window.__ls.run(c), c);
    await t4.idle(400);
    seen.push(await t4.eval(() => [document.getElementById('tb-page-box').value, document.getElementById('nav-page-box').value].join('/')));
  }
  check(seen.join() === '2/2,3/3,2/2', 'older: Find Next, Next, Previous with the matches in view: the page box follows the match: ' + seen);
  await t4.close();
  // ---------- the items added while review r4 ran ----------
  // A. a fresh narrow cover: the lock leaves a horizontal scrollbar drag alone
  {
    const pdf2 = await PDFDocument.create();
    pdf2.addPage([110, 792]);
    pdf2.addPage([3500, 792]);
    const fa = TMP + 'p331-cover.pdf';
    writeFileSync(fa, await pdf2.save());
    const ta = await launch(fa);
    await ta.idle(300);
    const sb = await ta.eval(() => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(); return { h: v.offsetHeight - v.clientHeight - v.clientTop * 2, y: r.top + v.clientTop + v.clientHeight, x: r.left + v.clientLeft, w: v.clientWidth, sw: v.scrollWidth, l: v.scrollLeft }; });
    if (sb.h >= 6) {
      const tx = sb.x + ((sb.l + sb.w / 2) / sb.sw) * sb.w;
      await ta.win.mouse.move(tx, sb.y + sb.h / 2);
      await ta.win.mouse.down();
      await ta.win.mouse.move(sb.x + 2, sb.y + sb.h / 2, { steps: 4 });
      await ta.win.mouse.up();
    } else await ta.eval(() => (document.getElementById('viewport').scrollLeft = 0));
    await ta.idle(300);
    const l = await ta.eval(() => document.getElementById('viewport').scrollLeft);
    check(l === 0, `A: a fresh narrow cover, the horizontal scrollbar dragged to the left end (${sb.h >= 6 ? 'the thumb' : 'set'}): it stays there: ` + JSON.stringify({ sb, l }));
    await ta.close();
  }
  // B, C, D in the grid; E in the sidebar; F, the tail of a triple click
  {
    const fb = await makeBig(TMP + 'vec120.pdf', 120, { scanEvery: 0 });
    const tb = await launch(fb);
    await tb.idle();
    await install(tb);
    await openGrid(tb);
    await tb.eval(() => { window.__o.setAcross(6); window.__o.scroller().scrollTop = 0; window.__o.sync(); window.__o.setSel([]); });
    await tb.idle(150);
    const ids = () => tb.eval(() => window.__ls.doc.pages.map((p) => p.id).join());
    // B: a drag held still where Find then comes up over the pointer: the release moves nothing
    const ids0 = await ids();
    const c1 = await tb.eval(() => window.__o.cellPoint(0));
    const fbPt = await tb.eval(() => { const s = window.__o.scroller().getBoundingClientRect(); return { x: s.right - 310, y: s.top + 3 }; });
    await tb.win.mouse.move(c1.x, c1.y);
    await tb.win.mouse.down();
    await tb.win.mouse.move(c1.x + 10, c1.y + 10, { steps: 3 });
    await tb.win.mouse.move(fbPt.x, fbPt.y, { steps: 5 });
    // (its command only cancels a held drag, review r6: here Find comes up without one, the second line of defence)
    await tb.eval(() => window.__ls.commands['search.find']());
    await tb.idle(300);
    const covered = await tb.eval((p) => !!document.elementFromPoint(p.x, p.y)?.closest('#find-bar'), fbPt);
    await tb.win.mouse.up();
    await tb.idle(300);
    check(covered, 'B (setup): the Find bar covers the point the drag is held at: ' + JSON.stringify(fbPt));
    check((await ids()) === ids0, 'B: Find came up over a still drag; the release there moved nothing');
    await tb.eval(() => window.__ls.run('search.close'));
    if ((await ids()) !== ids0) await tb.eval(() => window.__ls.run('undo'));
    // C: More near the bottom of the window, double-clicked: no file picker, no change
    await tb.app.evaluate(({ dialog }) => { globalThis.__pickerCalls = 0; dialog.showOpenDialog = async () => (globalThis.__pickerCalls++, { canceled: true, filePaths: [] }); });
    await tb.eval(() => { const s = window.__o.scroller(), G = window.__o.geo(); s.scrollTop = 16 + 2 * G.rowH + G.rowH - s.clientHeight - 2 + 43; window.__o.sync(); });
    await tb.idle(150);
    const vis = await tb.eval(() => { const s = window.__o.scroller(), G = window.__o.geo(), r = s.getBoundingClientRect(); const rows = Math.floor((s.scrollTop + s.clientHeight - 16) / G.rowH) - 1; const i = rows * 6 + 1; return i; });
    const cp = await tb.eval((i) => window.__o.cellPoint(i), vis);
    await tb.win.mouse.move(cp.x, cp.y, { steps: 2 });
    await tb.idle(60);
    const more = await tb.eval(() => { const b = document.querySelector('.org-hover button[data-act="more"]'); if (!b || window.__o.hover() < 0) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, fromBottom: innerHeight - r.bottom }; });
    if (more) {
      await tb.win.mouse.move(more.x, more.y, { steps: 2 });
      await tb.win.mouse.dblclick(more.x, more.y);
      await tb.idle(400);
      const calls = await tb.app.evaluate(() => globalThis.__pickerCalls);
      const menuBelowTrigger = await tb.eval((y) => { const m = document.querySelector('.org-menu'); return !m || m.getBoundingClientRect().bottom <= y - 4 || m.getBoundingClientRect().top >= y + 4; }, more.y);
      check(calls === 0 && (await ids()) === ids0 && menuBelowTrigger, 'C: a double-click on More near the window\'s bottom: no picker, nothing changed, the menu clear of its trigger: ' + JSON.stringify({ more, calls }));
      await tb.win.keyboard.press('Escape');
      await tb.eval(() => { if (!window.__o.isOpen()) window.__ls.run('organize.toggle'); });
      await tb.idle(200);
    } else check(false, 'C: no More control to double-click (setup)');
    // D: Delete double-clicked with a 2 px move between the presses: one page gone
    await tb.eval(() => { const s = window.__o.scroller(); s.scrollTop = 0; window.__o.sync(); window.__o.setSel([]); });
    await tb.idle(150);
    const c6 = await tb.eval(() => window.__o.cellPoint(5));
    await tb.win.mouse.move(c6.x, c6.y, { steps: 2 });
    await tb.idle(60);
    const del = await tb.eval(() => { const r = document.querySelector('.org-hover button[data-act="del"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await tb.win.mouse.move(del.x, del.y, { steps: 2 });
    await tb.win.mouse.click(del.x, del.y);
    await tb.win.mouse.move(del.x + 2, del.y);
    await tb.win.mouse.click(del.x + 2, del.y);
    await tb.idle(400);
    check((await tb.eval(() => window.__ls.doc.pages.length)) === 119 && (await tb.eval(() => window.__o.isOpen())), 'D: Delete pressed twice at double-click speed with a 2 px move: one page gone, the grid open: ' + (await tb.eval(() => window.__ls.doc.pages.length)));
    await tb.eval(async () => { const a = window.__ls; while (a.doc.pages.length < 120) await a.commands.undo(); });
    await tb.idle(200);
    await tb.eval(() => window.__o.close());
    await tb.idle(300);
    // E: the sidebar: a file dropped 15 px under the list's top where the gap's marker lies above it
    await tb.eval(() => { const th = document.getElementById('thumbs'), L = window.__ls.thumbLayout(); th.scrollTop = L.tops[9] + 20; });
    await tb.idle(200);
    const e1 = await tb.eval(() => { const r = document.getElementById('thumbs').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 15 }; });
    await tb.eval(() => { if (document.getElementById('__drop')) return; const i = Object.assign(document.createElement('input'), { type: 'file', multiple: true, id: '__drop' }); i.style.display = 'none'; document.body.appendChild(i); });
    await tb.win.setInputFiles('#__drop', [two]);
    const shown = await tb.eval((at) => {
      const dt = new DataTransfer();
      for (const f of document.getElementById('__drop').files) dt.items.add(f);
      const o = { dataTransfer: dt, bubbles: true, cancelable: true, clientX: at.x, clientY: at.y }, el = document.elementFromPoint(at.x, at.y);
      el.dispatchEvent(new DragEvent('dragover', o));
      const d = window.__lsSidebar.dnd(), s = { gap: d.shown, on: d.markerOnScreen?.() };
      el.dispatchEvent(new DragEvent('drop', o));
      return s;
    }, e1);
    await tb.idle(800);
    const n = await tb.eval(() => window.__ls.doc.pages.length);
    check(shown.gap == null && n === 120, 'E: a file dropped in the sidebar where its marker would be above the list: no marker, nothing inserted: ' + JSON.stringify({ shown, n }));
    if (n !== 120) await tb.eval(() => window.__ls.run('undo'));
    // F: 900 x 600, the sidebar on the left, 12 across: a triple click 3 px inside page 2's
    // picture opens page 2, and the third press doesn't reach the sidebar under it
    await tb.win.setViewportSize({ width: 900, height: 600 });
    await tb.eval(() => { window.__ls.goToPage(1); document.getElementById('thumbs').scrollTop = 0; });
    await openGrid(tb);
    await tb.eval(() => { window.__o.setAcross(12); window.__o.scroller().scrollTop = 0; window.__o.sync(); window.__o.setSel([]); });
    await tb.idle(200);
    const p2 = await tb.eval(() => { const c = [...document.querySelectorAll('.org-cell')].find((e) => e.querySelector('span').textContent === '2').querySelector('.org-box').getBoundingClientRect(); return { x: c.left + 3, y: c.top + c.height / 2 }; });
    await tb.win.mouse.move(p2.x, p2.y);
    await tb.win.mouse.click(p2.x, p2.y, { clickCount: 1 });
    await tb.win.mouse.click(p2.x, p2.y, { clickCount: 2 });
    await tb.win.mouse.click(p2.x, p2.y, { clickCount: 3 });
    await tb.idle(400);
    const f = await tb.eval(() => ({ open: window.__o.isOpen(), cur: window.__ls.doc.pages.indexOf(window.__ls.current) + 1 }));
    check(!f.open && f.cur === 2, 'F: a triple click opens page 2 and the third press goes nowhere: ' + JSON.stringify(f));
    await tb.eval(() => window.__o.setAcross(6)); // (remembered: the default back for later scenarios)
    await tb.win.setViewportSize({ width: 1440, height: 900 });
    await tb.close();
  }
  if (bad.length) throw new Error(bad.length + ' checks failed:\n' + bad.join('\n'));
};
