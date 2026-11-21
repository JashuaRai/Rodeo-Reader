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
  assert(!bad.length, bad.join('\n'));
};
