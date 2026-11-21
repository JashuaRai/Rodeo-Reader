// Erased text never survives Save, whatever the erase paints: black words with
// an invisible OCR copy over them, covered by opaque fills that differ from
// the paper (gray, blue, dark), by a textured fill, and one word only half
// covered. The covered words (and the covered letters) no longer extract; the
// words beside them, and the uncovered letters, do.
import { PDFDocument, StandardFonts, PDFName } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { qpdfCheck } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
// [word erased, its neighbour] per line, and the fill that covers the word
const LINES = [['GRAYWASH', 'keepone', '#888888'], ['BLUEWASH', 'keeptwo', '#3355cc'], ['DARKWASH', 'keepthree', '#333333'], ['TEXTURED', 'keepfour', 'noise'], ['HALFCOVER', 'keepfive', 'half']];

export default async ({ launch, OUT }) => {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([612, 792]);
  p.node.set(PDFName.of('Resources'), d.context.obj({ Font: { F1: font.ref } }));
  const boxes = [];
  let ops = '';
  LINES.forEach(([w, n], k) => {
    const y = 700 - k * 60;
    const wn = font.widthOfTextAtSize(w + ' ', 24);
    // the visible word, then its OCR copy (one Tj per word, invisible)
    ops += `BT /F1 24 Tf 72 ${y} Td (${w} ${n}) Tj ET\nBT 3 Tr /F1 24 Tf 72 ${y} Td (${w}) Tj ET\nBT 3 Tr /F1 24 Tf ${72 + wn} ${y} Td (${n}) Tj ET\n`;
    boxes.push({ x: 72, y: 792 - y - 19, w: font.widthOfTextAtSize(w, 24), h: 26 });
  });
  p.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(ops)));
  const src = TMP + 'p142_erase.pdf';
  writeFileSync(src, await d.save());

  const t = await launch(src);
  await t.eval(([lines, boxes]) => {
    const pg = window.__ls.doc.pages[0];
    const ls = lines.map(([, , fill], k) => {
      const b = { ...boxes[k] };
      // (a margin past the word: a visible glyph goes only when all it could
      // paint, its em box for this unembedded font, is covered)
      if (fill === "half") b.w = b.w * 0.45 - 12; // "HALF" of HALFCOVER
      const c = document.createElement('canvas');
      c.width = Math.round((b.w + 24) * 4);
      c.height = Math.round((b.h + 24) * 4);
      const g = c.getContext('2d');
      if (fill === 'noise') {
        // a content-aware-like fill: paper with grain
        const im = g.createImageData(c.width, c.height);
        let v = 7;
        for (let i = 0; i < im.data.length; i += 4) { v = (v * 1664525 + 1013904223) >>> 0; const q = 225 + (v >>> 27); im.data.set([q, q, q - 4, 255], i); }
        g.putImageData(im, 0, 0);
      } else {
        g.fillStyle = fill === 'half' ? '#ffffff' : fill;
        g.fillRect(0, 0, c.width, c.height);
      }
      return { kind: "patch", id: "p" + k, x: b.x - 12, y: b.y - 12, w: b.w + 24, h: b.h + 24, canvas: c };
    });
    pg.layers = [...pg.layers, ...ls];
    window.__ls.features.refresh(pg);
  }, [LINES, boxes]);
  await t.idle();
  const out = OUT + 'p142_erase.pdf';
  await t.save(out);
  qpdfCheck(out);
  const text = execFileSync('pdftotext', ['-raw', out, '-']).toString();
  console.log(JSON.stringify(text));
  for (const [w, n, fill] of LINES) {
    assert(text.includes(n), `neighbour "${n}" lost`);
    if (fill === 'half') {
      assert(!/HALF/.test(text), 'the covered letters of HALFCOVER still extract');
      assert(/COVER/.test(text), 'the uncovered letters of HALFCOVER were lost');
    } else assert(!text.includes(w), `"${w}" under a ${fill} fill still extracts`);
  }
  assert(!t.errors().length, t.errors().join('\n'));
};
