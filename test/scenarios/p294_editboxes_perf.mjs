// Show Editable Boxes on big documents (synthetic 600 and 1,200 pages, two vector pages to
// one scan): choosing the Text tool doesn't stall (no long task over 100 ms, boxes on the
// page in front within 300 ms); after a jump a page's boxes follow its paint within 300 ms
// (median; 600 ms worst); scrolling with the Text tool lands within p110's budgets and its
// worst long task is within max(100 ms, 1.25x + 20 ms of the Select tool's in the same app);
// memory after the Text-tool pass stays within 100 MB of the Select-tool pass (both after the
// Text tool's own warm-up, which opens the edit copy with or without boxes), and the
// text models kept are only those of pages near the view (plus the warm list's six).
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
import { BUDGET as B, scrollPass, gcMemory } from '../perf/bigdoc.mjs';
import { scrollWorst } from '../perf/run_budgets.mjs';

export default async ({ launch }) => {
  const misses = [];
  const miss = (what, got, budget) => misses.push(`${what}: ${got} > ${budget}`);
  for (const n of [600, 1200]) {
    const file = await makeBig(TMP + `big${n}.pdf`, n);
    const t = await launch(file, { dpr: 2, timeout: 60000, userData: TMP + 'profile-p294' });
    await t.idle(500);
    if (!(await t.eval(() => window.__lsEditBoxes.on()))) await t.eval(() => window.__ls.run('editboxes.toggle'));
    const sel = scrollWorst([{ jumps: await scrollPass(t, 40) }]);
    // the Text tool's own warm-up first, boxes off (it opens the PDF's edit copy: ~150 MB
    // and one ~150 ms task, the same with or without boxes), so what follows is the boxes'
    await t.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[0], false));
    await t.idle(500);
    await t.eval(() => window.__ls.run('editboxes.toggle'));
    const warm = await t.eval(async () => {
      const lt0 = window.__lt.length;
      window.__ls.setTool('text');
      for (let i = 0; i < 300 && !window.__ls.doc.pages[0]._textWarmed; i++) await new Promise((r) => setTimeout(r, 20));
      await new Promise((r) => setTimeout(r, 500));
      window.__ls.setTool('move');
      return Math.round(Math.max(0, ...window.__lt.slice(lt0).map((e) => e.ms)));
    });
    const memSel = await gcMemory(t);
    await t.eval(() => window.__ls.run('editboxes.toggle'));
    await t.idle(300);
    // choose the Text tool on page 1 (a vector page)
    const choose = await t.eval(async () => {
      const lt0 = window.__lt.length, t0 = performance.now();
      window.__ls.setTool('text');
      let ms = null;
      for (;;) {
        await new Promise((r) => setTimeout(r, 4));
        if (ms == null && window.__lsEditBoxes.boxes(0)?.length) ms = performance.now() - t0;
        if (ms != null && !window.__lsEditBoxes.busy()) break;
        if (performance.now() - t0 > 10000) break;
      }
      await new Promise((r) => setTimeout(r, 300));
      return { boxesMs: Math.round(ms ?? 99999), allMs: Math.round(performance.now() - t0 - 300), longMs: Math.round(Math.max(0, ...window.__lt.slice(lt0).map((e) => e.ms))) };
    });
    // after a jump: the page's boxes follow its paint
    const follow = await t.eval(async (n) => {
      const a = window.__ls, out = [];
      for (let k = 1; k <= 12; k++) {
        let i = Math.round((k * (n - 1)) / 13);
        if (i % 3 === 2) i++; // (a vector page: scans without recognized text have no boxes)
        const page = a.doc.pages[i];
        a.scrollToPage(page, false);
        let painted = 0, boxed = 0;
        const t0 = performance.now();
        while (performance.now() - t0 < 8000) {
          await new Promise((r) => setTimeout(r, 4));
          const v = a.views.get(page);
          if (!painted && v?.paintedAt > t0) painted = v.paintedAt;
          if (!boxed && window.__lsEditBoxes.boxes(i)?.length) boxed = performance.now();
          if (painted && boxed) break;
        }
        out.push(Math.round(boxed - Math.max(painted, t0)));
        await new Promise((r) => setTimeout(r, 150));
      }
      return out.sort((x, y) => x - y);
    }, n);
    const txt = scrollWorst([{ jumps: await scrollPass(t, 40) }]);
    const memTxt = await gcMemory(t);
    const models = await t.eval(() => window.__ls.doc.pages.filter((p) => p._textModel).length);
    const near = await t.eval(() => [...window.__ls.views.values()].filter((v) => v.visible).length);
    const med = follow[follow.length >> 1], worst = follow.at(-1);
    console.log(`synthetic${n}: the Text tool's warm-up (edit copy, boxes off): long task ${warm} ms`);
    console.log(`synthetic${n}: choose Text: boxes in ${choose.boxesMs} ms (all visible pages ${choose.allMs} ms), long task ${choose.longMs} ms`);
    console.log(`synthetic${n}: boxes after a jump's paint: median ${med} ms, worst ${worst} ms (${follow.join(' ')})`);
    console.log(`synthetic${n}: scroll, Select: land vector ${sel.vector} / scan ${sel.scan} ms, long task ${sel.longMs} ms; Text: land ${txt.vector} / ${txt.scan} ms, long task ${txt.longMs} ms`);
    console.log(`synthetic${n}: tab MB after GC: Select ${memSel.tab}, Text ${memTxt.tab}; text models kept ${models} (views in the render window ${near})`);
    if (choose.longMs > B.longTaskMs) miss(`${n}: long task choosing Text`, choose.longMs, B.longTaskMs);
    if (choose.boxesMs > 300) miss(`${n}: boxes after choosing Text`, choose.boxesMs, 300);
    if (med > 300) miss(`${n}: boxes after paint, median`, med, 300);
    if (worst > 600) miss(`${n}: boxes after paint, worst`, worst, 600);
    if (txt.vector > B.landVectorMs) miss(`${n}: Text scroll land vector`, txt.vector, B.landVectorMs);
    if (txt.scan > B.landScanMs) miss(`${n}: Text scroll land scan`, txt.scan, B.landScanMs);
    const lb = Math.max(B.longTaskMs, Math.round(1.25 * sel.longMs + 20));
    if (txt.longMs > lb) miss(`${n}: Text scroll long task`, txt.longMs, lb);
    if (memTxt.tab - memSel.tab > 100) miss(`${n}: tab MB growth with Text`, memTxt.tab - memSel.tab, 100);
    if (models > near + 6) miss(`${n}: text models kept`, models, near + 6);
    await t.close();
  }
  if (misses.length) throw new Error('budget missed:\n' + misses.join('\n'));
};
