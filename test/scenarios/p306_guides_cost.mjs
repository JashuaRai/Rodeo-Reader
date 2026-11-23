// W5-I Part 3: the guides stay cheap on a busy form page. A synthetic form with 416 separate
// fields (26 x 16 labels, the boxes Show Editable Boxes draws); one block is dragged across the
// page in many small moves with snapping on. Budgets: the candidates collected once at drag
// start under 15 ms; per move, mean under 0.3 ms and worst under 3 ms (the nearest search
// only: a binary search per feature, the guide lines redrawn only when they change).
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { assert, grabPoint } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';

export default async ({ launch }) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([612, 792]);
  for (let r = 0; r < 26; r++) for (let c = 0; c < 16; c++) {
    // (staggered a little so the lines are not all shared: more distinct candidates)
    p.drawText(`F${r}-${c}`, { x: 24 + c * 36 + (r % 3), y: 765 - r * 29 - (c % 4), size: 7, font: f });
  }
  const file = TMP + 'p306_form.pdf';
  writeFileSync(file, await d.save());
  const t = await launch(file);
  await t.eval(() => window.__lsGuides.set(true));
  await t.tool('text');
  const boxes = (await showPage(t, 0)).filter((b) => b.ids);
  console.log('boxes on the page:', boxes.length);
  assert(boxes.length >= 300, 'a busy page: several hundred boxes: ' + boxes.length);
  const b = boxes[Math.floor(boxes.length / 2)];
  const g = await grabPoint(t, 0, b);
  assert(g, 'a block to grab');
  await t.eval(() => window.__lsGuides.reset());
  const A = await t.pt(0, g[0], g[1]);
  await t.win.mouse.move(A.x, A.y);
  await t.win.mouse.down();
  for (let k = 1; k <= 150; k++) await t.win.mouse.move(A.x + k * 1.7, A.y + Math.sin(k / 9) * 40);
  const live = await t.eval(() => window.__lsGuides.live());
  await t.win.keyboard.press('Escape');
  await t.win.mouse.up();
  await t.idle();
  const s = await t.eval(() => window.__lsGuides.stats());
  const mean = s.total / Math.max(1, s.moves);
  console.log(`candidates: ${JSON.stringify(live)} (${s.lines} lines), collected in ${s.collect.toFixed(2)} ms; ${s.moves} moves: mean ${(mean * 1000).toFixed(1)} µs, worst ${s.max.toFixed(3)} ms`);
  assert(s.moves >= 100, 'the moves were snapped: ' + s.moves);
  assert(s.lines >= 300, 'the page’s boxes are candidates: ' + s.lines);
  assert(s.collect < 15, `collected at drag start under 15 ms: ${s.collect}`);
  assert(mean < 0.3 && s.max < 3, `per move: mean under 0.3 ms, worst under 3 ms: ${mean} / ${s.max}`);
  assert(await t.eval(() => document.querySelectorAll('.guides-layer').length) === 0, 'nothing left after the cancel');
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
