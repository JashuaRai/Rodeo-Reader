// Round-5 reproductions (each failed at 68aa7c8), on small synthetic fixtures:
// 1. a wheel zoom whose page is the only one visible makes it current (the fallback current
//    page comes from pages visible on both axes, not one hidden across);
// 2. a click that makes a page current, then a shorter viewport: that page stays (the anchor
//    follows every change of the current page, not only scrolls);
// 3. Insert Blank Page then Undo at once: nothing moves after the queue settles (no
//    animated scroll outlives the command);
// 4. Find Next and Actual Size in the same frame: the zoom's anchor stands (a delayed jump
//    correction yields to any later owner of the scroll position);
// 5. a deleted range at 400%, scrolled to the middle across: the page that takes its place
//    is painted (reused views are observed again when their groups are rebuilt);
// 6. Go to Page at 300% with the view scrolled fully left: the page comes into view across.
// Round 6 (each failed at b26491d):
// 7. with an edit queued (a slow Insert Pages), a click, PageDown, Go to Page or Find
//    makes a page current, then a shorter viewport: that page stays in view and current;
// 8. Go to Page across: a page that fits is centred, a wider one shows its nearer edge;
// 9. a vertical scroll with no page in the viewport keeps the current page (no event).
// After each: every page in the viewport is painted, and the current page is in it.
import { PDFDocument, degrees } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

const probeFile = async () => {
  const pdf = await PDFDocument.create();
  for (let i = 1; i <= 40; i++) {
    const size = { 19: [700, 180], 20: [300, 165], 21: [700, 180], 23: [300, 720] }[i] || (i === 1 ? [900, 500] : [612, 792]);
    const page = pdf.addPage(size);
    if (i === 23) page.setRotation(degrees(90));
    page.drawText('Page ' + i, { x: 20, y: 25 });
  }
  const f = TMP + 'p123-probe.pdf';
  writeFileSync(f, await pdf.save());
  return f;
};
const rangeFile = async (n) => {
  const pdf = await PDFDocument.create();
  const sizes = [[612, 792], [720, 500], [612, 792], [300, 450], [460, 1100], [760, 520]];
  for (let i = 0; i < n; i++) {
    const p = pdf.addPage(i % 21 === 16 ? [460, 2200] : i % 17 === 16 ? [120, 180] : sizes[i % sizes.length]);
    if (i % 13 === 9) p.setRotation(degrees(90));
    p.drawText('Page ' + (i + 1), { x: 25, y: 25, size: 16 });
  }
  const f = TMP + `p123-range-${n}.pdf`;
  writeFileSync(f, await pdf.save());
  return f;
};
const mixedFile = async () => {
  const d = await PDFDocument.create();
  const sizes = [[612, 792], [300, 450], [720, 500], [460, 1100]];
  for (let i = 0; i < 43; i++) {
    const pg = d.addPage(sizes[i % 4]);
    if (i % 3 === 0) pg.setRotation(degrees(90));
    pg.drawText(`page ${i + 1}`, { x: 40, y: 40, size: 24 });
  }
  const f = TMP + 'mixed43.pdf';
  writeFileSync(f, await d.save());
  return f;
};

// what the DOM shows: the pages in the viewport (both axes), painted or not; the current page
const LOOK = () => {
  window.__look = () => {
    const a = window.__ls, vp = document.getElementById('viewport'), r = vp.getBoundingClientRect();
    const vr = { left: r.left + vp.clientLeft, top: r.top + vp.clientTop, right: r.left + vp.clientLeft + vp.clientWidth, bottom: r.top + vp.clientTop + vp.clientHeight };
    const shown = a.doc.pages.map((p, i) => [p, i]).filter(([p]) => { const el = a.views.get(p)?.el; if (!el?.isConnected) return false; const b = el.getBoundingClientRect(); return b.height > 0 && b.bottom > vr.top && b.top < vr.bottom && b.right > vr.left && b.left < vr.right; });
    const cur = a.doc.pages.indexOf(a.current) + 1, cb = a.views.get(a.current)?.el.getBoundingClientRect();
    return { cur, shown: shown.map(([, i]) => i + 1), unpainted: shown.filter(([p]) => { const v = a.views.get(p); return !(v.paintedAt && v.base.width > 1); }).map(([, i]) => i + 1), curTop: cb && Math.round(cb.top - vr.top), scroll: [vp.scrollLeft, vp.scrollTop] };
  };
};

