// Where would Redo replace the file's old OCR layer, and where keep it (and why)?
// Pages with invisible text over their images, counted per reason. Numbers only.
//   LP_OCR_FILE=synthetic-test-fixtures/<file>.pdf env -u ELECTRON_RUN_AS_NODE node test/driver.mjs test/probe/ocr_redo.mjs
const FILE = process.env.LP_OCR_FILE;
export default async ({ launch }) => {
  if (!FILE) throw new Error('set LP_OCR_FILE');
  const t = await launch(FILE, { timeout: 600000 });
  const r = await t.eval(async () => {
    const o = window.__lsOcr, counts = { replace: 0 }, t0 = performance.now();
    let withLayer = 0;
    for (const p of window.__ls.doc.pages) {
      const pl = await o.plan(p, true);
      if (!pl.hadLayer) continue;
      withLayer++;
      const rep = await o.replaceable(p);
      if (rep.ok) counts.replace++;
      else counts[rep.why] = (counts[rep.why] || 0) + 1;
      p.pdfPage.cleanup();
    }
    o.releaseMakeup();
    return { pages: window.__ls.doc.pages.length, withLayer, counts, s: (performance.now() - t0) / 1000 };
  });
  console.log(`${FILE.split('/').pop()}: ${r.pages} pages, ${r.withLayer} with an invisible layer: Redo replaces ${r.counts.replace}, keeps ${r.withLayer - r.counts.replace} (${JSON.stringify(r.counts)}) [${r.s.toFixed(0)} s]`);
};
