// Printed lines whose label is bold and value regular (p396 onwards), the bold made in each way
// files make it. Not a scenario itself. Made-up text.
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { readFileSync, writeFileSync } from 'node:fs';
import * as opentype from '../../renderer/vendor/opentype.mjs';
import { TMP } from '../tmp.mjs';

import { fileURLToPath } from 'node:url';
const FONTS = fileURLToPath(new URL('../../renderer/', import.meta.url));
const face = (file) => { const b = readFileSync(FONTS + file); return { b, f: opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)) }; };
export const R = face('fonts/Carlito-Regular.ttf'), B = face('fonts/Carlito-Bold.ttf'), L = face('vendor/standard_fonts/LiberationSans-Regular.ttf');
const adv = (fc, s) => [...s].reduce((w, c) => w + fc.f.charToGlyph(c).advanceWidth, 0) / fc.f.unitsPerEm;

// a simple TrueType font, embedded (the whole program) or only named
export function ttf(d, fc, name, { embed = true, flags = 32, stem = 80 } = {}) {
  const u = 1000 / fc.f.unitsPerEm, ctx = d.context;
  const desc = { Type: 'FontDescriptor', FontName: name, Flags: flags, FontBBox: [-500, -300, 1300, 1000], ItalicAngle: 0, Ascent: Math.round(fc.f.ascender * u), Descent: Math.round(fc.f.descender * u), CapHeight: 650, StemV: stem };
  if (embed) desc.FontFile2 = ctx.register(ctx.flateStream(fc.b, { Length1: fc.b.length }));
  const W = [];
  for (let c = 32; c < 127; c++) W.push(Math.round(fc.f.charToGlyph(String.fromCharCode(c)).advanceWidth * u));
  return ctx.register(ctx.obj({ Type: 'Font', Subtype: 'TrueType', BaseFont: name, Encoding: 'WinAnsiEncoding', FirstChar: 32, LastChar: 126, Widths: W, FontDescriptor: ctx.register(ctx.obj(desc)) }));
}

// each block: [x, baseline from the top, size, leading, lines], a line's parts: '*' first: bold
export const BLOCKS = {
  far: [40, 60, 10, 12, [['*Resident:', ' Moss, Alder (20417)']]],
  lv: [300, 60, 10, 12, [['*Effective Date:', ' 07/02/2026 23:18']]],
  vl: [40, 110, 10, 12, [['Unit 4 West ', '*Total Beds']]],
  mid: [300, 110, 10, 12, [['Room 12 ', '*URGENT', ' call back today']]],
  head: [40, 160, 10, 12.5, [['*Garden Committee Notes'], ['Seven benches were repainted'], ['and two gates were oiled.']]],
  para: [300, 160, 10, 12.5, [['The walk starts at noon and ', '*every guest'], ['*must sign', ' the book at the desk before'], ['leaving, then follows the long path.']]],
};

// a stack of label and value lines a blank line apart, one big box (W6): its own page
export const STACK = { stack: [60, 80, 10, 24, [['*Effective Date:', ' 07/02/2026 23:18'], ['*Ward:', ' 4 West, bed 12'], ['The gate is ', '*kept closed', ' after dusk.'], ['*Status:', ' open until noon']]] };
// kind: two (a bold face and a regular one, embedded), twotr2 (the bold face outlined too), tr2 (one face, the bold filled and stroked),
// tr2space (its label's string ends with the space), tr2tj (label and value words shown one by
// one), tr2gs (the line width from a graphics state), strike (drawn twice, 0.3 pt apart), named (the bold
// one only named), base (both only named), same (bold and regular subsets under one name)
export const KINDS = ['two', 'twotr2', 'tr2', 'tr2space', 'tr2words', 'tr2gs', 'strike', 'named', 'base', 'same'];
export async function makeBold(kind, name = 'bold_' + kind, blocks = BLOCKS) {
  const d = await PDFDocument.create(), p = d.addPage([612, 792]);
  let reg = R, bold = B;
  const one = /^(tr2|strike)/.test(kind);
  if (one) (reg = L), (bold = L);
  let fr, fb;
  if (kind === 'named') (fr = ttf(d, L, 'ABCDEF+ArialMT')), (fb = ttf(d, face('vendor/standard_fonts/LiberationSans-Bold.ttf'), 'Arial-BoldMT', { embed: false, stem: 140 })), (reg = L), (bold = face('vendor/standard_fonts/LiberationSans-Bold.ttf'));
  else if (kind === 'base') {
    reg = L, bold = face('vendor/standard_fonts/LiberationSans-Bold.ttf');
    fr = (await d.embedFont(StandardFonts.Helvetica)).ref, fb = (await d.embedFont(StandardFonts.HelveticaBold)).ref;
  } else if (one) fr = fb = ttf(d, L, 'ABCDEF+LiberationSans');
  else if (kind === 'same') (fr = ttf(d, R, 'ABCDEF+Carlito')), (fb = ttf(d, B, 'ABCDEF+Carlito'));
  else (fr = ttf(d, R, 'ABCDEF+Carlito')), (fb = ttf(d, B, 'ABCDEF+Carlito-Bold', { stem: 140 }));
  p.node.setFontDictionary(PDFName.of('R'), fr);
  p.node.setFontDictionary(PDFName.of('B'), fb);
  if (kind === 'tr2gs') p.node.setExtGState(PDFName.of('G'), d.context.register(d.context.obj({ Type: 'ExtGState', LW: 0.45 })));
  let s = '';
  const esc = (t) => t.replace(/[()\\]/g, '\\$&');
  const show = (t, x, y, size, b) => {
    const f = b ? 'B' : 'R';
    if (b && kind.includes('tr2')) s += `q ${kind === 'tr2gs' ? '/G gs' : '0.45 w'} BT /${f} ${size} Tf 2 Tr 1 0 0 1 ${x} ${y} Tm (${esc(t)}) Tj ET Q\n`;
    else s += `BT /${f} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${esc(t)}) Tj ET\n`;
    if (b && kind === 'strike') s += `BT /${f} ${size} Tf 1 0 0 1 ${x + 0.3} ${y} Tm (${esc(t)}) Tj ET\n`;
  };
  for (const [x0, top, size, lead, lines] of Object.values(blocks)) lines.forEach((parts, i) => {
    let x = x0;
    const y = 792 - top - i * lead;
    let pr = parts.map((q) => ({ b: q[0] === '*', t: q.replace(/^\*/, '') }));
    if (kind === 'tr2space') pr.forEach((q, k) => { if (pr[k + 1] && q.b && pr[k + 1].t[0] === ' ') (q.t += ' '), (pr[k + 1].t = pr[k + 1].t.slice(1)); });
    if (kind === 'tr2words') pr = pr.flatMap((q) => q.t.split(/(?<= )/).map((t) => ({ b: q.b, t })));
    for (const q of pr) {
      show(q.t, x, y, size, q.b);
      x += adv(q.b ? bold : reg, q.t) * size;
    }
  });
  const st = d.context.register(d.context.flateStream(s));
  p.node.set(PDFName.of('Contents'), st);
  const file = TMP + name + '.pdf';
  writeFileSync(file, await d.save());
  return file;
}
