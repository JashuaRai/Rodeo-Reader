// Real text stays fast: the same header on all 961 pages (what page numbers
// and headers produce) adds at most 3 s to the save and never blocks the page
// for more than 200 ms; one page with 3,000 distinct words saves in under 5 s.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync, existsSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, pdftext } from '../pdfcheck.mjs';
import { pageInfo } from '../realtext.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch, OUT }) => {
  const src = TMP + 'p150_961.pdf';
  if (!existsSync(src)) {
    const d = await PDFDocument.create();
    const font = await d.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < 961; i++) {
      const p = d.addPage([612, 792]);
      for (let l = 0; l < 30; l++) p.drawText(`Page ${i + 1} line ${l + 1}: progress note text for a long record.`, { x: 72, y: 700 - l * 18, size: 11, font });
    }
    writeFileSync(src, await d.save());
  }
  const t = await launch(src, { timeout: 180000 });
  const timed = async (path) => {
    await t.eval(() => {
      window.__blocked = 0;
      window.__obs?.disconnect();
      window.__obs = new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__blocked = Math.max(window.__blocked, e.duration); });
      window.__obs.observe({ entryTypes: ['longtask'] });
    });
    const t0 = Date.now();
    await t.save(path);
    const wall = (Date.now() - t0) / 1000;
    const blocked = Math.round(await t.eval(async () => (await new Promise((r) => setTimeout(r, 300)), window.__blocked)));
    return { wall, blocked };
  };
  // (a first save warms code and caches for both)
  await t.save(OUT + 'p150_warm.pdf');
  const plain = await timed(OUT + 'p150_plain.pdf');
  // the same header text object on every page
  await t.eval(async () => {
    const { familyStyle } = await import('./js/fonts.js');
    const { newTextObject } = await import('./js/textmodel.js');
    const { withBox } = await import('./js/render.js');
    const st = { ...familyStyle('Helvetica'), size: 10, color: '#333333' };
    for (const p of window.__ls.doc.pages) p.objects = [withBox({ ...newTextObject(72, 30, st), lines: [{ dx: 0, runs: [{ text: 'Harborview Logistics - Confidential - Audit packet', style: st }] }] })];
  });
  const headers = await timed(OUT + 'p150_headers.pdf');
  const again = await timed(OUT + 'p150_headers.pdf');
  console.log(JSON.stringify({ plain, headers, again }));
  qpdfCheck(OUT + 'p150_headers.pdf');
  assert(pageInfo(OUT + 'p150_headers.pdf', 961).text.includes('Confidential'), 'the header is not on the last page');
  // the first save with them (nothing cached) and the next both
  for (const [k, r] of [['first', headers], ['second', again]]) {
    assert(r.wall - plain.wall <= 3, `headers on 961 pages added ${(r.wall - plain.wall).toFixed(1)} s to the ${k} save`);
    assert(r.blocked <= 200, `the ${k} save blocked the page for ${r.blocked} ms`);
  }
  await t.close();

  // one page, 3,000 distinct words of real text
  const t2 = await launch('test/fixtures/word_letter.pdf');
  await t2.eval(() => window.__ls.run('blankPage'));
  await t2.idle();
  await t2.eval(async () => {
    const { familyStyle } = await import('./js/fonts.js');
    const { newTextObject } = await import('./js/textmodel.js');
    const { withBox } = await import('./js/render.js');
    const st = { ...familyStyle('Helvetica'), size: 3, color: '#000000' };
    const L = 'abcdefghijklmnopqrstuvwxyz';
    const word = (n) => L[n % 26] + L[Math.floor(n / 26) % 26] + L[Math.floor(n / 676) % 26] + 'x';
    const lines = [];
    for (let i = 0; i < 3000; i += 30) lines.push(Array.from({ length: 30 }, (_, k) => word(i + k)).join(' '));
    const o = withBox({ ...newTextObject(20, 20, st), lineHeight: 3.6, lines: lines.map((text) => ({ dx: 0, runs: [{ text, style: st }] })) });
    window.__ls.doc.pages[1].objects = [o];
  });
  const t0 = Date.now();
  await t2.save(OUT + 'p150_words.pdf');
  const wall = (Date.now() - t0) / 1000;
  console.log('3,000 words:', wall, 's');
  const info = pageInfo(OUT + 'p150_words.pdf', 2);
  assert(Object.values(info.fonts).some((f) => f.subtype === '/Type0' && /OpenType/.test(f.file || '')) && info.images === 0, 'the words were not saved as real text');
  assert(pdftext(OUT + 'p150_words.pdf').includes('aaax'), 'words not extracted');
  assert(wall < 5, `3,000 words took ${wall} s`);
};
