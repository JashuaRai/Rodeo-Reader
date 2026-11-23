// W5-I Part 1: Edit Text never creates anything on a click outside the boxes. A grid of
// points on several fixtures, before and after edits: a click either opens exactly what a
// box there says (closed again with Escape, nothing left), or does nothing at all (no
// object, no layer, no editor, no type-ahead field).
import { assert, showPage, boxesOf } from './lib_editboxes.mjs';

const state = (t, i) => t.eval((i) => {
  const p = window.__ls.doc.pages[i];
  return { layers: p.layers.length, objs: JSON.stringify(p.objects.map((o) => [o.id, o.kind, Math.round(o.x * 100), Math.round(o.y * 100)])), top: window.__ls.history.stateId };
}, i);

async function grid(t, i, what, { boxed = true, nx = 7, ny = 9 } = {}) {
  await showPage(t, i).catch(() => null);
  const { W, H } = await t.eval((i) => ({ W: window.__ls.doc.pages[i].width, H: window.__ls.doc.pages[i].height }), i);
  let opened = 0, nothing = 0;
  for (let gy = 0; gy < ny; gy++) for (let gx = 0; gx < nx; gx++) {
    const x = (W * (gx + 0.5)) / nx, y = (H * (gy + 0.5)) / ny;
    const before = await state(t, i);
    const box = boxed ? await t.eval(([i, x, y]) => window.__lsEditBoxes.clickBox(i, x, y), [i, x, y]) : null;
    const grab = await t.eval(([i, x, y]) => window.__lsBlocks.grabAt(i, x, y), [i, x, y]);
    await t.click(i, x, y);
    const r = await t.eval(() => ({ open: !!window.__ls.editor.active, ta: !!document.querySelector('.type-ahead'), tool: window.__ls.tool }));
    assert(r.tool === 'text', `${what} ${x | 0},${y | 0}: the tool stays Edit Text`);
    if (r.open) {
      opened++;
      if (boxed) assert(box, `${what} ${x | 0},${y | 0}: an editor opened where no box is`);
      await t.key('Escape');
    } else {
      nothing++;
      assert(!r.ta, `${what} ${x | 0},${y | 0}: a type-ahead field was left`);
      // (on a box's edge a press grabs it: the click selects the block, p319)
      if (boxed) assert(!box || grab, `${what} ${x | 0},${y | 0}: a box is here but nothing opened`);
      if (grab) await t.key('Escape');
    }
    const after = await state(t, i);
    assert(after.objs === before.objs && after.layers === before.layers, `${what} ${x | 0},${y | 0}: the page changed: ${JSON.stringify([before, after])}`);
    assert(after.top === before.top || r.open, `${what} ${x | 0},${y | 0}: a checkpoint for a click that opened nothing`);
  }
  console.log(`${what}: ${opened} opened, ${nothing} did nothing`);
  assert(nothing > 0, `${what}: some points are outside the boxes`);
  return { opened, nothing };
}

export default async ({ launch }) => {
  for (const [f, i, what] of [
    ['test/fixtures/invoice.pdf', 0, 'invoice'],
    ['test/fixtures/clean_mixed.pdf', 1, 'justified report'],
    ['test/fixtures/word_letter.pdf', 0, 'letter'],
  ]) {
    const t = await launch(f);
    await t.tool('text');
    await grid(t, i, what);
    if (what === 'invoice') {
      // after edits: retype a block, then the grid again (and after Undo)
      const L = await t.eval(() => window.__lsEditBoxes.lines(0).filter((l) => !l.consumed));
      const l = L[Math.floor(L.length / 2)];
      await t.click(0, l.x + l.w / 2, l.y + l.h / 2);
      await t.key('End');
      await t.type(' edited');
      await t.key('Escape');
      await t.idle();
      assert(await t.eval(() => window.__ls.doc.pages[0].objects.length === 1), 'invoice: the edit made its text object');
      await boxesOf(t, 0);
      await grid(t, 0, 'invoice after an edit');
      await t.eval(() => window.__ls.run('undo'));
      await t.idle();
      await grid(t, 0, 'invoice after Undo', { nx: 5, ny: 6 });
    }
    // a click on blank paper while an editor is open commits it and makes nothing
    const L = await t.eval((i) => window.__lsEditBoxes.lines(i).filter((l) => !l.consumed), i);
    await t.click(i, L[0].x + 2, L[0].y + L[0].h / 2);
    assert(await t.eval(() => !!window.__ls.editor.active), `${what}: the first line opens`);
    await t.type('Z');
    const objs = await t.eval((i) => window.__ls.doc.pages[i].objects.length, i);
    const blank = await t.eval((i) => {
      const p = window.__ls.doc.pages[i];
      for (let y = p.height - 4; y > 4; y -= 6) for (let x = 6; x < p.width; x += 12) if (!window.__lsEditBoxes.clickBox(i, x, y) && !window.__ls.textHitAt(p, { x, y })) {
        // (no ink nearby either: blank paper)
        return { x, y };
      }
      return null;
    }, i);
    await t.click(i, blank.x, blank.y);
    const after = await t.eval((i) => ({ open: !!window.__ls.editor.active, n: window.__ls.doc.pages[i].objects.length }), i);
    assert(!after.open && after.n === objs, `${what}: a blank click while editing commits and makes nothing: ${JSON.stringify(after)}`);
    // typing after a blank click goes nowhere (no editor, no new box)
    await t.type('abc');
    await t.idle();
    assert(await t.eval((i) => !window.__ls.editor.active && window.__ls.doc.pages[i].objects.length, i) === objs, `${what}: keys after a blank click make nothing`);
    const errs = t.errors();
    await t.close();
    assert(!errs.length, 'console errors: ' + errs.join('\n'));
  }
  // a scan without Recognize Text: empty paper does nothing; with results, the boxes decide
  let t = await launch('test/fixtures/scanned.pdf');
  await t.tool('text');
  await grid(t, 0, 'scan, not recognized', { boxed: false, nx: 4, ny: 5 });
  await t.close();
  t = await launch('test/fixtures/scanned.pdf');
  await t.eval(async () => (await window.__lsOcr.start(window.__ls.doc.pages)).promise);
  await t.tool('text');
  await grid(t, 0, 'scan, recognized', { nx: 5, ny: 7 });
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
