// A marquee or lasso drawn right after a jump, before the page's raster analysis (its work scale)
// is in: the selection is there at the release, and what is done with it next counts. Delete,
// Copy, a drag of it, ⇧ and ⌥ drags all act on what was drawn, at the work scale the analysis
// brings. (Before: the release waited for the analysis, 0.2 to 0.7 s on a 300 dpi scan and longer
// on a busy machine, with nothing selected meanwhile: Delete and Copy did nothing, a press inside
// the rectangle drew a new one in its place, a click dropped it.)
import { mouse } from './lib_marquee.mjs';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const file = await makeBig(TMP + 'scans48.pdf', 48, { scanEvery: 1 });
  const t = await launch(file);
  const m = await mouse(t);
  await m.zoom(1);
  await t.eval(async () => {
    const R = await import('./js/render.js');
    window.__R = R;
    window.__hold = () => { let open; R.testGates.info = new Promise((r) => (open = r)); window.__open = () => { R.testGates.info = null; open(); }; };
    // mean grey on a 6x6 grid of the page's rectangle, or of a picture
    window.__grid = (c) => { const n = 6, out = [], d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { let s = 0, k = 0; for (let y = Math.floor((j * c.height) / n); y < Math.floor(((j + 1) * c.height) / n); y++) for (let x = Math.floor((i * c.width) / n); x < Math.floor(((i + 1) * c.width) / n); x++) (s += d[(y * c.width + x) * 4 + 1]), k++; out.push(s / k); } return out; };
    window.__page = async (p, r) => window.__grid(await R.areaRegion(window.__ls.doc.pages[p], r, 2, { objects: true }));
    window.__pic = (cv, r) => { const c = document.createElement('canvas'); c.width = Math.round(r.w * 2); c.height = Math.round(r.h * 2); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high'; x.drawImage(cv, 0, 0, c.width, c.height); return window.__grid(c); };
  });
  const diff = (x, y) => Math.max(...x.map((v, i) => Math.abs(v - y[i])));
  let page = 0;
  // a page not read yet, on screen; its analysis held
  const next = async (tool = 'marquee') => {
    page += 5; // (the pages around one on screen are read too)
    await m.fresh(tool);
    await t.eval((p) => { window.__hold(); const a = window.__ls; a.current = a.doc.pages[p]; a.scrollToPage(a.doc.pages[p], false); }, page);
    await t.win.waitForTimeout(250);
    assert(!(await t.eval((p) => window.__ls.doc.pages[p]._infoDone, page)), 'setup: page ' + page + ' was read already');
  };
  const open = async () => { await t.eval(() => window.__open()); await t.win.waitForFunction((p) => window.__ls.doc.pages[p]._infoDone, page, { polling: 10 }); await t.idle(); };
  const box = async () => [await m.client(page, 60, 80), await m.client(page, 360, 260)];
  const there = async (what, e, p = page) => {
    const s = await m.sel();
    assert(s && s.page === p && m.off(s, e) < 1.2, `${what}: ${JSON.stringify({ s, e })}`);
    return s;
  };

  // 1. there at the release; then at the page's work scale, the same rectangle
  await next();
  let [A, B] = await box(), e = await m.rect(page, A, B);
  await m.drag(A, B);
  await m.done();
  const s0 = await there('marquee, analysis held', e);
  assert(!s0.info, 'setup: held');
  await open();
  const s1 = await there('marquee, analysed', e);
  assert(s1.info && s1.ws !== s0.ws, 'the work scale changed: ' + JSON.stringify([s0.ws, s1.ws]));
  console.log('work scale', s0.ws, '->', s1.ws);

  // 2. the lifted picture is the page's, and lands where it was dragged
  const ref = await t.eval(([p, r]) => window.__page(p, r), [page, s1]);
  const mid = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
  await m.drag(mid, [mid[0], mid[1] + 300]);
  await t.idle();
  const pic = await t.eval(([p, r]) => { const o = window.__ls.doc.pages[p].objects[0]; return o && { g: window.__pic(o.orig, r), x: o.x, y: o.y }; }, [page, s1]);
  assert(pic && diff(pic.g, ref) < 6 && Math.abs(pic.y - s1.y - 300) < 8, 'lifted picture: ' + JSON.stringify({ d: pic && diff(pic.g, ref), pic, s1 }));

  // 3. Delete before the analysis: erased once it is in
  await next();
  [A, B] = await box();
  e = await m.rect(page, A, B);
  await m.drag(A, B);
  await m.done();
  await t.win.keyboard.press('Backspace');
  await t.win.waitForTimeout(100);
  await open();
  const left = await t.eval(([p, r]) => window.__page(p, { x: r.x + 1, y: r.y + 1, w: r.w - 2, h: r.h - 2 }), [page, e]);
  const st = await t.eval((p) => ({ layers: window.__ls.doc.pages[p].layers.length, sel: !!window.__ls.sel, undo: window.__ls.history.undoStack.length }), page);
  assert(st.layers === 1 && !st.sel && Math.max(...left) - Math.min(...left) < 12, 'Delete: ' + JSON.stringify({ st, left }));
  // (what lies beside the rectangle is untouched: nothing was erased at the wrong scale)
  const patch = await t.eval((p) => { const l = window.__ls.doc.pages[p].layers[0]; return { x: l.x, y: l.y, w: l.w, h: l.h }; }, page);
  assert(patch.x + patch.w / 2 > e.x && patch.x + patch.w / 2 < e.x + e.w && patch.w < e.w + 250, 'the patch is at the rectangle: ' + JSON.stringify({ patch, e }));

  // 3b. Delete, and another rectangle drawn at once: the first is erased where it was, the second stays
  await next();
  [A, B] = await box();
  e = await m.rect(page, A, B);
  await m.drag(A, B);
  await m.done();
  await t.win.keyboard.press('Backspace');
  const F = await m.client(page, 60, 400), G = await m.client(page, 300, 520), e3 = await m.rect(page, F, G);
  await m.drag(F, G);
  await t.win.waitForTimeout(100);
  await open();
  const p3 = await t.eval((p) => { const l = window.__ls.doc.pages[p].layers; return l.length === 1 && { x: l[0].x, y: l[0].y, w: l[0].w, h: l[0].h }; }, page);
  assert(p3 && Math.abs(p3.x + p3.w / 2 - (patch.x + patch.w / 2)) < 2 && Math.abs(p3.y + p3.h / 2 - (patch.y + patch.h / 2)) < 2 && Math.abs(p3.w - patch.w) < 2, 'Delete, then another rectangle: ' + JSON.stringify({ p3, patch }));
  await there('the second rectangle', e3);

  // 4. Copy before the analysis
  await next();
  [A, B] = await box();
  await m.drag(A, B);
  await m.done();
  await t.win.keyboard.press('Meta+c');
  await t.win.waitForTimeout(100);
  await open();
  const clip = await t.eval(() => { const c = window.__ls.clip; return c && { w: c.w, h: c.h }; });
  assert(clip && Math.abs(clip.w - 300) < 2 && Math.abs(clip.h - 180) < 2, 'Copy: ' + JSON.stringify(clip));

  // 5. pressed inside and held: the drag starts when the analysis is in (as it waits for an edit)
  await next();
  [A, B] = await box();
  e = await m.rect(page, A, B);
  await m.drag(A, B);
  await m.done();
  const c = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
  await m.ev('mouseMoved', c, 0);
  await m.ev('mousePressed', c, 1);
  await t.win.waitForTimeout(80);
  assert(await t.eval(() => window.__ls._held().waiting), 'a press inside waits');
  await m.ev('mouseMoved', [c[0] + 10, c[1] + 40], 1);
  await open();
  await m.ev('mouseMoved', [c[0] + 4, c[1] + 290], 1);
  await m.ev('mouseReleased', [c[0] + 4, c[1] + 290], 0);
  await t.idle();
  const o = await t.eval((p) => { const o = window.__ls.doc.pages[p].objects; return o.length === 1 && { y: o[0].y }; }, page);
  assert(o && Math.abs(o.y - e.y - 290) < 8, 'the held drag moved it: ' + JSON.stringify({ o, e }));

  // 6. pressed inside and let go at once: the selection stays, no other is drawn
  await next();
  [A, B] = await box();
  e = await m.rect(page, A, B);
  await m.drag(A, B);
  await m.done();
  await m.drag(c, [c[0] + 30, c[1] + 25]);
  await m.done();
  await there('after a quick press inside', e);
  await open();
  await there('after a quick press inside, analysed', e);

  // 7. ⇧ adds and ⌥ subtracts before the analysis, and after it
  await next();
  [A, B] = await box();
  await m.drag(A, B);
  await m.done();
  await m.drag(await m.client(page, 200, 200), await m.client(page, 420, 320), [1], 8);
  await m.done();
  await m.drag(await m.client(page, 30, 60), await m.client(page, 100, 400), [1], 1);
  await m.done();
  const want = { x: 100, y: 80, w: 320, h: 240 };
  await there('⇧ and ⌥, held', want);
  await open();
  await there('⇧ and ⌥, analysed', want);
  await m.drag(await m.client(page, 400, 300), await m.client(page, 440, 340), [1], 8);
  await m.done();
  await there('⇧ after the analysis', { x: 100, y: 80, w: 340, h: 260 });

  // 8. the lasso, and the tab left and come back to meanwhile
  await next('lasso');
  [A, B] = await box();
  e = await m.rect(page, A, B);
  await m.path([A, [B[0], A[1]], B, [A[0], B[1]], [A[0], A[1] + 2]]);
  await m.done();
  let s = await m.sel();
  assert(s && m.off(s, e) < 2.5, 'lasso, held: ' + JSON.stringify({ s, e }));
  await t.eval((f) => window.__ls.openPath(f), new URL('../fixtures/invoice.pdf', import.meta.url).pathname);
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc === window.__ls.tabs[1].doc, null, { polling: 50 });
  await t.eval(() => window.__open());
  await t.win.waitForFunction((p) => window.__ls.tabs[0].doc.pages[p]._infoDone, page, { polling: 10 });
  await t.eval(() => window.__ls.showTab(0));
  await t.idle();
  s = await m.sel();
  assert(s && s.page === page && s.info && m.off(s, e) < 2.5, 'lasso, analysed with its tab behind: ' + JSON.stringify({ s, e }));

  // 9. the next page's drawing replaces it; a click ends it
  await next();
  [A, B] = await box();
  await m.drag(A, B);
  await m.done();
  const C = await m.client(page, 80, 400), D = await m.client(page, 300, 500), e2 = await m.rect(page, C, D);
  await m.drag(C, D);
  await m.done();
  await there('a second rectangle', e2);
  await m.drag(A, A, []);
  await m.done();
  assert(!(await m.sel()), 'a click ends it');
  await open();
  assert(!(await m.sel()), 'and it does not come back');
  const bad = t.errors().filter((l) => !/willReadFrequently/.test(l));
  assert(!bad.length, bad.join('\n'));
  await t.close();
};
