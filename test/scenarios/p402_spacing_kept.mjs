// An edit of one character moves no untouched word: the page's own letter spacing (Tc), word spacing
// (Tw), both, displacements inside a TJ, kerned pairs, words placed one by one, a colour boundary in
// the middle of a line, a raised mark, horizontal scale: printed in Helvetica (not embedded) and in an
// embedded face. Opened as printed (a Codex review's 3.09 pt and 2.32 pt on a 2.7 Tw line), edited,
// saved: every other word within 0.15 pt where it was, with the same ink; reopened, edited and saved
// again the same.
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { ttf, R } from './lib_boldrun.mjs';
import { assert, readPdf, lineOf, compareLine, replaceIn } from './lib_fidelity.mjs';
import { TMP } from '../tmp.mjs';

const TEXT = 'Northern ILI WMW amber 0417 copper';
const kern = (t, n) => '[' + [...t].map((c, i) => `(${c})${/[AVWTo]/.test(c) ? n : i % 4 === 3 ? -8 : 0}`).join('') + ']';
const ROWS = [
  ['Tc', `0.8 Tc (${TEXT}) Tj`], ['Tw', `2.7 Tw (${TEXT}) Tj`], ['both', `0.75 Tc 2.2 Tw (${TEXT}) Tj`], ['tight', `-0.25 Tc -0.4 Tw (${TEXT}) Tj`],
  ['TJ words', `[(Northern)-420( ILI)80( WMW)-250( amber)60( 0417)-300( copper)] TJ`], ['TJ kerned', `${kern(TEXT, 70)} TJ`],
  ['one by one', TEXT.split(' ').map((w, i) => `(${w}) Tj ${i < 5 ? [46, 22, 41, 33.5, 27][i] : 0} 0 Td`).join(' ')],
  ['colour', `(Northern ILI ) Tj 0.42 0.08 0.62 rg (WMW amber 0417 copper) Tj 0 g`],
  ['mark', `(Northern) Tj 3.5 Ts /F 7 Tf (2) Tj 0 Ts /F 11 Tf ( ILI WMW amber 0417 copper) Tj`],
  ['scaled', `80 Tz 1.5 Tw (${TEXT}) Tj`],
];
export default async ({ launch }) => {
  for (const face of ['std', 'embedded']) {
    const d = await PDFDocument.create(), p = d.addPage([612, 792]);
    p.node.setFontDictionary(PDFName.of('F'), face === 'std' ? (await d.embedFont(StandardFonts.Helvetica)).ref : ttf(d, R, 'ABCDEF+Carlito'));
    const y = (i) => 80 + i * 44;
    p.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(ROWS.map(([, ops], i) => `q BT /F 11 Tf 1 0 0 1 60 ${792 - y(i)} Tm ${ops} ET Q`).join('\n'))));
    const src = TMP + `p402_${face}.pdf`;
    writeFileSync(src, await d.save());
    const d0 = readPdf(src);
    let file = src, worst = 0;
    for (const round of [1, 2]) {
      const t = await launch(file);
      await t.tool('text');
      await t.idle(400);
      const opened = [];
      for (const i of ROWS.keys()) {
        await replaceIn(t, 60, y(i), round === 1 ? '0417' : '8417', round === 1 ? '8' : '4', round === 1 ? 0 : 2);
        opened.push(await t.eval(() => window.__ls.doc.pages[0].objects.at(-1).lines[0].runs.length));
      }
      const out = TMP + `p402_${face}_${round}.pdf`;
      await t.save(out);
      const errs = t.errors();
      await t.close();
      assert(!errs.length, 'console errors: ' + errs.join('\n'));
      file = out;
      const d1 = readPdf(out);
      for (const [i, [name]] of ROWS.entries()) {
        const A = lineOf(d0, y(i)).map((w) => w.w).filter((w) => !/\d{4}/.test(w)), c = compareLine(d0, d1, y(i));
        for (const w of c.words.filter((w) => !/\d{4}/.test(w.w))) {
          assert(!w.gone, `${face} ${name}, save ${round}: "${w.w}" is gone: ${c.after.join(' ')} (${A})`);
          worst = Math.max(worst, Math.abs(w.dx), Math.abs(w.dx1));
          assert(Math.abs(w.dx) < 0.15 && Math.abs(w.dx1) < 0.2, `${face} ${name}, save ${round}: "${w.w}" moved by ${w.dx.toFixed(2)}, its end by ${w.dx1.toFixed(2)}`);
          assert(Math.abs(w.ink - 1) < 0.05 && w.rgb0.every((v, k) => Math.abs(w.rgb1[k] - v) < 0.06 * Math.max(...w.rgb0)), `${face} ${name}, save ${round}: ${JSON.stringify(c)} "${w.w}" ink ${w.rgb0} now ${w.rgb1}`);
        }
      }
      console.log(`${face}, save ${round}: worst ${worst.toFixed(2)} pt; runs ${opened}`);
    }
  }
};
