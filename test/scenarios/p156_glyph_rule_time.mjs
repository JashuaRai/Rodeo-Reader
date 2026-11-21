// The glyph rule stays fast: one erase over a page of about 2,000 printed
// glyphs (and an OCR copy of them) is judged in a few region renders, the
// save adding at most 3 s over the same save without it; a 961-page file with
// small erases on 3 pages saves at most 2 s slower than without them. The
// erased text is gone and the rest kept.
import { PDFDocument, StandardFonts, PDFName } from 'pdf-lib';
import { writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, addPatches } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const text = (pdf, n) => execFileSync('pdftotext', ['-f', String(n), '-l', String(n), '-raw', pdf, '-']).toString();

export default async ({ launch, OUT }) => {
  // 1. 50 lines x 40 characters, printed, each with an OCR copy over it
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([612, 792]);
  p.node.set(PDFName.of('Resources'), d.context.obj({ Font: { F1: font.ref } }));
  const lines = Array.from({ length: 50 }, (_, l) => `Line ${String(l + 1).padStart(2, '0')} erased note text abcdefghijklmnopq`);
  const ops = lines.map((s, l) => `BT 0 Tr /F1 10 Tf 60 ${740 - l * 13.5} Td (${s}) Tj ET\nBT 3 Tr /F1 10 Tf 60 ${740 - l * 13.5} Td (${s}) Tj ET`).join('\n');
  p.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(ops)));
  const src1 = TMP + 'p156_dense.pdf';
  writeFileSync(src1, await d.save());
  const t = await launch(src1);
  const save = async (out) => {
    const t0 = Date.now();
    await t.eval((p) => window.__ls.writeDoc(p), out);
    return (Date.now() - t0) / 1000;
  };
  await save(OUT + 'p156_warm.pdf');
  const plain = await save(OUT + 'p156_plain.pdf');
  await addPatches(t, 0, [{ x: 55, y: 40, w: 270, h: 700 }]);
  const erased = await save(OUT + 'p156_erased.pdf');
  qpdfCheck(OUT + 'p156_erased.pdf');
  const left = text(OUT + 'p156_erased.pdf', 1);
  console.log(JSON.stringify({ glyphs: lines.join('').replace(/ /g, '').length, ocrGlyphs: lines.join('').replace(/ /g, '').length, plain, erased, left: left.slice(0, 80) }));
  assert(!/erased note/.test(left), 'the erased lines are still in the text');
  assert(erased - plain < 3, `the erase added ${(erased - plain).toFixed(1)} s`);
  await t.close();

  // 2. 961 pages, small erases on 3 of them
  const src2 = TMP + 'p150_961.pdf';
  if (!existsSync(src2)) {
    const e = await PDFDocument.create();
    const f = await e.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < 961; i++) {
      const q = e.addPage([612, 792]);
      for (let l = 0; l < 30; l++) q.drawText(`Page ${i + 1} line ${l + 1}: progress note text for a long record.`, { x: 72, y: 700 - l * 18, size: 11, font: f });
    }
    writeFileSync(src2, await e.save());
  }
  const u = await launch(src2, { timeout: 180000 });
  const save2 = async (out) => {
    const t0 = Date.now();
    await u.eval((p) => window.__ls.writeDoc(p), out);
    return (Date.now() - t0) / 1000;
  };
  await save2(OUT + 'p156_961_warm.pdf');
  const plain2 = await save2(OUT + 'p156_961_plain.pdf');
  for (const i of [10, 480, 950]) await addPatches(u, i, [{ x: 70, y: 792 - 700 - 14, w: 60, h: 16 }]);
  const erased2 = await save2(OUT + 'p156_961_erased.pdf');
  console.log(JSON.stringify({ pages: 961, plain: plain2, erased: erased2 }));
  for (const i of [10, 480, 950]) {
    const s = text(OUT + 'p156_961_erased.pdf', i + 1);
    assert(!s.startsWith(`Page ${i + 1} line 1:`) && s.includes(`Page ${i + 1} line 2:`), `page ${i + 1}: ` + JSON.stringify(s.slice(0, 60)));
  }
  assert(erased2 - plain2 < 2, `three small erases added ${(erased2 - plain2).toFixed(1)} s`);
  await u.close();
};
