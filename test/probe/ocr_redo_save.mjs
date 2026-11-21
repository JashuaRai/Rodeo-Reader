// Redo through Save on a real file: N pages with an old layer are read again with Redo
// and saved; the saved words are the new OCR alone, and the pages render as before.
// Numbers only. LP_OCR_FILE=... LP_OCR_N=3
import { execFileSync } from 'node:child_process';
import { diffShare, gsRender } from '../pdfcheck.mjs';
const FILE = process.env.LP_OCR_FILE, N = Number(process.env.LP_OCR_N) || 3;
export default async ({ launch, OUT }) => {
  const t = await launch(FILE, { timeout: 600000 });
  const picked = await t.eval(async (n) => {
    const o = window.__lsOcr, pages = window.__ls.doc.pages, out = [];
    for (let i = 0; i < pages.length && out.length < n; i++) if ((await o.plan(pages[i], true)).hadLayer) out.push(i);
    const j = o.start(out.map((i) => pages[i]), { redo: true });
    await j.promise;
    return { pages: out, kept: j.kept, ocr: out.map((i) => pages[i].ocr.lines.reduce((k, l) => k + l.words.length, 0)) };
  }, N);
  const out = OUT + 'probe_redo_save.pdf';
  await t.save(out);
  for (const [k, i] of picked.pages.entries()) {
    const n = (execFileSync('pdftotext', ['-f', String(i + 1), '-l', String(i + 1), FILE.replace(/.*/, out), '-']).toString().match(/\S+/g) || []).length;
    const before = (execFileSync('pdftotext', ['-f', String(i + 1), '-l', String(i + 1), FILE, '-']).toString().match(/\S+/g) || []).length;
    const d = diffShare(gsRender(FILE, i + 1, 50, OUT + 'probe_a.png'), gsRender(out, i + 1, 50, OUT + 'probe_b.png'));
    console.log(`page ${i + 1}: old layer ${before} words, new OCR ${picked.ocr[k]}, saved ${n}; rendering differs on ${(d[0] * 100).toFixed(2)}% of pixels`);
  }
  console.log('kept:', JSON.stringify(picked.kept));
};
