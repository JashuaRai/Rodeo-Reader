// Remove Page Numbers on scans: an image-only PDF (OCR of the margin strips
// only), the same with page.ocr filled in (no OCR call), and an OCRmyPDF-style
// invisible text layer (the ink is filled, the hidden glyphs leave on save).
// The constant "2026" in the footer and the body lines stay.
import { pdftext } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

// dark pixels of the page composite in unit rectangles
const ink = (t, i, rects) => t.eval(async ([i, rects]) => {
  const { renderComposite } = await import('./js/render.js');
  const p = window.__ls.doc.pages[i], s = 150 / 72;
  const c = await renderComposite(p, s);
  const g = c.getContext('2d', { willReadFrequently: true });
  return rects.map(([x, y, w, h]) => {
    const d = g.getImageData(Math.round(x * s), Math.round(y * s), Math.round(w * s), Math.round(h * s)).data;
    let n = 0;
    for (let k = 0; k < d.length; k += 4) if (d[k] + d[k + 1] + d[k + 2] < 330) n++;
    return n;
  });
}, [i, rects]);
// fixture spots (units = pt): "Page N" top right, "- N -" bottom center, "2026" bottom left, a body line
const SPOTS = [[495, 30, 75, 22], [270, 740, 72, 24], [50, 740, 50, 24], [70, 102, 300, 16]];

async function run(launch, OUT, file, { pageOcr = false, pages = 6, harder = false } = {}) {
  const t = await launch(file);
  let calls = 0;
  if (pageOcr) {
    // what the OCR feature leaves: page.ocr in page units
    await t.eval(async () => {
      const { workRegion } = await import('./js/render.js');
      for (const p of window.__ls.doc.pages) {
        const c = await workRegion(p, { x: 0, y: 0, w: Math.round(p.width * p.workScale), h: Math.round(p.height * p.workScale) });
        const png = new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/png'))).arrayBuffer());
        const res = await window.host.ocr(png);
        const U = (b) => ({ x: b.x * p.width, y: b.y * p.height, w: b.w * p.width, h: b.h * p.height });
        p.ocr = { lines: res.lines.map((l) => ({ text: l.text, ...U(l), words: (l.words || []).map((w) => ({ text: w.text, ...U(w) })) })), source: 'vision', scale: 1 };
      }
    });
  }
  await t.eval(() => {
    const f = window.__ls.features, real = f.host;
    window.__ocrCalls = 0;
    f.host = { ...real, ocr: (png) => (window.__ocrCalls++, real.ocr(png)) };
  });
  const before = await Promise.all([0, 3].map((i) => ink(t, i, SPOTS)));
  const series = await t.eval(async (harder) => {
    const { series } = await window.__ls.features.pagenumbers.scan({ raster: harder });
    window.__found = series.flatMap((x) => x.items).filter((c) => c.exact && c.plan); // the maybe ticked too
    return series.map((x) => ({ label: `${x.slot}: “${x.items[0].text}” … “${x.items.at(-1).text}”`, n: x.items.length, sure: x.sure, ok: x.items.filter((c) => c.exact && c.plan).length, src: x.items[0].src }));
  }, harder);
  calls = await t.eval(() => window.__ocrCalls);
  console.log(file, pageOcr ? '(page.ocr)' : '', series, 'ocr calls', calls);
  assert(series.length === 2 && series.every((s) => s.ok === s.n), 'want 2 series, all removable: ' + JSON.stringify(series));
  assert(series.find((s) => /Page 1/.test(s.label))?.sure && !series.find((s) => /- ?1 ?-/.test(s.label))?.sure, '"Page N" sure, "- N -" a maybe: ' + JSON.stringify(series));
  assert(series.some((s) => /Top right: “Page 1” … “Page \d”/.test(s.label) && s.n === pages), 'top right Page N');
  assert(series.some((s) => /Bottom center: “- ?1 ?-” … “- ?\d ?-”/.test(s.label) && s.n === pages), 'bottom center - N -');
  // OCR: two strips per page when the page has no readable margin text; or,
  // for a hidden text layer or page.ocr, one look at each number's own box
  // (that text is only a hint: the printed number must read the same)
  assert(calls === pages * 2, 'OCR calls: ' + calls);
  const r = await t.eval(async () => {
    const r = await window.__ls.features.pagenumbers.remove(window.__found);
    return { ...r, layers: window.__ls.doc.pages.map((p) => p.layers.length) };
  });
  await t.idle();
  assert(r.removed === pages * 2 && r.layers.length === pages && r.layers.every((n) => n === 2), 'removed: ' + JSON.stringify(r));
  const after = await Promise.all([0, 3].map((i) => ink(t, i, SPOTS)));
  console.log('ink before', before, 'after', after);
  for (const k of [0, 1]) {
    const [b, a] = [before[k], after[k]];
    assert(b[0] > 40 && b[1] > 40 && a[0] < 3 && a[1] < 3, `numbers not erased on page ${k ? 4 : 1}: ${b} -> ${a}`);
    assert(Math.abs(a[2] - b[2]) <= 2 && Math.abs(a[3] - b[3]) <= 2, `other ink changed on page ${k ? 4 : 1}: ${b} -> ${a}`);
  }
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[3], false));
  await t.idle();
  const shotPath = await t.shotRect(file.replace(/.*\//, 'p192_').replace('.pdf', '') + (pageOcr ? '_pageocr' : ''), 3, 0, 700, 612, 92);
  if (/ocr/.test(file)) {
    const out = OUT + 'p192_ocr.pdf';
    await t.save(out);
    const txt = pdftext(out).split('\f');
    assert(/Section 1\./.test(txt[0]) && /2026/.test(txt[0]), 'hidden body text lost on save');
    assert(!/- 1 -/.test(txt[0]) && !/Page 1\b/.test(txt[0]) && !/- 4 -/.test(txt[3]), 'hidden page-number text still in the saved file:\n' + txt[0].slice(-300));
  }
  // one undo step
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert((await t.eval(() => window.__ls.doc.pages.every((p) => !p.layers.length))), 'undo');
  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  await t.close();
  return shotPath;
}

export default async ({ launch, OUT }) => {
  await run(launch, OUT, 'test/fixtures/pn_scan.pdf');
  await run(launch, OUT, 'test/fixtures/pn_scan.pdf', { pageOcr: true });
  await run(launch, OUT, 'test/fixtures/pn_scan_ocr.pdf');
  // a scan page with one typed (vector) line in its body: the margins still get OCR
  // (pages with text are read from their pixels only when asked: "Look harder")
  await run(launch, OUT, 'test/fixtures/pn_scan_mixed.pdf', { pages: 4, harder: true });
  console.log('p192 ok');
};
