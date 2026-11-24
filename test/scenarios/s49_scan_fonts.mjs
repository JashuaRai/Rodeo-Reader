// Scanned text (150 dpi, grainy) is retyped in a matching font: the right
// family (serif / sans / monospaced), weight and slant (per word: an upright
// label before an italic prompt, also on the real audit scan), curly quotes
// where typeset and straight ones where typed (and the edge cases: elisions,
// nested, feet and inches), the right size, the same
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
    const ownBand = [70, 792 - mixed.y - mixed.size * 0.8, 290, mixed.size * 0.95];
    const ink = (box = below) => t.eval(async (r) => {
      // (the whole patches: an untouched scan word keeps its own ink on the page, p451)
      const { renderFresh, drawLayers } = await import('./js/render.js');
      const p = window.__ls.doc.pages[0], c = await renderFresh(p, 4);
      drawLayers(c.getContext('2d'), p, 4, p.layers, true);
      const d = c.getContext('2d').getImageData(r[0] * 4, r[1] * 4, r[2] * 4, r[3] * 4).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 150) n++;
      return n;
    }, box);
    const inkBefore = await ink(), ownBefore = await ink(ownBand);
    await t.click(0, ml.x + 10, ml.mid, ['Alt']);
    const runs = await t.eval(() => window.__ls.editor.active.obj.lines[0].runs.map((r) => ({ text: r.text, italic: !!r.style.italic, weight: r.style.weight })));
    await t.eval(() => (window.__ls.editor.active.dirtyProps = true));
    await t.key('Escape');
    const inkAfter = await ink(), ownAfter = await ink(ownBand);
    console.log('below the line: ink', inkBefore, '->', inkAfter, '; its own ink', ownBefore, '->', ownAfter);
    assert(ownBefore > 500 && ownAfter <= 0.01 * ownBefore, `the line's own ink left after erasing: ${ownBefore} -> ${ownAfter}`);
    assert(inkAfter >= 0.9 * inkBefore, `the line below lost ink: ${inkBefore} -> ${inkAfter}`);
    console.log('mixed', JSON.stringify(runs));
    const want = mixed.runs.map(([font, text]) => ({ text, italic: /Oblique/.test(font) }));
    assert(runs.length === 2 && runs.every((r, i) => r.italic === want[i].italic && r.text.trim() === want[i].text && r.weight < 600), 'mixed slant runs: ' + JSON.stringify(runs));
  }
  assert(!bad.length, bad.join('; '));
  // quotes back from OCR, edge cases
  const quotes = await t.eval(async () => {
    const { curlyQuotes } = await import('./js/fonts.js');
    return ["'twas a quiet evening", `"'Hello' she said"`, `Height 5'6" today`, "rock 'n' roll in the '90s", `He said\u2014"Hello" ("again")`].map(curlyQuotes);
  });
  const wantQ = ['\u2019twas a quiet evening', '\u201c\u2018Hello\u2019 she said\u201d', `Height 5'6" today`, 'rock \u2019n\u2019 roll in the \u201990s', 'He said\u2014\u201cHello\u201d (\u201cagain\u201d)'];
  assert(JSON.stringify(quotes) === JSON.stringify(wantQ), 'quotes: ' + JSON.stringify(quotes));

  // page 2: an edit erases all of its line's ink and nothing of its neighbors'
  await t.eval(() => { const c = window.__ls.toClient(1, 0, 60); document.getElementById('viewport').scrollBy(0, c.y - 100); });
  await t.idle(200);
  const lines2 = await t.eval(async () => {
    const a = window.__ls, m = await (await import('./js/textmodel.js')).getTextModel(a, a.doc.pages[1], { ocr: true });
    return m.lines.map((l, i) => { const cx = l.x + Math.min(l.w / 2, 30), cy = (l.top + l.bottom) / 2, A = l.angle; return { i, size: l.size, text: l.text, angle: A, base: l.baseline, left: l.x, right: l.x + l.w, x: cx * Math.cos(A) - cy * Math.sin(A), y: cx * Math.sin(A) + cy * Math.cos(A) }; });
  });
  // dark pixels in a rect, or summed over a list of rects
  // (`objects`: with the retyped text drawn)
  const dark = async (r, objects = false) => { if (!Array.isArray(r[0])) return darkIn(r, objects); let n = 0; for (const q of r) n += await darkIn(q, objects); return n; };
  const darkIn = (r, objects) => t.eval(async ([r, objects]) => {
    const { renderFresh, drawLayers, drawObjects } = await import('./js/render.js');
    const p = window.__ls.doc.pages[1], c = await renderFresh(p, 3), g = c.getContext('2d');
    drawLayers(g, p, 3, p.layers, objects ? null : true);
    if (objects) drawObjects(g, p, 3);
    const d = g.getImageData(r[0] * 3, r[1] * 3, r[2] * 3, r[3] * 3).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 160) n++;
    return n;
  }, [r, objects]);
  // [text in the line, line band (its own ink), neighbor bands that must stay]: the
  // line under an underlined one keeps that underline; the underlined line
  // takes its own underline; accents, dots of ; ! ? and tails below the
  // baseline go too, rotated or not
  // (tight leading: 12 pt lines 12 pt apart, glyphs all but touching across
  // both valleys; a 30 pt logo line tightly over another and small type)
  const cases = [
    ['Neighbor', [72, 116 - 15, 270, 20], [[72, 95, 270, 2.5]]],
    ['Separate', [72, 92 - 16, 270, 22], []],
    ['gyp caf', [72, 172 - 17, 240, 23], []],
    ['rotated', [66, 272 - 48, 180, 56], []],
    ['nationa', [72, 518, 140, 24], [[72, 543, 180, 19.5]]],
    ['Middle line', [72, 465.8, 330, 10.4], [[72, 452, 330, 12.6], [72, 477.4, 330, 10]]],
    ['SERVICES', [150, 567.2, 80, 9.2], [[72, 543, 180, 23.5]]],
    // (12 pt on 10.5 pt: the upper line's descenders and the lower line's
    // ascenders share rows, side by side; each line's ink in two rects)
    ['jog gyp', [[72, 622.8, 162, 9.9], [72, 632.7, 66, 2.4]], [[72, 635.6, 105, 7.4], [177, 633.2, 41, 9.3]]],
    ['macaw', [[72, 635.6, 105, 7.4], [177, 633.2, 41, 9.3]], [[72, 622.8, 162, 9.9], [72, 632.7, 66, 2.4]]],
    // a typewriter separator row between two text rows, read by OCR as a few
    // symbols (as soft scans are): sized by its own height, upright regular,
    // and nothing drawn over its neighbors
    ['**********', [72, 34.6, 158, 6.2], [[72, 24.4, 158, 9.4], [72, 45.2, 158, 8.4]], '*****+'],
  ];
  // (a line's own ink is what OCR read: a letter it left out of its box, as
  // the l of 'national' here, isn't the line's to erase)
  // each case starts from the original page (its edit is undone after), so a
  // neighbor is always there to keep
  for (const [start, ownRect, keeps, ocrText] of cases) {
    const l = start === 'rotated' ? lines2.find((l) => l.angle) : lines2.find((l) => !l.angle && l.text.includes(start));
    assert(l, 'page 2 line ' + start);
    if (ocrText) await t.eval(([i, s]) => (window.__ls.doc.pages[1]._textModel.lines[i].text = s), [l.i, ocrText]);
    const own = (Array.isArray(ownRect[0]) ? ownRect : [ownRect]).map((o) => (l.angle ? o : [Math.max(o[0], l.left - 1), o[1], Math.min(o[0] + o[2], l.right + 1) - Math.max(o[0], l.left - 1), o[3]]));
    await t.eval(([y]) => { const c = window.__ls.toClient(1, 0, y); document.getElementById('viewport').scrollBy(0, c.y - 400); }, [l.y]);
    await t.idle(100);
    const before = await dark(own), keptBefore = [];
    for (const k of keeps) keptBefore.push(await dark(k));
    keptBefore.forEach((n) => assert(n > 100, `${start}: a neighbor to keep has no ink: ${keptBefore}`));
    await t.click(1, l.x, l.y, ['Alt']);
    assert(await t.eval(() => window.__ls.editor.isOpen), 'opened ' + start);
    const runs = await t.eval(() => window.__ls.editor.active.obj.lines[0].runs.map((r) => r.style));
    await t.eval(() => (window.__ls.editor.active.dirtyProps = true));
    await t.key('Escape');
    const after = await dark(own), keptAfter = [];
    for (const k of keeps) keptAfter.push(await dark(k));
    console.log(`erase ${start}: own ink ${before} -> ${after}, neighbors ${keptBefore} -> ${keptAfter}`);
    assert(before > 300 && after <= 0.01 * before, `${start}: the line's own ink left after erasing: ${before} -> ${after}`);
    keeps.forEach((_, i) => assert(keptAfter[i] >= 0.97 * keptBefore[i], `${start}: a neighbor lost ink: ${keptBefore[i]} -> ${keptAfter[i]}`));
    // the retyped line stays off its neighbors too
    for (const [i, k] of keeps.entries()) {
      const drawn = await dark(k, true);
      assert(drawn <= 1.03 * keptBefore[i], `${start}: drawn over a neighbor: ${keptBefore[i]} -> ${drawn}`);
    }
    if (ocrText) {
      assert(runs.every((st) => st.size <= 1.6 * l.size && !st.italic && st.weight === 400), `${start}: retyped as ${JSON.stringify(runs)} (OCR size ${l.size})`);
    }
    await t.key('Meta+z');
    await t.idle(200);
    const back = await dark(own), keptBack = [];
    for (const k of keeps) keptBack.push(await dark(k));
    assert(back === before && keptBack.every((n, i) => n === keptBefore[i]), `${start}: undo didn't restore the page: ${before} -> ${back}, ${keptBefore} -> ${keptBack}`);
  }
  // phrases decide slant: quoted words italic, labels and the text between upright
  for (const { y, runs: want } of JSON.parse(src.getKeywords())) {
    const l = lines2.find((l) => !l.angle && Math.abs(l.base - (792 - y)) < 6);
    assert(l, 'phrase line at ' + y);
    const own = [70, 792 - y - 12, 530, 16], before = await dark(own);
    await t.click(1, l.x, l.y, ['Alt']);
    const got = await t.eval(() => window.__ls.editor.active.obj.lines[0].runs.map((r) => [!!r.style.italic, r.text.trim()]));
    await t.eval(() => (window.__ls.editor.active.dirtyProps = true));
    await t.key('Escape');
    const after = await dark(own);
    console.log('phrases', JSON.stringify(got), `own ink ${before} -> ${after}`);
    assert(before > 300 && after <= 0.01 * before, `phrase line at ${y}: the line's own ink left after erasing: ${before} -> ${after}`);
    assert(JSON.stringify(got) === JSON.stringify(want), 'phrase runs: ' + JSON.stringify(got));
  }
  console.log(t.errors().join('\n'));
  await t.close();
};
