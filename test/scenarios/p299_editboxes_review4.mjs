// Review round 4 of W4-H, one check per finding (each fails on 46fa5a2), on a paragraph
// with a small-type line inside its box (the reviewer's angles.pdf case):
// 2. a point inside the paragraph's box and just above the small line's painted box opens
//    the paragraph (a box that contains the point comes before another block's outside
//    margin), at 100%, 300% and 600%;
// 3. with part of the small line erased, a point over its remaining ink, inside the intact
//    paragraph's box, opens the paragraph (a line that won't open is passed over when a
//    box contains the point); the hover shows it too.
// Review round 5 (each fails on a708530):
// 4. after Undo on a page with Recognize Text results, the hover under a resting pointer
//    is what a click there opens (boxes and hover follow every model install);
// 5. a typed box's outside margin doesn't take a point inside a paragraph's box (objects
//    follow the same order: under the point, then the boxes, then margins);
// 6. on a scan only a single click recognized (no boxes), every point opens what the
//    release's hit test opens, at 50%, 100%, 300% and 600%.
import { assert, near, boxesOf, showPage, clickOpens, makeNested } from './lib_editboxes.mjs';
import { makeBig } from '../gen/make_big.mjs';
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
  if (on(5)) {
    // a typed box moved up into the paragraph's box (left of the small line), at 300%
    await t.eval(() => window.__ls.setZoom(3));
    await t.idle(200);
    await showPage(t, 0);
    await t.click(0, 100, 130);
    await t.type('TYPED BOX');
    await t.key('Escape');
    let o = await t.eval(() => { const o = window.__ls.doc.pages[0].objects.at(-1); return { id: o.id, x: o.x, y: o.y, w: o.w, h: o.h }; });
    await t.tool('move');
    const dy = 75 - o.y;
    await t.drag(0, [[o.x + o.w / 2, o.y + o.h / 2], [o.x + o.w / 2, o.y + o.h / 2 + dy / 2], [o.x + o.w / 2, o.y + o.h / 2 + dy]]);
    await t.tool('text');
    o = await t.eval((id) => { const o = window.__ls.doc.pages[0].objects.find((x) => x.id === id); return { id: o.id, x: o.x, y: o.y, w: o.w, h: o.h }; }, o.id);
    const z = 3, x = o.x + 10, y = o.y - 2 / z - 0.8 / z; // (outside its painted box, inside its 3 px margin)
    assert(y > para.y && y < para.y + para.h, 'setup: the point is inside the paragraph’s box: ' + JSON.stringify({ o, y, para }));
    const want = await t.eval(([x, y]) => window.__lsEditBoxes.clickBox(0, x, y), [x, y]);
    assert(want && Math.abs(want.h - para.h) < 0.5, 'the hover’s block there is the paragraph, not the typed box: ' + JSON.stringify(want));
    const r = await clickOpens(t, 0, x, y);
    assert(r.kind === 'run' && r.ids.length === 2, 'and the click opens the paragraph: ' + JSON.stringify(r).slice(0, 200));
  }
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));

  if (on(4)) {
    // Recognize Text, heal part of the heading, Recognize Text again, rest the pointer on the
    // heading's right part, Undo: the hover is the block a click there opens
    const file = await makeBig(TMP + 'big40.pdf', 40), P = 2;
    const s = await launch(file);
    await s.eval((p) => window.__ls.scrollToPage(window.__ls.doc.pages[p], false), P);
    await s.idle(400);
    await s.eval(async (p) => (await window.__lsOcr.start([window.__ls.doc.pages[p]])).promise, P);
    await s.tool('heal');
    // (the heading's first word wiped, so the second recognition reads a shorter line)
    await s.drag(P, [[70, 80], [150, 80], [150, 86], [70, 86], [70, 92], [150, 92]]);
    await s.eval(async (p) => (await window.__lsOcr.start([window.__ls.doc.pages[p]], { redo: true })).promise, P);
    const reread = await s.eval((p) => window.__ls.doc.pages[p].ocr.lines.map((l) => [Math.round(l.x), Math.round(l.y), l.text.slice(0, 30)]).slice(0, 2), P);
    console.log('re-read after the heal:', JSON.stringify(reread));
    await s.tool('text');
    await showPage(s, P);
    await s.move(P, 230, 83);
    await s.win.waitForTimeout(400);
    await s.win.keyboard.press('Meta+z');
    await s.idle(800);
    await s.win.waitForFunction(() => !window.__lsEditBoxes.busy(), null, { timeout: 15000 });
    const hv = await s.eval((p) => { const h = document.querySelector('.text-hover'); if (!h || h.hidden) return null; const v = window.__ls.views.get(window.__ls.doc.pages[p]), r = h.getBoundingClientRect(), a = v.toUnits(r.left, r.top), b = v.toUnits(r.right, r.bottom), pad = 2 / window.__ls.zoom; return { x: a.x + pad, y: a.y + pad, w: b.x - a.x - 2 * pad, h: b.y - a.y - 2 * pad }; }, P);
    const cur = await s.eval(() => { const c = window.__ls.pointerClient; return c; });
    const lines = (await s.eval((p) => window.__lsEditBoxes.lines(p), P)).filter((l) => !l.consumed);
    await s.win.mouse.down();
    await s.win.mouse.up();
    await s.idle(500);
    const opened = await s.eval((p) => { const a = window.__ls, page = a.doc.pages[p], ed = a.editor.active; if (!ed) return null; const ids = page.layers.flatMap((l) => l.srcLines || []); return ids; }, P);
    await s.key('Escape');
    const L = lines.filter((l) => opened?.includes(l.id));
    const got = L.length ? (() => { const x0 = Math.min(...L.map((b) => b.x)), y0 = Math.min(...L.map((b) => b.y)); return { x: x0, y: y0, w: Math.max(...L.map((b) => b.x + b.w)) - x0, h: Math.max(...L.map((b) => b.y + b.h)) - y0 }; })() : null;
    console.log('after Undo, pointer at rest:', JSON.stringify({ hover: hv, opened: got, pointer: cur }));
    assert(got && hv && near(hv, got, 1), 'after Undo: the hover under the resting pointer is what the click opens: ' + JSON.stringify({ hv, got }));
    const e2 = s.errors();
    await s.close();
    assert(!e2.length, 'console errors: ' + e2.join('\n'));
  }
  if (on(6)) {
    // a scan a single click recognized: the release's hit test at every point, any zoom
    const file = await makeBig(TMP + 'big40.pdf', 40), P = 2;
    const s = await launch(file);
    await s.tool('text');
    await s.eval((p) => window.__ls.scrollToPage(window.__ls.doc.pages[p], false), P);
    await s.idle(400);
    await s.click(P, 171.36, 79.2);
    await s.key('Escape');
    for (const z of [0.5, 1, 3, 6]) {
      await s.eval((z) => window.__ls.setZoom(z), z);
      await s.idle(200);
      const bad = await s.eval((p) => {
        const page = window.__ls.doc.pages[p], out = [];
        for (let y = 2; y < page.height; y += 3) for (let x = 2; x < page.width; x += 6) {
          const a = window.__lsEditBoxes.clickBox(p, x, y), b = window.__lsEditBoxes.releaseBox(p, x, y);
          const same = (!a && !b) || (a && b && ['x', 'y', 'w', 'h'].every((k) => Math.abs(a[k] - b[k]) < 0.01));
          if (!same && out.length < 4) out.push({ x, y, now: a, release: b });
        }
        return out;
      }, P);
      assert(!bad.length, `unrecognized scan at ${z * 100}%: a point opens something other than the release's hit test: ${JSON.stringify(bad)}`);
    }
    // and a real click 1 unit left of the heading's first glyph at 600% (inside the release's margin)
    await s.eval(() => window.__ls.setZoom(6));
    const h = (await s.eval((p) => window.__lsEditBoxes.lines(p), P)).sort((a, b) => a.y - b.y)[0];
    const r = await clickOpens(s, P, h.x - 1, h.y + h.h / 2);
    assert(r.kind === 'run', 'at 600%, 1 unit left of the heading (the release opens it): ' + JSON.stringify(r).slice(0, 160));
    const e3 = s.errors();
    await s.close();
    assert(!e3.length, 'console errors: ' + e3.join('\n'));
  }
};
