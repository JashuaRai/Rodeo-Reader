// Cells: ruled lines, solid, dashed or dotted, across or down, and fills that change bound a box
// and a line (textmodel.js textFree / walls, markBarriers). A flow-sheet grid with one- and
// two-line cells, numbers, check marks from a symbol font, large X's: one box per cell with text,
// at 100% and 700%; every line has its box, drawn; a click on each text, at 100, 300 and 700%,
// opens its own cell's text with the caret where clicked and nothing else, opened as printed.
// And what is no cell wall: a drawn check box in a line, a highlighted word and line, a bar beside a paragraph,
// an underline; and cells pdf.js reads as one item ("jab NAMI" closer than 0.6 em).
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { assert } from './lib_blocks.mjs';
import { showPage, partition } from './lib_editboxes.mjs';
import { modelOf, compareOpen } from './lib_printed.mjs';
import { makeBigBox } from '../gen/make_bigbox_fixtures.mjs';
import { TMP } from '../tmp.mjs';

async function makeNoWalls(path) {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([612, 792]), y = (b) => 792 - b;
  const put = (s, x, b, size = 11) => p.drawText(s, { x, y: y(b), size, font: f });
  // 1 a line with drawn check boxes between its words
  put('Seen:', 72, 100);
  p.drawRectangle({ x: 104, y: y(101), width: 9, height: 9, borderWidth: 0.7, borderColor: rgb(0, 0, 0) });
  put('yes', 116, 100);
  p.drawRectangle({ x: 137, y: y(101), width: 9, height: 9, borderWidth: 0.7, borderColor: rgb(0, 0, 0) });
  put('no', 149, 100);
  // 2 a paragraph with a highlighted word, a highlighted line and a bar at its side
  p.drawRectangle({ x: 72 + f.widthOfTextAtSize('The first line has ', 11), y: y(163), width: f.widthOfTextAtSize('one word', 11), height: 13, color: rgb(1, 0.95, 0.4) });
  p.drawRectangle({ x: 72, y: y(176), width: f.widthOfTextAtSize('and the second is marked as a whole,', 11), height: 13, color: rgb(1, 0.95, 0.4) });
  p.drawLine({ start: { x: 66, y: y(150) }, end: { x: 66, y: y(205) }, thickness: 1 });
  ['The first line has one word marked in it', 'and the second is marked as a whole,', 'the third has nothing at all.'].forEach((s, i) => put(s, 72, 160 + 13 * i));
  // 3 cells closer than pdf.js tells apart, and one text show across a wall
  for (const x of [72, 100, 128, 156]) p.drawLine({ start: { x, y: y(240) }, end: { x, y: y(300) }, thickness: 1 });
  for (const b of [240, 270, 300]) p.drawLine({ start: { x: 72, y: y(b) }, end: { x: 156, y: y(b) }, thickness: 1 });
  ['lamps', 'doors', 'gates'].forEach((s, i) => put(s, 74 + 28 * i, 258, 10)); // (a gap of a few points)
  put('lamp door', 79, 288, 9.5);
  writeFileSync(path, await d.save());
  return path;
}

export default async ({ launch }) => {
  const file = TMP + 'bigbox96.pdf', pages = await makeBigBox(file);
  let t = await launch(file);
  await t.tool('text');
  for (const [i, pg] of pages.entries()) {
    if (!/^grid/.test(pg.name)) continue;
    for (const z of [1, 7]) {
      await t.eval((z) => window.__ls.setZoom(z), z);
      const boxes = (await showPage(t, i)).filter((b) => b.ids);
      await partition(t, i, pg.name);
      const L = await t.eval((i) => window.__ls.doc.pages[i]._textModel.lines.map((l) => ({ id: l.id, text: l.text, x: l.x, base: l.baseline, w: l.w })), i);
      const want = new Map();
      for (const l of pg.lines) {
        const m = L.find((m) => Math.abs(m.x - l.x) < 1 && Math.abs(m.base - l.base) < 0.5);
        assert(m, `${pg.name}: "${l.text}" of ${l.box} isn't a line of its own: ${JSON.stringify(L.map((x) => x.text))}`);
        want.set(l.box, [...(want.get(l.box) || []), m.id]);
      }
      assert(L.length === pg.lines.length && boxes.length === want.size, `${pg.name} at ${z * 100}%: ${boxes.length} boxes for ${want.size} cells, ${L.length} lines of ${pg.lines.length}`);
      for (const [c, ids] of want) assert(boxes.some((b) => b.ids.length === ids.length && ids.every((x) => b.ids.includes(x))), `${pg.name} at ${z * 100}%: cell ${c} is one box`);
      const drawn = await t.eval((i) => [...window.__ls.views.get(window.__ls.doc.pages[i]).inner.querySelectorAll('.eb-text')].filter((e) => e.getBoundingClientRect().width > 4).length, i);
      assert(drawn === boxes.length, `${pg.name} at ${z * 100}%: ${drawn} boxes drawn of ${boxes.length}`);
    }
    let n = 0;
    for (const z of [1, 3, 7]) {
      await t.eval((z) => window.__ls.setZoom(z), z);
      const boxes = (await showPage(t, i)).filter((b) => b.ids);
      for (const [k, b] of boxes.entries()) {
        if (pg.name !== 'grid' && k % 5) continue;
        const lines = await modelOf(t, i, b.ids);
        for (const l of lines) {
          const x = (l.x + l.r) / 2;
          await t.click(i, x, l.base - 0.3 * l.size);
          const got = await t.eval((i) => {
            const a = window.__ls, p = a.doc.pages[i], s = getSelection();
            return a.editor.isOpen && { ids: p.layers.flatMap((y) => y.srcLines || []), text: s.anchorNode?.textContent, off: s.anchorOffset };
          }, i);
          assert(got && String([...got.ids].sort()) === String([...b.ids].sort()), `${pg.name} at ${z * 100}%: a click on "${l.text}" opens its cell: ${JSON.stringify(got)}`);
          assert(l.text.startsWith(got.text?.trim() || '-') && got.off > 0 - (l.text.length < 2), `${pg.name} at ${z * 100}%: the caret is in "${l.text}": ${JSON.stringify(got)}`);
          const c = await compareOpen(t, i, lines);
          assert(!c.bad.length, `${pg.name} at ${z * 100}%: "${l.text}" opened as printed: ${JSON.stringify(c.bad)}`);
          await t.key('Escape');
          const left = await t.eval((i) => window.__ls.doc.pages[i].objects.length + window.__ls.doc.pages[i].layers.length, i);
          assert(left === 0, `${pg.name} at ${z * 100}%: "${l.text}": nothing left`);
          n++;
        }
      }
    }
    console.log(`${pg.name}: ${n} clicks`);
  }
  await t.eval(() => window.__ls.setZoom(1));
  let errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  t = await launch(await makeNoWalls(TMP + 'nowalls96.pdf'));
  await t.tool('text');
  const boxes = (await showPage(t, 0)).filter((b) => b.ids);
  const T = await t.eval((B) => B.map((b) => b.ids.map((id) => window.__ls.doc.pages[0]._textModel.lines.find((l) => l.id === id).text)), boxes);
  console.log('not walls:', JSON.stringify(T));
  assert(JSON.stringify(T) === JSON.stringify([['Seen: yes no'], ['The first line has one word marked in it', 'and the second is marked as a whole,', 'the third has nothing at all.'], ['lamps'], ['doors'], ['gates'], ['lamp'], ['door']]), 'not walls, and cells read as one item: ' + JSON.stringify(T));
  errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
