// One rule decides whether a glyph still shows, for printed and invisible
// (OCR) text alike: its ink against a thin ring of paper around it, in the
// original and on the page with the user's pixel layers drawn over it; it is
// gone when under 30% of the original contrast remains. Each case is a line:
// a printed word and (ocr) an invisible copy of it over it.
import { PDFDocument, StandardFonts, PDFName } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { qpdfCheck } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
// name, word, the edit, what must come out (per word: printed + OCR copies)
export const CASES = [
  ['white patch', 'WHITEOVER', 'white', 'gone'],
  ['paper-coloured patch', 'PAPEROVER', 'paper', 'gone'],
  ['gray fill', 'GRAYOVER', 'gray', 'gone'],
  ['blue fill', 'BLUEOVER', 'blue', 'gone'],
  ['dark fill', 'DARKOVER', 'dark', 'gone'],
  ['textured fill', 'TEXTUREOVER', 'texture', 'gone'],
  ['black bar over black text', 'BLACKBAR', 'black', 'gone'],
  ['ink-only wand erase', 'WANDERASE', 'wand', 'gone'],
  ['half-covered word', 'HALFCOVER', 'half', 'half'],
  ['black patch 1 pt above (neighbor)', 'NEIGHBOR', 'above', 'stays'],
  ['white patch tight around a word, inside its font box', 'FIRST', 'tight', 'first'],
  ['lifted piece dropped back in place', 'PUTBACK', 'same', 'stays'],
  ['word on a tinted box next to an erase', 'TINTKEEP', 'tint', 'tint'],
  ['speck removed inside a letter', 'SPECKWORD', 'speck', 'stays'],
];

