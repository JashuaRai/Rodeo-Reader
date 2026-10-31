// Text-editing fixtures (pdf-lib + Ghostscript). Usage: node test/gen/make_text_fixtures.mjs
//   text_columns.pdf  two columns with a narrow gutter, a BLACK RED line
//   text_rotated.pdf  p1 vector text at 12° and 90°; p2 the same page as a 150 dpi
//                     gray scan; p3 that scan on a /Rotate 270 page (displays upright)
//   text_layout.pdf   column gutters of exactly 1 em and 8 pt over three lines, and
//                     form rows above prose whose word gap sits at the field's x
//   text_paint.pdf    a black/red line with 3 pt character spacing (Tc)
//   text_scan_fonts.pdf  known fonts and sizes (Times, Courier with runs of spaces,
//                     Helvetica, bold) as a 150 dpi gray scan
import { PDFDocument, StandardFonts, rgb, degrees, beginText, endText, setFontAndSize, moveText, setCharacterSpacing, setFillingRgbColor, showText } from 'pdf-lib';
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
{
  const d = await PDFDocument.create();
  const p = d.addPage([612, 792]);
  const f = await d.embedFont(StandardFonts.Helvetica);
  const t = (s, x, y) => p.drawText(s, { x, y, size: 12, font: f });
  const lw = f.widthOfTextAtSize('Left column long line', 12);
  // a gutter of exactly 1 em, and one of 8 pt, on three consecutive lines
  for (const [y0, gut] of [[500, 12], [400, 8]]) for (let i = 0; i < 3; i++) {
    t('Left column long line', 72, y0 - 18 * i);
    t('Right column text', 72 + lw + gut, y0 - 18 * i);
  }
  // form rows, then prose whose (wide) word gap lands on the field's x
  t('Reference:', 72, 650);
  t('2026', 205, 650);
  t('This sentence has', 205 - 6 - f.widthOfTextAtSize('This sentence has', 12), 632);
  t('ordinary words continuing here.', 205, 632);
  t('Field one', 72, 300);
  t('Field two', 205, 300);
  t('A sentence goes here', 199 - f.widthOfTextAtSize('A sentence goes here', 12), 280);
  t('and continues normally.', 205, 280);
  // p2: two-line columns (8 pt gutter, Helvetica and Courier), ragged column
  // starts, a row shifted 4 pt, right-aligned numbers, and a lone label/value
  const q = d.addPage([612, 792]);
  const c = await d.embedFont(StandardFonts.Courier);
  const u = (s, x, y, font = f) => q.drawText(s, { x, y, size: 12, font });
  for (let i = 0; i < 2; i++) {
    u('Left column long line', 72, 720 - 18 * i);
    u('Right column text', 72 + lw + 8, 720 - 18 * i);
    u('Left cell', 72, 660 - 18 * i, c);
    u('Right cell', 72 + c.widthOfTextAtSize('Left cell', 12) + 8, 660 - 18 * i, c);
  }
  for (let i = 0; i < 3; i++) {
    u('Left column long line', 72, 600 - 18 * i);
    u('Right column text', 72 + lw + 12 + 3 * i, 600 - 18 * i);
    u('Left cell', 72 + (i === 1 ? 4 : 0), 520 - 18 * i, c);
    u('Right cell', 148.8 + (i === 1 ? 4 : 0), 520 - 18 * i, c);
    const n = ['1', '123', '12345'][i];
    u('Item', 72, 440 - 18 * i);
    u(n, 135 - f.widthOfTextAtSize(n, 12), 440 - 18 * i);
  }
  u('Label one', 72, 360, c);
  u('12345', 184.8 - c.widthOfTextAtSize('12345', 12), 360, c);
  u('Label two', 72, 342, c);
  u('12', 184.8 - c.widthOfTextAtSize('12', 12), 342, c);
  u('Label:', 72, 300);
  u('Value', 112, 300);
  writeFileSync(OUT + 'text_layout.pdf', await d.save());
}

{
  const d = await PDFDocument.create();
  const p = d.addPage([612, 792]);
  const f = await d.embedFont(StandardFonts.Helvetica);
  p.setFont(f);
  p.pushOperators(
    beginText(), setFontAndSize(p.fontKey, 18), moveText(72, 700), setCharacterSpacing(3),
    setFillingRgbColor(0, 0, 0), showText(f.encodeText('iiiiiiiiii')),
    setFillingRgbColor(1, 0, 0), showText(f.encodeText('WWWWWW')), endText(),
  );
  writeFileSync(OUT + 'text_paint.pdf', await d.save());
}

