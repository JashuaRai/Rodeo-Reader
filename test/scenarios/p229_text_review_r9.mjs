// Review round 9 regressions. An attached mark's glyph box belongs to the
// line the mark is attached to (the one that retypes it) and to no other:
// raised and lowered marks, leading and trailing, in two- and three-line
// paragraphs at 110% leading (marks 0.59 em off: nearer the next line's middle), each partly erased on the side facing the
// next line: its own line refuses, the lines around it open, nothing erased
// comes back. A Type3 glyph whose outline isn't known is guarded up to the
// font's declared box (a tall cap erased at its top refuses), and a Type3
// glyph whose procedure paints nothing has no box (an erase over the blank
// space blocks nothing).
import { PDFDocument, StandardFonts, PDFHexString, beginText, endText, setFontAndSize, moveText, showText } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { assert, shown, snapPage, diffPage, lineRefused } from './lib_reflow.mjs';

const clickAt = async (t, p, x, y) => { const c = await t.pt(p, x, y); await t.win.mouse.click(c.x, c.y); await t.idle(0); };
const objs = (t, p = 0) => t.eval((p) => window.__ls.doc.pages[p].objects.map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('|')), p);
const lasso = async (t, p, [x0, y0, x1, y1]) => { await t.tool('lasso'); await t.drag(p, [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]); await t.key('Backspace'); await t.idle(50); };

