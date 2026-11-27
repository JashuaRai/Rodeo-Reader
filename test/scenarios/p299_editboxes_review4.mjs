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
// Review round 6 (7 and 8 fail on 259fa33):
// 7. with the pointer at rest, the hover is what a click there opens after a jump away and
//    back, and after the page is rotated;
// 8. on a scan a single click recognized, a typed box's margin comes before a scan line,
//    as released (lines without a box never win the first step);
// 9. a typed box left selected: choosing Text drops the selection, so its handle doesn't
//    take the Text tool's click.
// Review round 7 (10 fails on 2d2a48f):
// 10. with the pointer at rest on text, on blank paper and in the gutter, after each of a
//     list of actions (wheel, keys, Page Down, page field, Find, zoom, rotate, reorder,
//     window resize, tab switch, Organize grid, Undo, Redo, erase, Recognize Text, the
//     editor opened and closed), the hover is what textHitAt gives at that point;
// 11. Option released after a scroll: the hover follows the key's state;
// 12. with boxes off, a resting pointer never reads a page's text model.
// Review round 9 took the refresh at rest out: after any action the resting pointer shows
// no hover; the next pointer move brings it (10, 4, 7, 11, 13 assert both).
// Review round 8 (13 fails on 3a6298e):
// 13. resting on an open editor's body and on each of its handles (page text under them),
//     on a selected box's handle when Text is chosen, and under an open dialog and menu:
//     no hover where a press doesn't hand the point to the Text tool, else the click's block.
// Review round 9 (15 fails on caec304):
// 14. Space held (a press pans): no hover, at rest or moving;
// 15. an image placed over a heading: the page's boxes and hover are dropped at once, and
//     the heading's box doesn't come back (the image covers it).
// Review round 10 (16 fails on 93e8673):
// 16. while a drag is held (an image resized by its handle, a pasted text box resized, a
//     turn handle), no box of the page and no hover; after release the boxes are those a
//     fresh paint gives; after Escape mid-drag, the boxes from before;
// 17. no hover while panning with the middle button, nor while a new text box is drawn out
//     over a line.
// Review round 11 (18 fails on df45b66: the draw-out of a new text box ignores Escape and a
// move with no button down):
// 18. every kind of drag (an image moved, resized, turned; a text box's side handle; lasso;
//     marquee; the remove brush; a new text box drawn out; Space-pan; middle-button pan),
//     cancelled mid-drag by Escape, by a pointer cancel and by a move with no button down:
//     the drag is over, the release that follows changes nothing, the page is as before,
//     the boxes are those a fresh paint gives, the next move makes a hover and the next
//     press works.
// 19. a press in the gutter dragged onto text, held: no hover while a button is down.
// Review round 12 (20 fails on 88c5159):
// 20. a Text click still loading, then the focus moves to a control outside the page (the
//     toolbar page field by Option+Cmd+G and by a click, the status page field, Find): what
//     is typed goes to that control, nothing into the document, the control acts (the jump,
//     the search); a click that had keys commits them without taking the focus.
// 21. a lost pointer capture cancels a text box being drawn out, and an image resize.
// Review round 13 (22 fails on 0e86cd3: the field's draft lost, keys after a button press
// going into the edit, the caret at the end when the page scrolled away):
// 22. a Text click still loading, with keys or without, then a control outside the page
//     (toolbar and status page fields, the Next page, Zoom In, Undo and tool buttons, Find,
//     a menu-bar command), the page in view, scrolled away, or the tab switched: the keys
//     typed for the document are in it once, at the click; nothing typed afterwards is; the
//     control does its job; the focus stays where the user put it. And the click's keys,
//     the page scrolled away, then Escape: at the click.
// Review round 14 (22's font-matching stage and gutter press fail on 2868a63): the same
//     while the click's font is being matched, and a press in the gutter seals too.
// 23. Space on a toolbar button that has the focus (Tab) presses it; nothing pans.
// Review round 15 (24 fails on a9c27eb), a Text click waiting on its font match:
// 24. a page field draft equal to the current page survives the click's commit and a scroll
//     (1, commit, scroll, 2, Enter: page 12); an arrow step pressed then typing (ArrowDown,
//     3, the step lands, 2, Enter: page 32); Next pressed twice: two pages.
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
  // (the long sections run from their own files, p299_editboxes_*.mjs, each under the
  // runner's 10-minute limit; P299_ONLY names sections to run, comma-separated)
  const only = process.env.P299_ONLY, LONG = ['10', '18', '22'];
  const on = (k) => (only ? only.split(',').includes(String(k)) : !LONG.includes(String(k)));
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
    // (the small line's own edge grabs it, 8 px around: the click selects it and opens nothing; what
    // a click beyond the band opens there is still the paragraph)
    const r = await clickOpens(t, 0, x, y), g = await t.eval(([x, y]) => window.__lsBlocks.grabAt(0, x, y), [x, y]);
    assert(r.kind === 'none' && String(g?.ids) === String(small.ids), `at ${z * 100}%: inside the paragraph's box, just above the small line's painted box, a press grabs the small line: ${JSON.stringify([r, g]).slice(0, 200)}`);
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
    await t.tool('addtext'); // (w5-i: new boxes come from Add Text)
    await t.tool('addtext'); // (w5-i: new boxes come from Add Text)
    await t.click(0, 100, 130);
    await t.type('TYPED BOX');
    await t.key('Escape');
    await t.tool('text');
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
    // (the typed box's own edge grabs it there, 8 px around, p319: the click selects it, opens nothing)
    const r = await clickOpens(t, 0, x, y), g = await t.eval(([x, y]) => window.__lsBlocks.grabAt(0, x, y), [x, y]);
    assert(r.kind === 'none' && g?.id === o.id, 'and a press there grabs the typed box: ' + JSON.stringify([r, g]).slice(0, 200));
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
    // (review round 9: a resting pointer shows no hover after the Undo; the next move brings it)
    const none = await s.eval(() => !document.querySelector('.text-hover:not([hidden])'));
    assert(none, 'after Undo, pointer at rest: no hover until the pointer moves');
    await s.move(P, 230.5, 83);
    await s.win.waitForTimeout(400);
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
  // the hover at rest (its box, page units) and what a click at the resting point opens
  const restHover = (t, p) => t.eval((p) => {
    const a = window.__ls, v = a.views.get(a.doc.pages[p]), h = document.querySelector('.text-hover'), c = a.pointerClient;
    const u = v.toUnits(c.x, c.y), want = window.__lsEditBoxes.clickBox(p, u.x, u.y);
    if (!h || h.hidden || !h.isConnected) return { hover: null, want };
    const r = h.getBoundingClientRect(), q1 = v.toUnits(r.left, r.top), q2 = v.toUnits(r.right, r.bottom), pad = 2 / a.zoom;
    const x = Math.min(q1.x, q2.x), y = Math.min(q1.y, q2.y);
    return { hover: { x: x + pad, y: y + pad, w: Math.abs(q2.x - q1.x) - 2 * pad, h: Math.abs(q2.y - q1.y) - 2 * pad }, want };
  }, p);
  const agree = (r) => (!r.hover && !r.want) || (r.hover && r.want && ['x', 'y', 'w', 'h'].every((k) => Math.abs(r.hover[k] - r.want[k]) < 1));
  if (on(7)) {
    const file = await makeBig(TMP + 'big40v.pdf', 40, { scanEvery: 0 });
    const s7 = await launch(file);
    await s7.tool('text');
    const b = (await showPage(s7, 0)).filter((x) => x.ids).sort((p, q) => q.h - p.h)[0];
    await s7.move(0, b.x + 40, b.y + 30);
    await s7.win.waitForTimeout(400);
    let r = await restHover(s7, 0);
    assert(r.hover && agree(r), 'setup: the hover at rest: ' + JSON.stringify(r));
    await s7.eval(() => window.__ls.run('page.goto', 12));
    await s7.idle(400);
    await s7.eval(() => window.__ls.run('page.goto', 1));
    await s7.idle(600);
    await boxesOf(s7, 0);
    await s7.win.waitForTimeout(300);
    r = await restHover(s7, 0);
    assert(!r.hover, 'a jump away and back, pointer at rest: no hover until the pointer moves: ' + JSON.stringify(r));
    await s7.move(0, b.x + 41, b.y + 30);
    await s7.win.waitForTimeout(400);
    r = await restHover(s7, 0);
    assert(r.hover && agree(r), 'then a pointer move: the hover is what a click opens: ' + JSON.stringify(r));
    await s7.eval(() => window.__ls.run('rotatePage'));
    await s7.idle(600);
    await s7.win.waitForTimeout(300);
    r = await restHover(s7, 0);
    assert(!r.hover, 'the page rotated, pointer at rest: no hover: ' + JSON.stringify(r));
    await s7.win.mouse.move(...(await s7.eval(() => { const c = window.__ls.pointerClient; return [c.x + 1, c.y]; })));
    await s7.win.waitForTimeout(400);
    r = await restHover(s7, 0);
    assert(agree(r), 'then a pointer move: the hover is what a click there opens: ' + JSON.stringify(r));
    const e7 = s7.errors();
    await s7.close();
    assert(!e7.length, 'console errors: ' + e7.join('\n'));
  }
  if (on(8)) {
    const file = await makeBig(TMP + 'big40.pdf', 40), P = 2;
    const s8 = await launch(file);
    await s8.tool('text');
    await s8.eval((p) => window.__ls.scrollToPage(window.__ls.doc.pages[p], false), P);
    await s8.idle(400);
    await s8.click(P, 171.36, 79.2);
    await s8.key('Escape');
    const h = (await s8.eval((p) => window.__lsEditBoxes.lines(p), P)).sort((a, b) => a.y - b.y)[0]; // the heading (no box)
    await s8.tool('addtext'); // (w5-i: new boxes come from Add Text)
    await s8.click(P, 30, 700);
    await s8.type('TYPED');
    await s8.key('Escape');
    await s8.tool('text');
    let o = await s8.eval((p) => { const o = window.__ls.doc.pages[p].objects.at(-1); return { id: o.id, x: o.x, y: o.y, w: o.w, h: o.h }; }, P);
    // moved so its right edge sits just left of the heading's start, centred on it
    await s8.tool('move');
    const dx = h.x + 0.16 - (o.x + o.w), dy = h.y + h.h / 2 - (o.y + o.h / 2), c0 = [o.x + o.w / 2, o.y + o.h / 2];
    await s8.drag(P, [c0, [c0[0] + dx / 2, c0[1] + dy / 2], [c0[0] + dx, c0[1] + dy]]);
    await s8.key('Escape'); // (deselected: no handles in the way)
    assert(!(await s8.eval(() => window.__ls.selObj)), 'setup: deselected');
    await s8.tool('text');
    await s8.eval(() => window.__ls.setZoom(6));
    await s8.idle(300);
    o = await s8.eval(([p, id]) => { const o = window.__ls.doc.pages[p].objects.find((x) => x.id === id); return { id: o.id, x: o.x, y: o.y, w: o.w, h: o.h }; }, [P, o.id]);
    const x = o.x + o.w + 0.32, y = o.y + o.h / 2;
    assert(x > h.x && x < h.x + 2 && y > h.y && y < h.y + h.h, 'setup: the point is on the heading and within the typed box’s margin: ' + JSON.stringify({ x, y, o, h }));
    const r = await clickOpens(s8, P, x, y);
    assert(r.kind === 'object' && r.id === o.id, 'a scan line with no box comes after a typed box’s margin, as released: ' + JSON.stringify(r).slice(0, 160));
    const e8 = s8.errors();
    await s8.close();
    assert(!e8.length, 'console errors: ' + e8.join('\n'));
  }
  if (on(9)) {
    const s9 = await launch('test/fixtures/clean_mixed.pdf');
    await s9.tool('text');
    await showPage(s9, 1);
    await s9.tool('addtext'); // (w5-i: new boxes come from Add Text)
    await s9.click(1, 100, 560);
    await s9.type('NOTE');
    await s9.key('Escape');
    await s9.tool('text');
    const o = await s9.eval(() => { const o = window.__ls.doc.pages[1].objects.at(-1); return { id: o.id, x: o.x, y: o.y, w: o.w, h: o.h }; });
    await s9.tool('move');
    await s9.click(1, o.x + o.w / 2, o.y + o.h / 2);
    assert(await s9.eval(() => !!window.__ls.selObj), 'setup: the note is selected');
    await s9.tool('text');
    const r = await clickOpens(s9, 1, o.x - 1.5, o.y - 1.6); // (where its top-left handle was)
    // (the note's own edge takes it, p319: selected, not resized; a click on its words opens it)
    const sel9 = await s9.eval(() => window.__lsBlocks.grabAt(1, window.__ls.doc.pages[1].objects.at(-1).x - 1.5, window.__ls.doc.pages[1].objects.at(-1).y - 1.6));
    assert(r.kind === 'none' && sel9?.id === o.id, 'Text after a selection: the handle no longer takes the click, its edge does: ' + JSON.stringify([r, sel9]));
    const r9 = await clickOpens(s9, 1, o.x + o.w / 2, o.y + o.h / 2);
    assert(r9.kind === 'object' && r9.id === o.id, 'and a click on the note opens it: ' + JSON.stringify(r9));
    const e9 = s9.errors();
    await s9.close();
    assert(!e9.length, 'console errors: ' + e9.join('\n'));
  }
  // the hover now against what a click at the resting point opens (textHitAt), or nothing
  // when the point is on no page of the tab in front (the gutter, the grid) or not Text
  const restCheck = (t, what) => t.eval((what) => {
    const a = window.__ls, pt = window.__restPt; // (the resting point the test put the pointer at)
    let want = null, where = 'none';
    const el = pt && document.elementFromPoint(pt.x, pt.y);
    // (what a press there would hand to the tool: the page's own surface, not the open
    // editor or a handle, nor a dialog, menu or bar over it)
    const surface = el && document.getElementById('viewport').contains(el) && el.closest('.page') && !el.closest('.text-box, [data-h]');
    if (pt && a.tool === 'text' && surface) {
      for (const v of a.views.values()) {
        if (!v.visible) continue;
        const r = v.el.getBoundingClientRect();
        if (pt.x < r.left || pt.x > r.right || pt.y < r.top || pt.y > r.bottom) continue;
        const u = v.toUnits(pt.x, pt.y), i = a.doc.pages.indexOf(v.page);
        want = window.__lsEditBoxes.clickBox(i, u.x, u.y);
        where = `page ${i + 1} at ${u.x.toFixed(1)},${u.y.toFixed(1)}`;
      }
    }
    const h = [...document.querySelectorAll('.text-hover')].find((e) => !e.hidden && e.isConnected);
    let hover = null;
    if (h) {
      const v = h.closest('.page')._view, r = h.getBoundingClientRect(), q1 = v.toUnits(r.left, r.top), q2 = v.toUnits(r.right, r.bottom), pad = 2 / a.zoom;
      hover = { x: Math.min(q1.x, q2.x) + pad, y: Math.min(q1.y, q2.y) + pad, w: Math.abs(q2.x - q1.x) - 2 * pad, h: Math.abs(q2.y - q1.y) - 2 * pad };
    }
    const ok = (!hover && !want) || (hover && want && ['x', 'y', 'w', 'h'].every((k) => Math.abs(hover[k] - want[k]) < 1.5 / a.zoom + 0.05));
    return { ok, what, where, hover, want };
  }, what);
  if (on(10)) {
    const file = await makeBig(TMP + 'big40.pdf', 40);
    const other = new URL('../fixtures/clean_mixed.pdf', import.meta.url).pathname;
    const results = [];
    for (const rest of ['text', 'blank', 'gutter']) {
      const w = await launch(file);
      await w.tool('text');
      await showPage(w, 0);
      // a typed note far from the resting points, for the editor open and close
      await w.tool('addtext'); // (w5-i: new boxes come from Add Text)
      await w.click(0, 400, 20);
      await w.type('NOTE');
      await w.key('Escape');
      await w.tool('text');
      const pt = await w.eval((rest) => {
        const a = window.__ls, c = (x, y) => a.toClient(0, x, y);
        if (rest === 'text') return c(120, 702);
        if (rest === 'blank') return c(585, 300);
        const p = c(0, 300);
        return { x: p.x - 40, y: p.y };
      }, rest);
      const settle = async () => {
        await w.idle(250);
        await w.win.waitForFunction(() => !window.__lsEditBoxes.busy(), null, { timeout: 15000 }).catch(() => {});
        await w.win.waitForTimeout(250);
      };
      const toRest = async () => { await w.win.mouse.move(pt.x, pt.y); await w.eval((p) => (window.__restPt = p), pt); await w.win.waitForTimeout(250); };
      await toRest();
      let side = 1;
      const check = async (what) => {
        await settle();
        const r = await restCheck(w, `${rest}: ${what}`);
        // (review round 9: after an action that can change what lies under the pointer, at
        // rest, no hover; not after the first rest, a move back to rest, or a Find bar closing
        // over an unchanged page)
        const unchanged = /^(at rest|erase, back at rest|Find closed)/.test(what) || (/^Recognize/.test(what) && !(await w.eval(() => window.__ocrEvents)));
        if (!unchanged) results.push({ ...r, ok: !r.hover, what: r.what + ' (at rest: no hover)' });
        // then a one-pixel move: the hover is what a press there hands to the Text tool
        pt.x += side;
        side = -side;
        await w.win.mouse.move(pt.x, pt.y);
        await w.eval((p) => (window.__restPt = p), pt);
        await w.win.waitForTimeout(250);
        await settle();
        results.push(await restCheck(w, `${rest}: ${what}, then a 1 px move`));
      };
      await check('at rest');
      await w.win.mouse.wheel(0, 240); await check('wheel scroll');
      await w.win.mouse.wheel(0, -240); await check('wheel back');
      await w.eval(() => document.getElementById('viewport').focus());
      for (let k = 0; k < 4; k++) await w.win.keyboard.press('ArrowDown');
      await check('arrow keys');
      await w.win.keyboard.press('PageDown'); await check('Page Down');
      await w.win.keyboard.press('PageUp'); await check('Page Up');
      await w.eval(() => { const e = document.getElementById('nav-page-box'); e.focus(); e.select(); });
      await w.win.keyboard.type('2'); await w.win.keyboard.press('Enter'); await check('page field jump');
      await w.eval(() => { const e = document.getElementById('nav-page-box'); e.focus(); e.select(); });
      await w.win.keyboard.type('1'); await w.win.keyboard.press('Enter'); await check('page field jump back');
      await w.eval(() => window.__ls.run('search.find'));
      await w.win.keyboard.type('oxygen'); await w.win.keyboard.press('Enter'); await check('Find jump');
      await w.eval(() => window.__ls.run('search.close'));
      await w.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[0], false)); await check('Find closed, page 1');
      await w.eval(() => window.__ls.run('zoomIn')); await check('zoom in');
      await w.eval(() => window.__ls.run('zoomOut')); await check('zoom out');
      await w.eval(() => window.__ls.run('rotatePage')); await check('rotate');
      await w.eval(() => window.__ls.run('rotatePageLeft')); await check('rotate back');
      await w.eval(() => window.__ls.movePagesTo([window.__ls.doc.pages[1]], window.__ls.doc.pages[0])); await check('reorder');
      await w.win.keyboard.press('Meta+z'); await check('Undo (the reorder)');
      await w.win.keyboard.press('Meta+Shift+z'); await check('Redo');
      await w.win.keyboard.press('Meta+z'); await check('Undo again');
      await w.win.setViewportSize({ width: 1300, height: 860 }); await check('window resize');
      await w.win.setViewportSize({ width: 1440, height: 900 }); await check('window resize back');
      await w.eval((f) => window.__ls.openPath(f), other);
      await w.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc?.pages.length === 2, null, { timeout: 20000 });
      await check('another tab opened');
      await w.win.keyboard.press('Control+Tab'); await check('Ctrl+Tab');
      await w.win.keyboard.press('Control+Tab'); await check('Ctrl+Tab again');
      await w.win.keyboard.press('Control+Tab'); await check('Ctrl+Tab back');
      await w.eval(() => window.__lsOrganize.open()); await check('Organize grid open');
      await w.eval(() => window.__lsOrganize.close()); await check('Organize grid closed');
      // an erase (a drag elsewhere), then back to rest, Undo and Redo by keys
      await w.tool('marquee');
      await w.drag(0, [[60, 120], [200, 140]]);
      await w.win.keyboard.press('Backspace');
      await w.key('t');
      await toRest(); await check('erase, back at rest');
      await w.win.keyboard.press('Meta+z'); await check('Undo the erase');
      await w.win.keyboard.press('Meta+Shift+z'); await check('Redo the erase');
      // Recognize Text finishing on the pages in view (with nothing recognized there, nothing
      // under the pointer changed: the hover stays)
      await w.eval(() => { window.__ocrEvents = 0; window.__ls.features.on('ocr-page', () => window.__ocrEvents++); });
      await w.eval(async () => (await window.__lsOcr.start([...window.__ls.views.values()].filter((v) => v.visible).map((v) => v.page))).promise); await check('Recognize Text finished');
      // the editor opened (a feature path, no pointer) and closed by Escape
      await w.eval(() => { const a = window.__ls, p = a.doc.pages[0], o = p.objects.find((x) => x.kind === 'text'); return a.features.editTextObject(p, o); });
      await check('editor opened');
      await w.win.keyboard.press('Escape'); await check('editor closed (Escape)');
      const e10 = w.errors();
      await w.close();
      assert(!e10.length, 'console errors: ' + e10.join('\n'));
    }
    console.log(`at rest: ${results.length} checks, ${results.filter((r) => r.hover).length} with a hover`);
    const bad = results.filter((r) => !r.ok);
    assert(!bad.length, `the hover at rest is not what a click there opens (${bad.length}): ` + bad.map((r) => `${r.what} [${r.where}] hover ${JSON.stringify(r.hover)} want ${JSON.stringify(r.want)}`).join('; '));
  }
  if (on(11)) {
    // Option held, a 4 px scroll, Option released 40 ms later: the paragraph again
    const w = await launch('test/fixtures/clean_mixed.pdf');
    await w.tool('text');
    const b = (await showPage(w, 1)).filter((x) => x.ids?.length > 1).sort((p, q) => q.h - p.h)[0];
    const c11 = await w.pt(1, b.x + 40, b.y + 6);
    await w.win.mouse.move(c11.x, c11.y);
    await w.eval((p) => (window.__restPt = p), c11);
    await w.win.waitForTimeout(300);
    await w.win.keyboard.down('Alt');
    await w.win.waitForTimeout(100);
    await w.eval(() => document.getElementById('viewport').scrollBy(0, 4));
    await w.win.waitForTimeout(40);
    await w.win.keyboard.up('Alt');
    await w.win.waitForTimeout(500);
    const r0 = await restCheck(w, 'Option released after a scroll');
    // (no hover, or, if the hidden window delivers the scroll after the key, the one a click
    // opens: never a single row while the click opens the paragraph)
    assert(r0.ok, 'Option released after a scroll, at rest: no hover, or what a click opens: ' + JSON.stringify(r0));
    await w.win.mouse.move(c11.x + 1, c11.y);
    await w.eval((p) => (window.__restPt = p), { x: c11.x + 1, y: c11.y });
    await w.win.waitForTimeout(400);
    const r = await restCheck(w, 'then a pointer move without Option');
    assert(r.ok && r.hover && r.hover.h > 30, 'then a move without Option: the paragraph: ' + JSON.stringify(r));
    const e11 = w.errors();
    await w.close();
    assert(!e11.length, 'console errors: ' + e11.join('\n'));
  }
  if (on(12)) {
    // boxes off: a resting pointer never reads a page's model (End jumps under it)
    const file = await makeBig(TMP + 'big40v.pdf', 40, { scanEvery: 0 });
    const w = await launch(file, { userData: TMP + 'profile-p299-12' });
    if (await w.eval(() => window.__lsEditBoxes.on())) await w.eval(() => window.__ls.run('editboxes.toggle'));
    await w.tool('text');
    await w.move(0, 90, 95);
    await w.win.waitForTimeout(400);
    await w.eval(() => document.getElementById('viewport').focus());
    await w.win.keyboard.press('End');
    await w.idle(800);
    await w.win.waitForTimeout(600);
    const read = await w.eval(() => window.__ls.doc.pages.slice(30).filter((p) => p._textModel || p._tmBusy).map((p) => window.__ls.doc.pages.indexOf(p) + 1));
    await w.eval(() => window.__ls.run('editboxes.toggle'));
    assert(!read.length, 'boxes off, pointer at rest, End: no page near the end was read: ' + read.join(' '));
    const e12 = w.errors();
    await w.close();
    assert(!e12.length, 'console errors: ' + e12.join('\n'));
  }
  if (on(13)) {
    const w = await launch('test/fixtures/clean_mixed.pdf');
    await w.tool('text');
    const P = 1, b = (await showPage(w, P)).filter((x) => x.ids?.length > 1).sort((p, q) => q.h - p.h)[0];
    const bad = [];
    const restAt = async (c) => { await w.win.mouse.move(c.x, c.y); await w.eval((p) => (window.__restPt = p), c); await w.win.waitForTimeout(200); };
    // (a key released triggers the refresh at rest)
    // (a key press clears any hover; then a 1 px move shows what a press there does)
    let side13 = 1;
    const checkHere = async (what) => {
      await w.win.keyboard.press('Shift');
      await w.win.waitForTimeout(300); // (no idle(): a dialog keeps its command pending)
      const r0 = await restCheck(w, what + ' (at rest)');
      if (r0.hover) bad.push({ ...r0, ok: false });
      const c = await w.eval(() => window.__restPt);
      c.x += side13;
      side13 = -side13;
      await w.win.mouse.move(c.x, c.y);
      await w.eval((p) => (window.__restPt = p), c);
      await w.win.waitForTimeout(400);
      const r = await restCheck(w, what);
      if (!r.ok) bad.push(r);
      return r;
    };
    // a wrapped note (dragged out, so its editor has side handles, which reach past its
    // text) moved onto the paragraph's first line, so its handles sit over page text
    await w.tool('addtext'); // (w5-i: new boxes come from Add Text)
    await w.drag(P, [[100, 560], [120, 566], [133, 575]]);
    await w.type('Hi');
    await w.key('Escape');
    await w.tool('text');
    let o = await w.eval((i) => { const o = window.__ls.doc.pages[i].objects.at(-1); return { id: o.id, x: o.x, y: o.y, w: o.w, h: o.h }; }, P);
    await w.tool('move');
    const c0 = [o.x + o.w / 2, o.y + o.h / 2], to = [300, b.y + 5];
    await w.drag(P, [c0, [(c0[0] + to[0]) / 2, (c0[1] + to[1]) / 2], to]);
    // a selected box's handle: the pointer rests on it, then Text is chosen (the selection goes)
    const hd = await w.eval(() => { const e = document.querySelector('.handles [data-h]'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    assert(hd, 'setup: the moved note is selected, with handles');
    await restAt(hd);
    await w.win.keyboard.press('t');
    await checkHere('a selected box’s handle, then Text');
    // the note open in the editor: its body and each side handle
    await w.eval((i) => { const a = window.__ls, p = a.doc.pages[i], ob = p.objects.at(-1); return a.features.editTextObject(p, ob); }, P);
    await w.idle(300);
    // (each part's middle, and for the handles their outer corners, 1 px in: the far side
    // of a handle lies over page text, outside the note's own margin)
    const parts = await w.eval(() => [...document.querySelectorAll('.text-box .text-editor, .text-box .ed-h')].filter((e) => e.getBoundingClientRect().width > 0).flatMap((e) => {
      const r = e.getBoundingClientRect(), mid = { cls: e.className, x: r.left + r.width / 2, y: r.top + r.height / 2 };
      if (!e.classList.contains('ed-h')) return [mid];
      const xo = e.classList.contains('w') ? r.left + 1 : r.right - 1;
      return [mid, { cls: e.className + ' top', x: xo, y: r.top + 1 }, { cls: e.className + ' bottom', x: xo, y: r.bottom - 1 }];
    }));
    assert(parts.length >= 7, 'setup: the editor and its two side handles: ' + JSON.stringify(parts));
    for (const part of parts) {
      await restAt(part);
      const r = await checkHere(`resting on the open editor (${part.cls})`);
      assert(!r.hover, `on the open editor (${part.cls}): no hover: ` + JSON.stringify(r));
    }
    await w.win.keyboard.press('Escape');
    await w.idle(300);
    // a dialog over the resting point (on the paragraph)
    const onText = await w.pt(P, b.x + 40, b.y + 6);
    await restAt(onText);
    await checkHere('on the paragraph');
    await w.eval(() => window.__ls.run('page.prompt'));
    await w.win.waitForSelector('.modal-bg', { timeout: 5000 });
    const r1 = await checkHere('under an open dialog');
    assert(!r1.hover, 'under a dialog: no hover: ' + JSON.stringify(r1));
    await w.win.keyboard.press('Escape');
    await w.idle(200);
    // a menu opened at the resting point (the page menu, from a thumbnail)
    await w.eval((c) => { const th = document.querySelector('#thumbs .thumb'); th.dispatchEvent(new MouseEvent('contextmenu', { clientX: c.x - 20, clientY: c.y - 10, bubbles: true, cancelable: true })); }, onText);
    await w.idle(200);
    const menuUp = await w.eval((c) => { const e = document.elementFromPoint(c.x, c.y); return !!e && !document.getElementById('viewport').contains(e); }, onText);
    const r2 = await checkHere('under an open menu');
    assert(menuUp, 'setup: the menu is over the resting point');
    assert(!r2.hover, 'under a menu: no hover: ' + JSON.stringify(r2));
    await w.win.keyboard.press('Escape');
    console.log(`resting on editor, handles, dialog, menu: ${parts.length + 4} checks (menu over the point: ${menuUp})`);
    assert(!bad.length, 'the hover at rest is not what a press there does: ' + JSON.stringify(bad));
    const e13 = w.errors();
    await w.close();
    assert(!e13.length, 'console errors: ' + e13.join('\n'));
  }
  if (on(14)) {
    const w = await launch('test/fixtures/clean_mixed.pdf');
    await w.tool('text');
    const b = (await showPage(w, 1)).filter((x) => x.ids?.length > 1).sort((p, q) => q.h - p.h)[0];
    const c = await w.pt(1, b.x + 40, b.y + 6);
    await w.win.mouse.move(c.x, c.y);
    await w.eval((p) => (window.__restPt = p), c);
    await w.win.waitForTimeout(400);
    assert((await restCheck(w, 'on the paragraph')).hover, 'setup: the hover shows');
    await w.eval(() => document.getElementById('viewport').focus());
    await w.win.keyboard.down('Space');
    await w.eval(() => document.getElementById('viewport').scrollBy(0, 4));
    await w.win.waitForTimeout(500);
    assert(!(await restCheck(w, 'Space held, scrolled')).hover, 'Space held, scrolled 4 px: no hover');
    await w.win.mouse.move(c.x + 1, c.y);
    await w.win.waitForTimeout(400);
    assert(!(await w.eval(() => !!document.querySelector('.text-hover:not([hidden])'))), 'Space held, the pointer moving: no hover (a press pans)');
    await w.win.keyboard.up('Space');
    await w.win.mouse.move(c.x, c.y);
    await w.eval((p) => (window.__restPt = p), c);
    await w.win.waitForTimeout(400);
    const r = await restCheck(w, 'Space released, a move');
    assert(r.ok && r.hover, 'Space released, a move: the hover again: ' + JSON.stringify(r));
    const e14 = w.errors();
    await w.close();
    assert(!e14.length, 'console errors: ' + e14.join('\n'));
  }
  if (on(15)) {
    const w = await launch('test/fixtures/clean_mixed.pdf');
    await showPage(w, 0).catch(() => {});
    // an opaque 70 x 22 image placed on blank paper and copied (the app's own clipboard)
    await w.eval(async () => {
      const a = window.__ls, page = a.doc.pages[0], cv = document.createElement('canvas');
      cv.width = 140; cv.height = 44;
      const g = cv.getContext('2d'); g.fillStyle = '#3366aa'; g.fillRect(0, 0, 140, 44);
      await a.features.addImageObject(cv, 70, 22, { page, x: 450, y: 760 });
    });
    await w.idle(200);
    await w.win.keyboard.press('Meta+c');
    await w.idle(200);
    // Text, the pointer resting on the heading, then paste there
    await w.tool('text');
    const boxes = await showPage(w, 0);
    const head = boxes.filter((x) => x.ids).sort((p, q) => p.y - q.y)[0];
    const c = await w.pt(0, head.x + 30, head.y + head.h / 2);
    await w.win.mouse.move(c.x, c.y);
    await w.win.waitForTimeout(400);
    assert(await w.eval(() => !!document.querySelector('.text-hover:not([hidden])')), 'setup: the hover over the heading');
    const n0 = await w.eval(() => window.__ls.doc.pages[0].objects.length);
    await w.win.keyboard.press('Meta+v');
    await w.win.waitForFunction((n0) => window.__ls.doc.pages[0].objects.length > n0, n0, { timeout: 10000, polling: 1 });
    const now = await w.eval(async () => {
      await new Promise((r) => queueMicrotask(r));
      return { tool: window.__ls.tool, boxes: window.__lsEditBoxes.boxes(0), hover: !!document.querySelector('.text-hover:not([hidden])'), o: (() => { const o = window.__ls.doc.pages[0].objects.at(-1); return [o.x, o.y, o.w, o.h].map(Math.round); })() };
    });
    console.log('right after the paste:', JSON.stringify({ tool: now.tool, boxes: now.boxes?.length, hover: now.hover, pasted: now.o }));
    assert(now.tool === 'text', 'setup: the Text tool still in use');
    const stale = (now.boxes || []).filter((b) => b.ids && String(b.ids) === String(head.ids));
    assert(!stale.length && !now.hover, 'the moment the image is pasted over the heading: no box or hover from before: ' + JSON.stringify({ stale: stale.length, hover: now.hover }));
    const after = await boxesOf(w, 0);
    assert(!after.some((b) => b.ids && String(b.ids) === String(head.ids)), 'once read again: the covered heading has no box');
    const r = await clickOpens(w, 0, head.x + 30, head.y + head.h / 2);
    assert(r.kind !== 'run', 'a press on the covered heading does not open it: ' + JSON.stringify(r).slice(0, 160));
    const e15 = w.errors();
    await w.close();
    assert(!e15.length, 'console errors: ' + e15.join('\n'));
  }
  if (on(16) || on(17)) {
    // (a copy on the app's clipboard: an opaque image, or a text box)
    const w = await launch('test/fixtures/clean_mixed.pdf');
    const P = 0;
    const rectsNow = () => w.eval((i) => (window.__lsEditBoxes.boxes(i) || []).map(({ x, y, w, h, kind }) => [kind, x, y, w, h].map((v) => (typeof v === 'number' ? +v.toFixed(2) : v))), P);
    const hoverOn = () => w.eval(() => !!document.querySelector('.text-hover:not([hidden])'));
    const fresh = async () => { await w.tool('move'); await w.tool('text'); await boxesOf(w, P); return rectsNow(); };
    const handle = (h) => w.eval((h) => { const e = document.querySelector(`.handles [data-h="${h}"]`); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, h);
    const pasteAt = async (x, y) => {
      await w.tool('text');
      await showPage(w, P);
      const c = await w.pt(P, x, y);
      await w.win.mouse.move(c.x, c.y);
      await w.win.waitForTimeout(300);
      const n0 = await w.eval((i) => window.__ls.doc.pages[i].objects.length, P);
      await w.win.keyboard.press('Meta+v');
      await w.win.waitForFunction(([i, n0]) => window.__ls.doc.pages[i].objects.length > n0, [P, n0], { timeout: 10000 });
      await w.idle(300);
      await boxesOf(w, P);
    };
    const holdDrag = async (from, dx, dy, what) => {
      await w.win.mouse.move(from.x, from.y);
      await w.win.mouse.down();
      for (let k = 1; k <= 5; k++) await w.win.mouse.move(from.x + (dx * k) / 5, from.y + (dy * k) / 5);
      await w.win.waitForTimeout(400);
      const mid = await rectsNow(), hv = await hoverOn();
      assert(!mid.length && !hv, `${what}, held: no box of the page and no hover: ${JSON.stringify({ boxes: mid.length, hover: hv })}`);
    };
    if (on(16)) {
      // an image, 40 x 16, copied
      await w.eval(async () => { const a = window.__ls, cv = document.createElement('canvas'); cv.width = 80; cv.height = 32; const g = cv.getContext('2d'); g.fillStyle = '#3366aa'; g.fillRect(0, 0, 80, 32); await a.features.addImageObject(cv, 40, 16, { page: a.doc.pages[0], x: 520, y: 770 }); });
      await w.idle(200);
      await w.win.keyboard.press('Meta+c');
      await pasteAt(140, 300);
      // 1. its corner handle dragged 100 px right and 47 px down, held, released
      const se = await handle('se');
      assert(se, 'setup: the pasted image is selected, with handles');
      await holdDrag(se, 100, 47, 'an image resized');
      await w.win.mouse.up();
      await w.idle(300);
      await boxesOf(w, P);
      const after = await rectsNow(), img = await w.eval((i) => { const o = window.__ls.doc.pages[i].objects.at(-1); return [o.x, o.y, o.w, o.h].map((v) => +v.toFixed(2)); }, P);
      assert(after.some((b) => b[0] === 'object' && Math.abs(b[3] - img[2]) < 0.05 && Math.abs(b[4] - img[3]) < 0.05), 'after release: the image’s box has its new size: ' + JSON.stringify({ img, after: after.filter((b) => b[0] === 'object') }));
      assert(JSON.stringify(after) === JSON.stringify(await fresh()), 'after release: the boxes are those a fresh paint gives');
      // 2. a turn handle held, then Escape: the boxes from before
      await w.tool('text');
      await w.eval((i) => { const p = window.__ls.doc.pages[i]; window.__ls.selectObject(p, p.objects.find((o) => o.kind === 'image' && o.w > 60)); }, P);
      await w.idle(200);
      const pre = await rectsNow(), rot = await handle('rot');
      if (rot) {
        await holdDrag(rot, 40, 20, 'a turn handle');
        await w.win.keyboard.press('Escape');
        await w.win.mouse.up();
        await w.idle(300);
        await boxesOf(w, P);
        assert(JSON.stringify(await rectsNow()) === JSON.stringify(pre), 'after Escape mid-drag: the boxes from before');
      } else throw new Error('setup: the resized image selected, with its turn handle');
      // 3. a pasted text box resized by its side handle
      await w.tool('addtext'); // (w5-i: new boxes come from Add Text)
      await w.click(P, 90, 775);
      await w.type('TEXT BOX');
      await w.key('Escape');
      await w.tool('text');
      await w.tool('move');
      const tb = await w.eval((i) => { const o = window.__ls.doc.pages[i].objects.at(-1); return { x: o.x + o.w / 2, y: o.y + o.h / 2 }; }, P);
      await w.click(P, tb.x, tb.y);
      await w.win.keyboard.press('Meta+c');
      await w.idle(200);
      await pasteAt(200, 420);
      const e = await handle('e');
      assert(e, 'setup: the pasted text box is selected, with side handles');
      await holdDrag(e, 80, 0, 'a text box resized');
      await w.win.mouse.up();
      await w.idle(300);
      await boxesOf(w, P);
      assert(JSON.stringify(await rectsNow()) === JSON.stringify(await fresh()), 'after the text box resize: the boxes are those a fresh paint gives');
    }
    if (on(17)) {
      await w.tool('text');
      const b = (await showPage(w, P)).filter((x) => x.ids).sort((p, q) => q.w - p.w)[0];
      await w.tool('addtext'); // (w5-i: boxes are drawn out with Add Text)
      // a new text box drawn out over a line: no hover while the button is down
      const a0 = await w.pt(P, b.x + 10, b.y + b.h / 2);
      await w.win.mouse.move(a0.x, a0.y);
      await w.win.waitForTimeout(300);
      await w.win.mouse.down();
      for (let k = 1; k <= 5; k++) await w.win.mouse.move(a0.x + 12 * k, a0.y + 2);
      await w.win.waitForTimeout(300);
      const hvDraw = await hoverOn();
      await w.win.mouse.up();
      await w.idle(300);
      await w.win.keyboard.press('Escape');
      await w.idle(200);
      assert(!hvDraw, 'drawing out a new text box over a line: no hover');
      // the middle button panning: no hover while it pans (at the scroll limit too)
      await w.eval(() => (document.getElementById('viewport').scrollTop = 0));
      const m0 = await w.pt(P, b.x + 10, b.y + b.h / 2);
      await w.win.mouse.move(m0.x, m0.y);
      await w.win.waitForTimeout(300);
      await w.win.mouse.down({ button: 'middle' });
      for (let k = 1; k <= 5; k++) await w.win.mouse.move(m0.x + 3 * k, m0.y + 20 * k);
      await w.win.waitForTimeout(300);
      const hvPan = await hoverOn();
      await w.win.mouse.up({ button: 'middle' });
      assert(!hvPan, 'panning with the middle button: no hover');
    }
    const e16 = w.errors();
    await w.close();
    assert(!e16.length, 'console errors: ' + e16.join('\n'));
  }
  if (on(18)) {
    const w = await launch('test/fixtures/clean_mixed.pdf');
    const P = 0;
    await showPage(w, P).catch(() => {});
    // an image and a text box on blank paper (bottom of page 1)
    await w.eval(async () => { const a = window.__ls, cv = document.createElement('canvas'); cv.width = 80; cv.height = 32; const g = cv.getContext('2d'); g.fillStyle = '#3366aa'; g.fillRect(0, 0, 80, 32); await a.features.addImageObject(cv, 40, 16, { page: a.doc.pages[0], x: 420, y: 760 }); });
    await w.idle(200);
    await w.tool('text');
    await w.tool('addtext'); // (w5-i: new boxes come from Add Text)
    await w.click(P, 90, 770);
    await w.type('TEXT BOX');
    await w.key('Escape');
    await w.tool('text');
    const page = () => w.eval((i) => { const p = window.__ls.doc.pages[i]; return JSON.stringify({ o: p.objects.map((o) => [o.id, o.x, o.y, o.w, o.h, o.rot || 0].map((v) => (typeof v === 'number' ? +v.toFixed(2) : v))), l: p.layers.length, sel: !!window.__ls.sel }); }, P);
    const objAt = (kind) => w.eval(([i, kind]) => { const o = window.__ls.doc.pages[i].objects.find((x) => x.kind === kind); return { id: o.id, x: o.x + o.w / 2, y: o.y + o.h / 2 }; }, [P, kind]);
    const handle = (h) => w.eval((h) => { const e = document.querySelector(`.handles [data-h="${h}"]`); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, h);
    const select = async (kind) => { await w.tool('move'); const o = await objAt(kind); await w.click(P, o.x, o.y); };
    const lineB = (await (async () => { await w.tool('text'); return (await showPage(w, P)).filter((x) => x.ids).sort((p, q) => q.w - p.w)[0]; })());
    // each kind: how to start it (returns the client point the press is at, after the button is down)
    const kinds = {
      'image moved': async () => { await select('image'); const o = await objAt('image'); return w.pt(P, o.x, o.y); },
      'image resized': async () => { await select('image'); return handle('se'); },
      'image turned': async () => { await select('image'); return handle('rot'); },
      'text box side handle': async () => { await select('text'); return handle('e'); },
      lasso: async () => { await w.tool('lasso'); return w.pt(P, 300, 500); },
      marquee: async () => { await w.tool('marquee'); return w.pt(P, 300, 500); },
      'remove brush': async () => { await w.tool('heal'); return w.pt(P, 300, 500); },
      'a new text box drawn out': async () => { await w.tool('addtext'); return w.pt(P, 300, 500); },
      'Space-pan': async () => { await w.tool('text'); await w.eval(() => document.getElementById('viewport').focus()); await w.win.keyboard.down('Space'); return w.pt(P, 300, 500); },
      'middle-button pan': async () => { await w.tool('text'); return w.pt(P, 300, 500); },
    };
    const problems = [];
    for (const [kind, start] of Object.entries(kinds)) {
      for (const how of ['Escape', 'pointer cancel', 'a move with no button']) {
        await w.tool('text');
        await boxesOf(w, P);
        const before = await page();
        const at = await start();
        if (!at) { problems.push(`${kind}: no handle to press`); if (kind === 'Space-pan') await w.win.keyboard.up('Space'); continue; }
        const button = kind === 'middle-button pan' ? 'middle' : 'left';
        await w.win.mouse.move(at.x, at.y);
        await w.win.mouse.down({ button });
        for (let k = 1; k <= 4; k++) await w.win.mouse.move(at.x + 12 * k, at.y + 6 * k);
        await w.win.waitForTimeout(150);
        // (a new text box: its frame shows first, so the cancel meets a box being drawn out)
        if (kind === 'a new text box drawn out') await w.win.waitForFunction(() => !!document.querySelector('.text-drag-box'), null, { timeout: 5000 });
        const pid = await w.eval(() => window.__ls.drag?.pointerId ?? 1);
        const cur = { x: at.x + 48, y: at.y + 24 };
        if (how === 'Escape') await w.win.keyboard.press('Escape');
        else if (how === 'pointer cancel') await w.eval(([pid, c]) => window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: pid, clientX: c.x, clientY: c.y, bubbles: true })), [pid, cur]);
        else await w.eval(([pid, c]) => window.dispatchEvent(new PointerEvent('pointermove', { pointerId: pid, clientX: c.x + 1, clientY: c.y + 1, buttons: 0, bubbles: true })), [pid, cur]);
        // A buttonless move allows the queued mouse-up to arrive before cancelling.
        await w.win.waitForTimeout(how === 'a move with no button' ? 350 : 150);
        const state = await w.eval(() => ({ drag: !!window.__ls.drag, frame: !!document.querySelector('.text-drag-box'), panning: document.getElementById('viewport').classList.contains('panning') }));
        await w.win.mouse.up({ button });
        if (kind === 'Space-pan') await w.win.keyboard.up('Space');
        await w.idle(300);
        await w.win.keyboard.press('Escape'); // (a text box a click left open, if any)
        await w.idle(200);
        const after = await page();
        const what = `${kind}, cancelled by ${how}`;
        if (state.drag || state.frame || (state.panning && kind !== 'Space-pan')) problems.push(`${what}: still dragging after the cancel ${JSON.stringify(state)}`);
        if (after !== before) problems.push(`${what}: the page changed: ${before} -> ${after}`);
        // the boxes as a fresh paint gives them, and the next move makes a hover
        await w.tool('text');
        await boxesOf(w, P);
        const b1 = JSON.stringify(await w.eval((i) => window.__lsEditBoxes.boxes(i).map(({ x, y, w, h }) => [x, y, w, h].map((v) => +v.toFixed(2))), P));
        await w.tool('move'); await w.tool('text'); await boxesOf(w, P);
        const b2 = JSON.stringify(await w.eval((i) => window.__lsEditBoxes.boxes(i).map(({ x, y, w, h }) => [x, y, w, h].map((v) => +v.toFixed(2))), P));
        if (b1 !== b2) problems.push(`${what}: the boxes are not those a fresh paint gives`);
        await w.move(P, lineB.x + 30, lineB.y + lineB.h / 2);
        await w.win.waitForTimeout(300);
        if (!(await w.eval(() => !!document.querySelector('.text-hover:not([hidden])')))) problems.push(`${what}: the next move made no hover`);
      }
      // the next press works: a click on the line opens it
      await w.tool('text');
      const r = await clickOpens(w, P, lineB.x + 30, lineB.y + lineB.h / 2);
      if (r.kind !== 'run') problems.push(`${kind}: the next press did not open the line: ${JSON.stringify(r).slice(0, 120)}`);
    }
    console.log(`drag cancels: ${Object.keys(kinds).length} kinds x 3, ${problems.length} problems`);
    assert(!problems.length, 'drags cancelled mid-drag: ' + problems.join('; '));
    const e18 = w.errors();
    await w.close();
    assert(!e18.length, 'console errors: ' + e18.join('\n'));
  }
  if (on(19)) {
    const w = await launch('test/fixtures/clean_mixed.pdf');
    await w.tool('text');
    const b = (await showPage(w, 1)).filter((x) => x.ids).sort((p, q) => q.w - p.w)[0];
    const on = await w.pt(1, b.x + 30, b.y + b.h / 2);
    const gutter = await w.eval(() => { const r = window.__ls.views.get(window.__ls.doc.pages[1]).el.getBoundingClientRect(); return { x: r.left - 20, y: r.top + 150 }; });
    await w.win.mouse.move(gutter.x, gutter.y);
    await w.win.mouse.down();
    for (let k = 1; k <= 6; k++) await w.win.mouse.move(gutter.x + ((on.x - gutter.x) * k) / 6, gutter.y + ((on.y - gutter.y) * k) / 6);
    await w.win.waitForTimeout(300);
    const hv = await w.eval(() => !!document.querySelector('.text-hover:not([hidden])'));
    await w.win.mouse.up();
    assert(!hv, 'a press in the gutter dragged onto text, held: no hover');
    const e19 = w.errors();
    await w.close();
    assert(!e19.length, 'console errors: ' + e19.join('\n'));
  }
  if (on(20)) {
    const w = await launch('test/fixtures/clean_mixed.pdf');
    await w.tool('text');
    const b = (await showPage(w, 0)).filter((x) => x.ids?.length > 1).sort((p, q) => q.h - p.h)[0];
    const page0 = () => w.eval(() => { const p = window.__ls.doc.pages[0]; return JSON.stringify({ o: p.objects.map((o) => o.id), l: p.layers.length }); });
    const fieldClick = (id) => w.eval((id) => { const r = document.getElementById(id).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, id);
    const problems = [];
    // the click waits ~1.5 s ("Reading text…", the tests' slow load)
    const pendingClick = async (keys = '') => {
      await w.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[0], false));
      await w.idle(200);
      await w.eval(() => (window.__ls.textDelay = 1500));
      const c = await w.pt(0, b.x + 30, b.y + 6);
      await w.win.mouse.click(c.x, c.y);
      if (keys) await w.win.keyboard.type(keys);
      await w.win.waitForTimeout(150);
    };
    const settle = async () => { await w.eval(() => (window.__ls.textDelay = 0)); await w.win.waitForTimeout(1800); await w.idle(300); };
    const ways = {
      'toolbar field, Option+Cmd+G': async () => { await w.eval(() => window.__ls.run('page.goto')); },
      'toolbar field, a click': async () => { const c = await fieldClick('nav-page-box'); await w.win.mouse.click(c.x, c.y); },
    };
    for (const [how, focus] of Object.entries(ways)) {
      const before = await page0();
      await pendingClick();
      await focus();
      await w.win.waitForTimeout(1700); // (the click's text would be ready by now)
      await w.win.keyboard.type('2');
      await w.win.keyboard.press('Enter');
      await settle();
      const st = await w.eval(() => ({ cur: window.__ls.doc.pages.indexOf(window.__ls.current) + 1, ed: !!window.__ls.editor.active }));
      if (st.cur !== 2 || st.ed || (await page0()) !== before) problems.push(`${how}: ${JSON.stringify({ ...st, changed: (await page0()) !== before })}`);
    }
    // Find (Cmd+F, a query, Enter)
    {
      const before = await page0();
      await pendingClick();
      await w.eval(() => window.__ls.run('search.find'));
      await w.win.waitForTimeout(1700);
      await w.win.keyboard.type('Customer');
      await w.win.keyboard.press('Enter');
      await settle();
      const st = await w.eval(() => ({ ed: !!window.__ls.editor.active, q: document.activeElement?.value || '' }));
      if (st.ed || !/Customer/.test(st.q) || (await page0()) !== before) problems.push(`Find: ${JSON.stringify({ ...st, changed: (await page0()) !== before })}`);
      await w.eval(() => window.__ls.run('search.close'));
    }
    // Combine Files opened while the click waits: its picker (answering one file) and the staging
    // tab in the grid, then Cancel; the Header & Footer dialog, closed by Escape: no editor,
    // nothing in the document
    await w.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), new URL('../fixtures/invoice.pdf', import.meta.url).pathname);
    for (const cmd of ['combine.open', 'hf.dialog']) {
      const before = await page0();
      await pendingClick();
      await w.eval((cmd) => { window.__ls.run(cmd); }, cmd);
      if (cmd === 'combine.open') {
        const staged = await w.win.waitForFunction(() => window.__ls.doc?.combining && window.__lsOrganize.isOpen(), null, { timeout: 8000 }).then(() => true, () => false);
        await w.win.waitForTimeout(1700);
        if (!staged) problems.push('combine.open: no staging tab');
        await w.eval(() => window.__ls.run('combine.cancel'));
        await w.win.waitForFunction(() => !window.__lsCombine.staging() && window.__ls.tabs.length === 1, null, { timeout: 8000 }).catch(() => {});
      } else {
        await w.win.waitForSelector('.modal-bg', { timeout: 5000 });
        await w.win.waitForTimeout(1700);
        await w.win.keyboard.press('Escape');
      }
      await settle();
      const st = await w.eval(() => ({ ed: !!window.__ls.editor.active, modal: !!document.querySelector('.modal-bg'), tabs: window.__ls.tabs.length, grid: window.__lsOrganize.isOpen() }));
      if (st.ed || st.modal || st.tabs !== 1 || st.grid || (await page0()) !== before) problems.push(`${cmd}: ${JSON.stringify({ ...st, changed: (await page0()) !== before })}`);
    }
    // a click that already has keys: they are committed, the field keeps the focus and jumps
    {
      await pendingClick('XY');
      await w.eval(() => window.__ls.run('page.goto'));
      await w.win.waitForTimeout(1700);
      const focus = await w.eval(() => document.activeElement?.id);
      await w.win.keyboard.type('2');
      await w.win.keyboard.press('Enter');
      await settle();
      const st = await w.eval(() => ({ cur: window.__ls.doc.pages.indexOf(window.__ls.current) + 1, ed: !!window.__ls.editor.active, typed: window.__ls.doc.pages[0].objects.some((o) => o.kind === 'text' && JSON.stringify(o.lines).includes('XY')), two: window.__ls.doc.pages[0].objects.some((o) => o.kind === 'text' && /XY2|2XY/.test(o.lines.map((l) => l.runs.map((r) => r.text).join('')).join(' '))) }));
      if (focus !== 'nav-page-box' || st.cur !== 2 || st.ed || !st.typed || st.two) problems.push(`a click with keys: ${JSON.stringify({ focus, ...st })}`);
    }
    assert(!problems.length, 'keys typed into a control while a Text click waits: ' + problems.join('; '));
    const e20 = w.errors();
    await w.close();
    assert(!e20.length, 'console errors: ' + e20.join('\n'));
  }
  if (on(21)) {
    const w = await launch('test/fixtures/clean_mixed.pdf');
    await w.tool('addtext'); // (w5-i: boxes are drawn out with Add Text)
    await showPage(w, 0);
    const page0 = () => w.eval(() => { const p = window.__ls.doc.pages[0]; return JSON.stringify({ o: p.objects.map((o) => [o.id, o.w, o.h]), l: p.layers.length }); });
    const lose = () => w.eval(() => window.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: window.__ls.drag?.pointerId ?? 1, bubbles: true })));
    // a text box being drawn out
    const before = await page0();
    const a = await w.pt(0, 300, 500);
    await w.win.mouse.move(a.x, a.y);
    await w.win.mouse.down();
    for (let k = 1; k <= 4; k++) await w.win.mouse.move(a.x + 15 * k, a.y + 6 * k);
    await w.win.waitForFunction(() => !!document.querySelector('.text-drag-box'), null, { timeout: 5000 });
    await lose();
    await w.win.waitForTimeout(350);
    const frame = await w.eval(() => !!document.querySelector('.text-drag-box'));
    await w.win.mouse.up();
    await w.idle(300);
    const ed = await w.eval(() => !!window.__ls.editor.active);
    assert(!frame && !ed && (await page0()) === before, 'a lost capture cancels the drawn-out text box: ' + JSON.stringify({ frame, ed }));
    // an image resize
    await w.eval(async () => { const a = window.__ls, cv = document.createElement('canvas'); cv.width = 80; cv.height = 32; cv.getContext('2d').fillRect(0, 0, 80, 32); await a.features.addImageObject(cv, 40, 16, { page: a.doc.pages[0], x: 420, y: 760 }); });
    await w.idle(200);
    const b0 = await page0();
    const se = await w.eval(() => { const e = document.querySelector('.handles [data-h="se"]'); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await w.win.mouse.move(se.x, se.y);
    await w.win.mouse.down();
    for (let k = 1; k <= 4; k++) await w.win.mouse.move(se.x + 15 * k, se.y + 8 * k);
    await w.win.waitForTimeout(150);
    await lose();
    await w.win.waitForTimeout(350);
    const dragging = await w.eval(() => !!window.__ls.drag);
    await w.win.mouse.up();
    await w.idle(300);
    assert(!dragging && (await page0()) === b0, 'a lost capture cancels the image resize: ' + JSON.stringify({ dragging, changed: (await page0()) !== b0 }));
    const e21 = w.errors();
    await w.close();
    assert(!e21.length, 'console errors: ' + e21.join('\n'));
  }
  if (on(22)) {
    const file = await makeBig(TMP + 'big40v.pdf', 40, { scanEvery: 0 });
    const other = new URL('../fixtures/clean_mixed.pdf', import.meta.url).pathname;
    const w = await launch(file);
    await w.eval((f) => window.__ls.openPath(f), other);
    await w.win.waitForFunction(() => window.__ls.tabs.length === 2, null, { timeout: 20000 });
    await w.eval(() => window.__ls.showTab(0));
    await w.idle(400);
    await w.tool('text');
    await showPage(w, 0);
    const L = (await w.eval(() => window.__lsEditBoxes.lines(0))).filter((l) => l.w > 300).sort((a, b) => a.y - b.y)[2]; // a long line of page 1
    // (the paragraph the click opens: its lines' text, joined as a committed object's are)
    const runBox = (await w.eval(() => window.__lsEditBoxes.boxes(0))).find((b) => b.ids?.includes(L.id));
    const norm = (t) => t.replace(/\s+/g, ' ').trim();
    const runText = norm((await w.eval(() => window.__lsEditBoxes.frames(0))).filter((f) => runBox.ids.includes(f.id)).map((f) => f.text).join(' '));
    const st = () => w.eval(() => {
      const a = window.__ls, p = a.doc.pages[0];
      const texts = p.objects.filter((o) => o.kind === 'text').map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join(' '));
      return { cur: a.doc.pages.indexOf(a.current) + 1, zoom: a.zoom, tool: a.tool, objs: p.objects.length, layers: p.layers.length, texts, focus: document.activeElement?.id || document.activeElement?.className || document.activeElement?.tagName, ed: !!a.editor.active };
    });
    const centre = (sel) => w.eval((sel) => { const e = document.querySelector(sel); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
    const clickSel = async (sel) => { const c = await centre(sel); await w.win.mouse.click(c.x, c.y); };
    const settle = async () => { await w.eval(() => ((window.__ls.textDelay = 0), (window.__ls.textMatchDelay = 0))); await w.win.waitForTimeout(1900); await w.idle(300); };
    const problems = [];
    let n = 0;
    const gutterAt = () => w.eval((y) => { const a = window.__ls, r = a.views.get(a.doc.pages[0]).el.getBoundingClientRect(), c = a.toClient(0, 0, y); return { x: r.left - 20, y: c.y }; }, L.y + L.h / 2);
    // each control: what to do once the click waits, and how to tell it did its job
    const controls = {
      'toolbar field': { act: async () => { await clickSel('#nav-page-box'); await w.win.keyboard.type('1'); await w.win.waitForTimeout(1700); const f = (await st()).focus; await w.win.keyboard.type('2'); await w.win.keyboard.press('Enter'); return f === 'nav-page-box' ? null : 'focus left the field: ' + f; }, ok: (b, a) => a.cur === 12 || `page ${a.cur}, not 12` },
      'Next page button': { act: async () => { await clickSel('#page-nav .pg-step[data-step="1"]'); await w.win.waitForTimeout(200); await w.win.keyboard.press('Space'); await w.win.keyboard.type('X'); }, ok: (b, a) => a.cur > b.cur || `page ${a.cur} after ${b.cur}` },
      'Zoom In button': { act: async () => { await clickSel('[data-cmd="zoomIn"]'); await w.win.waitForTimeout(200); await w.win.keyboard.press('Space'); await w.win.keyboard.type('X'); }, ok: (b, a) => a.zoom > b.zoom || 'no zoom' },
      'Undo button': { act: async () => { await clickSel('[data-cmd="undo"]'); await w.win.waitForTimeout(200); await w.win.keyboard.press('Space'); await w.win.keyboard.type('X'); }, ok: () => true },
      'tool button': { act: async () => { await clickSel('.tool[data-tool="lasso"]'); await w.win.waitForTimeout(200); await w.win.keyboard.press('Space'); await w.win.keyboard.type('X'); }, ok: (b, a) => a.tool === 'lasso' || 'tool ' + a.tool },
      Find: { act: async () => { await w.eval(() => window.__ls.run('search.find')); await w.win.waitForTimeout(1700); await w.win.keyboard.type('nursing'); await w.win.keyboard.press('Enter'); }, ok: (b, a) => true },
      'a gutter press': { act: async () => { const g = await gutterAt(); await w.win.mouse.click(g.x, g.y); await w.win.waitForTimeout(200); await w.win.keyboard.type('X'); }, ok: () => true },
      'a menu-bar command': { act: async () => { await w.app.evaluate(({ Menu, BrowserWindow }) => { const m = Menu.getApplicationMenu().items.find((x) => x.label === 'View'); m.submenu.items.find((i) => i.label.startsWith('Zoom In')).click(undefined, BrowserWindow.getAllWindows()[0]); }); await w.win.waitForTimeout(200); await w.win.keyboard.press('Space'); await w.win.keyboard.type('X'); }, ok: (b, a) => a.zoom > b.zoom || 'no zoom' },
    };
    // (the stage the click waits in: its page text still loading, or its font being matched)
    const stages = process.env.P299_STAGE ? [process.env.P299_STAGE] : ['loading', 'matching'];
    for (const stage of stages) for (const where of ['in view', 'scrolled away', 'tab switched']) {
      for (const [name, c] of Object.entries(controls)) {
        for (const keys of ['ZQ', '']) {
          if (name === 'a gutter press' && where !== 'in view') continue; // (the gutter beside page 1)
          const what = `${name}, ${keys ? 'with keys' : 'no keys'}, ${where}, ${stage}`;
          // back to a clean start: page 1 in view, Text, 100%
          await w.eval(() => { window.__ls.run('search.close'); window.__ls.setZoom(1); window.__ls.scrollToPage(window.__ls.doc.pages[0], false); });
          await w.tool('text');
          await w.idle(300);
          await w.eval((stage) => (stage === 'loading' ? (window.__ls.textDelay = 1500) : (window.__ls.textMatchDelay = 1500)), stage);
          const c0 = await w.pt(0, L.x + L.w * 0.3, L.y + L.h / 2);
          await w.win.mouse.click(c0.x, c0.y);
          if (keys) await w.win.keyboard.type(keys);
          await w.win.waitForTimeout(stage === 'matching' ? 300 : 100); // (matching: once the text is read)
          if (where === 'scrolled away') await w.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[10], false));
          const before = await st();
          const err = await c.act();
          if (where === 'tab switched') { await w.win.keyboard.press('Control+Tab'); await w.idle(400); await w.win.keyboard.press('Control+Tab'); await w.idle(400); }
          await settle();
          const after = await st();
          if (err) problems.push(`${what}: ${err}`);
          const job = c.ok(before, after);
          if (job !== true) problems.push(`${what}: the control did not act: ${job}`);
          if (after.ed) problems.push(`${what}: an editor is still open`);
          const made = after.texts.filter((t) => !before.texts.includes(t));
          if (keys) {
            if (name === 'Undo button') {
              // (the button's Undo took back the edit the click committed just before it)
              if (made.length) problems.push(`${what}: the Undo left ${JSON.stringify(made)}`);
            } else {
              const t = made.find((x) => x.includes('ZQ'));
              if (!t || made.length !== 1) problems.push(`${what}: the click's keys not committed once: ${JSON.stringify(made)}`);
              else {
                const i = norm(t).indexOf('ZQ');
                if (norm(t).replace('ZQ', '') !== runText) problems.push(`${what}: other keys in the edit: ${t.slice(0, 120)}`);
                if (!(i > 3 && i < norm(t).length - 6)) problems.push(`${what}: the keys not at the click: ${t.slice(0, 120)}`);
              }
              // (the edit taken back for the next case: Find closed and the page focused first,
              // or Undo acts on the focused field)
              await w.eval(() => { window.__ls.run('search.close'); document.activeElement?.blur?.(); document.getElementById('viewport').focus(); window.__ls.run('undo'); });
              await w.idle(300);
            }
          } else if (name !== 'Undo button' && (after.objs !== before.objs || after.layers !== before.layers)) problems.push(`${what}: the page changed with no keys typed`);
          n++;
        }
      }
    }
    // the click's keys, the page scrolled away, then Escape: the keys at the click
    {
      await w.eval(() => { window.__ls.run('search.close'); window.__ls.setZoom(1); window.__ls.scrollToPage(window.__ls.doc.pages[0], false); });
      await w.tool('text');
      await w.idle(300);
      const before = await st();
      await w.eval(() => (window.__ls.textDelay = 1500));
      const c0 = await w.pt(0, L.x + L.w * 0.3, L.y + L.h / 2);
      await w.win.mouse.click(c0.x, c0.y);
      await w.win.keyboard.type('ZXQ');
      await w.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[10], false));
      await w.win.keyboard.press('Escape');
      await settle();
      const t = (await st()).texts.filter((x) => !before.texts.includes(x)).find((x) => x.includes('ZXQ'));
      const i = t ? t.indexOf('ZXQ') : -1;
      if (!(i > 3 && i < t.length - 7)) problems.push(`scrolled away, then Escape: the keys not at the click: ${t}`);
    }
    console.log(`waiting click matrix: ${n} cases, ${problems.length} problems`);
    assert(!problems.length, 'a waiting Text click and a control outside the page: ' + problems.join('; '));
    const e22 = w.errors();
    await w.close();
    assert(!e22.length, 'console errors: ' + e22.join('\n'));
  }
  if (on(23)) {
    const w = await launch(await makeBig(TMP + 'big40v.pdf', 40, { scanEvery: 0 }));
    await w.tool('text');
    await w.idle(300);
    const p0 = await w.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current) + 1);
    await w.eval(() => document.querySelector('#page-nav .pg-step[data-step="1"]').focus());
    await w.win.keyboard.press('Space');
    await w.idle(300);
    const r = await w.eval(() => ({ cur: window.__ls.doc.pages.indexOf(window.__ls.current) + 1, pan: window.__ls.spaceDown || document.getElementById('viewport').classList.contains('panning') }));
    assert(r.cur === p0 + 1 && !r.pan, 'Space on the focused Next page button presses it, nothing pans: ' + JSON.stringify({ p0, ...r }));
    const e23 = w.errors();
    await w.close();
    assert(!e23.length, 'console errors: ' + e23.join('\n'));
  }
  if (on(24)) {
    const w = await launch(await makeBig(TMP + 'big40v.pdf', 40, { scanEvery: 0 }));
    await w.tool('text');
    await showPage(w, 0);
    const L = (await w.eval(() => window.__lsEditBoxes.lines(0))).filter((l) => l.w > 300).sort((a, b) => a.y - b.y)[2];
    const cur = () => w.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current) + 1);
    const problems = [];
    const pending = async () => {
      await w.eval(() => { window.__ls.goToPage(1); document.getElementById('viewport').focus(); });
      await w.idle(300);
      await w.eval(() => (window.__ls.textMatchDelay = 1500));
      const c0 = await w.pt(0, L.x + L.w * 0.3, L.y + L.h / 2);
      await w.win.mouse.click(c0.x, c0.y);
      await w.win.keyboard.type('ZQ');
      await w.win.waitForTimeout(300);
    };
    const settle = async () => { await w.eval(() => (window.__ls.textMatchDelay = 0)); await w.win.waitForTimeout(1900); await w.idle(300); };
    const undoEdit = async () => { await w.eval(() => { document.activeElement?.blur?.(); document.getElementById('viewport').focus(); window.__ls.run('undo'); }); await w.idle(300); };
    for (const id of ['nav-page-box']) {
      const fc = await w.eval((id) => { const r = document.getElementById(id).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, id);
      // a draft equal to the current page
      await pending();
      await w.win.mouse.click(fc.x, fc.y);
      await w.win.keyboard.type('1');
      await w.win.waitForTimeout(1700); // (the commit)
      await w.eval(() => document.getElementById('viewport').scrollBy(0, 900));
      await w.idle(300);
      await w.win.keyboard.type('2');
      await w.win.keyboard.press('Enter');
      await settle();
      if ((await cur()) !== 12) problems.push(`${id}: draft "1" equal to the page, commit, scroll, "2", Enter: page ${await cur()}, not 12`);
      await undoEdit();
      // an arrow step, then typing while the step waits for the edit
      await pending();
      await w.win.mouse.click(fc.x, fc.y);
      await w.win.keyboard.press('ArrowDown');
      await w.win.keyboard.type('3');
      await w.win.waitForTimeout(1700);
      await w.win.keyboard.type('2');
      await w.win.keyboard.press('Enter');
      await settle();
      if ((await cur()) !== 32) problems.push(`${id}: ArrowDown, "3", the step lands, "2", Enter: page ${await cur()}, not 32`);
      await undoEdit();
    }
    // Next twice while the edit waits: two pages
    await pending();
    const nx = await w.eval(() => { const r = document.querySelector('#page-nav .pg-step[data-step="1"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await w.win.mouse.click(nx.x, nx.y);
    await w.win.mouse.click(nx.x, nx.y);
    await settle();
    if ((await cur()) !== 3) problems.push(`Next twice during the edit: page ${await cur()}, not 3`);
    assert(!problems.length, 'the page fields while a text edit finishes: ' + problems.join('; '));
    const e24 = w.errors();
    await w.close();
    assert(!e24.length, 'console errors: ' + e24.join('\n'));
  }
};