export default async ({ launch }) => {
  const bad = [];
  const check = (c, m) => c || bad.push(m);
  const settled = async (t, what, want) => {
    // every page in view painted (renders take a moment at 400%)
    await t.win.waitForFunction(() => { const l = window.__look(); return l.shown.length && !l.unpainted.length; }, null, { timeout: 8000, polling: 100 }).catch(() => {});
    const l = await t.eval(() => window.__look());
    check(l.shown.length && !l.unpainted.length && l.shown.includes(l.cur) && (want == null || l.cur === want), `${what}: ` + JSON.stringify(l));
    return l;
  };
  const emulate = async (t, width, height) => (await t.win.context().newCDPSession(t.win)).send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });

  const t = await launch(await probeFile());

  await t.eval(() => window.__lsNav.setLock(false, false)); // (these repros are of the unlocked view: the lock's own rule is p320/p328's)
  await t.idle();
  await t.eval(LOOK);
  // 1. 325%, sidebar 520, fully left; page 19's bottom 70 px down; click it; Ctrl-wheel over page 21
  await t.eval(() => { const a = window.__ls; a.setSideWidth(520); a.setZoom(3.25); a.goToPage(19); });
  await t.idle(300);
  // (the wheel point is taken right after the scroll, before the click, as in the report)
  const p21 = await t.eval(() => {
    const a = window.__ls, vp = document.getElementById('viewport'), r = vp.getBoundingClientRect(), b = a.pageRectModel(18);
    vp.scrollLeft = 0;
    vp.scrollTop += b.bottom - r.top - 70;
    const target = a.pageRectModel(20);
    return { x: Math.ceil(target.left + 15), y: Math.ceil(target.top + 20) };
  });
  await t.idle(300);
  await t.tool('move');
  const p19 = await t.eval(() => { const b = window.__ls.pageRectModel(18), vr = document.getElementById('viewport').getBoundingClientRect(); return { x: Math.ceil(b.left + 20), y: vr.top + 35 }; });
  await t.win.mouse.click(p19.x, p19.y);
  await t.idle(250);
  await t.win.mouse.move(p21.x, p21.y);
  await t.win.keyboard.down('Control');
  await t.win.mouse.wheel(0, -20);
  await t.win.keyboard.up('Control');
  await t.idle(500);
  await settled(t, '1. wheel zoom over page 21 after clicking page 19', 21);
  // 2. Actual Size, page 27 starts 698 px down an 830 px viewport, click it, shorten to 630
  await emulate(t, 1440, 900);
  await t.eval(() => { const a = window.__ls; a.setSideWidth(132); a.setZoom(1); a.goToPage(26); });
  await t.idle(700);
  const c27 = await t.eval(() => { const a = window.__ls, vp = document.getElementById('viewport'), r = vp.getBoundingClientRect(); vp.scrollTop += a.pageRectModel(25).bottom - r.top - 670; return null; });
  await t.idle(400);
  const at27 = await t.eval(() => { const b = window.__ls.pageRectModel(26); return { x: (b.left + b.right) / 2, y: b.top + 25 }; });
  await t.win.mouse.click(at27.x, at27.y);
  await t.idle(400);
  const before2 = await t.eval(() => window.__look());
  await emulate(t, 1440, 700);
  await t.idle(600);
  await settled(t, '2. click page 27 then a shorter viewport (before: ' + JSON.stringify(before2) + ')', 27);
  await emulate(t, 1440, 900);
  await t.idle(400);
  // 3. Insert Blank Page then Undo at once: the view after the queue is the view a second later
  await t.eval(() => { const a = window.__ls; a.setSideWidth(520); a.setZoom(1); a.goToPage(25); });
  await t.idle(700);
  const q3 = await t.eval(async () => { const a = window.__ls; a.setPageSelection([]); a.run('blankPage'); a.run('undo'); await new Promise((r) => setTimeout(r, 0)); await a.mutate(() => {}); return window.__look(); });
  await t.idle(1000);
  const s3 = await settled(t, '3. Insert Blank then Undo at once');
  check(s3.scroll.join() === q3.scroll.join() && s3.cur === q3.cur, '3. the view moved after the queue settled: ' + JSON.stringify({ q3, s3 }));
  // 4. Find Next and Actual Size in the same frame: page 40's top stays where the zoom put it
  await t.eval(() => { const a = window.__ls; a.setZoom(0.25); a.goToPage(20); });
  await t.idle(300);
  await t.eval(() => window.__ls.run('search.find'));
  await t.win.fill('#find-q', 'Page 40');
  await t.win.waitForFunction(() => window.__ls.search.state().cur?.page === 39, null, { polling: 50 });
  await t.idle(700);
  await t.eval(() => window.__ls.goToPage(20));
  await t.idle(600);
  const z4 = await t.eval(async () => { const a = window.__ls; a.search.step(1); a.run('zoom100'); await Promise.resolve(); return window.__look(); });
  await t.idle(900);
  const s4 = await settled(t, '4. Find Next then Actual Size');
  check(Math.abs(s4.curTop - z4.curTop) <= 2 && s4.cur === 40, '4. a delayed correction moved the zoom\'s anchor: ' + JSON.stringify({ z4, s4 }));
  await t.close();

  // 5. 240 mixed pages at 400%, centred across, at page 120: delete 119-121
  const t5 = await launch(await rangeFile(240), { timeout: 60000 });
  await t5.eval(() => window.__lsNav.setLock(false, false)); // (these repros are of the unlocked view: the lock's own rule is p320/p328's)
  await t5.idle();
  await t5.eval(LOOK);
  await t5.eval(() => { const a = window.__ls, vp = document.getElementById('viewport'); a.setZoom(4); vp.scrollLeft = (vp.scrollWidth - vp.clientWidth) / 2; a.goToPage(120); });
  await t5.idle(700);
  await t5.eval(() => { const a = window.__ls; a.setPageSelection(a.doc.pages.slice(118, 121)); a.run('deletePage'); });
  await t5.idle(1500);
  await settled(t5, '5. delete 119-121 at 400%, centred across');
  await t5.close();

  // 6. the mixed fixture at 300%, sidebar 132, 1000 px viewport, scrolled fully left: Go to Page 22
  const t6 = await launch(await mixedFile());
  await t6.eval(() => window.__lsNav.setLock(false, false)); // (these repros are of the unlocked view: the lock's own rule is p320/p328's)
  await t6.idle();
  await t6.eval(LOOK);
  await emulate(t6, 1132 + 5, 900);
  await t6.eval(() => { const a = window.__ls; a.setSideWidth(132); a.setZoom(3); });
  await t6.idle(300);
  await t6.eval(() => { document.getElementById('viewport').scrollLeft = 0; });
  await t6.idle(200);
  await t6.eval(() => window.__ls.goToPage(22));
  await t6.idle(500);
  await settled(t6, '6. Go to Page 22 at 300%, scrolled fully left', 22);
  await t6.close();

  // 7. an edit queued, a route makes page 27 current, then the viewport gets shorter
  const t7 = await launch(await probeFile());
  await t7.eval(() => window.__lsNav.setLock(false, false)); // (these repros are of the unlocked view: the lock's own rule is p320/p328's)
  await t7.idle();
  await t7.eval(LOOK);
  const small = new URL('../fixtures/invoice.pdf', import.meta.url).pathname;
  await t7.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), small);
  await t7.eval(() => window.__ls.run('search.find'));
  await t7.win.fill('#find-q', 'Page 27');
  await t7.win.waitForFunction(() => window.__ls.search.state().cur?.page === 26, null, { polling: 50 });
  await t7.win.keyboard.press('Escape').catch(() => {});
  for (const route of ['click', 'PageDown', 'Go to Page', 'Find']) {
    await emulate(t7, 1440, 900);
    await t7.eval(() => { const a = window.__ls; a.setSideWidth(132); a.setZoom(1); a.goToPage(26); });
    await t7.idle(700);
    await t7.eval(() => { const a = window.__ls, vp = document.getElementById('viewport'), r = vp.getBoundingClientRect(); vp.scrollTop += a.pageRectModel(25).bottom - r.top - 670; });
    await t7.idle(400);
    await t7.tool('move');
    await t7.eval(() => { const a = window.__ls; a.insertDelay = 2500; a.setPageSelection([a.doc.pages.at(-1)]); a.run('addPages'); });
    await t7.win.waitForFunction(() => !document.getElementById('busy').hidden && /Adding pages/.test(document.getElementById('busy-text').textContent), null, { polling: 25 });
    if (route === 'click') { const b = await t7.eval(() => { const b = window.__ls.pageRectModel(26); return { x: (b.left + b.right) / 2, y: b.top + 25 }; }); await t7.win.mouse.click(b.x, b.y); }
    if (route === 'PageDown') { await t7.eval(() => document.getElementById('viewport').focus()); await t7.win.keyboard.press('PageDown'); }
    if (route === 'Go to Page') await t7.eval(() => window.__ls.goToPage(27));
    if (route === 'Find') await t7.eval(() => window.__ls.search.step(1));
    await t7.win.waitForTimeout(400);
    const mid = await t7.eval(() => window.__look());
    await emulate(t7, 1440, 700);
    await t7.win.waitForTimeout(450);
    const during = await t7.eval(() => window.__look());
    await t7.win.waitForFunction(() => window.__ls.doc.pages.length > 40, null, { timeout: 20000 });
    await t7.idle(400);
    const after = await settled(t7, `7. ${route} during a queued insert, then a shorter viewport`, mid.cur);
    check(during.shown.includes(mid.cur) && during.cur === mid.cur, `7. ${route}: the page made current left the view on the resize: ` + JSON.stringify({ mid, during, after }));
    await t7.eval(() => { window.__ls.insertDelay = 0; window.__ls.run('undo'); });
    await t7.idle(400);
  }
  await t7.close();

  // 8 and 9: pages of 792, 612, 420 and 400 pt wide; sidebar 520
  const wpdf = await PDFDocument.create();
  for (let i = 1; i <= 40; i++) wpdf.addPage([i === 1 ? 792 : i === 20 ? 612 : i === 21 ? 420 : 400, 792]).drawText(`Page ${i}`, { x: 40, y: 60 });
  const wfile = TMP + 'p123-widths.pdf';
  writeFileSync(wfile, await wpdf.save());
  const t8 = await launch(wfile);
  await t8.eval(() => window.__lsNav.setLock(false, false)); // (these repros are of the unlocked view: the lock's own rule is p320/p328's)
  await t8.win.setViewportSize({ width: 1211, height: 900 }); // (the ~550 px view these steps are written for, the inspector closed)
  await t8.idle();
  await t8.eval(LOOK);
  const across = (p) => t8.eval((p) => { const vp = document.getElementById('viewport'), r = vp.getBoundingClientRect(), b = window.__ls.pageRect(p - 1); return { l: Math.round(b.left - r.left - vp.clientLeft), r: Math.round(r.left + vp.clientLeft + vp.clientWidth - b.right), w: vp.clientWidth, pw: Math.round(b.width) }; }, p);
  const jumpBox = async (p) => { await t8.win.locator('#nav-page-box').fill(String(p)); await t8.win.locator('#nav-page-box').press('Enter'); await t8.idle(450); };
  // 125%, scrolled fully right, Go to Page 23: a 500 px page in a ~600 px view is centred
  await t8.eval(() => { const a = window.__ls; a.setSideWidth(520); a.setZoom(1.25); a.goToPage(22); });
  await t8.idle(300);
  await t8.eval(() => { const vp = document.getElementById('viewport'); vp.scrollLeft = vp.scrollWidth - vp.clientWidth; });
  await t8.idle(250);
  await jumpBox(23);
  const x8a = await across(23);
  check(x8a.pw <= x8a.w && Math.abs(x8a.l - x8a.r) <= 2 && x8a.l >= 0, '8. a page that fits, centred: ' + JSON.stringify(x8a));
  await settled(t8, '8. Go to Page 23 at 125% from fully right', 23);
  // 300%, scrolled fully left, Go to Page 21: only its left edge showed, so its left edge comes in
  await t8.eval(() => { const a = window.__ls; a.setZoom(3); a.goToPage(20); });
  await t8.idle(300);
  await t8.eval(() => { document.getElementById('viewport').scrollLeft = 0; });
  await t8.idle(300);
  await jumpBox(21);
  const x8b = await across(21);
  check(x8b.pw > x8b.w && Math.abs(x8b.l) <= 2, '8. a wider page shows its nearer (left) edge: ' + JSON.stringify(x8b));
  await settled(t8, '8. Go to Page 21 at 300% from fully left', 21);
  // 9. 300%, page 22, fully left (the 400 pt pages are right of the view), scroll down 2,400 px
  await t8.eval(() => window.__ls.goToPage(22));
  await t8.idle(300);
  await t8.eval(() => { document.getElementById('viewport').scrollLeft = 0; });
  await t8.idle(300);
  const e9 = await t8.eval(() => { window.__pc9 = []; window.__off9 = window.__ls.features.on('page-current', (p) => window.__pc9.push(window.__ls.doc.pages.indexOf(p) + 1)); return window.__look(); });
  await t8.win.mouse.move(800, 300);
  await t8.win.mouse.wheel(0, 2400);
  await t8.idle(450);
  const l9 = await t8.eval(() => ({ ...window.__look(), events: window.__pc9 }));
  check(!e9.shown.length && !l9.shown.length && l9.cur === e9.cur && !l9.events.length, '9. a scroll with no page in view changed the current page: ' + JSON.stringify({ e9, l9 }));
  assert(!bad.length, bad.join('\n'));
};
