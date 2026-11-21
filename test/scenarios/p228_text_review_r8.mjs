// Review round 8 regressions. An edit inside any glyph's own box (its
// outline's bounds: capitals' tops, descenders, a raised mark) keeps the line
// from opening, judged on the edits alone: a lasso-erased superscript on a
// shaded row, the tops of capitals erased above the core band, descenders
// erased below it, and a paper-white speck in the empty upper right of an
// "L" (no ink under it at all). Lines next to a line erased with a rectangle
// a little larger than it still open, and so do a 30° line's parallel
// neighbours when part of it is erased (ink groups measured in the line's own
// frame). A queued click whose box an earlier click deleted is a click on
// what is there now: blank paper, a new box with its keys.
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { addPatches } from '../pdfcheck.mjs';
import { assert, shown, snapPage, diffPage, lineRefused } from './lib_reflow.mjs';

const clickAt = async (t, p, x, y) => { const c = await t.pt(p, x, y); await t.win.mouse.click(c.x, c.y); await t.idle(0); };
const objs = (t, p = 0) => t.eval((p) => window.__ls.doc.pages[p].objects.map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('|')), p);
const undoN = (t) => t.eval(() => window.__ls.history.undoStack.length);

export default async ({ launch }) => {
  const W = 480, H = 425, X = 115, Y = 177, S = 20;
  const at = (x, y, turn = 0) => { const a = (turn * Math.PI) / 180; return [X + x * Math.cos(a) + y * Math.sin(a), Y - x * Math.sin(a) + y * Math.cos(a)]; };
  const file = TMP + 'p228_bounds.pdf';
  const d = await PDFDocument.create(), font = await d.embedFont(StandardFonts.Helvetica);
  const page = (turn = 0) => {
    const p = d.addPage([W, H]);
    const draw = (str, x, y, size = S) => { const [u, v] = at(x, y, turn); p.drawText(str, { font, x: u, y: H - v, size, rotate: degrees(turn) }); };
    draw('Here is the line above.', 0, -39);
    draw('Here is the line below.', 0, 39);
    return draw;
  };
  // each case: the erase (marquee rect, lasso points, or a white patch), the line's text
  const cases = [];
  { // a raised "1" on a shaded row, lasso-erased
    const p = d.getPageCount(), draw = page(), w = font.widthOfTextAtSize('USE X', S);
    d.getPage(p).drawRectangle({ x: X - 10, y: H - Y - 1, width: 261, height: 20, color: rgb(0.54, 0.54, 0.54) });
    draw('USE X', 0, 0); draw('1', w, -11.8, 8); draw(' FOR THE PROOF', w + font.widthOfTextAtSize('1', 8), 0);
    cases.push({ name: 'superscript on a shaded row', text: 'USE X', lasso: [[177.05, 159.39], [178.04, 159.39], [178.04, 165.05], [176.93, 165.05], [176.93, 161.17], [175.66, 161.17], [175.66, 160.42], [177.05, 159.39]] });
  }
  page()('HOLD THE CURRENT DRAFT', 0, 0);
  cases.push({ name: 'tops of capitals', text: 'HOLD THE', rect: [115, 162, 400, 165.7] });
  page()('pay promptly for your copy', 0, 0);
  cases.push({ name: 'descenders', text: 'pay promptly', rect: [115, 179.15, 380, 183.8] });
  page()('LAST CALL FOR THE PROOF', 0, 0);
  // (upper right of the "L": inside its outline's box, above the band, no ink)
  cases.push({ name: 'a speck in the empty corner of an L', text: 'LAST CALL', patch: { x: X + 6, y: Y - 13.5, w: 1.5, h: 1.5 } });
  writeFileSync(file, await d.save());
  let t = await launch(file);
  for (const [p, c] of cases.entries()) {
    await t.eval(([p, y]) => { const a = window.__ls; a.features.scrollToPage(a.doc.pages[p], false); document.querySelector('#viewport').scrollBy(0, a.toClient(p, 100, y).y - 330); }, [p, Y]);
    await t.idle(50);
    await snapPage(t, p, 'orig' + p);
    if (c.lasso) { await t.tool('lasso'); await t.drag(p, c.lasso); }
    if (c.rect) { await t.tool('marquee'); await t.drag(p, [c.rect.slice(0, 2), c.rect.slice(2)]); }
    if (c.patch) await addPatches(t, p, [c.patch]);
    else await t.key('Backspace');
    await t.idle(50);
    const changed = await diffPage(t, p, 'orig' + p);
    assert(c.patch || changed.n > 20, `${c.name}: erased (${changed.n})`);
    await snapPage(t, p, 'erased' + p);
    await t.tool('text');
    const u0 = await undoN(t);
    await clickAt(t, p, 135, 172);
    assert(lineRefused(await shown(t)), `${c.name}: the line does not open: ` + JSON.stringify((await shown(t))?.lines));
    await t.win.keyboard.type(' MID');
    await t.key('Escape');
    for (const [y, s] of [[133, 'above'], [211, 'below']]) {
      await clickAt(t, p, 135, y);
      const e = await shown(t);
      assert(e && e.lines.some((l) => l.text.trim() === `Here is the line ${s}.`), `${c.name}: the line ${s} opens: ` + JSON.stringify(e?.lines));
      await t.key('Escape');
    }
    const o = await objs(t, p);
    assert(o.length === 1 && o[0] === ' MID' && !o.some((s) => s.includes(c.text)), `${c.name}: only the new box: ` + JSON.stringify(o));
    const box = await t.eval((p) => { const o = window.__ls.doc.pages[p].objects[0]; return { x: o.x - 2, y: o.y - 2, w: o.w + 4, h: o.h + 4 }; }, p);
    const back = await diffPage(t, p, 'erased' + p, [box]);
    assert(back.n === 0, `${c.name}: nothing erased came back: ` + JSON.stringify(back));
    await t.key('Meta+z');
    assert((await undoN(t)) === u0 && !(await objs(t, p)).length, `${c.name}: one undo step`);
  }
  await t.close();

  // --- neighbours of a line erased with a rectangle a little larger than it,
  // at 110% leading, and of a 30° line ---
  const nfile = TMP + 'p228_neighbours.pdf';
  const nd = await PDFDocument.create(), nf = await nd.embedFont(StandardFonts.Helvetica);
  const rows = ['Please confirm your current address today.', 'Typing a reply keeps the record up to date.', 'Any questions go to the office during hours.'];
  {
    const p = nd.addPage([W, H]);
    rows.forEach((s, i) => p.drawText(s, { x: 60, y: H - (120 + i * 13.2), size: 12, font: nf }));
    const q = nd.addPage([W, H]);
    const draw = (str, x, y) => { const [u, v] = at(x, y, 30); q.drawText(str, { font: nf, x: u, y: H - v, size: S, rotate: degrees(30) }); };
    draw('Here is the line above.', 0, -39); draw('HOLD THE CURRENT DRAFT', 0, 0); draw('Here is the line below.', 0, 39);
  }
  writeFileSync(nfile, await nd.save());
  t = await launch(nfile);
  {
    const w = nf.widthOfTextAtSize(rows[1], 12), m = ((1.1 - 0.93) * 12) / 3, b = 133.2;
    await t.tool('marquee');
    await t.drag(0, [[59, b - 0.73 * 12 - m], [61 + w, b + 0.2 * 12 + m]]);
    await t.key('Backspace');
    await t.tool('text');
    for (const [i, want] of [[0, true], [1, false], [2, true]]) {
      await clickAt(t, 0, 70, 120 + i * 13.2 - 4);
      const e = await shown(t);
      const opened = !lineRefused(e) && e.lines.some((l) => l.text.trim() === rows[i]);
      assert(opened === want, `110% leading: line ${i + 1} ${want ? 'opens' : 'is refused'}: ` + JSON.stringify(e?.lines));
      await t.key('Escape');
    }
  }
  {
    await t.eval(() => { const a = window.__ls; a.features.scrollToPage(a.doc.pages[1], false); });
    await t.idle(50);
    const poly = [[100, -16], [159, -16], [159, 5], [100, 5]].map(([x, y]) => at(x, y, 30));
    await t.tool('lasso');
    await t.drag(1, [...poly, poly[0]]);
    await t.key('Backspace');
    await t.tool('text');
    for (const [y, s] of [[-44, 'above'], [34, 'below']]) {
      await clickAt(t, 1, ...at(63, y, 30));
      const e = await shown(t);
      assert(e && e.lines.some((l) => l.text.trim() === `Here is the line ${s}.`), `30°: the parallel line ${s} opens: ` + JSON.stringify(e?.lines));
      await t.key('Escape');
    }
    await clickAt(t, 1, ...at(20, -5, 30));
    assert(lineRefused(await shown(t)), '30°: the erased line does not open');
    await t.key('Escape');
  }
  await t.close();

  // --- a queued click whose box an earlier click deleted ---
  const qfile = TMP + 'p228_queue.pdf';
  const qd = await PDFDocument.create();
  qd.addPage([612, 650]);
  writeFileSync(qfile, await qd.save());
  t = await launch(qfile);
  await t.tool('text');
  await clickAt(t, 0, 100, 200);
  await t.win.keyboard.type('ABCDEFGHIJKLM');
  await t.key('Escape');
  await t.eval(() => (window.__ls.textDelay = 450));
  const c = (x, y) => t.pt(0, x, y).then((p) => t.win.mouse.click(p.x, p.y));
  await c(400, 320);
  await t.win.keyboard.type('OTHER');
  await c(110, 196);
  await t.win.keyboard.press('Meta+a');
  await t.win.keyboard.press('Backspace');
  await c(125, 196);
  await t.win.keyboard.type('SECOND');
  await t.idle(0);
  await t.key('Escape');
  await t.eval(() => (window.__ls.textDelay = 0));
  const o = await objs(t);
  assert(o.length === 2 && o.includes('OTHER') && o.includes('SECOND'), 'the deleted box’s click made a new box with its keys: ' + JSON.stringify(o));
  const errs = t.errors().filter((e) => !e.includes('DevTools'));
  assert(!errs.length, 'no errors: ' + errs.join('\n'));
  await t.close();
};
