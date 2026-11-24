// One picture on many pages (a letterhead's logo), none of them drawn yet: the analysis of each ends
// (a page number on every page, an Export Flattened and a Save ask for it far from the view).
// (perf/ready: the picture's answer went among the page's objects, the analysis waited among the
// document's, for ever: "it stopped making progress for 60 seconds".)
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { readFileSync, writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';

export default async ({ launch, OUT }) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  const logo = await d.embedJpg(readFileSync(new URL('../fixtures/scanned_page.jpg', import.meta.url)));
  for (let i = 0; i < 60; i++) {
    const p = d.addPage([612, 792]);
    if (i > 39) p.drawImage(logo, { x: 40, y: 700, width: 60, height: 70 });
    p.drawText(`Letterhead page ${i + 1} of a made up record`, { x: 120, y: 730, size: 12, font: f });
  }
  const src = TMP + 'p414.pdf';
  writeFileSync(src, await d.save());
  const t = await launch(src);
  await t.eval(() => { window.__ls.writeStall = 20000; });
  const r = await t.eval(async () => {
    const { rasterInfo } = await import('./js/render.js');
    return Promise.all(window.__ls.doc.pages.map((p) => Promise.race([rasterInfo(p).then(() => p.images.length), new Promise((r) => setTimeout(() => r('waits for ever'), 15000))])));
  });
  if (r.some((n, i) => n !== (i > 39 ? 1 : 0))) throw new Error('the analysis of each page: ' + JSON.stringify(r));
  await t.save(OUT + 'p414_flat.pdf', true);
  const n = (await PDFDocument.load(readFileSync(OUT + 'p414_flat.pdf'))).getPageCount();
  if (n !== 60) throw new Error(n + ' pages exported');
  // the pages are drawn as they were (the logo among them), also the last ones, seen only now
  await t.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[59], false));
  await t.idle(800);
  const dark = await t.eval(() => { const a = window.__ls, v = a.views.get(a.doc.pages[59]), k = v.base.width / v.page.width, d = v.base.getContext('2d').getImageData(Math.round(40 * k), Math.round(22 * k), Math.round(60 * k), Math.round(70 * k)).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 235) n++; return n; });
  if (dark < 20) throw new Error('the logo is not drawn on the last page: ' + dark);
  const errs = t.errors();
  await t.close();
  if (errs.length) throw new Error('console errors: ' + errs.join('\n'));
};