export default async ({ launch }) => {
  // --- marks: raised/lowered x leading/trailing x two/three lines, at 110% leading ---
  const W = 520, H = 300, X = 60, B0 = 100, Z = 20, L = 22, MS = 10;
  const file = TMP + 'p229_marks.pdf';
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  const w = (s, z = Z) => f.widthOfTextAtSize(s, z);
  const cases = [];
  for (const kind of ['raised', 'lowered']) for (const where of ['leading', 'trailing']) for (const n of [2, 3]) {
    const p = d.addPage([W, H]);
    // (the neighbours in x-height letters only: an erase of the mark reaches no glyph of theirs)
    const texts = ['some more ones are now seen', 'Check the formula before filing it.', 'none was ever seen near us'].slice(0, n);
    if (n === 2 && kind === 'lowered') texts.reverse();
    // the mark's line: in two lines the one whose neighbour the mark faces
    // (a raised mark on the second, a lowered one on the first); in three the middle
    const host = n === 3 ? 1 : kind === 'raised' ? 1 : 0;
    const rise = kind === 'raised' ? 11.8 : -11.8; // (0.59 em: nearer the next line than its own)
    let mark = null;
    texts.forEach((s, i) => {
      const y = B0 + i * L;
      if (i !== host) return p.drawText(s, { x: X, y: H - y, size: Z, font: f });
      if (where === 'leading') {
        p.drawText('4', { x: X, y: H - y + rise, size: MS, font: f });
        p.drawText(s, { x: X + w('4', MS) + 1, y: H - y, size: Z, font: f });
        mark = { x: X, y };
      } else {
        const head = s.split(' ').slice(0, 2).join(' '), tail = s.slice(head.length);
        p.drawText(head, { x: X, y: H - y, size: Z, font: f });
        p.drawText('2', { x: X + w(head), y: H - y + rise, size: MS, font: f });
        p.drawText(tail, { x: X + w(head) + w('2', MS), y: H - y, size: Z, font: f });
        mark = { x: X + w(head), y };
      }
    });
    // the erase: the mark's half that faces the neighbouring line (short of
    // that line's core band, which a mark this deep reaches into)
    const mb = mark.y - rise, mw = w('4', MS);
    const r = kind === 'raised' ? [mark.x - 0.3, mb - 0.75 * MS, mark.x + mw + 0.3, mb - 0.4 * MS] : [mark.x - 0.3, mb - 0.35 * MS, mark.x + mw + 0.3, mark.y + L - 0.55 * Z - 0.3];
    cases.push({ name: `${kind} ${where} mark, ${n} lines`, texts, host, r, ch: where === 'leading' ? '4' : '2' });
  }
  writeFileSync(file, await d.save());
  let t = await launch(file);
  for (const [p, c] of cases.entries()) {
    await t.eval((p) => { const a = window.__ls; a.features.scrollToPage(a.doc.pages[p], false); }, p);
    await t.idle(50);
    // (the model attaches the mark to its line)
    const model = await t.eval(async (p) => { const a = window.__ls, m = await import('./js/textmodel.js'); return (await m.textModelFor(a, a.doc.pages[p])).lines.map((l) => l.text); }, p);
    assert(model.some((s) => s.includes(c.ch) && s.includes(c.texts[c.host].slice(0, 8))), `${c.name}: the mark is part of its line: ` + JSON.stringify(model));
    await lasso(t, p, c.r);
    await snapPage(t, p, 'erased' + p);
    await t.tool('text');
    await clickAt(t, p, X + 25, B0 + c.host * L - 4);
    assert(lineRefused(await shown(t)), `${c.name}: the mark's own line does not open: ` + JSON.stringify((await shown(t))?.lines));
    await t.win.keyboard.type(' Z');
    await t.key('Escape');
    for (const [i, s] of c.texts.entries()) {
      if (i === c.host) continue;
      await clickAt(t, p, X + 25, B0 + i * L - 4);
      const e = await shown(t);
      assert(e && e.lines.some((l) => l.text.trim() === s) && !e.lines.some((l) => l.text.includes(c.ch)), `${c.name}: line ${i + 1} opens, without the mark: ` + JSON.stringify(e?.lines));
      await t.win.keyboard.type(' Q');
      await t.key('Escape');
    }
    const o = await objs(t, p);
    assert(o.includes(' Z') && !o.some((s) => s.includes(c.ch)), `${c.name}: the mark is in no object: ` + JSON.stringify(o));
    // (nothing erased came back, and the edits next to it took nothing else away)
    const boxes = await t.eval((p) => window.__ls.doc.pages[p].objects.map((o) => ({ x: o.x - 2, y: o.y - 2, w: o.w + 4, h: o.h + 4 })), p);
    const edits = await t.eval((p) => window.__ls.doc.pages[p].layers.filter((l) => l.srcLines).map((l) => ({ x: l.x - 1, y: l.y - 1, w: l.w + 2, h: l.h + 2 })), p);
    const back = await diffPage(t, p, 'erased' + p, [...boxes, ...edits]);
    assert(back.n === 0, `${c.name}: the page as it was outside the edits: ` + JSON.stringify(back));
  }
  await t.close();

  // --- Type3: a tall cap, and a blank space between two caps ---
  const S = 22, tx = 66, ty = 135;
  const tfile = TMP + 'p229_type3.pdf';
  const td = await PDFDocument.create(), hf = await td.embedFont(StandardFonts.Helvetica);
  const at = tx + hf.widthOfTextAtSize('Check draft ', S);
  const type3 = (procs, bbox, enc, first, widths) => td.context.register(td.context.obj({ Type: 'Font', Subtype: 'Type3', FontBBox: bbox, FontMatrix: [0.001, 0, 0, 0.001, 0, 0], CharProcs: procs, Encoding: { Type: 'Encoding', Differences: enc }, FirstChar: first, LastChar: 84, Widths: widths, Resources: {} }));
  const write = (pg, text, x, y) => pg.drawText(text, { font: hf, x, y: 310 - y, size: S });
  {
    const pg = td.addPage([420, 310]);
    const proc = td.context.register(td.context.flateStream('1000 0 0 0 1000 950 d1\n 440 0 120 840 re f 50 800 910 145 re f'));
    const key = pg.node.newFontDictionary('TallBar', type3({ T: proc }, [0, 0, 1000, 950], [84, 'T'], 84, [1000]));
    write(pg, 'Check draft ', tx, ty);
    pg.pushOperators(beginText(), setFontAndSize(key, S), moveText(at, 310 - ty), showText(PDFHexString.of('54')), endText());
    write(pg, ' proof for the team', at + S, ty);
    write(pg, 'Separate line above', tx, ty - 55);
    write(pg, 'Separate line below', tx, ty + 55);
  }
  {
    const pg = td.addPage([420, 310]);
    const proc = td.context.register(td.context.flateStream('1000 0 0 0 1000 720 d1\n 440 0 120 600 re f 50 570 910 145 re f'));
    const blank = td.context.register(td.context.flateStream('550 0 0 0 0 0 d1'));
    const key = pg.node.newFontDictionary('WideBar', type3({ T: proc, space: blank }, [0, 0, 1000, 720], [32, 'space', 84, 'T'], 32, Array.from({ length: 53 }, (_, i) => (i === 0 ? 550 : i === 52 ? 1000 : 0))));
    write(pg, 'Check draft ', tx, ty);
    pg.pushOperators(beginText(), setFontAndSize(key, S), moveText(at, 310 - ty), showText(PDFHexString.of('542054')), endText());
    write(pg, ' proof for the team', at + 2.55 * S, ty);
    write(pg, 'Separate line above', tx, ty - 55);
    write(pg, 'Separate line below', tx, ty + 55);
  }
  writeFileSync(tfile, await td.save());
  t = await launch(tfile);
  // the tall T's top right corner
  await t.eval(() => { const a = window.__ls; a.features.scrollToPage(a.doc.pages[0], false); });
  await t.idle(50);
  await lasso(t, 0, [at + S * 0.76, ty - S * 0.97, at + S * 0.97, ty - S * 0.84]);
  await snapPage(t, 0, 'tall');
  await t.tool('text');
  await clickAt(t, 0, 83, 130);
  assert(lineRefused(await shown(t)), 'Type3 tall cap: its line does not open: ' + JSON.stringify((await shown(t))?.lines));
  await t.win.keyboard.type(' Z');
  await t.key('Escape');
  let o = await objs(t, 0);
  assert(JSON.stringify(o) === '[" Z"]', 'Type3 tall cap: only the new box: ' + JSON.stringify(o));
  const box = await t.eval(() => { const o = window.__ls.doc.pages[0].objects[0]; return { x: o.x - 2, y: o.y - 2, w: o.w + 4, h: o.h + 4 }; });
  assert((await diffPage(t, 0, 'tall', [box])).n === 0, 'Type3 tall cap: nothing came back');
  // blank paper over the Type3 space, above the band
  await t.eval(() => { const a = window.__ls; a.features.scrollToPage(a.doc.pages[1], false); });
  await t.idle(50);
  await lasso(t, 1, [at + S * 1.13, ty - S * 0.74, at + S * 1.38, ty - S * 0.61]);
  await t.tool('text');
  await clickAt(t, 1, 83, 130);
  const e = await shown(t);
  assert(e && e.lines.some((l) => l.text.trim() === 'Check draft T T proof for the team'), 'Type3 blank space: the untouched line opens: ' + JSON.stringify(e?.lines));
  await t.key('Escape');
  console.log(t.errors().join('\n'));
  await t.close();
};