{
  // ground truth for the scan font matcher: [font, size, text, y]
  const LINES = [
    ['TimesRoman', 16, 'The quick brown fox jumps over the lazy dog', 700],
    ['Courier', 10, 'PATIENT NAME:  DOE, JOHN      ROOM 104-B', 660],
    ['Courier', 12, 'ADMIT DATE   01/02/2026   UNIT 3', 630],
    ['Helvetica', 11, 'Resident tolerated the procedure without distress.', 600],
    ['HelveticaBold', 14, 'NURSING PROGRESS NOTE', 570],
    ['TimesRoman', 11, 'Physician was notified and new orders were received.', 540],
    ['Courier', 10, 'B/P 128/76   PULSE 72   RESP 18   TEMP 98.2', 510],
    ['TimesRomanItalic', 14, 'Please tell me what year it is right now.', 470],
    ['HelveticaOblique', 12, 'Ask resident to repeat the three words.', 440],
    ['CourierOblique', 10, 'NOTE: SEE ATTACHED ORDERS', 410],
    // typeset quotes are curly, typewriter ones straight
    ['TimesRoman', 14, 'She said, \u201cLet\u2019s go back to the first one.\u201d', 340],
    ['Courier', 10, 'TYPED "AS IS" - DON\'T CHANGE', 310],
  ];
  const vec = await PDFDocument.create();
  const p = vec.addPage([612, 792]);
  for (const [font, size, text, y] of LINES) p.drawText(text, { x: 72, y, size, font: await vec.embedFont(StandardFonts[font]) });
  // upright label then an italic prompt on one line; the second one opens
  // with a quote and has a regular line 10.5 pt below it (tight leading)
  const MIXED = [
    { y: 380, size: 12, runs: [['Helvetica', 'Ask resident:'], ['HelveticaOblique', 'Please repeat these three words now.']] },
    { y: 262, size: 10, runs: [['Helvetica', 'Ask resident:'], ['HelveticaOblique', '\u201cWhat month are we in right now?\u201d']] },
  ];
  for (const { y, size, runs } of MIXED) {
    let mx = 72;
    for (const [font, text] of runs) {
      const mf = await vec.embedFont(StandardFonts[font]);
      p.drawText(text, { x: mx, y, size, font: mf });
      mx += mf.widthOfTextAtSize(text + ' ', size);
    }
  }
  p.drawText('If unable to remember a word, give cue (something to wear).', { x: 72, y: 251.5, size: 10, font: await vec.embedFont(StandardFonts.Helvetica) });
  // p2: erase bands (an underlined line with a tight line below, accents,
  // accents on a rotated line) and phrase styles
  const q = vec.addPage([612, 792]);
  const hv = await vec.embedFont(StandardFonts.Helvetica), hvo = await vec.embedFont(StandardFonts.HelveticaOblique), tr = await vec.embedFont(StandardFonts.TimesRoman);
  q.drawText('Separate underlined words', { x: 72, y: 700, size: 20, font: hv });
  q.drawLine({ start: { x: 72, y: 696 }, end: { x: 72 + hv.widthOfTextAtSize('Separate underlined words', 20), y: 696 }, thickness: 1.2 });
  q.drawText('Neighbor ascenders ABCDE', { x: 72, y: 676, size: 20, font: hv });
  q.drawText('gyp caf\u00e9 na\u00efve jiji;!?.,', { x: 72, y: 620, size: 20, font: hv });
  q.drawText('gyp caf\u00e9 jiji \u00c0\u00c9\u00da', { x: 72, y: 520, size: 20, font: tr, rotate: degrees(12) });
  const PHRASES = [
    { y: 440, runs: [[false, 'Label:'], [true, '\u201cYes\u201d'], [false, 'more upright words here']] },
    { y: 400, runs: [[false, 'Label:'], [true, '\u201cFirst quoted phrase here\u201d'], [false, 'then normal words'], [true, '\u201cSecond quoted phrase here\u201d']] },
  ];
  for (const { y, runs } of PHRASES) {
    let mx = 72;
    for (const [it, text] of runs) {
      q.drawText(text, { x: mx, y, size: 14, font: it ? hvo : hv });
      mx += (it ? hvo : hv).widthOfTextAtSize(text + ' ', 14);
    }
  }
  // tight leading on both sides (12 pt type on 12 pt), and a big logo line
  // over a second one 20 pt below (its t reaches the first's baseline) and
  // small bold type
  const hb = await vec.embedFont(StandardFonts.HelveticaBold);
  q.drawText('Upper line with descenders gypqj gypqj', { x: 72, y: 330, size: 12, font: hv });
  q.drawText('Middle line ascenders bdfhkl and gypqj', { x: 72, y: 318, size: 12, font: hv });
  q.drawText('Lower line ascenders bdfhklt below', { x: 72, y: 306, size: 12, font: hv });
  q.drawText('national', { x: 72, y: 250, size: 30, font: hv });
  q.drawText('government', { x: 72, y: 230, size: 30, font: hv });
  // (right-aligned under it, as in the real logo)
  q.drawText('SERVICES', { x: 72 + hv.widthOfTextAtSize('government', 30) - hb.widthOfTextAtSize('SERVICES', 11), y: 217, size: 11, font: hb });
  // ascenders and descenders sharing rows (12 pt on 10.5 pt): the upper
  // line's descenders are left of the lower line's ascenders, which rise
  // past the valley between the two
  q.drawText('gyp jog gyp more summer sun', { x: 72, y: 160, size: 12, font: hv });
  q.drawText('case macaw ocean If lift hill', { x: 72, y: 149.5, size: 12, font: hv });
  // a typewriter separator row between two text rows, as on a fax cover
  const cr = await vec.embedFont(StandardFonts.Courier);
  q.drawText('** DUE DATE: 11/02/2026 **', { x: 72, y: 760, size: 10, font: cr });
  q.drawText('**************************', { x: 72, y: 750, size: 10, font: cr });
  q.drawText('FROM THE REVIEW CONTRACTOR', { x: 72, y: 740, size: 10, font: cr });
  const tmp = mkdtempSync(tmpdir() + '/ls-textfx-');
  writeFileSync(tmp + '/v.pdf', await vec.save());
  // like the audit scans: 150 dpi, soft, grainy, gray ink (needs test/.venv, see build_all.sh)
  execFileSync('gs', ['-q', '-sDEVICE=pnggray', '-r300', '-dTextAlphaBits=4', '-dGraphicsAlphaBits=4', '-o', tmp + '/v%d.png', tmp + '/v.pdf']);
  execFileSync(new URL('../.venv/bin/python', import.meta.url).pathname, ['-c', `
import sys, numpy as np
from PIL import Image, ImageFilter
im = Image.open(sys.argv[1]).convert('L')
im = im.resize((im.width // 2, im.height // 2), Image.LANCZOS).filter(ImageFilter.GaussianBlur(0.55))
a = np.asarray(im, float) / 255
a = 70 + a * (238 - 70) + np.random.default_rng(3).normal(0, 7, a.shape)
Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(sys.argv[2], quality=80)`, tmp + '/v1.png', tmp + '/v1.jpg']);
  const d = await PDFDocument.create();
  d.addPage([612, 792]).drawImage(await d.embedJpg(readFileSync(tmp + '/v1.jpg')), { x: 0, y: 0, width: 612, height: 792 });
  // p2 clean (200 dpi gray), so leftovers of an erase are easy to count
  execFileSync('gs', ['-q', '-sDEVICE=pnggray', '-r200', '-dTextAlphaBits=4', '-dGraphicsAlphaBits=4', '-dFirstPage=2', '-dLastPage=2', '-o', tmp + '/p2.png', tmp + '/v.pdf']);
  d.addPage([612, 792]).drawImage(await d.embedPng(readFileSync(tmp + '/p2.png')), { x: 0, y: 0, width: 612, height: 792 });
  d.setKeywords([JSON.stringify(PHRASES)]);
  d.setSubject(JSON.stringify(LINES));
  d.setTitle(JSON.stringify(MIXED));
  writeFileSync(OUT + 'text_scan_fonts.pdf', await d.save());
}
console.log('ok text_columns.pdf text_rotated.pdf text_layout.pdf text_paint.pdf text_scan_fonts.pdf');
