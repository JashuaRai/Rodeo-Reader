// Review round 4 of W4-H, one check per finding (each fails on 46fa5a2), on a paragraph
// with a small-type line inside its box (the reviewer's angles.pdf case):
// 2. a point inside the paragraph's box and just above the small line's painted box opens
//    the paragraph (a box that contains the point comes before another block's outside
//    margin), at 100%, 300% and 600%;
// 3. with part of the small line erased, a point over its remaining ink, inside the intact
//    paragraph's box, opens the paragraph (a line that won't open is passed over when a
//    box contains the point); the hover shows it too.
import { assert, boxesOf, showPage, clickOpens, makeNested } from './lib_editboxes.mjs';
import { TMP } from '../tmp.mjs';

const hoverAt = (t, x, y) => t.eval(([x, y]) => {
  const c = window.__ls.toClient(0, x, y);
  window.dispatchEvent(new PointerEvent('pointermove', { clientX: c.x, clientY: c.y, pointerId: 1, bubbles: true }));
  const h = document.querySelector('.text-hover');
  if (!h || h.hidden) return null;
  const v = window.__ls.views.get(window.__ls.doc.pages[0]), r = h.getBoundingClientRect(), p = v.toUnits(r.left, r.top), q = v.toUnits(r.right, r.bottom);
  return { h: q.y - p.y };
}, [x, y]);

export default async ({ launch }) => {
  const only = process.env.P299_ONLY, on = (k) => !only || only === String(k);
  const t = await launch(await makeNested(TMP + 'eb_nested.pdf'));
  await t.tool('text');
  const boxes = (await showPage(t, 0)).filter((b) => b.ids);
  const para = boxes.find((b) => b.ids.length === 2), small = boxes.find((b) => b.ids.length === 1);
  assert(para && small && small.x > para.x && small.y > para.y && small.y + small.h < para.y + para.h, 'setup: the small line is inside the paragraph’s box: ' + JSON.stringify(boxes));
  if (on(2)) for (const z of [1, 3, 6]) {
    await t.eval((z) => window.__ls.setZoom(z), z);
    await t.idle(200);
    await showPage(t, 0);
    const x = small.x + 20, y = small.y - 2 / z - 0.77 / z;
    const r = await clickOpens(t, 0, x, y);
    assert(r.kind === 'run' && r.ids.length === 2, `at ${z * 100}%: inside the paragraph's box, just above the small line's painted box, the click opens the paragraph: ${JSON.stringify(r).slice(0, 200)}`);
    const h = await t.eval(([x, y]) => window.__lsEditBoxes.clickBox(0, x, y), [x, y]);
    assert(h && Math.abs(h.h - para.h) < 0.5, `at ${z * 100}%: the hover's block there is the paragraph: ${JSON.stringify(h)}`);
  }
  if (on(3)) {
    await t.eval(() => window.__ls.setZoom(3));
    await t.idle(200);
    await t.tool('marquee');
    await t.drag(0, [[299, small.y - 1], [315, small.y + small.h + 1]]);
    await t.eval(() => window.__ls.run('delete'));
    await t.idle(300);
    await t.tool('text');
    const after = await boxesOf(t, 0);
    assert(after.some((b) => b.ids?.length === 2) && !after.some((b) => b.ids?.length === 1), 'setup: the paragraph keeps its box, the partly erased small line has none');
    const [x, y] = [283, small.y + small.h / 2];
    const hv = await hoverAt(t, x, y);
    assert(hv && Math.abs(hv.h - para.h - 4 / 3) < 1.5, 'over the erased line’s remaining ink, inside the paragraph’s box: the hover shows the paragraph: ' + JSON.stringify(hv));
    const r = await clickOpens(t, 0, x, y);
    assert(r.kind === 'run' && r.ids.length === 2, 'and the click opens the paragraph: ' + JSON.stringify(r).slice(0, 200));
  }
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
