// Memory over a long Recognize Text run, at its peak and after: deciding what 100
// unique 300 dpi scan pages need costs about one copy of the file's bytes at most;
// the run's peak and the memory after it don't grow with the number of pages (pdf.js
// decoded images are released as each page completes); a closed tab leaves nothing
// in the feature's bookkeeping.
// What is measured is the page process's physical footprint (macOS's own accounting), and what
// is left is measured at rest, after a forced collection of the page and its workers: the
// resident size and the moment a collection happens to run made the growth swing by 200 MB
// either way on the same build (perf/cpu-ram).
import { statSync } from 'node:fs';
import { benchPdf } from '../ocrbench.mjs';
import { atRest, footprints } from '../perf/usage.mjs';
const MB = 2 ** 20;
export default async ({ launch }) => {
  const file = benchPdf(100), size = statSync(file).size;
  const t = await launch(file, { timeout: 120000 });
  const pid = await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getOSProcessId());
  const now = async () => (footprints([pid]).get(pid) || 0) * MB;
  const rested = async () => (await atRest(t), now());
  // the peak while `fn` runs
  const peakOf = async (fn) => {
    let peak = 0, on = true;
    const sample = (async () => { while (on) { peak = Math.max(peak, await now()); await new Promise((r) => setTimeout(r, 150)); } })();
    const r = await fn();
    peak = Math.max(peak, await now());
    on = false;
    await sample;
    return { r, peak };
  };
  const m0 = await rested(); // (the views settle first)
  // (sampled while the classifier still holds what it parsed, then let go)
  const cls = await peakOf(async () => {
    const ms = await t.eval(async () => { const t0 = performance.now(); for (const p of window.__ls.doc.pages) await window.__lsOcr.plan(p, true); return performance.now() - t0; });
    await t.win.waitForTimeout(1500);
    await t.eval(() => window.__lsOcr.releaseMakeup());
    return ms;
  });
  console.log(`deciding 100 pages (${(size / MB).toFixed(0)} MB file): ${(cls.r / 1000).toFixed(1)} s, peak +${((cls.peak - m0) / MB).toFixed(0)} MB over ${(m0 / MB).toFixed(0)} MB`);
  if (cls.peak - m0 > 1.3 * size + 64 * MB) throw new Error('deciding what to read cost more than one copy of the file');
  const run = (a, b) => peakOf(() => t.eval(async ([a, b]) => { const j = window.__lsOcr.start(window.__ls.doc.pages.slice(a, b), { redo: true }); await j.promise; return { ocred: j.ocred, failed: j.failed.length }; }, [a, b]));
  const r1 = await run(0, 20);
  const m20 = await rested();
  const r2 = await run(20, 100);
  const m100 = await rested();
  console.log(`run: peak over the first 20 pages +${((r1.peak - m0) / MB).toFixed(0)} MB, over the next 80 +${((r2.peak - m0) / MB).toFixed(0)} MB; after 20 ${(m20 / MB).toFixed(0)} MB, after 100 ${(m100 / MB).toFixed(0)} MB (${r1.r.ocred + r2.r.ocred} read, ${r1.r.failed + r2.r.failed} failed)`);
  if (r1.r.ocred + r2.r.ocred !== 100) throw new Error('not all pages read');
  // a decoded 300 dpi letter page is ~33 MB: keeping them would add gigabytes
  if (m100 - m20 > 200 * MB) throw new Error(`memory after grew ${((m100 - m20) / MB).toFixed(0)} MB over 80 more pages`);
  if (r2.peak - r1.peak > 300 * MB) throw new Error(`the run's peak grew ${((r2.peak - r1.peak) / MB).toFixed(0)} MB from 20 to 100 pages`);
  // nothing holds the pages OCR read once it is done (pdfengine.js page holds;
  // integ: replaces the feature's own on-screen set), and closing the tab frees them all
  const held = () => t.eval(async () => {
    const { pageHeld } = await import('./js/pdfengine.js');
    return window.__ls.doc.pages.filter((p) => p.pdfPage && pageHeld(p.pdfPage)).length;
  });
  const before = await held(), shown = await t.eval(() => [...window.__ls.views.values()].filter((v) => v.mounted || v.unhold).length);
  const pps = await t.eval(() => { window.__pps = window.__ls.doc.pages.map((p) => p.pdfPage); return window.__pps.length; });
  // (the results make the tab Edited: count them saved, so closing doesn't ask)
  await t.eval(() => { const d = window.__ls.doc; d.sideSaved = d.sideChanges; window.__ls.run('closeTab'); });
  await t.idle();
  const after = await t.eval(async () => {
    const { pageHeld } = await import('./js/pdfengine.js');
    return window.__pps.filter((pp) => pp && pageHeld(pp)).length;
  });
  console.log(`pages held: open ${before} (${shown} views mounted, ${pps} pages) -> tab closed ${after}`);
  if (before > shown + 2) throw new Error(`OCR left ${before} pages held (${shown} views mounted)`);
  if (after) throw new Error('a closed tab still holds pages');
};
