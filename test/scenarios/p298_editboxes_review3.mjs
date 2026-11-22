// Review round 3 of W4-H, one check per finding (each fails on a93407c):
// 1. a click just inside a box's painted border opens that block, at 50%, 100% and 300%;
// 2. blank space shared by two upright boxes (no line under it) shows a hover and opens
//    the nearest line's block, never a new text box;
// 3. a Text click's recognition stands only while the page keeps the layers it read: a
//    heading moved away, recognized, then brought back by Undo opens again; recognize,
//    move, Undo; recognize, erase, Undo, Redo.
import { assert, boxesOf, showPage, clickOpens, makeOverlap } from './lib_editboxes.mjs';
import { makeBig } from '../gen/make_big.mjs';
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
      assert(r.kind === 'run' && String(r.ids) === String(b.ids), `at ${z * 100}%: 1 px inside the painted right border opens the paragraph: ${JSON.stringify(r).slice(0, 160)}`);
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
  if (on(3)) {
    const file = await makeBig(TMP + 'big40.pdf', 40); // (page 3 is a scan; its heading is at (171, 79))
    const P = 2, head = [171, 83];
    const fresh = async () => {
      t = await launch(file);
      await t.eval((i) => window.__ls.scrollToPage(window.__ls.doc.pages[i], false), P);
      await t.idle(400);
    };
    const opensHeading = async (what) => {
      await t.tool('text');
      const r = await clickOpens(t, P, ...head);
      assert(r.kind === 'run', `${what}: a click on the heading opens it: ${JSON.stringify(r).slice(0, 160)}`);
    };
    const moveHeading = async () => {
      await t.tool('lasso');
      await t.lassoRect(P, 63, 69, 275, 32);
      await t.drag(P, [[171, 83], [171, 400], [171, 745]]);
      await t.idle(300);
    };
    // a. moved away, recognized, Undo: the heading opens
    await fresh();
    await moveHeading();
    await t.tool('text');
    await t.click(P, 120, 180);
    await t.key('Escape');
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(400);
    await opensHeading('moved away, recognized, Undo');
    await t.close();
    // b. recognized, moved away, Undo
    await fresh();
    await t.tool('text');
    await t.click(P, 120, 180);
    await t.key('Escape');
    await moveHeading();
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(400);
    await opensHeading('recognized, moved, Undo');
    await t.close();
    // c. recognized, erased, Undo, Redo
    await fresh();
    await t.tool('text');
    await t.click(P, 120, 180);
    await t.key('Escape');
    await t.tool('heal');
    await t.drag(P, [[110, 83], [130, 83]]);
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(400);
    await opensHeading('recognized, erased, Undo');
    await t.eval(() => window.__ls.run('redo'));
    await t.idle(400);
    await t.tool('text');
    const r = await clickOpens(t, P, 115, 83);
    assert(r.kind !== 'run', 'recognized, erased, Undo, Redo: the erased heading does not open: ' + JSON.stringify(r).slice(0, 160));
    errs = t.errors();
    await t.close();
    assert(!errs.length, 'console errors: ' + errs.join('\n'));
  }
};
