// Review round 3 of W5-J (2d9c985), one check per finding:
//  M1 a drop commits the gap its marker shows, the marker following the list as it scrolls under
//     a still pointer (Finder files and page drags, grid and sidebar, top and bottom edge);
//  M2/M3 the lock: code that scrolls records where it left the view, every other scroll is the
//     user's for as long as it lasts; locked, the current page comes from the vertical position
//     alone and the sideways rule brings it in; a matrix over a file alternating very wide, very
//     narrow and very short pages, at 100, 200 and 400%, from far left and far right, by wheel in
//     small and large steps, slow and fast scrollbar drags, a track click, Page Down, a jump then
//     a wheel step back;
//  M4 "open this page" only from two presses on the same page's picture, none on a control:
//     a double-click on Delete deletes one page and leaves the grid open, on every control and
//     the gap's +;
//  M5 the sidebar's edge grip has its own room: a click 2 px inside a thumbnail's edge selects it,
//     docked left and right, at 100 px;
//  minors: the + inside its gap; the title-bar sidebar button hides what Find showed; older:
//  the grid's scrollbar gutter is stable, the hover controls stay;
//  PAN (after r3): a Hand or Space pan holds both axes, the rule waits until the next scroll.
import { writeFileSync, rmSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
import { install, open as openGrid, labeled } from './lib_organize.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const bad = [];
const check = (c, m) => { if (c) return; if (process.env.P330_SOFT) (bad.push(m), console.log('CHECK FAILED: ' + m.slice(0, 300))); else throw new Error(m); };
const skip = (k) => (process.env.P330_SKIP || '').split(',').includes(k);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sized(name, sizes) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  sizes.forEach(([w, h], i) => pdf.addPage([w, h]).drawText(`Page ${i + 1}`, { x: 4, y: h - 12, size: 8, font }));
  const f = TMP + name;
  writeFileSync(f, await pdf.save());
  return f;
}
// a Finder drag held still over a point while the list scrolls under it, then the drop there
async function fileDragScrolled(t, paths, at, scroller, dy) {
  await t.eval(() => {
    if (document.getElementById('__drop')) return;
    const i = Object.assign(document.createElement('input'), { type: 'file', multiple: true, id: '__drop' });
    i.style.display = 'none';
    document.body.appendChild(i);
  });
  await t.win.setInputFiles('#__drop', paths);
  return t.eval(async ([at, scroller, dy]) => {
    const dt = new DataTransfer();
    for (const f of document.getElementById('__drop').files) dt.items.add(f);
    const o = { dataTransfer: dt, bubbles: true, cancelable: true, clientX: at.x, clientY: at.y };
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    document.elementFromPoint(at.x, at.y).dispatchEvent(new DragEvent('dragover', o));
    await frame();
    const s = document.querySelector(scroller), before = s.scrollTop;
    for (let k = 0; k < 6; k++) { s.scrollTop += dy / 6; await frame(); } // (the list scrolling under the still pointer)
    const dnd = scroller === '#thumbs' ? window.__lsSidebar.dnd() : window.__lsOrganize.dnd();
    const shown = dnd.shown, marker = !dnd.marker.hidden;
    document.elementFromPoint(at.x, at.y).dispatchEvent(new DragEvent('drop', o));
    return { shown, marker, scrolled: s.scrollTop - before };
  }, [at, scroller, dy]);
}

