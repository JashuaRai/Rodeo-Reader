// An edit of one character keeps how the untouched ones are painted: outline only (Tr 1), filled and
// outlined in two colours (Tr 2), a label outlined and its value not, in Helvetica and in an embedded
// face; on screen while it is open, committed, saved, reopened, edited and saved again. A check mark
// in ZapfDingbats beside the edited text draws as it did and reads as a check mark (it read as "3").
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { ttf, R } from './lib_boldrun.mjs';
import { assert, readPdf, operators, lineOf, compareLine, replaceIn } from './lib_fidelity.mjs';
import { TMP } from '../tmp.mjs';

const ROWS = [
  ['hollow', '0.02 0.4 0.15 RG 1 1 1 rg 0.5 w 1 Tr (PALE green 2268 copper) Tj', /1/],
  ['two colours', '0.64 0.06 0.02 RG 0.04 0.31 0.68 rg 0.58 w 2 Tr (STONE bright 2268 copper) Tj', /2/],
  ['label outlined', '0.35 w 2 Tr (Weight: ) Tj 0 Tr (Almond 2268 copper) Tj', /20/],
  ['label hollow', '0.6 0 0 RG 0.4 w 1 Tr (Status: ) Tj 0 Tr 0 0 0.6 rg (Almond 2268 copper) Tj', /10/],
  ['check', '/Z 11 Tf (3) Tj /F 11 Tf ( Reviewed 2268 copper) Tj', /0/],
  ['dingbats', '/Z 11 Tf (4n\\250\\325) Tj /F 11 Tf ( Stable 2268 copper) Tj', /0/],
];
export default async ({ launch }) => {
  for (const face of ['std', 'embedded']) {
    const d = await PDFDocument.create(), p = d.addPage([612, 792]);
    p.node.setFontDictionary(PDFName.of('F'), face === 'std' ? (await d.embedFont(StandardFonts.Helvetica)).ref : ttf(d, R, 'ABCDEF+Carlito'));
    p.node.setFontDictionary(PDFName.of('Z'), d.context.register(d.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'ZapfDingbats' })));
    const y = (i) => 80 + i * 44;
    p.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(ROWS.map(([, ops], i) => `q BT /F 11 Tf 1 0 0 1 60 ${792 - y(i)} Tm ${ops} ET Q`).join('\n'))));
    const src = TMP + `p403_${face}.pdf`;
    writeFileSync(src, await d.save());
    const d0 = readPdf(src);
    let file = src;
    for (const round of [1, 2]) {
      const t = await launch(file);
      await t.tool('text');
      await t.idle(400);
      for (const i of ROWS.keys()) {
        await t.click(0, 110, y(i) - 3);
        const css = await t.eval(() => {
          const editor = window.__ls.editor.active.el;
          editor.classList.add('read-native-ink');
          try {
            return [...editor.querySelectorAll('span')].map((s) => {
              const c = getComputedStyle(s);
              return [parseFloat(c.webkitTextStrokeWidth), c.webkitTextFillColor, c.webkitTextStrokeColor];
            });
          } finally {
            editor.classList.remove('read-native-ink');
          }
        });
        if (i === 0) assert(css.length && css.every(([w, fill, stroke]) => w > 0 && fill === 'rgba(0, 0, 0, 0)' && stroke === 'rgb(5, 102, 38)'), `${face}: the editor shows hollow letters: ${JSON.stringify(css)}`);
        if (i === 1) assert(css.length && css.every(([w, fill, stroke]) => w > 0 && fill === 'rgb(10, 79, 173)' && stroke === 'rgb(163, 15, 5)'), `${face}: the editor shows two colours: ${JSON.stringify(css)}`);
        await replaceIn(t, 110, y(i), round === 1 ? '2268' : '9268', round === 1 ? '9' : '7');
      }
      const out = TMP + `p403_${face}_${round}.pdf`;
      await t.save(out);
      const errs = t.errors();
      await t.close();
      assert(!errs.length, 'console errors: ' + errs.join('\n'));
      file = out;
      const d1 = readPdf(out);
      for (const [i, [name]] of ROWS.entries()) {
        const c = compareLine(d0, d1, y(i));
        for (const w of c.words.filter((w) => !/\d{4}/.test(w.w))) {
          assert(!w.gone, `${face} ${name}, save ${round}: "${w.w}" is gone: ${c.before.join(' ')} -> ${c.after.join(' ')}`);
          assert(Math.abs(w.dx) < 0.15 && Math.abs(w.dx1) < 0.2, `${face} ${name}, save ${round}: "${w.w}" moved by ${w.dx.toFixed(2)}, its end by ${w.dx1.toFixed(2)}`);
          if (/[^ -~]/.test(w.w)) continue; // (pdftoppm draws an unembedded ZapfDingbats in its own face)
          assert(Math.abs(w.ink - 1) < 0.05 && w.rgb0.every((v, k) => Math.abs(w.rgb1[k] - v) < 0.06 * Math.max(...w.rgb0)), `${face} ${name}, save ${round}: "${w.w}" ink ${w.rgb0} now ${w.rgb1}`);
        }
      }
    }
    const t = await launch(file), ops = await operators(t);
    await t.close();
    for (const [i, [name, , tr]] of ROWS.entries()) {
      const modes = ops.filter((o) => Math.abs(o.y - y(i)) < 2 && o.s.trim()).sort((a, b) => a.x - b.x).map((o) => o.tr).join('');
      assert(new RegExp(`^${tr.source.replace(/(\d)/g, '$1+')}$`).test(modes), `${face} ${name}: render modes ${modes}`);
    }
  }
};
