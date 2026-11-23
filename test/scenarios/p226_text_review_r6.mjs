// Review round 6 regressions. Erased text never comes back, also where glyph
// positions say nothing (the ink-group backstop): a word drawn with a clip
// rendering mode, a period whose advance negative spacing shrank to nothing,
// a recognized word whose ink sits in a gap, and the corners tried: text in a
// form, horizontal scaling, rise, word spacing, a mirrored matrix, fake bold
// (drawn twice) and white text on a dark fill, each with a word and with a
// single glyph erased. A click on blank paper while an editor is open is a
// normal Text click (its keys make a box). Escape cancels a loading click
// nothing was typed for. Clicks queued into one box are one undo step.
import { PDFDocument, StandardFonts, rgb, PDFOperator, PDFNumber, beginText, endText, setFontAndSize, moveText, showText, setFillingRgbColor, setTextRenderingMode, TextRenderingMode, pushGraphicsState, popGraphicsState, setCharacterSpacing, setWordSpacing, setTextRise, setTextMatrix } from 'pdf-lib';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { assert, shown } from './lib_reflow.mjs';

const clickAt = async (t, p, x, y) => { const c = await t.pt(p, x, y); await t.win.mouse.click(c.x, c.y); };
// pixels of the erased text's own colour in a rect (page units), page as drawn:
// blue, or white on the dark fill (text typed later is black and doesn't count)
const inkIn = (t, p, r, light = false) => t.eval(async ([p, r, light]) => {
  const { renderComposite } = await import('./js/render.js');
  const s = 4, c = await renderComposite(window.__ls.doc.pages[p], s), d = c.getContext('2d').getImageData(r[0] * s, r[1] * s, (r[2] - r[0]) * s, (r[3] - r[1]) * s).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (light ? d[i] > 200 && d[i + 1] > 200 : d[i + 2] > 110 && d[i + 2] > d[i] + 60) n++;
  return n;
}, [p, r, light]);

// erase rect r on page p with the marquee; click the line at (cx, cy) with
// Text, type, Escape; the erased ink must stay gone
async function eraseAndRetype(t, p, r, cx, cy, what, light = false, marker = null) {
  await t.eval(([p, x, y]) => { const a = window.__ls; a.features.scrollToPage(a.doc.pages[p], false); const c = a.toClient(p, x, y); document.querySelector('#viewport').scrollBy(c.x - 500, c.y - 320); }, [p, r[0], r[1]]);
  await t.idle(100);
  const before = await inkIn(t, p, r, light);
  assert(before > 10, `${what}: the fixture draws it (${before})`);
  await t.tool('marquee');
  await t.drag(p, [[r[0], r[1]], [r[2], r[3]]]);
  await t.eval(() => window.__ls.run('delete'));
  await t.idle(100);
  const erased = await inkIn(t, p, r, light);
  assert(erased < before * 0.1, `${what}: erased (${before} -> ${erased})`);
  await t.tool('text');
  await t.click(p, cx, cy);
  const s = await shown(t);
  if (s) {
    await t.type(' ZZ');
    await t.key('Escape');
  }
  const after = await inkIn(t, p, r, light);
  assert(after <= erased + 2, `${what}: nothing came back (${erased} -> ${after})` + (s ? ' (the line opened: ' + JSON.stringify(s.lines.map((l) => l.text)) + ')' : ''));
  // (retyped in another colour it would escape the count: the text itself)
  const texts = await t.eval((p) => window.__ls.doc.pages[p].objects.map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join(' ')), p);
  if (marker) assert(!texts.some((x) => x.includes(marker)), `${what}: not retyped: ` + JSON.stringify(texts));
}

