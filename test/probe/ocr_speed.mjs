// Recognize Text speed on N letter pages at 300 dpi (synthetic, test/gen/make_ocr_scans.py bench).
// env -u ELECTRON_RUN_AS_NODE node test/driver.mjs test/probe/ocr_speed.mjs
// LP_OCR_PAGES (default 80), LP_OCR_RUNS (3), LP_OCR_BUDGET pages/s (default 8): fails below it.
import { benchPdf } from '../ocrbench.mjs';
const N = Number(process.env.LP_OCR_PAGES) || 80, RUNS = Number(process.env.LP_OCR_RUNS) || 3, BUDGET = Number(process.env.LP_OCR_BUDGET ?? 8);
export default async ({ launch }) => {
  const t = await launch(benchPdf(N), { timeout: 120000 });
  const info = await t.eval(() => window.__ls.features.host.feat('ocr-info', { session: window.__lsOcr.session }));
  // the renderer's share: render + gray for a few pages, one at a time
  const rend = await t.eval(async () => {
    const o = window.__lsOcr, ms = [];
    for (const p of window.__ls.doc.pages.slice(0, 5)) {
      const t0 = performance.now();
      const px = await o.grayPixels(p, o.ocrScale(p, (await o.plan(p, true)).native), p.layers);
      ms.push(Math.round(performance.now() - t0));
      px.size = `${px.w}x${px.h}`;
      ms.size = px.size;
    }
    return { ms, size: ms.size };
  });
  console.log(`pool ${info.procs} helpers; render+gray per page ${rend.ms.join(' ')} ms at ${rend.size}`);
  // the Recognize Text dialog warms the helpers while it's open; give it the same 2 s
  await t.eval(() => window.__lsOcr.warm());
  await t.win.waitForTimeout(2000);
  const rates = [];
  for (let r = 0; r < RUNS; r++) {
    const res = await t.eval(async () => {
      const j = window.__lsOcr.start(window.__ls.doc.pages, { redo: true });
      await j.promise;
      return { ocred: j.ocred, failed: j.failed.length, ms: j.ms, render: j.renderMs / j.ocred, vision: j.visionMs / j.ocred, wait: j.waitMs / j.ocred };
    });
    const rate = res.ocred / (res.ms / 1000);
    rates.push(rate);
    console.log(`run ${r + 1}: ${res.ocred} pages in ${(res.ms / 1000).toFixed(1)} s = ${rate.toFixed(2)} pages/s (${res.failed} failed); per page: render ${res.render.toFixed(0)} ms, Vision ${res.vision.toFixed(0)} ms, wait for result ${res.wait.toFixed(0)} ms`);
  }
  rates.sort((a, b) => a - b);
  const load = (await import('node:os')).loadavg()[0];
  console.log(`pages/s min ${rates[0].toFixed(2)} median ${rates[rates.length >> 1].toFixed(2)} max ${rates.at(-1).toFixed(2)} (load average ${load.toFixed(1)} on ${(await import('node:os')).cpus().length} cores)`);
  if (rates[rates.length >> 1] < BUDGET) throw new Error(`median ${rates[rates.length >> 1].toFixed(2)} pages/s is under the ${BUDGET} pages/s budget`);
};