export default async ({ launch }) => {
  const two = await labeled(TMP + 'p330two.pdf', 'Twofile', 2);
  // ---------- M1: grid and sidebar, files and page drags, the list scrolling under the pointer ----------
  if (!skip('M1')) {
    const file = await makeBig(TMP + 'vec100.pdf', 100, { scanEvery: 0 });
    const t = await launch(file);
    await t.idle();
    await install(t);
    await openGrid(t);
    await t.eval(() => { window.__o.setAcross(8); window.__o.scroller().scrollTop = 0; window.__o.sync(); });
    await t.idle(200);
    const key0 = await t.eval(() => window.__ls.doc.pages[0].source.key);
    const firstNew = () => t.eval((k) => window.__ls.doc.pages.findIndex((p) => p.source.key !== k), key0);
    for (const edge of ['bottom', 'top']) {
      if (edge === 'top') await t.eval(() => { const s = window.__o.scroller(); s.scrollTop = 3000; window.__o.sync(); });
      const at = await t.eval((edge) => { const r = window.__o.scroller().getBoundingClientRect(); return { x: r.left + 8, y: edge === 'bottom' ? r.bottom - 12 : r.top + 12 }; }, edge);
      const r = await fileDragScrolled(t, [two], at, '.org-scroll', edge === 'bottom' ? 333 : -333);
      await t.win.waitForFunction(() => window.__ls.doc.pages.length === 102, null, { timeout: 15000 }).catch(() => {});
      await t.idle(300);
      const idx = await firstNew();
      check(r.marker && Math.abs(r.scrolled) > 300 && idx === r.shown, `M1 grid, file held at the ${edge} while the list scrolled: inserted at the gap the marker showed: ` + JSON.stringify({ r, idx }));
      await t.eval(() => window.__ls.run('undo'));
      await t.idle(300);
    }
    // a page drag held at the bottom edge while the grid scrolls by itself, then released
    await t.eval(() => { const s = window.__o.scroller(); s.scrollTop = 0; window.__o.sync(); window.__o.setSel([]); });
    const c = await t.eval(() => window.__o.cellPoint(1));
    const bottom = await t.eval(() => { const r = window.__o.scroller().getBoundingClientRect(); return { x: r.left + 200, y: r.bottom - 10 }; });
    await t.win.mouse.move(c.x, c.y);
    await t.win.mouse.down();
    await t.win.mouse.move(c.x + 10, c.y + 10, { steps: 3 });
    await t.win.mouse.move(bottom.x, bottom.y, { steps: 6 });
    await sleep(700);
    const shown = await t.eval(() => { const d = window.__o.dnd(), g = d.shown, p = window.__ls.doc.pages; return { g, before: g == null ? null : p.slice(g).find((x, k) => x !== p[1])?.id, moved: p[1].id }; });
    await t.win.mouse.up();
    await t.idle(300);
    const ord = await t.eval(() => window.__ls.doc.pages.map((p) => p.id));
    check(shown.g != null && ord[ord.indexOf(shown.moved) + 1] === shown.before, 'M1 grid, a page held at the bottom while the grid scrolled: dropped where the marker was: ' + JSON.stringify(shown));
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(300);
    await t.eval(() => window.__o.close());
    await t.idle(300);
    // the sidebar: a file held 12 px above its bottom edge while the list scrolls to a place that
    // decides the outcome: 30 px under page 13's top, its upper half: gap 12, its marker 7 px above
    // the picture and in view, so it goes in at 12; or 100 px under it, its lower half: gap 13, its
    // marker below the list's edge, so no marker and nothing inserted
    for (const [into, want] of [[30, 12], [100, null]]) {
      await t.eval(() => (document.getElementById('thumbs').scrollTop = 0));
      await t.idle(100);
      const sat = await t.eval((into) => { const th = document.getElementById('thumbs'), r = th.getBoundingClientRect(), y = r.bottom - 12; return { x: r.left + r.width / 2, y, dy: window.__ls.thumbLayout().tops[12] + into - (y - r.top - th.clientTop) }; }, into);
      const sr = await fileDragScrolled(t, [two], sat, '#thumbs', sat.dy);
      if (want != null) await t.win.waitForFunction(() => window.__ls.doc.pages.length === 102, null, { timeout: 15000 }).catch(() => {});
      else await sleep(1200);
      await t.idle(300);
      const sIdx = await firstNew();
      check(Math.abs(sr.scrolled - sat.dy) < 5 && sr.shown === want && sr.marker === (want != null) && sIdx === (want ?? -1), `M1 sidebar, a file held at the bottom while the list scrolled, ${into} px into page 13: ${want == null ? 'no marker, nothing inserted' : 'inserted at gap ' + want}: ` + JSON.stringify({ sat, sr, idx: sIdx }));
      if (sIdx !== -1) await t.eval(() => window.__ls.run('undo'));
      await t.idle(300);
    }
    const e = t.errors();
    await t.close();
    assert(!e.length, 'console errors: ' + e.join('\n'));
  }

  // ---------- M2/M3: the lock over alternating widths ----------
  if (!skip('M2')) {
    // the reviewer's two cases first
    const f3 = await sized('p330-three.pdf', [[1000, 792], [110, 792], [1000, 60]]);
    const t = await launch(f3);
    await t.idle();
    const at3 = () => t.eval(() => {
      const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(), y = r.top + v.clientTop + v.clientHeight / 3;
      let k = a.doc.pages.findIndex((p, i) => a.pageRectModel(i).bottom > y);
      if (k < 0) k = a.doc.pages.length - 1;
      const i = a.doc.pages.indexOf(a.current), b = a.pageRectModel(i), L = r.left + v.clientLeft, R = L + v.clientWidth;
      return { anchor: k + 1, cur: i + 1, shown: Math.max(0, Math.min(b.right, R) - Math.max(b.left, L)), need: Math.min(b.width, v.clientWidth / 3), box: document.getElementById('nav-page-box').value };
    });
    await t.eval(() => { window.__ls.setZoom(4); window.__ls.goToPage(1); });
    await t.idle(300);
    await t.eval(() => (document.getElementById('viewport').scrollLeft = 0));
    await t.idle(100);
    await t.eval(() => { const e = document.getElementById('nav-page-box'); e.focus(); e.select(); });
    await t.win.keyboard.type('3');
    await t.win.keyboard.press('Enter');
    await t.idle(300);
    const vp = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { x: r.left + 300, y: r.top + 300 }; });
    await t.win.mouse.move(vp.x, vp.y);
    for (let k = 0; k < 8; k++) (await t.win.mouse.wheel(0, -80), await t.idle(30));
    await t.idle(300);
    let s = await at3();
    check(s.cur === s.anchor && s.shown >= s.need - 1.5 && s.box === String(s.cur), 'M2: a jump to the short last page, then 640 px up: the page at the anchor height is current, shown, and in the box: ' + JSON.stringify(s));
    await t.close();
    // the scrollbar thumb dragged steadily (or, without classic scrollbars, the same steady scroll)
    const f5 = await sized('p330-five.pdf', [[1000, 792], [1000, 792], [110, 792], [1000, 792], [1000, 792]]);
    const t5 = await launch(f5);
    await t5.idle();
    await t5.eval(() => { window.__ls.setZoom(4); window.__ls.goToPage(1); });
    await t5.idle(300);
    await t5.eval(() => (document.getElementById('viewport').scrollLeft = 0));
    await t5.idle(100);
    const target = await t5.eval(() => { const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(); return v.scrollTop + a.pageRectModel(2).top - r.top + a.pageRectModel(2).height / 2 - v.clientHeight / 3; });
    const sb = await t5.eval(() => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(); return { w: v.offsetWidth - v.clientWidth - v.clientLeft * 2, x: r.left + v.clientLeft + v.clientWidth, top: r.top, h: v.clientHeight, sh: v.scrollHeight }; });
    if (sb.w >= 6) {
      const thumbY = sb.top + 5, endY = sb.top + (target / sb.sh) * sb.h + 5;
      await t5.win.mouse.move(sb.x + sb.w / 2, thumbY);
      await t5.win.mouse.down();
      for (let k = 1; k <= 40; k++) (await t5.win.mouse.move(sb.x + sb.w / 2, thumbY + ((endY - thumbY) * k) / 40), await sleep(50));
      await t5.win.mouse.up();
    } else {
      await t5.eval(async (target) => { const v = document.getElementById('viewport'); for (let k = 1; k <= 40; k++) { v.scrollTop = (target * k) / 40; await new Promise((r) => setTimeout(r, 50)); } }, target);
    }
    await t5.idle(400);
    s = await t5.eval(() => {
      const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(), i = a.doc.pages.indexOf(a.current), b = a.pageRectModel(i), L = r.left + v.clientLeft, R = L + v.clientWidth;
      return { cur: i + 1, shown: Math.max(0, Math.min(b.right, R) - Math.max(b.left, L)), need: Math.min(b.width, v.clientWidth / 3), box: document.getElementById('nav-page-box').value };
    });
    check(s.cur === 3 && s.shown >= s.need - 1.5 && s.box === '3', `M3: a steady 2 s scrollbar drag to the middle of page 3 (${sb.w >= 6 ? 'the thumb' : 'stepped'}): page 3 current, shown, in the box: ` + JSON.stringify(s));
    await t5.close();

    // the matrix
    const sizes = [[1000, 792], [110, 792], [1000, 60], [110, 792], [1000, 792], [1000, 60], [110, 792], [1000, 792], [110, 792]];
    const fm = await sized('p330-matrix.pdf', sizes);
    const tm = await launch(fm);
    await tm.idle();
    const vpc = await tm.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { x: r.left + 300, y: r.top + 300 }; });
    await tm.win.mouse.move(vpc.x, vpc.y);
    const rest = () => tm.eval(() => {
      const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(), y = r.top + v.clientTop + v.clientHeight / 3;
      // the page at the anchor height (in a gap: the nearer one), from the layout model
      let k = -1, best = Infinity;
      a.doc.pages.forEach((p, i) => { const b = a.pageRectModel(i), d = y < b.top ? b.top - y : y > b.bottom ? y - b.bottom : 0; if (d < best) (best = d), (k = i); });
      const i = a.doc.pages.indexOf(a.current), b = a.pageRectModel(i), L = r.left + v.clientLeft, R = L + v.clientWidth;
      return { anchor: k + 1, cur: i + 1, shown: Math.max(0, Math.min(b.right, R) - Math.max(b.left, L)), need: Math.min(b.width, v.clientWidth / 3), box: document.getElementById('nav-page-box').value, st: v.scrollTop, sl: v.scrollLeft };
    });
    const anchorPage = () => rest().then((r) => r.anchor);
    const methods = {
      wheelSmall: async (n) => { for (let k = 0; k < 400 && (k === 0 || (await anchorPage()) < n); k++) await tm.win.mouse.wheel(0, 40); },
      wheelBig: async (n) => { for (let k = 0; k < 100 && (k === 0 || (await anchorPage()) < n); k++) await tm.win.mouse.wheel(0, 400); },
      dragSlow: (n) => tm.eval(async (n) => { const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(), y = r.top + v.clientHeight / 3; for (let k = 0; k < 600 && (k === 0 || a.pageRectModel(n - 1).top > y); k++) { v.scrollTop += 25; await new Promise((q) => requestAnimationFrame(q)); } }, n),
      dragFast: (n) => tm.eval(async (n) => { const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(), y = r.top + v.clientHeight / 3; for (let k = 0; k < 100 && (k === 0 || a.pageRectModel(n - 1).top > y); k++) { v.scrollTop += 600; await new Promise((q) => requestAnimationFrame(q)); } }, n),
      track: (n) => tm.eval(async (n) => { const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(), y = r.top + v.clientHeight / 3; for (let k = 0; k < 100 && (k === 0 || a.pageRectModel(n - 1).top > y); k++) { v.scrollTop += v.clientHeight * 0.875; await new Promise((q) => requestAnimationFrame(q)); } }, n),
      pageDown: async () => { await tm.eval(() => document.getElementById('viewport').focus()); await tm.win.keyboard.press('PageDown'); },
      jumpBack: async (n) => { await tm.eval((n) => window.__ls.goToPage(n), n); await tm.idle(150); await tm.win.mouse.move(vpc.x, vpc.y); await tm.win.mouse.wheel(0, -40); },
    };
    let fails = 0, firstFail = '';
    for (const z of [1, 2, 4]) {
      for (const start of ['left', 'right']) {
        for (let i = 1; i < sizes.length - 1; i++) {
          for (const [name, go] of Object.entries(methods)) {
            await tm.eval(([z, i]) => { const a = window.__ls; if (Math.abs(a.zoom - z) > 1e-6) a.setZoom(z); a.goToPage(i); }, [z, i]);
            await tm.idle(120);
            await tm.eval((start) => { const v = document.getElementById('viewport'); v.scrollLeft = start === 'left' ? 0 : v.scrollWidth; }, start);
            await tm.idle(80);
            await tm.win.mouse.move(vpc.x, vpc.y);
            const cur0 = (await rest()).cur; // (the sideways start is a user scroll: the current page may already be the next)
            await go(i + 1);
            await tm.idle(250);
            const r = await rest();
            // (Page Down is a jump: the page it asked for is current while it shows, a short one too,
            // even when the page at the anchor height is the next; every other way is a user scroll)
            const want = name === 'pageDown' ? Math.min(sizes.length, cur0 + 1) : r.anchor;
            const ok = r.cur === want && r.shown >= r.need - 1.5 && r.box === String(r.cur);
            if (!ok) (fails++, (firstFail ||= JSON.stringify({ z, start, from: i, name, r })));
          }
        }
      }
    }
    check(!fails, `M2/M3 matrix: ${fails} rests where the current page wasn't the one at the anchor height, shown by the rule and in the box: ` + firstFail);
    const e = tm.errors();
    await tm.close();
    assert(!e.length, 'console errors: ' + e.join('\n'));
  }

  // ---------- M4, minors and older in the grid; M5 in the sidebar ----------
  if (!skip('M4')) {
    const file = await makeBig(TMP + 'vec60.pdf', 60, { scanEvery: 0 });
    const userData = TMP + 'profile-p330';
    rmSync(userData, { recursive: true, force: true });
    const t = await launch(file, { userData });
    await t.idle();
    await install(t);
    await openGrid(t);
    await t.eval(() => { window.__o.setAcross(6); window.__o.scroller().scrollTop = 0; window.__o.sync(); });
    await t.idle(200);
    const n = () => t.eval(() => window.__ls.doc.pages.length);
    const hoverOn = async (i) => { const c = await t.eval((i) => window.__o.cellPoint(i), i); await t.win.mouse.move(20, 70); await t.win.mouse.move(c.x, c.y, { steps: 3 }); await t.idle(60); };
    const ctl = (k) => t.eval((k) => { const r = document.querySelector(`.org-hover button[data-act="${k}"]`).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, k);
    // double-click on each control: never "open this page"; Delete takes one page (the second
    // click lands on the next page's picture: a plain selection)
    for (const k of ['del', 'left', 'right', 'more']) {
      await hoverOn(5);
      const c = await ctl(k);
      const n0 = await n();
      await t.win.mouse.dblclick(c.x, c.y);
      await t.idle(400);
      const st = await t.eval(() => ({ open: window.__o.isOpen(), rot: window.__ls.doc.pages.map((p) => p.userRotation).filter(Boolean) }));
      if (k === 'del') check(st.open && (await n()) === n0 - 1, 'M4: double-click on Delete: one page gone, the grid still open: ' + JSON.stringify([st, await n()]));
      else check(st.open, `M4: double-click on ${k}: the grid stays open: ` + JSON.stringify(st));
      await t.win.keyboard.press('Escape').catch(() => {});
      if (!(await t.eval(() => window.__o.isOpen()))) await openGrid(t);
      await t.eval(async () => { const a = window.__ls; for (let k = 0; k < 3 && (a.doc.pages.length !== 60 || a.doc.pages.some((p) => p.userRotation)); k++) await a.commands.undo(); });
      await t.idle(200);
    }
    // the gap's +: a double-click opens no page; the + itself lies inside the gap
    await t.eval(() => { window.__o.scroller().scrollTop = 0; window.__o.sync(); });
    const gp = await t.eval(() => window.__o.gapPoint(3));
    await t.win.mouse.move(gp.x, gp.y, { steps: 2 });
    await t.idle(50);
    const plus = await t.eval(() => { const p = document.querySelector('.org-plus'), r = p.getBoundingClientRect(), cells = [...document.querySelectorAll('.org-cell')].filter((e) => ['3', '4'].includes(e.querySelector('span').textContent)).map((e) => e.querySelector('.org-box').getBoundingClientRect()); return { shown: !p.hidden, r: [r.left, r.right], left: cells[0]?.right, right: cells[1]?.left }; });
    await t.win.mouse.dblclick(gp.x, gp.y);
    await t.idle(300);
    check(plus.shown && (await t.eval(() => window.__o.isOpen())), 'M4: a double-click on the + opens no page: ' + JSON.stringify(plus));
    await t.win.keyboard.press('Escape');
    // a real double-click on a picture still opens it; one whose second press lands on another page (the first page went) doesn't
    await t.eval(() => window.__o.setSel([]));
    await t.win.mouse.move(20, 70);
    const p9 = await t.eval(() => window.__o.cellPoint(8));
    await t.win.mouse.click(p9.x, p9.y);
    await t.eval(async () => { const a = window.__ls; await a.features.pageOps.deletePages([a.doc.pages[8]]); });
    await t.idle(100);
    await t.win.mouse.click(p9.x, p9.y);
    await t.idle(300);
    check(await t.eval(() => window.__o.isOpen()), 'M4: two quick clicks whose page slid away between them: no open');
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(300);
    await t.win.mouse.move(20, 70);
    const p7 = await t.eval(() => window.__o.cellPoint(6));
    await t.win.mouse.dblclick(p7.x, p7.y);
    await t.idle(400);
    check(!(await t.eval(() => window.__o.isOpen())) && (await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current))) === 6, 'M4: a double-click on page 7\'s picture opens it');
    // minor: 900 x 600, 12 across: half a pixel inside page 1's right edge is page 1's (the + stays in the gap)
    await openGrid(t);
    await t.win.setViewportSize({ width: 900, height: 600 });
    await t.eval(() => { window.__o.setAcross(12); window.__o.scroller().scrollTop = 0; window.__o.sync(); window.__o.setSel([]); });
    await t.idle(200);
    const e1 = await t.eval(() => { const c = [...document.querySelectorAll('.org-cell')].find((e) => e.querySelector('span').textContent === '1').querySelector('.org-box').getBoundingClientRect(); return { x: c.right - 0.5, y: c.top + c.height / 2 }; });
    await t.win.mouse.move(20, 70);
    await t.win.mouse.move(e1.x, e1.y, { steps: 3 });
    await t.win.mouse.click(e1.x, e1.y);
    await t.idle(200);
    const st1 = await t.eval(() => ({ sel: window.__o.sel().join(), menu: !!document.querySelector('.org-menu'), open: window.__o.isOpen() }));
    check(st1.sel === '0' && !st1.menu && st1.open, 'minor: half a pixel inside page 1\'s right edge: page 1 selected, no insert menu: ' + JSON.stringify(st1));
    // older: 1440 x 900, 35 pages... (here 60) at ten across: the scrollbar's room is stable, the controls stay
    await t.win.setViewportSize({ width: 1440, height: 900 });
    await t.eval(() => { window.__o.setAcross(10); window.__o.scroller().scrollTop = 0; window.__o.sync(); });
    await t.idle(300);
    await hoverOn(0);
    const ws = await t.eval(async () => { const out = []; for (let k = 0; k < 10; k++) { out.push(window.__o.scroller().clientWidth); await new Promise((r) => requestAnimationFrame(r)); } return out; });
    await sleep(400);
    check(new Set(ws).size === 1 && (await t.eval(() => window.__o.hover())) === 0, 'older: the grid\'s width is stable and the hover controls stay: ' + JSON.stringify(ws));
    await t.eval(() => window.__o.setAcross(6));
    await t.eval(() => window.__o.close());
    await t.idle(300);

    // M5: the sidebar at 100 px, docked left then right: a click 2 px inside a picture's document-facing edge selects it
    for (const side of ['left', 'right']) {
      await t.eval((side) => { window.__ls.run('sidebar.' + side); window.__ls.setSideWidth(100); document.getElementById('thumbs').scrollTop = 0; window.__ls.goToPage(1); }, side);
      await t.idle(300);
      const pt = await t.eval((side) => { const c = window.__ls.thumbEl(1).querySelector('canvas').getBoundingClientRect(); const x = side === 'left' ? c.right - 2 : c.left + 2, y = c.top + c.height / 2; return { x, y, inThumb: !!document.elementFromPoint(x, y)?.closest('.thumb') }; }, side);
      const w0 = await t.eval(() => Math.round(document.getElementById('sidebar').getBoundingClientRect().width));
      await t.win.mouse.click(pt.x, pt.y);
      await t.idle(200);
      const st = await t.eval(() => ({ cur: window.__ls.doc.pages.indexOf(window.__ls.current) + 1, sel: window.__ls.selectedPages().map((p) => window.__ls.doc.pages.indexOf(p) + 1).join() }));
      await t.win.mouse.dblclick(pt.x, pt.y);
      await t.idle(200);
      const w = await t.eval(() => Math.round(document.getElementById('sidebar').getBoundingClientRect().width));
      check(pt.inThumb && st.cur === 2 && st.sel === '2' && w === w0 && w0 <= 152, `M5 docked ${side}, at its narrowest (${w0} px: a thumbnail beside the list's scrollbar): 2 px inside page 2's picture edge: selected, current, the width unchanged: ` + JSON.stringify({ pt, st, w, w0 }));
    }
    await t.eval(() => { window.__ls.run('sidebar.left'); window.__ls.setSideWidth(132, true); });
    // minor: two windows, the sidebar hidden, Find's results in one: its title-bar button hides them; the other stays hidden
    await t.eval(() => window.__ls.run('sidebar.toggle'));
    await t.idle(200);
    const next = t.app.waitForEvent('window');
    await t.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((m) => m.label === 'File').submenu.items.find((i) => i.label === 'New Window').click());
    const w2 = await next;
    await w2.waitForFunction(() => !!window.__ls?.features, null, { timeout: 15000 });
    await t.eval(() => window.__ls.run('search.results'));
    await sleep(400);
    await t.eval(() => document.querySelector('#side-head .side-hide').click());
    await sleep(400);
    const m = await t.eval(() => ({ hidden: document.getElementById('main').classList.contains('side-hidden'), stored: localStorage.getItem('sideHidden') }));
    const w2h = await w2.evaluate(() => document.getElementById('main').classList.contains('side-hidden'));
    check(m.hidden && m.stored === '1' && w2h, 'minor: the button of the list hides what Find showed, and the other window stays hidden: ' + JSON.stringify([m, w2h]));
    await t.eval(() => { window.__ls.run('search.close'); });
    await (await t.app.browserWindow(w2)).evaluate((w) => w.destroy());
    await sleep(200);
    await t.eval(() => window.__ls.run('sidebar.toggle'));
    await sleep(200);
    await t.close();
  }
  // ---------- a pan holds both axes: the rule waits while the hand holds the view ----------
  // (after review r3: a Hand-tool pan, then a Space pan, diagonally from a wide page onto a narrow
  // one: the sideways position follows only the hand at every step and nothing snaps at release;
  // the next wheel that brings another page to the anchor height gets the rule as usual)
  if (!skip('PAN')) {
    const fp = await sized('p330-pan.pdf', [[1000, 792], [110, 792], [110, 792], [1000, 792]]);
    const t = await launch(fp);
    await t.idle();
    for (const how of ['hand', 'space']) {
      await t.eval(() => { const a = window.__ls; a.setZoom(2.2); a.goToPage(1); }); // (220%: the view is wider with the inspector closed, and the narrow page must still not show whole)
      await t.idle(300);
      // page 2's top 300 px under the anchor height; scrolled 100 px from the left, so the narrow
      // pages lie almost wholly to the right of the view (the rule would move to show them)
      await t.eval(() => { const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(); v.scrollTop += a.pageRectModel(1).top - (r.top + v.clientTop + v.clientHeight / 3) - 300; v.scrollLeft = 100; });
      await t.idle(300);
      if (how === 'hand') await t.tool('hand');
      else await t.win.keyboard.down(' ');
      const r = await t.eval(() => { const v = document.getElementById('viewport').getBoundingClientRect(); return { x: v.left + 400, y: v.bottom - 60, l0: document.getElementById('viewport').scrollLeft }; });
      await t.win.mouse.move(r.x, r.y);
      await t.win.mouse.down();
      const steps = [];
      for (let k = 1; k <= 12; k++) {
        const dx = (100 * k) / 12, dy = (-600 * k) / 12; // (right and up: the view goes left 100 px and down 600 px)
        await t.win.mouse.move(r.x + dx, r.y + dy);
        await t.eval(() => new Promise((q) => requestAnimationFrame(() => requestAnimationFrame(q))));
        steps.push({ want: r.l0 - dx, got: await t.eval(() => document.getElementById('viewport').scrollLeft), cur: await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current) + 1) });
      }
      await t.win.mouse.up();
      if (how === 'space') await t.win.keyboard.up(' ');
      await t.idle(300);
      const after = await t.eval(() => ({ l: document.getElementById('viewport').scrollLeft, cur: window.__ls.doc.pages.indexOf(window.__ls.current) + 1 }));
      const off = steps.filter((x) => Math.abs(x.got - x.want) > 1);
      const p2 = await t.eval(() => { const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(), b = a.pageRectModel(1), L = r.left + v.clientLeft, R = L + v.clientWidth; return Math.max(0, Math.min(b.right, R) - Math.max(b.left, L)) < b.width; });
      check(r.l0 === 100 && p2 && !off.length && Math.abs(after.l - (r.l0 - 100)) <= 1 && steps.at(-1).cur === 2, `PAN (${how}): onto the narrow page 2 the sideways position followed only the hand, and nothing snapped at release: ` + JSON.stringify({ off, after, last: steps.at(-1) }));
      await t.tool('move');
      // the next wheel steps: page 3 (narrow) comes to the anchor height and gets the rule
      const vc = await t.eval(() => { const v = document.getElementById('viewport').getBoundingClientRect(); return { x: v.left + 300, y: v.top + 300 }; });
      await t.win.mouse.move(vc.x, vc.y);
      for (let k = 0; k < 60; k++) {
        const anchor = await t.eval(() => { const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(), y = r.top + v.clientTop + v.clientHeight / 3; return a.pageRectModel(2).top <= y; });
        if (anchor) break;
        await t.win.mouse.wheel(0, 60);
      }
      await t.idle(300);
      const w = await t.eval(() => { const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(), b = a.pageRectModel(2), L = r.left + v.clientLeft, R = L + v.clientWidth; return { cur: a.doc.pages.indexOf(a.current) + 1, shown: Math.max(0, Math.min(b.right, R) - Math.max(b.left, L)), w: b.width }; });
      check(w.cur === 3 && w.shown >= w.w - 1, `PAN (${how}): the next wheel onto page 3 applies the rule as usual: ` + JSON.stringify(w));
    }
    const e = t.errors();
    await t.close();
    assert(!e.length, 'console errors: ' + e.join('\n'));
  }
  if (bad.length) throw new Error(bad.length + ' checks failed:\n' + bad.join('\n'));
};
