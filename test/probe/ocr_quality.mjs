// OCR against a file's existing text layer (a rough reference: that layer is
// someone else's OCR). Prints numbers and page numbers only, never page text.
// LP_OCR_FILE=synthetic-test-fixtures/<file>.pdf LP_OCR_SAMPLE=20 (pages, spread evenly)
//   env -u ELECTRON_RUN_AS_NODE node test/driver.mjs test/probe/ocr_quality.mjs
import { score } from '../ocrcheck.mjs';
const FILE = process.env.LP_OCR_FILE, SAMPLE = Number(process.env.LP_OCR_SAMPLE) || 20;
export default async ({ launch }) => {
  if (!FILE) throw new Error('set LP_OCR_FILE');
  const t0 = Date.now();
  const t = await launch(FILE, { timeout: 600000 });
  console.log(`opened in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  const r = await t.eval(async ([sample, planAll]) => {
    const pages = window.__ls.doc.pages;
    // raster pages that carry a text layer, spread over the file
    const order = [...pages.keys()].sort((a, b) => ((a * 0.618034) % 1) - ((b * 0.618034) % 1));
    const pick = [], kinds = {};
    const long = [];
    const obs = new PerformanceObserver((l) => l.getEntries().forEach((e) => long.push(e.duration)));
    obs.observe({ entryTypes: ['longtask'] });
    const t0 = performance.now();
    for (const i of order) {
      if (pick.length >= sample && !planAll) break;
      const pl = await window.__lsOcr.plan(pages[i], false);
      const k = pl.skip || 'needs OCR';
      kinds[k] = (kinds[k] || 0) + 1;
      if (pl.skip === 'text' && pick.length < sample) pick.push(i);
    }
    const planMs = performance.now() - t0;
    await new Promise((r) => setTimeout(r, 100));
    obs.disconnect();
    const longest = Math.max(0, ...long), longN = long.length;
    pick.sort((a, b) => a - b);
    const out = [];
    const { textContent, baseViewport } = await import('./js/pdfengine.js');
    for (const i of pick) {
      const p = pages[i];
      // reference words from the existing layer: each item split at spaces, widths by characters
      const vp = baseViewport(p.pdfPage);
      const mk = await (await import('./js/ocrpage.js')).makeup(p);
      const ref = [];
      for (const it of (await textContent(p.pdfPage)).items) {
        if (!it.str.trim()) continue;
        const [a, b, c, d, e, f] = it.transform;
        const [x0, y0] = vp.convertToViewportPoint(e, f), [x1, y1] = vp.convertToViewportPoint(e + (a / Math.hypot(a, b)) * it.width, f + (b / Math.hypot(a, b)) * it.width);
        const [x2, y2] = vp.convertToViewportPoint(e + c, f + d);
        if (Math.abs(y1 - y0) > 1) continue; // upright items only (reference boxes are rough)
        if (!mk.images.some((r) => x0 >= r.x && x0 <= r.x + r.w && y0 >= r.y && y0 <= r.y + r.h)) continue; // OCR reads the images only
        const h = Math.abs(y2 - y0) || it.height, n = it.str.length;
        let k = 0;
        for (const m of it.str.matchAll(/\S+/g)) {
          ref.push({ text: m[0], x: x0 + ((x1 - x0) * m.index) / n, y: y0 - h, w: ((x1 - x0) * m[0].length) / n, h: h * 1.2 });
          k++;
        }
      }
      const j = window.__lsOcr.start([p], { redo: true });
      await j.promise;
      out.push({ page: i + 1, ref, lines: p.ocr?.lines || [], failed: j.failed.length });
    }
    return { out, kinds, planMs, longest, longN };
  }, [SAMPLE, !!process.env.LP_OCR_PLANALL]);
  console.log(`page kinds (${Object.values(r.kinds).reduce((a, b) => a + b, 0)} pages looked at, ${(r.planMs / 1000).toFixed(1)} s, main-thread tasks over 50 ms: ${r.longN}, longest ${r.longest.toFixed(0)} ms): ${JSON.stringify(r.kinds)}`);
  let chars = 0, agree = 0, empty = 0;
  for (const p of r.out) {
    if (!p.ref.length) { empty++; continue; }
    const s = score(p.ref, p.lines);
    chars += s.chars;
    agree += s.agree;
    console.log(`page ${p.page}: reference words ${s.words}, OCR lines ${p.lines.length}, character agreement ${(100 * s.ratio).toFixed(1)}%, word boxes median ${s.centerMedian?.toFixed(1)} pt apart${p.failed ? ', FAILED' : ''}`);
  }
  console.log(`${FILE.split('/').pop()}: ${r.out.length} pages sampled (${empty} with no reference text), overall character agreement ${(100 * agree / (chars || 1)).toFixed(1)}%`);
};
