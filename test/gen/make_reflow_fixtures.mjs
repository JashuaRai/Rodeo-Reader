// Paragraph-reflow fixtures (pdf-lib + Ghostscript). Usage: node test/gen/make_reflow_fixtures.mjs
//   text_reflow.pdf
//   p1  ragged paragraph (Helvetica 11, 14 pt leading, wrapped at 300 pt), a justified
//       paragraph with an 18 pt first-line indent (Times 11, Tw per line), a numbered
//       list with hanging indents, an address block, a right-aligned and a centred
//       paragraph, and a paragraph with a Courier footer line 8 pt under it
//   p2  one ~2,000-character paragraph (Helvetica 10, 12 pt leading, 460 pt wide)
//   p3  a ragged paragraph turned 90° (reads bottom to top) and one at 12°
//   p4  /Rotate 90 page whose content displays upright, with a ragged paragraph
//   p5  p1 as a 150 dpi gray scan (no text layer)
// The truth (lines as drawn) is in the document's Subject as JSON: { p1: {...}, ... }.
import { PDFDocument, PDFName, StandardFonts, degrees, beginText, endText, setFontAndSize, moveText, setWordSpacing, showText, pushGraphicsState, popGraphicsState, concatTransformationMatrix } from 'pdf-lib';
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
const OUT = new URL('../fixtures/', import.meta.url).pathname;

const RAGGED = 'The quarterly review covers every unit in the building and the changes made since the last visit. Staff training was completed on schedule, and the new supply room is now open on the second floor. Please send any questions to the office before the end of the month so they can be answered at the next meeting.';
const JUST = 'Justified text keeps both edges straight by stretching the spaces between words on every line except the last one. This paragraph also starts with a first-line indent, which has to stay where it is when the text is edited and wrapped again, while the other lines keep their own left edge.';
const ITEMS = ['First item of the list wraps onto a second line that lines up under the text, not under the number.', 'Second item is short.', 'Third item is long enough to wrap as well, and it keeps the same hanging indent.'];
const ADDRESS = ['Office Manager', '1200 Example Avenue', 'Suite 400', 'Springfield, ST 00000'];
const RIGHT = 'Right-aligned text keeps its right edge in place, and short lines start further to the right than long ones do.';
const CENTER = 'Centred text sits in the middle of its column, and every wrapped line is centred on its own.';
const OVER = 'This paragraph has a footer line just under it, so adding more text makes it run into the footer.';
const LONG = Array.from({ length: 16 }, (_, i) => `Sentence ${i + 1} of the long paragraph describes routine work in plain words, so the paragraph is long enough to measure typing speed.`).join(' ');

// drawn width (pdf-lib's own widthOfTextAtSize adds kerning it never draws)
const wid = (font, s, size) => [...s].reduce((w, c) => w + font.widthOfTextAtSize(c, size), 0);

// greedy wrap: [{ words, text }]
function wrap(text, font, size, width, firstIndent = 0) {
  const words = text.split(' ');
  const lines = [];
  let cur = [];
  for (const w of words) {
    const ind = lines.length ? 0 : firstIndent;
    const t = [...cur, w].join(' ');
    if (cur.length && wid(font, t, size) > width - ind) {
      lines.push(cur);
      cur = [w];
    } else cur.push(w);
  }
  if (cur.length) lines.push(cur);
  return lines.map((ws) => ws.join(' '));
}

const d = await PDFDocument.create();
const hv = await d.embedFont(StandardFonts.Helvetica);
const tr = await d.embedFont(StandardFonts.TimesRoman);
const cr = await d.embedFont(StandardFonts.Courier);
const truth = {};