export default async ({ launch, OUT }) => {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([612, 792]);
  p.node.set(PDFName.of('Resources'), d.context.obj({ Font: { F1: font.ref } }));
  const W = (w, size = 18) => font.widthOfTextAtSize(w, size);
  let ops = '';
  const lines = CASES.map(([name, word, edit], k) => {
    const y = 760 - k * 50;
    const L = { name, word, edit, y, top: 792 - y };
    if (edit === 'tight') {
      // one printed line "FIRST SECOND", no OCR copy
      ops += `BT 0 Tr /F1 18 Tf 72 ${y} Td (FIRST SECOND) Tj ET\n`;
    } else if (edit === 'tint') {
      // two words on a gray box; the second one gets erased
      ops += `0.85 g 66 ${y - 8} 280 30 re f 0 g BT 0 Tr /F1 18 Tf 72 ${y} Td (TINTKEEP TINTGONE) Tj ET\n`;
      ops += `BT 3 Tr /F1 18 Tf 72 ${y} Td (TINTKEEP) Tj ET BT 3 Tr /F1 18 Tf ${72 + W('TINTKEEP ')} ${y} Td (TINTGONE) Tj ET\n`;
    } else {
      ops += `BT 0 Tr /F1 18 Tf 72 ${y} Td (${word}) Tj ET\nBT 3 Tr /F1 18 Tf 72 ${y} Td (${word}) Tj ET\n`;
      if (edit === 'speck') ops += `0 g ${72 + W('SPEC') + 5} ${y + 5} 1.2 1.2 re f\n`; // a speck inside the K's box
    }
    return L;
  });
  p.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(ops)));
  const src = TMP + 'p153_rule.pdf';
  writeFileSync(src, await d.save());

  const t = await launch(src);
  await t.eval(async ([lines, widths]) => {
    const { workRegion } = await import('./js/render.js');
    const pg = window.__ls.doc.pages[0], s = pg.workScale;
    const layer = async (x, y, w, h, paint) => {
      const c = document.createElement('canvas');
      c.width = Math.round(w * s);
      c.height = Math.round(h * s);
      const g = c.getContext('2d');
      await paint(g, c, { x, y, w, h });
      return { kind: 'patch', id: Math.random(), x, y, w: c.width / s, h: c.height / s, canvas: c };
    };
    const fill = (color) => (g, c) => ((g.fillStyle = color), g.fillRect(0, 0, c.width, c.height));
    const pixels = async (r) => (await workRegion(pg, { x: Math.round(r.x * s), y: Math.round(r.y * s), w: Math.round(r.w * s), h: Math.round(r.h * s) })).getContext('2d').getImageData(0, 0, Math.round(r.w * s), Math.round(r.h * s));
    const out = [];
    for (const L of lines) {
      const w = widths[L.word] ?? 150, x = 68, y = L.top - 17, h = 24; // the word's box, with a margin
      const box = [x, y, w + 8, h];
      const e = L.edit;
      if (['white', 'paper', 'gray', 'blue', 'dark', 'black'].includes(e)) out.push(await layer(...box, fill({ white: '#ffffff', paper: '#f6f2e8', gray: '#888888', blue: '#3355cc', dark: '#333333', black: '#000000' }[e])));
      else if (e === 'texture') out.push(await layer(...box, (g, c) => { const im = g.createImageData(c.width, c.height); let v = 9; for (let i = 0; i < im.data.length; i += 4) { v = (v * 1664525 + 1013904223) >>> 0; const q = 222 + (v >>> 27); im.data.set([q, q, q - 3, 255], i); } g.putImageData(im, 0, 0); }));
      else if (e === 'wand') out.push(await layer(...box, async (g, c, r) => {
        // paper exactly where the ink is (grown a pixel), soft-edged, nothing elsewhere
        const im = await pixels(r);
        const o = g.createImageData(c.width, c.height);
        for (let yy = 0; yy < c.height; yy++) for (let xx = 0; xx < c.width; xx++) {
          let dark = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const X = xx + dx, Y = yy + dy;
            if (X >= 0 && Y >= 0 && X < c.width && Y < c.height) dark = Math.max(dark, 255 - im.data[(Y * c.width + X) * 4]);
          }
          o.data.set([255, 255, 255, Math.min(255, dark * 2)], (yy * c.width + xx) * 4);
        }
        g.putImageData(o, 0, 0);
      }));
      else if (e === 'half') out.push(await layer(x, y, widths.HALF + 4, h, fill('#ffffff')));
      else if (e === 'above') out.push(await layer(x - 4, L.top - 0.718 * 18 - 1 - 3, w + 16, 3, fill('#000000'))); // ends 1 pt above the caps, inside the font's box
      else if (e === 'tight') out.push(await layer(71, L.top - 13.5, widths.FIRST + 2, 14.5, fill('#ffffff'))); // inside the font's box
      else if (e === 'same') out.push(await layer(...box, async (g, c, r) => g.putImageData(await pixels(r), 0, 0)));
      else if (e === 'tint') out.push(await layer(72 + widths['TINTKEEP '] - 1, y, widths.TINTGONE + 3, h, fill('#ffffff')));
      else if (e === 'speck') out.push(await layer(72 + widths.SPEC + 4.4, L.top - 7, 2.4, 2.4, fill('#ffffff')));
    }
    pg.layers = [...pg.layers, ...out];
    window.__ls.features.refresh(pg);
  }, [lines, Object.fromEntries(['WHITEOVER', 'PAPEROVER', 'GRAYOVER', 'BLUEOVER', 'DARKOVER', 'TEXTUREOVER', 'BLACKBAR', 'WANDERASE', 'HALFCOVER', 'HALF', 'NEIGHBOR', 'FIRST', 'PUTBACK', 'TINTKEEP ', 'TINTGONE', 'SPEC', 'SPECKWORD'].map((w) => [w, W(w)]))]);
  await t.idle();
  const out = OUT + 'p153_rule.pdf';
  await t.save(out);
  qpdfCheck(out);
  // what each line's text objects say, through pdf.js (Poppler drops a
  // character drawn over the same one, so it can't count the copies)
  const items = await t.eval(async (b64) => {
    const { openPdf } = await import('./js/pdfengine.js');
    const pdf = await openPdf(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    return (await (await pdf.getPage(1)).getTextContent()).items.filter((i) => i.str.trim()).map((i) => ({ s: i.str, y: i.transform[5] }));
  }, (await import('node:fs')).readFileSync(out).toString('base64'));
  const sorted = (s) => [...s.replace(/\s/g, '')].sort().join('');
  const rows = [];
  for (const L of lines) {
    const got = items.filter((i) => Math.abs(i.y - L.y) < 3).map((i) => i.s);
    const have = sorted(got.join(''));
    const want = { gone: '', stays: L.word + L.word, half: 'COVERCOVER', first: 'SECOND', tint: 'TINTKEEPTINTKEEP' }[CASES.find((c) => c[1] === L.word)[3]];
    rows.push(`${have === sorted(want) ? 'ok  ' : 'FAIL'} ${L.name}: ${JSON.stringify(got)}`);
  }
  console.log(rows.join('\n'));
  assert(rows.every((r) => r.startsWith('ok')), rows.filter((r) => !r.startsWith('ok')).length + ' case(s) wrong');
};
