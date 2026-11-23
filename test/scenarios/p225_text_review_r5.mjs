// Review round 5 regressions. Erased text never comes back, judged on each
// glyph's real quad: a word erased from text turned 90, 180, 270 or 30
// degrees, on a /Rotate page and on a page turned in the app keeps its line
// from opening; so does a single narrow or wide glyph (i, l, '.', ',', m, W)
// erased with a tight marquee at a high zoom; editing a line next to it
// brings nothing back. A label left of a leading footnote stays out of the
// right column's line. A queued click on blank paper where an earlier click
// made a box opens that box (its keys at its point), and leaves no empty box.
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { assert, shown, select, commitSame, snapPage, diffPage, lineRefused } from './lib_reflow.mjs';

const clickAt = async (t, p, x, y) => { const c = await t.pt(p, x, y); await t.win.mouse.click(c.x, c.y); };
const go = (t, p) => t.eval((p) => window.__ls.features.scrollToPage(window.__ls.doc.pages[p], false), p);

export default async ({ launch }) => {
  // --- 1. erased words in turned text ---
  const file = TMP + 'p225_turned.pdf';
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
  const wd = (s, z = 12) => [...s].reduce((w, c) => w + font.widthOfTextAtSize(c, z), 0);
  const cases = [];
  // a turned line at (ox, oy) (PDF space, angle a counter-clockwise), and a caption to edit
  const turned = (a, ox, oy, rot = 0) => {
    const p = doc.addPage([612, 792]);
    if (rot) p.setRotation(degrees(rot));
    let k = 0;
    for (const [str, color] of [['Record ', rgb(0, 0, 0)], ['ERASE', rgb(0, 0.35, 0.8)], [' before filing.', rgb(0, 0, 0)]]) {
      const r = (a * Math.PI) / 180;
      p.drawText(str, { x: ox + k * Math.cos(r), y: oy + k * Math.sin(r), size: 12, font, color, rotate: degrees(a) });
      k += wd(str);
    }
    p.drawText('Caption line far away.', { x: 300, y: 100, size: 12, font });
    cases.push({ a, ox, oy, rot });
  };
  turned(90, 108, 500);
  turned(180, 400, 400);
  turned(270, 400, 600);
  turned(30, 150, 400);
  turned(0, 108, 400, 90); // drawn upright on a /Rotate 90 page: shown turned
  turned(0, 108, 400); // this one the app turns
  writeFileSync(file, await doc.save());
  let t = await launch(file);
  // page units (top-left, as shown) of a PDF point on page i (before any app turn)
  const show = (c, x, y) => (c.rot === 90 ? { x: y, y: x } : { x, y: 792 - y });
  for (const [i, c] of cases.entries()) {
    const what = c.rot ? '/Rotate page' : i === 5 ? 'page turned in the app' : `${c.a}°`;
    await go(t, i);
    if (i === 5) await t.eval(() => window.__ls.run('rotatePage'));
    await t.idle(150);
    // the word ERASE: its quad on the page (as drawn), then shown
    const r = (c.a * Math.PI) / 180, k0 = wd('Record '), k1 = k0 + wd('ERASE');
    const pdfPt = (along, up) => ({ x: c.ox + along * Math.cos(r) - up * Math.sin(r), y: c.oy + along * Math.sin(r) + up * Math.cos(r) });
    const quad = [[k0 + 0.3, -2.5], [k1 - 0.3, -2.5], [k1 - 0.3, 9.5], [k0 + 0.3, 9.5]].map(([a, u]) => show(c, ...Object.values(pdfPt(a, u))));
    const xs = quad.map((q) => q.x), ys = quad.map((q) => q.y);
    await t.tool('marquee');
    await t.drag(i, [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]]);
    await t.eval(() => window.__ls.run('delete'));
    await t.idle(100);
    await t.tool('text');
    await snapPage(t, i, 'erased');
    // click the line on "before"
    const b = show(c, ...Object.values(pdfPt(k1 + wd(' be'), 4)));
    await t.click(i, b.x, b.y);
    assert(lineRefused(await shown(t)), `${what}: the line with the erased word does not open`);
    await t.key('Escape');
    // edit the caption, then the erased word stays gone
    const cap = show(c, 310, 104);
    await t.click(i, cap.x, cap.y);
    await t.type(' ZZ');
    await t.key('Escape');
    const capBox = [show(c, 295, 92), show(c, 480, 116)];
    const d = await diffPage(t, i, 'erased', [{ x: Math.min(capBox[0].x, capBox[1].x), y: Math.min(capBox[0].y, capBox[1].y), w: Math.abs(capBox[1].x - capBox[0].x), h: Math.abs(capBox[1].y - capBox[0].y) }]);
    assert(d.n === 0, `${what}: nothing came back: ` + JSON.stringify(d));
  }
  await t.close();

  // --- 2. one narrow or wide glyph erased at a high zoom ---
  const pfile = TMP + 'p225_glyphs.pdf';
  const d2 = await PDFDocument.create(), f2 = await d2.embedFont(StandardFonts.Helvetica);
  const w2 = (s) => [...s].reduce((w, c) => w + f2.widthOfTextAtSize(c, 12), 0);
  const glyphs = [['minimum payment must be recorded', 3], ['minimum payment must be recorded', 0], ['William will file the petition.', 2], ['William will file the petition.', 0], ['The files are here, in order.', 18], ['The files are here, in order.', 28]];
  for (const [str] of glyphs) {
    const p = d2.addPage([612, 792]);
    p.drawText(str, { x: 108, y: 650, size: 12, font: f2 });
    p.drawText('Caption line far away.', { x: 300, y: 100, size: 12, font: f2 });
  }
  writeFileSync(pfile, await d2.save());
  t = await launch(pfile);
  await t.eval(() => { for (let i = 0; i < 4; i++) window.__ls.run('zoomIn'); });
  for (const [i, [str, k]] of glyphs.entries()) {
    const what = `"${str[k]}" of "${str.slice(0, 12)}…"`;
    await t.eval((p) => { const a = window.__ls; a.features.scrollToPage(a.doc.pages[p], false); const c = a.toClient(p, 108, 142); document.querySelector('#viewport').scrollBy(c.x - 430, c.y - 320); }, i);
    await t.idle(150);
    const x0 = 108 + w2(str.slice(0, k)), x1 = x0 + w2(str[k]);
    await t.tool('marquee');
    await t.drag(i, [[x0 + 0.25, 131], [x1 - 0.25, 144]]);
    await t.eval(() => window.__ls.run('delete'));
    await t.idle(100);
    await t.tool('text');
    await snapPage(t, i, 'erased');
    await t.click(i, 108 + w2(str) - 4, 139);
    assert(lineRefused(await shown(t)), `${what}: the line with the erased glyph does not open`);
    await t.key('Escape');
    await t.eval((p) => { const a = window.__ls; const c = a.toClient(p, 310, 688); document.querySelector('#viewport').scrollBy(0, c.y - 320); }, i);
    await t.click(i, 310, 688);
    await t.type(' ZZ');
    await t.key('Escape');
    const d = await diffPage(t, i, 'erased', [{ x: 295, y: 676, w: 200, h: 24 }]);
    assert(d.n === 0, `${what}: nothing came back: ` + JSON.stringify(d));
  }
  await t.close();

  // --- 3. a label left of a leading footnote stays out ---
  const lfile = TMP + 'p225_label.pdf';
  const d3 = await PDFDocument.create(), tf = await d3.embedFont(StandardFonts.TimesRoman), hv = await d3.embedFont(StandardFonts.Helvetica);
  {
    const p = d3.addPage([612, 792]);
    p.drawText('Measures and notes for all reviews.', { x: 68, y: 650, size: 12, font: tf });
    p.drawText('The review is complete.', { x: 318, y: 650, size: 12, font: tf });
    for (const y of [635, 620]) { p.drawText('Measures and notes for all reviews.', { x: 68, y, size: 12, font: tf }); p.drawText('Follow up with the team.', { x: 318, y, size: 12, font: tf }); }
    p.drawText('1', { x: 310.5, y: 655, size: 9, font: tf });
    p.drawText('net', { x: 306.5 - hv.widthOfTextAtSize('net', 9), y: 655, size: 9, font: hv, color: rgb(0.4, 0, 0) });
  }
  writeFileSync(lfile, await d3.save());
  t = await launch(lfile);
  await t.tool('text');
  await t.win.keyboard.down('Alt');
  await t.click(0, 325, 139);
  await t.win.keyboard.up('Alt');
  const runs = await t.eval(() => window.__ls.editor.parse().flatMap((l) => l.runs.map((r) => [r.text, Math.round((r.style.rise || 0) * 10) / 10])));
  assert(runs.some(([s, rise]) => s === '1' && rise > 4) && !runs.some(([s]) => s.includes('net')), 'the footnote joins, the label left of it does not: ' + JSON.stringify(runs));
  await select(t, 'The review', 0);
  await t.type('An update. ');
  await commitSame(t, 0, 'right column with its footnote');
  await t.close();

  // --- 5. queued clicks on blank paper ---
  t = await launch('test/fixtures/text_reflow.pdf');
  await t.tool('addtext'); // (w5-i: new boxes come from Add Text)
  const objs = () => t.eval(() => window.__ls.doc.pages[0].objects.map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('|')));
  await t.eval(() => (window.__ls.textDelay = 800));
  await clickAt(t, 0, 100, 700);
  await t.win.keyboard.type('ABCDEFGHIJKLM');
  await clickAt(t, 0, 135, 696);
  await t.win.keyboard.type('SECOND');
  await t.idle();
  await t.key('Escape');
  let o = await objs();
  assert(o.length === 1 && o[0].includes('SECOND') && !o[0].startsWith('SECOND') && o[0].replace('SECOND', '') === 'ABCDEFGHIJKLM', 'one box, the second click’s keys at its point inside it: ' + JSON.stringify(o));
  // (one box, one undo step: the second click added to the first one's edit)
  await t.key('Meta+z');
  assert((await objs()).length === 0, 'one undo: nothing left: ' + JSON.stringify(await objs()));
  await clickAt(t, 0, 100, 700);
  await t.win.keyboard.type('ABCDEFGHIJKLM');
  await clickAt(t, 0, 135, 696);
  await t.idle();
  await t.eval(() => (window.__ls.textDelay = 0));
  const ed = await t.eval(() => window.__ls.editor.active?.el.textContent);
  await t.key('Escape');
  o = await objs();
  assert(ed === 'ABCDEFGHIJKLM' && o.length === 1 && o[0] === 'ABCDEFGHIJKLM', 'no keys: the second click opens the first box, no empty box: ' + JSON.stringify({ ed, o }));
  console.log(t.errors().join('\n'));
  await t.close();
};
