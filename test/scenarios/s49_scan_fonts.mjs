// Scanned text (150 dpi, grainy) is retyped in a matching font: the right
// family (serif / sans / monospaced), weight and slant (per word: an upright
// label before an italic prompt, also on the real audit scan), curly quotes
// where typeset and straight ones where typed, the right size, the same
// width and position, with typewriter runs of spaces kept.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { readFileSync } from 'node:fs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const FAMILY = { TimesRoman: /Times/, Courier: /Courier/, Helvetica: /Helvetica|Arial/, HelveticaBold: /Helvetica|Arial/, TimesRomanItalic: /Times/, HelveticaOblique: /Helvetica|Arial/, CourierOblique: /Courier/ };
export default async ({ launch }) => {
  const file = 'test/fixtures/text_scan_fonts.pdf';
  const src = await PDFDocument.load(readFileSync(new URL('../../' + file, import.meta.url)));
  const LINES = JSON.parse(src.getSubject());
  const pdf = await PDFDocument.create();
  const t = await launch(file);
  await t.tool('text');
  const ocr = await t.eval(async () => {
    const a = window.__ls;
    const m = await (await import('./js/textmodel.js')).getTextModel(a, a.doc.pages[0], { ocr: true });
    return m.lines.map((l) => ({ text: l.text, x: l.x, w: l.w, mid: (l.top + l.bottom) / 2, base: l.baseline }));
  });
  const bad = [];
  let n = 0;
  for (const [font, size, text, y] of LINES) {
    const f = await pdf.embedFont(StandardFonts[font]);
    const base = 792 - y;
    for (const l of ocr.filter((l) => Math.abs(l.base - base) < size * 0.6)) {
      // where the OCR'd words sit in the true line
      // (OCR straightens quotes; positions are the same either way)
      const plain = (s) => s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
      const words = plain(l.text.trim()).split(/\s+/);
      const at = plain(text).indexOf(words[0]);
      let end = at;
      for (const wd of words) end = plain(text).indexOf(wd, end) + wd.length;
      const truth = text.slice(at, end), x0 = 72 + f.widthOfTextAtSize(text.slice(0, at), size), trueW = f.widthOfTextAtSize(truth, size);
      await t.click(0, l.x + Math.min(l.w / 2, 20), l.mid, ['Alt']);
      const o = await t.eval(async () => {
        const { layoutText } = await import('./js/render.js');
        const o = window.__ls.editor.active?.obj;
        if (!o) return null;
        const lay = layoutText(o);
        const st = o.lines[0].runs[0].style;
        return { family: st.family, weight: st.weight, italic: !!st.italic, size: st.size, text: o.lines[0].runs.map((r) => r.text).join(''), x: lay.lines[0].x, w: lay.lines[0].width, base: lay.lines[0].baseline };
      });
      await t.key('Escape');
      n++;
      if (!o) { bad.push(`${font} ${size} "${truth}": no editor`); continue; }
      const fam = o.family.split(',')[0].replace(/"/g, '');
      const row = { want: `${font} ${size}`, got: `${fam}${o.weight > 500 ? ' Bold' : ''}${o.italic ? ' Italic' : ''} ${o.size.toFixed(2)}`, sizeRatio: +(o.size / size).toFixed(3), widthRatio: +(o.w / trueW).toFixed(3), dx: +(o.x - x0).toFixed(2), dRight: +(o.x + o.w - x0 - trueW).toFixed(2), dBase: +(o.base - base).toFixed(2), text: o.text === truth ? 'same' : JSON.stringify(o.text) + ' want ' + JSON.stringify(truth) };
      console.log(JSON.stringify(row));
      const id = `${font} ${size} "${truth}"`;
      if (!FAMILY[font].test(fam)) bad.push(`${id}: family ${fam}`);
      if ((font === 'HelveticaBold') !== o.weight > 500) bad.push(`${id}: weight ${o.weight}`);
      if (/Italic|Oblique/.test(font) !== o.italic) bad.push(`${id}: italic ${o.italic}`);
      if (Math.abs(row.sizeRatio - 1) > 0.06) bad.push(`${id}: size ${o.size.toFixed(2)}`);
      if ((trueW > 4 * size && Math.abs(row.widthRatio - 1) > 0.03) || Math.abs(row.dRight) > 0.25 * size) bad.push(`${id}: width ratio ${row.widthRatio}, right edge off ${row.dRight}`);
      if (o.text !== truth) bad.push(`${id}: text ${JSON.stringify(o.text)}`);
    }
  }
  assert(n >= LINES.length, 'every line found by OCR');
  // an upright label and an italic prompt on one line keep their own slants
  // and the regular weight (also opening with a quote, under tight leading)
  for (const mixed of JSON.parse(src.getTitle())) {
    const ml = ocr.find((l) => Math.abs(l.base - (792 - mixed.y)) < mixed.size * 0.6);
    assert(ml, 'mixed line found');
    // the top of the line below (ascenders, under tight leading) keeps its ink
    const below = [72, 792 - mixed.y + mixed.size * 0.5, 280, mixed.size * 0.45];
    const ink = () => t.eval(async (r) => {
      const { areaRegion } = await import('./js/render.js');
      const c = await areaRegion(window.__ls.doc.pages[0], { x: r[0], y: r[1], w: r[2], h: r[3] }, 4, { objects: false });
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 150) n++;
      return n;
    }, below);
    const inkBefore = await ink();
    await t.click(0, ml.x + 10, ml.mid, ['Alt']);
    const runs = await t.eval(() => window.__ls.editor.active.obj.lines[0].runs.map((r) => ({ text: r.text, italic: !!r.style.italic, weight: r.style.weight })));
    await t.eval(() => (window.__ls.editor.active.dirtyProps = true));
    await t.key('Escape');
    const inkAfter = await ink();
    console.log('below the line: ink', inkBefore, '->', inkAfter);
    assert(inkAfter >= 0.9 * inkBefore, `the line below lost ink: ${inkBefore} -> ${inkAfter}`);
    console.log('mixed', JSON.stringify(runs));
    const want = mixed.runs.map(([font, text]) => ({ text, italic: /Oblique/.test(font) }));
    assert(runs.length === 2 && runs.every((r, i) => r.italic === want[i].italic && r.text.trim() === want[i].text && r.weight < 600), 'mixed slant runs: ' + JSON.stringify(runs));
  }
  assert(!bad.length, bad.join('; '));
  console.log(t.errors().join('\n'));
  await t.close();
};
