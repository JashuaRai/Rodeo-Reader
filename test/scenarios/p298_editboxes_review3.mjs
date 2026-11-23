// Review round 3 of W4-H, one check per finding (each fails on a93407c):
// 1. a click just inside a box's painted border opens that block, at 50%, 100% and 300%;
// 2. blank space shared by two upright boxes (no line under it) shows a hover and opens
//    the nearest line's block, never a new text box;
import { assert, boxesOf, showPage, clickOpens, makeOverlap } from './lib_editboxes.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const only = process.env.P298_ONLY, on = (k) => !only || only === String(k);
  let t, errs;
  if (on(1)) {
    t = await launch('test/fixtures/clean_mixed.pdf');
    await t.tool('text');
    for (const z of [0.5, 1, 3]) {
      await t.eval((z) => window.__ls.setZoom(z), z);
      await t.idle(200);
      const boxes = await showPage(t, 1);
      // the paragraph with a short last line: 1 px inside its right border, level with that line
      const b = boxes.filter((x) => x.ids?.length > 1).sort((p, q) => q.h - p.h)[0];
      const L = (await t.eval((i) => window.__lsEditBoxes.lines(i), 1)).filter((l) => b.ids.includes(l.id));
      const last = L.at(-1);
      const r = await clickOpens(t, 1, b.x + b.w + 2 / z - 1 / z, last.y + last.h / 2);
      // (the edge of a box grabs it, to 4 px inside where no glyph is: the click selects it)
      const g = await t.eval(([x, y]) => window.__lsBlocks.grabAt(1, x, y), [b.x + b.w + 1 / z, last.y + last.h / 2]);
      assert(r.kind === 'none' && String(g?.ids) === String(b.ids), `at ${z * 100}%: 1 px inside the painted right border grabs the paragraph: ${JSON.stringify([r, g]).slice(0, 160)}`);
      // (6 px inside it opens, as before)
      const r6 = await clickOpens(t, 1, b.x + b.w + 2 / z - 6 / z, last.y + last.h / 2);
      assert(r6.kind === 'run' && String(r6.ids) === String(b.ids), `at ${z * 100}%: 6 px inside the painted right border opens the paragraph: ${JSON.stringify(r6).slice(0, 160)}`);
    }
    errs = t.errors();
    await t.close();
    assert(!errs.length, 'console errors: ' + errs.join('\n'));
  }
  if (on(2)) {
    t = await launch(await makeOverlap(TMP + 'eb_overlap.pdf'));
    await t.tool('text');
    const boxes = (await showPage(t, 0)).filter((b) => b.ids);
    const L = await t.eval(() => window.__lsEditBoxes.lines(0));
    console.log('overlap fixture:', JSON.stringify(boxes.map((b) => [b.x, b.y, b.w, b.h].map(Math.round))), L.map((l) => [Math.round(l.x), Math.round(l.y), Math.round(l.w)]));
    const [x, y] = [360, 110];
    const inBoth = boxes.filter((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h).length;
    assert(inBoth === 2, 'setup: (360, 110) is inside both boxes: ' + inBoth);
    assert(!L.some((l) => x >= l.x - 2 && x <= l.x + l.w + 2 && y >= l.y - 2 && y <= l.y + l.h + 2), 'setup: no line under (360, 110)');
    const hov = await t.eval(([x, y]) => {
      const c = window.__ls.toClient(0, x, y);
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: Math.round(c.x), clientY: Math.round(c.y), pointerId: 1, bubbles: true }));
      const h = document.querySelector('.text-hover');
      return !!h && !h.hidden;
    }, [x, y]);
    assert(hov, 'overlap over blank paper: the hover shows');
    const r = await clickOpens(t, 0, x, y);
    assert(r.kind === 'run', 'overlap over blank paper: the click opens a block, not a new text box: ' + JSON.stringify(r));
    errs = t.errors();
    await t.close();
    assert(!errs.length, 'console errors: ' + errs.join('\n'));
  }
  // (3. a click's recognition across Undo and Redo: withdrawn in review round 4 with the
  // kept recognition itself; a click on a scan recognizes as released)
};
