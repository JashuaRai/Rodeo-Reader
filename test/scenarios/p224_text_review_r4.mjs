// Review round 4 regressions. A queued click whose point no longer holds
// editable text keeps its keys (a new text box there); one landing on an
// earlier click's object opens it with the caret at the point. Erased text
// never comes back, judged on each glyph's own ink (wordErased): a whole or
// half word erased by rectangle, lasso, wand or the remove brush keeps its
// line from opening and stays gone after edits next to it; a speck in empty
// space doesn't (one inside a glyph's box, taking its ink or not, does).
// Raised marks attach link by link (a label past the limit stays out), at
// the start of a column's line, when slightly overlapping, and to the line
// below them rather than a tight line above.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { assert, FIX, truth, shown, select, commitSame, snapPage, diffPage, lineRefused } from './lib_reflow.mjs';

const objs = (t, p = 0) => t.eval((p) => window.__ls.doc.pages[p].objects.map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('|')), p);
const clickAt = async (t, p, x, y, mods = []) => { for (const m of mods) await t.win.keyboard.down(m); const c = await t.pt(p, x, y); await t.win.mouse.click(c.x, c.y); for (const m of mods) await t.win.keyboard.up(m); };

export default async ({ launch }) => {
  const R = (await truth()).p1;
  const Y = (y) => 792 - y;

  // --- 1. the first edit shortens the paragraph; the second click keeps its keys ---
  let t = await launch(FIX);
  await t.eval(() => (window.__ls.textCaretAtEnd = true)); // (written for the caret at the end of the text; w4-h puts it at the click, p296)
  await t.tool('text');
  await t.eval(() => (window.__ls.textMatchDelay = 700));
  await clickAt(t, 0, 135, Y(R.ragged[0].y) - 3);
  await t.win.keyboard.press('Meta+a');
  await t.win.keyboard.type('x');
  // (below the box the shortened paragraph keeps: blank paper now)
  await clickAt(t, 0, 135, Y(R.ragged[2].y) - 3);
  await t.win.keyboard.type('SECOND');
  await t.idle();
  await t.eval(() => (window.__ls.textMatchDelay = 0));
  let toast = await t.eval(() => document.getElementById('toast').textContent);
  await t.key('Escape');
  let o = await objs(t);
  // (w5-i: Edit Text makes no box on blank paper; a click that turns out to open nothing drops its keys)
  assert(o.includes('x') && !o.some((s) => s.includes('SECOND')), 'x replaced the paragraph, the blank click made nothing: ' + JSON.stringify(o));
  assert(!/erased or covered/.test(toast), 'no false refusal: ' + toast);
  await t.key('Meta+z');
  // inside the box the shortened paragraph keeps: its keys go into that paragraph
  await t.eval(() => (window.__ls.textMatchDelay = 700));
  await clickAt(t, 0, 135, Y(R.ragged[0].y) - 3);
  await t.win.keyboard.press('Meta+a');
  await t.win.keyboard.type('x');
  await clickAt(t, 0, 300, Y(R.ragged[0].y) - 3);
  await t.win.keyboard.type('SECOND');
  await t.idle();
  await t.eval(() => (window.__ls.textMatchDelay = 0));
  toast = await t.eval(() => document.getElementById('toast').textContent);
  await t.key('Escape');
  o = await objs(t);
  assert(o.length === 1 && o[0] === 'xSECOND' && !/erased or covered/.test(toast), 'the keys went into the paragraph whose box the click is in: ' + JSON.stringify(o));
  // a second click on the object the first one made: the caret at its point
  await t.key('Meta+z');
  await t.key('Meta+z');
  await t.eval(() => (window.__ls.textMatchDelay = 600));
  await clickAt(t, 0, 100, Y(R.ragged[1].y) - 3);
  await t.win.keyboard.type('ab');
  await clickAt(t, 0, 241, Y(R.ragged[1].y) - 3); // in "Staff"
  await t.win.keyboard.type('CD');
  await t.idle();
  await t.eval(() => (window.__ls.textMatchDelay = 0));
  await t.key('Escape');
  o = await objs(t);
  assert(o.length === 1 && /visit\. ?S?CD|CDStaff|StaCDff|SCDtaff|StCDaff|StafCDf/.test(o[0].replace(/\|/g, '')) && o[0].endsWith('ab'), 'the second click typed at its point in the first one’s object: ' + o[0].slice(40, 120));
  await t.close();

  // --- 2. erased text never comes back ---
  const efile = TMP + 'p224_erase.pdf';
  {
    const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
    const wd = (s) => [...s].reduce((w, c) => w + font.widthOfTextAtSize(c, 12), 0);
    for (let i = 0; i < 12; i++) {
      const p = doc.addPage([612, 792]);
      p.drawText('Unrelated caption', { x: 108, y: 678, size: 12, font });
      const x = 108 + wd('Record ');
      p.drawText('Record ', { x: 108, y: 650, size: 12, font });
      // the wand pages: a whole blue word (6), a blue half word (7)
      p.drawText('ER', { x, y: 650, size: 12, font, color: rgb(0, 0.35, 0.8) });
      p.drawText('ASE', { x: x + wd('ER'), y: 650, size: 12, font, color: i === 7 ? rgb(0, 0, 0) : rgb(0, 0.35, 0.8) });
      p.drawText(' before filing the monthly results.', { x: x + wd('ERASE'), y: 650, size: 12, font });
      p.drawText('Additional unrelated caption', { x: 108, y: 617, size: 12, font });
    }
    writeFileSync(efile, await doc.save());
  }
  t = await launch(efile);
  await t.eval(() => (window.__ls.textCaretAtEnd = true)); // (written for the caret at the end of the text; w4-h puts it at the click, p296)
  const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
  const wd = (s) => [...s].reduce((w, c) => w + font.widthOfTextAtSize(c, 12), 0);
  const x = 108 + wd('Record '), xend = x + wd('ERASE');
  for (const [mi, method] of ['marquee', 'lasso', 'wand', 'heal'].entries()) for (const [ei, amount] of ['word', 'half', 'speck'].entries()) {
    const p = mi * 3 + ei, what = `${method} ${amount}`;
    await t.eval((p) => { const a = window.__ls; a.features.scrollToPage(a.doc.pages[p], false); document.querySelector('#viewport').scrollBy(0, a.toClient(p, 0, 142).y - 320); }, p);
    await t.idle(70);
    await t.tool(method);
    let x0 = x - 0.2, x1 = ei === 0 ? xend + 0.2 : x + (xend - x) * 0.5, y0 = 131, y1 = 144;
    // (a speck in the word gap before "ER", above the core band and outside
    // every glyph's box: by design a speck in the band or in a glyph's box refuses)
    if (ei === 2) { x0 = x - 2.4; x1 = x + 0.4; y0 = 132; y1 = 134.8; }
    if (method === 'marquee') await t.drag(p, [[x0, y0], [x1, y1]]);
    if (method === 'lasso') await t.lassoRect(p, x0, y0, x1 - x0, y1 - y0);
    if (method === 'wand') {
      await t.eval((ei) => { const a = window.__ls; a.opts.wandTol = ei === 2 ? 1 : 32; a.opts.wandContig = ei === 2; }, ei);
      const pt = await t.eval(async ([p, ei, x]) => {
        const a = window.__ls, page = a.doc.pages[p], ws = page.workScale, { workRegion } = await import('./js/render.js');
        const bx = Math.floor(x * ws), by = Math.floor(131 * ws);
        const ca = await workRegion(page, { x: bx, y: by, w: Math.ceil(8 * ws), h: Math.ceil(14 * ws) });
        const d = ca.getContext('2d').getImageData(0, 0, ca.width, ca.height).data;
        for (let i = 0; i < d.length; i += 4) if (ei === 2 ? d[i] >= 60 && d[i] < 190 && d[i + 2] > d[i] + 30 : d[i] < 5 && d[i + 2] > 100) return [(bx + ((i / 4) % ca.width)) / ws + 0.1, (by + Math.floor(i / 4 / ca.width)) / ws + 0.1];
      }, [p, ei, x]);
      await t.click(p, ...pt);
    }
    if (method === 'heal') {
      await t.eval((ei) => (window.__ls.opts.brush = ei === 2 ? 1.5 : 5.75), ei);
      if (ei < 2) await t.drag(p, [[x0 + 2, 137.8], [x1 - 3, 137.8]]);
      else await t.click(p, x + 1.6, 133.2); // (on the E's top: inside its box, so it refuses)
    } else await t.eval(() => window.__ls.run('delete'));
    await t.idle(100);
    await t.tool('text');
    await snapPage(t, p, 'erased');
    await t.click(p, 115, 140);
    const s = await shown(t);
    // (the wand's and the brush's specks take ink of the E itself: inside its box)
    if (ei < 2 || method === 'wand' || method === 'heal') {
      assert(lineRefused(s), `${what}: the line with the erased word does not open: ` + JSON.stringify(s?.lines));
      await t.key('Escape');
      // an edit next to it: the erased word stays gone
      await t.click(p, 115, 792 - 678 - 4);
      await t.type(' ZZ');
      await t.key('Escape');
      const d = await diffPage(t, p, 'erased', [{ x: 100, y: 792 - 678 - 14, w: 300, h: 18 }]);
      assert(d.n === 0, `${what}: nothing came back after editing the line above: ` + JSON.stringify(d));
    } else {
      assert(s && s.lines.map((l) => l.text).join('').includes('ERASE before'), `${what}: a speck leaves the line editable: ` + JSON.stringify(s?.lines));
      await t.key('Escape');
    }
  }
  await t.close();

  // --- 3. raised marks: link by link, per column, overlapping, line below ---
  const mfile = TMP + 'p224_marks.pdf';
  {
    const doc = await PDFDocument.create(), f = await doc.embedFont(StandardFonts.TimesRoman), small = await doc.embedFont(StandardFonts.Helvetica);
    const line = (p, text, x, y, size = 12, fo = f, color = rgb(0, 0, 0)) => { p.drawText(text, { x, y, size, font: fo, color }); return x + [...text].reduce((w, c) => w + fo.widthOfTextAtSize(c, size), 0); };
    let p = doc.addPage([612, 792]);
    let x = line(p, 'The review is complete', 108, 650);
    x = line(p, '1', x, 655, 9);
    line(p, 'net', x + 2.5, 655, 9, small, rgb(0.4, 0, 0));
    p = doc.addPage([612, 792]);
    for (let i = 0; i < 3; i++) { line(p, 'Measure and document at review.', 68, 650 - i * 15); line(p, 'Follow up with the clinical team.', 318, 650 - i * 15); }
    line(p, '1', 310.5, 655, 9);
    p = doc.addPage([612, 792]);
    x = line(p, 'Note the first recorded case', 108, 661);
    const lower = 'Note the next recorded case';
    line(p, lower, x - [...lower].reduce((w, c) => w + f.widthOfTextAtSize(c, 12), 0), 650);
    line(p, '1', x, 655, 9);
    p = doc.addPage([612, 792]);
    x = line(p, 'Review the sample Acme', 108, 650);
    line(p, '™', x - 1.26, 655.4, 8.76);
    writeFileSync(mfile, await doc.save());
  }
  t = await launch(mfile);
  await t.eval(() => (window.__ls.textCaretAtEnd = true)); // (written for the caret at the end of the text; w4-h puts it at the click, p296)
  await t.tool('text');
  const runsAt = async (p, px, py) => {
    await t.eval((p) => window.__ls.features.scrollToPage(window.__ls.doc.pages[p], false), p);
    await t.idle(80);
    await t.click(p, px, py, ['Alt']);
    const r = await t.eval(() => window.__ls.editor.active && window.__ls.editor.parse().flatMap((l) => l.runs.map((r) => [r.text, Math.round((r.style.rise || 0) * 10) / 10])));
    return r;
  };
  let r = await runsAt(0, 113, 139);
  assert(r.some(([s, rise]) => s === '1' && rise > 4) && !r.some(([s]) => s.includes('net')), 'the footnote joins, the label 2.5 pt past it does not: ' + JSON.stringify(r));
  await select(t, 'The review', 0);
  await t.type('Long prefix ');
  await commitSame(t, 0, 'footnoted line');
  r = await runsAt(1, 337, 139);
  assert(r.some(([s, rise]) => s === '1' && rise > 4) && r.some(([s]) => s.trim().startsWith('Follow')), 'a leading footnote in the right column joins its line: ' + JSON.stringify(r));
  await t.key('Escape');
  r = await runsAt(2, 135, 792 - 661 - 3);
  assert(!r.some(([s]) => s === '1'), 'the tight line above does not take the footnote: ' + JSON.stringify(r));
  await t.key('Escape');
  r = await runsAt(2, 135, 792 - 650 - 3);
  assert(r.some(([s, rise]) => s === '1' && rise > 4), 'the line below has it: ' + JSON.stringify(r));
  await t.key('Escape');
  r = await runsAt(3, 135, 139);
  assert(r.some(([s, rise]) => s === '™' && rise > 4), 'a slightly overlapping trademark joins: ' + JSON.stringify(r));
  await t.key('Escape');
  console.log(t.errors().join('\n'));
  await t.close();
};
