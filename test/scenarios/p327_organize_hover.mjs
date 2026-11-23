// Organize Pages, closer to Acrobat, on a 1,300-page file: hover controls on a thumbnail
// (rotate left, rotate right, delete, more: insert before/after blank or from file, extract,
// replace with pages from a file) acting on that page, or on the selection it is part of, each
// one Undo step; the "more" menu follows the grid's menu rules (closed by a selection change,
// a page-order change, a tab switch; acts only on the pages it was opened for); the strip's
// page box scrolls the grid to a page and selects it; its page count.
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
import { labeled, install, open, dragTo, dropFiles } from './lib_organize.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch }) => {
  const file = await makeBig(TMP + 'big1300.pdf', 1300);
  const fa = await labeled(TMP + 'hvA.pdf', 'Hvfile', 2);
  const t = await launch(file, { timeout: 60000 });
  await t.idle();
  await install(t);
  await open(t);
  const o = (fn, arg) => t.eval(fn, arg);
  const rot = () => o(() => window.__ls.doc.pages.slice(0, 40).map((p) => p.userRotation));
  const n = () => o(() => window.__ls.doc.pages.length);
  const undo = async () => { await o(() => window.__ls.run('undo')); await t.idle(300); };
  // hover page i (a real pointer move), then click control k
  const hoverOn = async (i) => {
    const c = await o((i) => window.__o.cellPoint(i), i);
    await t.win.mouse.move(c.x - 5, c.y + 5);
    await t.win.mouse.move(c.x, c.y, { steps: 2 });
    await t.idle(50);
    return o(() => window.__o.hover());
  };
  const ctl = async (k) => {
    const c = await o((k) => { const r = document.querySelector(`.org-hover button[data-act="${k}"]`).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, k);
    const t0 = Date.now();
    await t.win.mouse.click(c.x, c.y);
    await t.idle(300);
    return Date.now() - t0;
  };
  assert((await hoverOn(4)) === 4, 'hovering page 5 shows its controls');
  const box = await o(() => { const h = window.__o.hoverEl().getBoundingClientRect(), b = [...document.querySelectorAll('.org-cell')].find((e) => e.querySelector('span').textContent === '5').querySelector('.org-box').getBoundingClientRect(); return { w: h.width, inCell: Math.abs(h.left + h.width / 2 - (b.left + b.width / 2)) < 2 && h.top >= b.bottom - 0.5 }; });
  assert(box.inCell && box.w >= 80, 'the controls sit under the thumbnail, centred (review r2: never over the picture): ' + JSON.stringify(box));
  const timing = {};
  // one page: rotate right, rotate left, delete
  timing.rotate1 = await ctl('right');
  let r = await rot();
  assert(r[4] === 90 && r.filter(Boolean).length === 1, 'rotate right: page 5 only: ' + r.slice(0, 8));
  assert((await o(() => window.__o.sel())).join() === '4', 'the page is selected after');
  await undo();
  assert((await rot()).every((x) => !x), 'one Undo');
  await hoverOn(4);
  await ctl('left');
  assert((await rot())[4] === 270, 'rotate left');
  await undo();
  // the selection 10-12, hover page 11: the three; hover page 20 (outside it): page 20 only
  await o(() => window.__o.setSel([9, 10, 11]));
  await hoverOn(10);
  await ctl('right');
  r = await rot();
  assert(r[9] === 90 && r[10] === 90 && r[11] === 90 && r.filter(Boolean).length === 3, 'on a selected page: the whole selection: ' + r.slice(8, 14));
  await undo();
  await o(() => window.__o.setSel([9, 10, 11]));
  const ids0 = await o(() => window.__ls.doc.pages.slice(0, 30).map((p) => p.id));
  await hoverOn(19);
  timing.delete1 = await ctl('del');
  assert((await n()) === 1299 && !(await o(() => window.__ls.doc.pages.slice(0, 30).map((p) => p.id))).includes(ids0[19]), 'delete on a page outside the selection: that page only');
  await undo();
  assert((await n()) === 1300, 'one Undo');
  await o(() => window.__o.setSel([9, 10, 11]));
  await hoverOn(11);
  await ctl('del');
  assert((await n()) === 1297, 'delete on a selected page: the three');
  await undo();
  // a 300-page selection rotated from a hover control: timed
  await o(() => window.__o.setSel(Array.from({ length: 300 }, (_, k) => 100 + k)));
  await hoverOn(101);
  timing.rotate300 = await ctl('right');
  assert(await o(() => window.__ls.doc.pages.slice(100, 400).every((p) => p.userRotation === 90)), '300 pages rotated');
  await undo();

  // more: its items, insert blank before / after, extract, replace (one Undo step)
  await o(() => window.__o.setSel([]));
  await hoverOn(29);
  await ctl('more');
  const items = await o(() => [...document.querySelectorAll('.org-menu div')].map((d) => d.textContent));
  assert(items.join('|') === 'Insert blank page before|Insert pages from file before…|Insert blank page after|Insert pages from file after…|Extract page to a new tab|Replace page with pages from a file…', 'the more menu: ' + items.join('|'));
  await t.win.click('.org-menu div:text-is("Insert blank page before")');
  await t.idle(300);
  assert((await n()) === 1301 && (await o(() => window.__ls.doc.pages[29].source.type)) === 'blank', 'blank before page 30');
  await undo();
  await hoverOn(29);
  await ctl('more');
  await t.win.click('.org-menu div:text-is("Insert blank page after")');
  await t.idle(300);
  assert((await o(() => window.__ls.doc.pages[30].source.type)) === 'blank', 'blank after page 30');
  await undo();
  // from file after, with the picker answering one file
  await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f })), [fa]);
  await hoverOn(29);
  await ctl('more');
  await t.win.click('.org-menu div:text-is("Insert pages from file after…")');
  await t.win.waitForFunction(() => window.__ls.doc.pages.length === 1302, null, { timeout: 15000 });
  await t.idle(200);
  assert((await o(() => [30, 31].map((i) => window.__ls.doc.pages[i].source.key !== window.__ls.doc.pages[0].source.key))).every(Boolean), 'two pages from the file after page 30');
  await undo();
  // replace a selection of two (pages 41-42, hovered on 42) with the file's two pages
  await o(() => window.__o.setSel([40, 41]));
  const keep = await o(() => [window.__ls.doc.pages[39].id, window.__ls.doc.pages[42].id]);
  await hoverOn(41);
  await ctl('more');
  const rep = await o(() => [...document.querySelectorAll('.org-menu div')].at(-1).textContent);
  assert(rep === 'Replace 2 pages with pages from a file…', 'on a selection: ' + rep);
  await t.win.click('.org-menu div:text-is("Replace 2 pages with pages from a file…")');
  await t.idle(800);
  const after = await o(() => { const p = window.__ls.doc.pages, k = p[0].source.key; return { n: p.length, around: [p[39].id, p[42].id], new: [40, 41].map((i) => p[i].source.key !== k), sel: window.__o.sel() }; });
  assert(after.n === 1300 && after.around.join() === keep.join() && after.new.every(Boolean) && after.sel.join() === '40,41', 'replaced in place by the file’s pages: ' + JSON.stringify(after));
  await undo();
  assert(await o(() => window.__ls.doc.pages.length === 1300 && window.__ls.doc.pages.slice(40, 42).every((p) => p.source.key === window.__ls.doc.pages[0].source.key)), 'one Undo brings both back');
  // extract from the more menu
  await o(() => window.__o.setSel([]));
  await hoverOn(7);
  await ctl('more');
  await t.win.click('.org-menu div:text-is("Extract page to a new tab")');
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2, null, { timeout: 15000 });
  await t.idle(300);
  assert((await o(() => window.__ls.doc.pages.length)) === 1, 'extracted to a new tab');
  await o(() => window.__ls.showTab(0));
  await t.idle(400);
  if (!(await o(() => window.__o.isOpen()))) await open(t);

  // menu rules: a selection change, a page-order change, a tab switch close it; it acts only
  // on the pages it was opened for
  await hoverOn(3);
  await ctl('more');
  await o(() => window.__o.setSel([5]));
  assert(!(await o(() => !!document.querySelector('.org-menu'))), 'a selection change closes the more menu');
  await hoverOn(3);
  await ctl('more');
  await o(() => window.__ls.run('blankPage')); // (the selection's insert: a page-order change)
  await t.idle(300);
  assert(!(await o(() => !!document.querySelector('.org-menu'))) && (await o(() => window.__o.hover())) === -1, 'a page-order change closes it and the controls');
  await undo();
  await hoverOn(3);
  await ctl('more');
  await o(() => window.__ls.showTab(1));
  await t.idle(400);
  assert(!(await o(() => !!document.querySelector('.org-menu'))), 'a tab switch closes it');
  await o(() => window.__ls.showTab(0));
  await t.idle(400);
  if (!(await o(() => window.__o.isOpen()))) await open(t);
  // opened for page 4, the page is deleted meanwhile (by Undo-able Delete elsewhere): Extract acts on nothing
  await o(() => window.__o.setSel([]));
  await hoverOn(3);
  const hovered = await o(() => window.__ls.doc.pages[3].id);
  await ctl('more');
  await o(async () => { const a = window.__ls; await a.features.pageOps.deletePages([a.doc.pages[3]]); });
  await t.idle(300);
  assert(!(await o(() => !!document.querySelector('.org-menu'))) && !(await o((id) => window.__ls.doc.pages.some((p) => p.id === id), hovered)), 'the page it was opened for is gone, and its menu with it');
  await undo();

  // the strip: the page count and the page box (scrolls the grid there and selects it)
  const strip = await o(() => ({ count: document.querySelector('.org-count').textContent, of: document.querySelector('.org-go span')?.textContent, box: !!document.getElementById('org-page-box') }));
  assert(strip.box && strip.of === 'of 1300', 'the strip has the page box and the count: ' + JSON.stringify(strip));
  await o(() => { const e = document.getElementById('org-page-box'); e.focus(); e.select(); });
  await t.win.keyboard.type('1250');
  await t.win.keyboard.press('Enter');
  await t.idle(300);
  const g = await o(() => { const s = window.__o.scroller(), G = window.__o.geo(), top = 16 + Math.floor(1249 / G.cols) * G.rowH; return { open: window.__o.isOpen(), sel: window.__o.sel(), shown: top >= s.scrollTop - 1 && top + G.rowH <= s.scrollTop + s.clientHeight + 1, value: document.getElementById('org-page-box').value }; });
  assert(g.open && g.sel.join() === '1249' && g.shown && g.value === '1250', 'the strip box: the grid scrolled to page 1250 and selected it, still open: ' + JSON.stringify(g));
  await o(() => { const e = document.getElementById('org-page-box'); e.focus(); e.select(); });
  await t.win.keyboard.type('99999');
  await t.win.keyboard.press('Enter');
  await t.idle(100);
  assert((await o(() => document.getElementById('toast').textContent)) === 'No page 99999. This file has 1300 pages.', 'a bad number: the toast');
  // the grid's own drag (the shared page drag) on 1,300 pages: a 300-page selection, then files dropped
  await o(() => window.__o.setSel(Array.from({ length: 300 }, (_, k) => 600 + k)));
  const t1 = Date.now();
  await o(() => { const s = window.__o.scroller(), G = window.__o.geo(); s.scrollTop = 16 + Math.floor(600 / G.cols) * G.rowH - s.clientHeight / 2; window.__o.sync(); });
  await t.idle(100);
  await dragTo(t, 603, 596); // (a gap in view: a drop counts only over the grid)
  timing.drag300 = Date.now() - t1;
  const moved = await o(() => { const p = window.__ls.doc.pages, s = window.__o.sel(); return { n: s.length, first: s[0], last: s.at(-1) }; });
  assert(moved.n === 300 && moved.first === 596 && moved.last === 895, 'the grid drag moved 300 pages before page 597: ' + JSON.stringify(moved));
  await undo();
  assert((await o(() => window.__o.sel())).length === 300, 'one Undo');
  await o(() => window.__o.cellPoint(10)); // (scrolled there)
  await t.idle(100);
  await dropFiles(t, [fa], await o(() => window.__o.gapPoint(10)));
  await t.win.waitForFunction(() => window.__ls.doc.pages.length === 1302, null, { timeout: 15000 });
  assert((await o(() => window.__o.sel())).join() === '10,11', 'files dropped on the grid at gap 10, selected');
  await undo();
  console.log('1300-page organize hover ms', JSON.stringify(timing));
  assert(timing.rotate300 < 1500 && timing.delete1 < 1500 && timing.rotate1 < 1500 && timing.drag300 < 3000, 'each action at once: ' + JSON.stringify(timing));
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
