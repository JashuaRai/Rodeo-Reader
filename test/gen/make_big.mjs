// Synthetic big document for the performance scenarios: N letter pages, every
// third one a 200 dpi scan (its own copy of test/fixtures/scanned_page.jpg, so
// pdf.js decodes each one like a real packet), the rest vector text pages.
// node test/gen/make_big.mjs <out.pdf> [pages=600]
// makeBig(path, pages) is also imported by the scenarios (cached by size).
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';

const root = new URL('../..', import.meta.url).pathname;
const WORDS = 'resident nursing assessment daily skilled therapy minutes oxygen wound care physician order medication review vital signs pain level diet transfer ambulation progress note plan goal family meeting discharge'.split(' ');

export async function makeBig(out, pages = 600, { scanEvery = 3 } = {}) {
  if (existsSync(out) && statSync(out).size > 1000) return out;
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const jpg = readFileSync(root + 'test/fixtures/scanned_page.jpg');
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([612, 792]);
    if (scanEvery && i % scanEvery === scanEvery - 1) {
      const im = await doc.embedJpg(jpg); // a separate image object per page
      page.drawImage(im, { x: 0, y: 0, width: 612, height: 792 });
      continue;
    }
    page.drawText(`Synthetic page ${i + 1}`, { x: 54, y: 740, size: 16, font: bold });
    page.drawRectangle({ x: 54, y: 726, width: 504, height: 1, color: rgb(0.3, 0.3, 0.3) });
    for (let l = 0; l < 46; l++) {
      let s = '';
      while (s.length < 88) s += WORDS[Math.floor(rnd() * WORDS.length)] + ' ';
      page.drawText(s.trim(), { x: 54, y: 704 - l * 14.5, size: 10, font });
    }
  }
  writeFileSync(out, await doc.save({ useObjectStreams: false }));
  return out;
}

if (process.argv[1]?.endsWith('make_big.mjs')) {
  const out = process.argv[2] || 'big.pdf';
  await makeBig(out, +(process.argv[3] || 600));
  console.log('wrote', out);
}