// ---------- p1 ----------
{
  const p = d.addPage([612, 792]);
  const t = {};
  // A: ragged
  t.ragged = wrap(RAGGED, hv, 11, 300).map((s, i) => ({ text: s, x: 72, y: 740 - 14 * i }));
  for (const l of t.ragged) p.drawText(l.text, { x: l.x, y: l.y, size: 11, font: hv });
  // B: justified, 18 pt first-line indent, width 300
  const jl = wrap(JUST, tr, 11, 300, 18);
  t.justified = [];
  p.setFont(tr);
  jl.forEach((s, i) => {
    const x = 72 + (i ? 0 : 18), w = 300 - (i ? 0 : 18), y = 640 - 14 * i;
    const n = (s.match(/ /g) || []).length;
    const tw = i < jl.length - 1 && n ? (w - wid(tr, s, 11)) / n : 0;
    p.pushOperators(beginText(), setFontAndSize(p.fontKey, 11), setWordSpacing(tw), moveText(x, y), showText(tr.encodeText(s)), endText());
    t.justified.push({ text: s, x, y, tw });
  });
  // C: numbered list, hanging indent (number at 72, text at 90), width 280
  t.list = [];
  let y = 545;
  ITEMS.forEach((it, k) => {
    p.drawText(`${k + 1}.`, { x: 72, y, size: 11, font: hv });
    for (const [i, s] of wrap(it, hv, 11, 262).entries()) {
      p.drawText(s, { x: 90, y, size: 11, font: hv });
      t.list.push({ text: (i ? '' : `${k + 1}. `) + s, x: i ? 90 : 72, y });
      y -= 14;
    }
  });
  // D: address block
  t.address = ADDRESS.map((s, i) => ({ text: s, x: 400, y: 740 - 14 * i }));
  for (const l of t.address) p.drawText(l.text, { x: l.x, y: l.y, size: 11, font: hv });
  // E: right-aligned (right edge 540) and centred (centre 456), width 160
  t.right = wrap(RIGHT, hv, 11, 160).map((s, i) => ({ text: s, x: 540 - wid(hv, s, 11), y: 440 - 14 * i }));
  t.center = wrap(CENTER, hv, 11, 160).map((s, i) => ({ text: s, x: 300 - wid(hv, s, 11) / 2, y: 340 - 14 * i }));
  for (const l of [...t.right, ...t.center]) p.drawText(l.text, { x: l.x, y: l.y, size: 11, font: hv });
  // F: a paragraph with a footer line 8 pt under its last baseline
  t.over = wrap(OVER, hv, 11, 200).map((s, i) => ({ text: s, x: 72, y: 230 - 14 * i }));
  for (const l of t.over) p.drawText(l.text, { x: l.x, y: l.y, size: 11, font: hv });
  t.footer = { text: 'FOOTER LINE UNDER THE PARAGRAPH', x: 72, y: t.over.at(-1).y - 12 };
  p.drawText(t.footer.text, { x: 72, y: t.footer.y, size: 8, font: cr });
  truth.p1 = t;
}
// ---------- p2 ----------
{
  const p = d.addPage([612, 792]);
  truth.p2 = { long: wrap(LONG, hv, 10, 460).map((s, i) => ({ text: s, x: 72, y: 740 - 12 * i })) };
  for (const l of truth.p2.long) p.drawText(l.text, { x: l.x, y: l.y, size: 10, font: hv });
}
// ---------- p3 ----------
{
  const p = d.addPage([612, 792]);
  const lines = wrap('Sideways paragraph text runs up the page and wraps onto more lines like any other paragraph does.', hv, 12, 220);
  // 90°: baseline goes up; next line is to the right (+x), 15 pt apart
  truth.p3 = { side: lines.map((s, i) => ({ text: s, x: 100 + 15 * i, y: 200 })), tilt: [] };
  for (const l of truth.p3.side) p.drawText(l.text, { x: l.x, y: l.y, size: 12, font: hv, rotate: degrees(90) });
  const tl = wrap('A tilted paragraph sits at twelve degrees and still wraps along its own baseline.', tr, 12, 200);
  const a = (12 * Math.PI) / 180;
  tl.forEach((s, i) => {
    // next line: 15 pt down the tilted frame
    const x = 300 + 15 * i * Math.sin(a), y = 300 - 15 * i * Math.cos(a);
    p.drawText(s, { x, y, size: 12, font: tr, rotate: degrees(12) });
    truth.p3.tilt.push({ text: s, x, y });
  });
}
// ---------- p4: /Rotate 90, content drawn so it displays upright ----------
{
  const p = d.addPage([792, 612]);
  p.setRotation(degrees(90));
  const lines = wrap('This paragraph is on a page turned with Rotate 90 and is drawn so it reads upright on screen.', hv, 11, 260);
  // displayed page is 612 x 792 (portrait); display (X, Y-up) -> media (Y?, ...):
  // with /Rotate 90 the displayed x runs along media y, displayed y-up along media -x
  p.pushOperators(pushGraphicsState(), concatTransformationMatrix(0, 1, -1, 0, 792, 0));
  // now drawing in displayed portrait coordinates (x right, y up, 612 x 792)
  p.setFont(hv);
  truth.p4 = { para: lines.map((s, i) => ({ text: s, x: 72, y: 700 - 14 * i })) };
  for (const l of truth.p4.para) p.pushOperators(beginText(), setFontAndSize(p.fontKey, 11), moveText(l.x, l.y), showText(hv.encodeText(l.text)), endText());
  p.pushOperators(popGraphicsState());
}
// explicit /Widths (ASCII), so every reader measures the standard fonts the
// way the lines were wrapped here (pdf.js has its own metrics otherwise)
for (const f of [hv, tr, cr]) {
  await f.embed();
  const dict = d.context.lookup(f.ref);
  const ws = [];
  for (let c = 32; c <= 126; c++) ws.push(Math.round(wid(f, String.fromCharCode(c), 1000) * 1000) / 1000);
  dict.set(PDFName.of('FirstChar'), d.context.obj(32));
  dict.set(PDFName.of('LastChar'), d.context.obj(126));
  dict.set(PDFName.of('Widths'), d.context.obj(ws));
}
d.setSubject(JSON.stringify(truth));
const bytes = await d.save();
// ---------- p5: p1 scanned ----------
const tmp = mkdtempSync(tmpdir() + '/ls-reflowfx-');
writeFileSync(tmp + '/v.pdf', bytes);
execFileSync('gs', ['-q', '-sDEVICE=pnggray', '-r150', '-dTextAlphaBits=4', '-dFirstPage=1', '-dLastPage=1', '-o', tmp + '/p1.png', tmp + '/v.pdf']);
const d2 = await PDFDocument.load(bytes);
d2.addPage([612, 792]).drawImage(await d2.embedPng(readFileSync(tmp + '/p1.png')), { x: 0, y: 0, width: 612, height: 792 });
writeFileSync(OUT + 'text_reflow.pdf', await d2.save());
console.log('ok text_reflow.pdf');