export default async ({ launch }) => {
  // --- 1, 2 and the corners: vector pages ---
  const file = TMP + 'p226_geometry.pdf';
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  const size = 18, w = (s, z = size) => [...s].reduce((n, c) => n + f.widthOfTextAtSize(c, z), 0);
  const L = 100, Y = 155, prefix = 'THIS IS A ', target = 'DRAFT';
  const cases = [];
  // a page: "THIS IS A " + the target drawn by `draw(p, x, fontKey)` + " FOR FILING"; erase rect in page units
  const page = (name, draw, { width = w(target), glyph = false, light = false, rect = null } = {}) => {
    const p = d.addPage([500, 270]);
    const x = L + w(prefix);
    if (light) p.drawRectangle({ x: 80, y: 130, width: 380, height: 50, color: rgb(0.1, 0.1, 0.2) });
    p.drawText(prefix, { x: L, y: Y, size, font: f, color: light ? rgb(1, 1, 1) : rgb(0, 0, 0) });
    const key = p.node.newFontDictionary(f.name, f.ref);
    draw(p, x, key);
    p.drawText(' FOR FILING', { x: x + width, y: Y, size, font: f, color: light ? rgb(1, 1, 1) : rgb(0, 0, 0) });
    p.drawText('Caption line far away.', { x: 100, y: 40, size: 12, font: f });
    const gw = glyph ? w(target[1]) : width, gx = glyph ? x + w(target[0]) : x;
    cases.push({ name, rect: rect || [gx - 0.1, 270 - Y - 17, gx + gw + 0.15, 270 - Y + 4.5], light });
  };
  const ops = (p, x, key, extra, text = target, color = [0, 0.25, 0.8]) => p.pushOperators(pushGraphicsState(), beginText(), setFontAndSize(key, size), ...extra, moveText(x, Y), setFillingRgbColor(...color), showText(f.encodeText(text)), endText(), popGraphicsState());
  const raw = (op, ...n) => PDFOperator.of(op, n.map((v) => PDFNumber.of(v)));
  for (const glyph of [false, true]) {
    const g = glyph ? ' (one glyph)' : '';
    page('fill-and-clip mode' + g, (p, x, k) => ops(p, x, k, [setTextRenderingMode(TextRenderingMode.FillAndClip)]), { glyph });
    page('horizontal scaling 150%' + g, (p, x, k) => ops(p, x, k, [raw('Tz', 150)]), { width: w(target) * 1.5, glyph, rect: glyph ? [x0(w(prefix) + w('D') * 1.5), 98, x0(w(prefix) + w('DR') * 1.5), 119.5] : null });
    page('text rise 4' + g, (p, x, k) => ops(p, x, k, [setTextRise(4)]), { glyph, rect: glyph ? null : [L + w(prefix) - 0.1, 270 - Y - 21, L + w(prefix + target) + 0.15, 270 - Y + 0.5] });
    page('word spacing 12' + g, (p, x, k) => ops(p, x, k, [setWordSpacing(12)], 'DR AFT'), { width: w('DR AFT') + 12, glyph });
    page('fake bold (drawn twice)' + g, (p, x, k) => { ops(p, x, k, []); ops(p, x + 0.5, k, []); }, { width: w(target) + 0.5, glyph });
    page('white on a dark fill' + g, (p, x, k) => ops(p, x, k, [], target, [1, 1, 1]), { glyph, light: true });
    page('in a form XObject' + g, () => {}, { glyph });
    // mirrored (Tm -1 0 0 1): drawn right to left from the end of its slot
    page('mirrored text matrix' + g, (p, x, k) => p.pushOperators(pushGraphicsState(), beginText(), setFontAndSize(k, size), setTextMatrix(-1, 0, 0, 1, x + w(target), Y), setFillingRgbColor(0, 0.25, 0.8), showText(f.encodeText(target)), endText(), popGraphicsState()), { glyph, rect: glyph ? [L + w(prefix) + w(target) - w('DR') - 0.1, 98, L + w(prefix) + w(target) - w('D') + 0.15, 119.5] : null });
  }
  function x0(dx) { return L + dx - 0.1; }
  // the period with a near-zero advance, and the form pages' text
  page('negative spacing on a period', (p, x, k) => ops(p, x, k, [setCharacterSpacing(-5)], '.'), { width: w('.') - 5, rect: [L + w(prefix) - 0.1, 98, L + w(prefix) + w('.') + 0.15, 117] });
  // (text in a form: the same line drawn on another page, placed as a form)
  const src = await PDFDocument.create(), sf = await src.embedFont(StandardFonts.Helvetica);
  const sp = src.addPage([500, 270]);
  sp.drawText(target, { x: L + w(prefix), y: Y, size, font: sf, color: rgb(0, 0.25, 0.8) });
  const [form] = await d.embedPdf(await src.save(), [0]);
  for (const [i, c] of cases.entries()) if (c.name.startsWith('in a form')) d.getPage(i).drawPage(form, { x: 0, y: 0 });
  writeFileSync(file, await d.save());
  let t = await launch(file);
  for (const [i, c] of cases.entries()) await eraseAndRetype(t, i, c.rect, 125, 270 - Y - 4, c.name, c.light, c.name.startsWith('negative') ? 'A . FOR' : c.name.startsWith('word spacing') ? 'DR AFT' : 'DRAFT');
  await t.close();

  // --- 3. a recognized word whose ink sits in a gap ---
  const vec = TMP + 'p226_ocr_vec.pdf', scan = TMP + 'p226_ocr.pdf', pic = TMP + 'p226_ocr';
  {
    const v = await PDFDocument.create(), b = await v.embedFont(StandardFonts.HelveticaBold), z = 20, bw = (s) => b.widthOfTextAtSize(s, z);
    const p = v.addPage([450, 215]);
    p.drawText('WOW', { x: 55, y: 155, size: z, font: b });
    p.drawText('I', { x: 55 + bw('WOW') + 9, y: 155, size: z, font: b, color: rgb(0, 0, 0.6) });
    p.drawText('WON', { x: 55 + bw('WOW') + 9 + bw('I') + 40, y: 155, size: z, font: b });
    writeFileSync(vec, await v.save());
    execFileSync('pdftoppm', ['-r', '216', '-png', '-singlefile', vec, pic]);
    const sdoc = await PDFDocument.create();
    sdoc.addPage([450, 215]).drawImage(await sdoc.embedPng(readFileSync(pic + '.png')), { x: 0, y: 0, width: 450, height: 215 });
    writeFileSync(scan, await sdoc.save());
  }
  t = await launch(scan);
  await t.tool('text');
  await t.click(0, 69, 54); // recognize the line
  await t.key('Escape');
  {
    const v = await PDFDocument.create(), b = await v.embedFont(StandardFonts.HelveticaBold), bw = (s) => b.widthOfTextAtSize(s, 20);
    const ix = 55 + bw('WOW') + 9;
    await eraseAndRetype(t, 0, [ix - 0.6, 41, ix + bw('I') + 0.6, 64], 69, 54, 'recognized word in a gap', false, 'WOW I');
  }
  const o = await t.eval(() => window.__ls.doc.pages[0].objects.map((x) => x.lines.map((l) => l.runs.map((r) => r.text).join('')).join('|')));
  assert(!o.some((s) => /WOW I WON/.test(s)), 'the recognized line did not bring "I" back: ' + JSON.stringify(o));
  await t.close();

  // --- the review's own constructions (kerned positions, its gaps), which
  // fail on the code before this round ---
  {
    const rf = TMP + 'p226_review_geometry.pdf', rd = await PDFDocument.create(), hf = await rd.embedFont(StandardFonts.Helvetica);
    const left = 100, y = 155, z = 18, prefix2 = 'THIS IS A ', kw = (s) => hf.widthOfTextAtSize(s, z);
    const rc = [['fill-and-clip word', 'DRAFT', TextRenderingMode.FillAndClip, 0], ['negative character spacing on a period', '.', TextRenderingMode.Fill, -5]];
    for (const [, text, mode, tc] of rc) {
      const pg = rd.addPage([500, 270]), x = left + kw(prefix2);
      pg.drawText(prefix2, { x: left, y, size: z, font: hf });
      const key = pg.node.newFontDictionary(hf.name, hf.ref);
      pg.pushOperators(pushGraphicsState(), beginText(), setFontAndSize(key, z), setTextRenderingMode(mode), setCharacterSpacing(tc), moveText(x, y), setFillingRgbColor(0, 0.25, 0.8), showText(hf.encodeText(text)), endText(), popGraphicsState());
      pg.drawText(' FOR FILING', { x: x + kw(text), y, size: z, font: hf });
    }
    writeFileSync(rf, await rd.save());
    t = await launch(rf);
    for (const [i, [name, text]] of rc.entries()) await eraseAndRetype(t, i, [left + kw(prefix2) - 0.1, 98, left + kw(prefix2 + text) + 0.15, 117], 125, 111, 'review: ' + name, false, text === '.' ? 'A . FOR' : text);
    const back = await t.eval(() => window.__ls.doc.pages.flatMap((p) => p.objects.map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join(''))));
    assert(!back.some((s) => /DRAFT|A \. FOR/.test(s)), 'review: nothing retyped the erased text: ' + JSON.stringify(back));
    await t.close();
    const rv = TMP + 'p226_review_ocr_vec.pdf', rs = TMP + 'p226_review_ocr.pdf', rp = TMP + 'p226_review_ocr';
    const v = await PDFDocument.create(), b = await v.embedFont(StandardFonts.HelveticaBold), bw = (s) => b.widthOfTextAtSize(s, 20);
    const pg = v.addPage([450, 215]);
    pg.drawText('WOW', { x: 55, y: 155, size: 20, font: b });
    pg.drawText('I', { x: 55 + bw('WOW') + 6, y: 155, size: 20, font: b, color: rgb(0, 0, 0.6) });
    pg.drawText('WON', { x: 55 + bw('WOW') + 6 + bw('I') + 32, y: 155, size: 20, font: b });
    writeFileSync(rv, await v.save());
    execFileSync('pdftoppm', ['-r', '216', '-png', '-singlefile', rv, rp]);
    const sd = await PDFDocument.create();
    sd.addPage([450, 215]).drawImage(await sd.embedPng(readFileSync(rp + '.png')), { x: 0, y: 0, width: 450, height: 215 });
    writeFileSync(rs, await sd.save());
    t = await launch(rs);
    await t.tool('text');
    await t.click(0, 69, 54);
    await t.key('Escape');
    const wx = 55 + bw('WOW') + 6;
    await eraseAndRetype(t, 0, [wx - 0.3, 41, wx + bw('I') + 0.3, 64], 69, 54, 'review: recognized word in a gap', false, 'WOW I');
    const ocr = await t.eval(() => window.__ls.doc.pages[0].objects.map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('')));
    assert(!ocr.some((s) => /WOW I WON/.test(s)), 'review: "I" not retyped: ' + JSON.stringify(ocr));
    await t.close();
  }

  // --- 4, 5, 6: clicks on blank paper ---
  t = await launch('test/fixtures/text_reflow.pdf');
  await t.tool('addtext'); // (w5-i: new boxes come from Add Text)
  const objs = () => t.eval(() => window.__ls.doc.pages[0].objects.map((x) => x.lines.map((l) => l.runs.map((r) => r.text).join('')).join('|')));
  await clickAt(t, 0, 100, 700);
  await t.idle();
  await t.type('ABCDEFGHIJKLM');
  await clickAt(t, 0, 295, 730); // the first box is open
  await t.type('QUICK');
  await t.idle();
  await t.key('Escape');
  let ob = await objs();
  assert(ob.length === 2 && ob.includes('ABCDEFGHIJKLM') && ob.includes('QUICK'), 'a click on blank paper while editing makes a box for its keys: ' + JSON.stringify(ob));
  await t.key('Meta+z');
  await t.key('Meta+z');
  await t.eval(() => (window.__ls.textDelay = 450));
  await clickAt(t, 0, 210, 720);
  await t.win.keyboard.press('Escape');
  await t.idle();
  assert(!(await t.eval(() => window.__ls.editor.isOpen)) && (await objs()).length === 0, 'Escape cancelled the loading click: no editor, no box');
  const undo0 = await t.eval(() => window.__ls.history.undoStack.length);
  await clickAt(t, 0, 100, 700);
  await t.win.keyboard.type('ABCDEFGHIJKLM');
  await clickAt(t, 0, 135, 696);
  await t.win.keyboard.type('SECOND');
  await clickAt(t, 0, 155, 696);
  await t.win.keyboard.type('THIRD');
  await t.idle();
  await t.eval(() => (window.__ls.textDelay = 0));
  await t.key('Escape');
  ob = await objs();
  // (each click typed at its own point: THIRD lands inside SECOND)
  assert(ob.length === 1 && ob[0].includes('THIRD') && ob[0].replace('THIRD', '').includes('SECOND') && ob[0].replace('THIRD', '').replace('SECOND', '') === 'ABCDEFGHIJKLM', 'one box with every click\u2019s keys: ' + JSON.stringify(ob));
  assert((await t.eval(() => window.__ls.history.undoStack.length)) === undo0 + 1, 'one box, one undo step');
  await t.key('Meta+z');
  assert((await objs()).length === 0, 'one undo removes it');
  console.log(t.errors().join('\n'));
  await t.close();
};
