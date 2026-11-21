// A big all-vector document for the text speed probe (not committed: written to the path given).
// Usage: node test/gen/make_big_text.mjs <out.pdf> [pages]
// Each page: a heading, four wrapped paragraphs (Helvetica 10, 12 pt leading), a footer.
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';

export async function makeBigText(out, pages = 1000) {
  const d = await PDFDocument.create();
  const hv = await d.embedFont(StandardFonts.Helvetica), hb = await d.embedFont(StandardFonts.HelveticaBold);
  const wid = (font, s, size) => [...s].reduce((w, c) => w + font.widthOfTextAtSize(c, size), 0);
  const words = 'the review covers each unit and every change made since the last visit staff training was completed on schedule supply room open second floor questions office month answered meeting plan care daily notes chart weekly team'.split(' ');
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let p = 0; p < pages; p++) {
    const pg = d.addPage([612, 792]);
    pg.drawText(`Section ${p + 1}`, { x: 72, y: 730, size: 14, font: hb });
    let y = 700;
    for (let k = 0; k < 4; k++) {
      const text = Array.from({ length: 70 + Math.floor(rnd() * 40) }, () => words[Math.floor(rnd() * words.length)]).join(' ') + '.';
      let cur = '';
      for (const w of text.split(' ')) {
        const t = cur ? cur + ' ' + w : w;
        if (wid(hv, t, 10) > 468 && cur) { pg.drawText(cur, { x: 72, y, size: 10, font: hv }); y -= 12; cur = w; } else cur = t;
      }
      pg.drawText(cur, { x: 72, y, size: 10, font: hv });
      y -= 26;
    }
    pg.drawText(`Page ${p + 1} of ${pages}`, { x: 280, y: 40, size: 8, font: hv });
  }
  for (const f of [hv, hb]) {
    await f.embed();
    const dict = d.context.lookup(f.ref);
    const ws = [];
    for (let c = 32; c <= 126; c++) ws.push(wid(f, String.fromCharCode(c), 1000));
    dict.set(PDFName.of('FirstChar'), d.context.obj(32));
    dict.set(PDFName.of('LastChar'), d.context.obj(126));
    dict.set(PDFName.of('Widths'), d.context.obj(ws));
  }
  writeFileSync(out, await d.save());
}
if (process.argv[1]?.endsWith('make_big_text.mjs')) await makeBigText(process.argv[2], +(process.argv[3] || 1000));
