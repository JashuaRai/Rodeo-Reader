// A big synthetic document for search timing (written at test time, not committed).
// makeBig(path, pages): letter pages, 50 lines of 9 pt Helvetica each (about
// 3,800 characters a page), 'lorem' about 20 times a page, 'needle' only on
// pages 18, 301 and 600 (1-based), 'qa' about 51,000 times in all, and page 2
// holds 2,400 'x' (a dense page for paint timing).
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync, existsSync } from 'node:fs';

const WORDS = 'patient chart order review nurse therapy daily note care plan assessment medication signed dated record skilled minutes session goal progress weight fluid intake output vital signs pain level bed mobility transfer walk eat dress bathe toilet speech swallow'.split(' ');

export async function makeBig(path, pages = 600) {
  if (existsSync(path)) return path;
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let p = 0; p < pages; p++) {
    const page = d.addPage([612, 792]);
    for (let l = 0; l < 50; l++) {
      const words = [];
      for (let k = 0; k < 12; k++) {
        const r = rnd();
        words.push(r < 0.033 ? 'lorem' : r < 0.033 + 0.82 ? WORDS[Math.floor(rnd() * WORDS.length)] : 'qa');
      }
      if (p === 1) words.splice(0, words.length, ...Array(48).fill('x'));
      if (l === 25 && (p === 17 || p === 300 || p === 599)) words[5] = 'needle';
      page.drawText(words.join(' '), { x: 54, y: 740 - l * 14, size: 9, font: f });
    }
  }
  writeFileSync(path, await d.save());
  return path;
}
