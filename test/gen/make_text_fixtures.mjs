// Text-editing fixtures (pdf-lib + Ghostscript). Usage: node test/gen/make_text_fixtures.mjs
//   text_columns.pdf  two columns with a narrow gutter, a BLACK RED line
//   text_rotated.pdf  p1 vector text at 12° and 90°; p2 the same page as a 150 dpi
//                     gray scan; p3 that scan on a /Rotate 270 page (displays upright)
import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
const OUT = new URL('../fixtures/', import.meta.url).pathname;

{
  const d = await PDFDocument.create();
  const p = d.addPage([612, 792]);
  const f = await d.embedFont(StandardFonts.Helvetica);
  p.drawText('BLACK ', { x: 72, y: 700, size: 18, font: f, color: rgb(0, 0, 0) });
  p.drawText('RED', { x: 72 + f.widthOfTextAtSize('BLACK ', 18), y: 700, size: 18, font: f, color: rgb(1, 0, 0) });
  // gutter: 13pt after the short first line, under 4pt after the long second one
  p.drawText('Left column first line', { x: 72, y: 630, size: 12, font: f });
  p.drawText('Right column first line', { x: 205, y: 630, size: 12, font: f });
  p.drawText('Left column second line', { x: 72, y: 612, size: 12, font: f });
  p.drawText('Right column second line', { x: 205, y: 612, size: 12, font: f });
  writeFileSync(OUT + 'text_columns.pdf', await d.save());
}

{
  const vec = await PDFDocument.create();
  const p = vec.addPage([612, 792]);
  const f = await vec.embedFont(StandardFonts.TimesRoman);
  p.drawText('Rotate original text', { x: 72, y: 560, size: 20, font: f, rotate: degrees(12) });
  p.drawText('Sideways label here', { x: 520, y: 200, size: 16, font: f, rotate: degrees(90) });
  p.drawText('Plain upright line', { x: 72, y: 700, size: 16, font: f });
  const vbytes = await vec.save();
  // the same page as a gray scan
  const tmp = mkdtempSync(tmpdir() + '/ls-textfx-');
  writeFileSync(tmp + '/v.pdf', vbytes);
  execFileSync('gs', ['-q', '-sDEVICE=pnggray', '-r150', '-o', tmp + '/v.png', tmp + '/v.pdf']);
  const png = readFileSync(tmp + '/v.png');
  const d = await PDFDocument.load(vbytes);
  const img = await d.embedPng(png);
  d.addPage([612, 792]).drawImage(img, { x: 0, y: 0, width: 612, height: 792 });
  // /Rotate 270 shows the page turned 90° counterclockwise: draw the scan
  // turned the other way on a landscape MediaBox so it reads upright
  const r = d.addPage([792, 612]);
  r.setRotation(degrees(270));
  r.drawImage(img, { x: 0, y: 612, width: 612, height: 792, rotate: degrees(-90) });
  writeFileSync(OUT + 'text_rotated.pdf', await d.save());
}
console.log('ok text_columns.pdf text_rotated.pdf');
