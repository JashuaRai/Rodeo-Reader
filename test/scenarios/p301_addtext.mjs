// W5-I Part 1: Add Text. A click places a new box with the caret in it; a drag draws a box of
// that width (it wraps); the tool stays Add Text after a commit; Escape with nothing open goes
// back to Edit Text; a click on a box the user made opens it; a click on the page's own text
// starts a new box there; the boxes show in this tool too; the style follows the last text.
import { assert } from './lib_blocks.mjs';
import { showPage, boxesOf } from './lib_editboxes.mjs';

const objs = (t, i = 0) => t.eval((i) => window.__ls.doc.pages[i].objects.map((o) => ({ id: o.id, x: o.x, y: o.y, w: o.w, wrap: o.wrap || 0, text: o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('|'), size: o.lines[0].runs[0].style.size })), i);

export default async ({ launch }) => {
  const t = await launch('test/fixtures/invoice.pdf');
  await t.tool('addtext');
  const boxes = await showPage(t, 0);
  assert(boxes.some((b) => b.kind === 'text'), 'the boxes show in Add Text');
  // a click on blank paper: a new box, the caret in it
  await t.click(0, 300, 700);
  assert(await t.eval(() => !!window.__ls.editor.active && document.activeElement?.closest('.text-editor') != null), 'a click opens a new box with the caret in it');
  await t.type('First note');
  await t.key('Escape');
  let o = await objs(t);
  assert(o.length === 1 && o[0].text === 'First note' && Math.abs(o[0].x - 300) < 2 && !o[0].wrap, 'the box is where the click was, growing: ' + JSON.stringify(o));
  assert(await t.eval(() => window.__ls.tool) === 'addtext', 'still Add Text after the commit');
  // a second click: another box (the tool stayed)
  await t.click(0, 300, 740);
  await t.type('Second');
  await t.key('Escape');
  o = await objs(t);
  assert(o.length === 2 && o[1].text === 'Second' && o[1].size === o[0].size, 'a second box, in the style of the last text: ' + JSON.stringify(o));
  // a drag draws a box of that width, which wraps
  const a = await t.pt(0, 80, 620), b = await t.pt(0, 220, 640);
  await t.win.mouse.move(a.x, a.y);
  await t.win.mouse.down();
  await t.win.mouse.move((a.x + b.x) / 2, a.y + 4, { steps: 4 });
  const frame = await t.eval(() => !!document.querySelector('.text-drag-box'));
  await t.win.mouse.move(b.x, b.y, { steps: 4 });
  await t.win.mouse.up();
  await t.idle();
  assert(frame, 'the box being drawn out shows');
  await t.type('A longer note that has to wrap inside the drawn box');
  await t.key('Escape');
  o = await objs(t);
  const d = o[2];
  assert(d && Math.abs(d.wrap - 140) < 2 && d.text.includes('|'), 'the drawn box has that width and wraps: ' + JSON.stringify(d));
  // a click on a box the user made opens it (caret at the click)
  await t.click(0, o[0].x + 10, o[0].y + 6);
  const ed = await t.eval(() => window.__ls.editor.active?.obj.id);
  assert(ed === o[0].id, 'a click on an earlier box opens that box');
  await t.key('End');
  await t.type('!');
  await t.key('Escape');
  assert((await objs(t))[0].text === 'First note!' && (await objs(t)).length === 3, 'typed into that box, nothing new');
  // a click on the page's own text: a new box at that point (the text is not opened)
  const L = await t.eval(() => window.__lsEditBoxes.lines(0).filter((l) => !l.consumed));
  const l = L.find((x) => x.w > 60);
  const layers0 = await t.eval(() => window.__ls.doc.pages[0].layers.length);
  await t.click(0, l.x + 20, l.y + l.h / 2);
  assert(await t.eval(() => window.__ls.editor.active && window.__ls.editor.active.fresh !== undefined), 'an editor opened');
  await t.type('Over');
  await t.key('Escape');
  o = await objs(t);
  assert(o.length === 4 && o[3].text === 'Over' && Math.abs(o[3].x - (l.x + 20)) < 2, 'a new box at the click on the page text: ' + JSON.stringify(o[3]));
  assert(await t.eval(() => window.__ls.doc.pages[0].layers.length) === layers0, 'the page text was not taken (no patch)');
  // the hover in Add Text: over the page's own text nothing (a click there makes a new box),
  // over a box the user made its outline (a click opens it)
  const hov = () => t.eval(() => !!document.querySelector('.text-hover:not([hidden])'));
  const l2 = L.find((x) => x !== l && x.w > 60 && Math.abs(x.y - l.y) > 20);
  await t.move(0, l2.x + 30, l2.y + l2.h / 2);
  await t.move(0, l2.x + 31, l2.y + l2.h / 2);
  await t.idle(200);
  assert(!(await hov()), 'Add Text: no hover over the page\u2019s own text');
  await t.move(0, o[0].x + 10, o[0].y + 6);
  await t.move(0, o[0].x + 11, o[0].y + 6);
  await t.idle(200);
  assert(await hov(), 'Add Text: a typed box is outlined under the pointer');
  // an empty box goes again unrecorded
  const u0 = await t.eval(() => window.__ls.history.undoStack.length);
  await t.click(0, 400, 760);
  await t.key('Escape');
  assert((await objs(t)).length === 4 && (await t.eval(() => window.__ls.history.undoStack.length)) === u0, 'an empty box leaves nothing, no undo step');
  // Escape with nothing open: back to Edit Text, which makes nothing on blank paper
  await t.key('Escape');
  assert(await t.eval(() => window.__ls.tool) === 'text', 'Escape with nothing open: Edit Text');
  await t.click(0, 400, 760);
  assert(!(await t.eval(() => window.__ls.editor.isOpen)) && (await objs(t)).length === 4, 'Edit Text: blank paper makes nothing');
  // Escape with a box open commits it and stays in Add Text
  await t.tool('addtext');
  await t.click(0, 420, 300);
  await t.type('Kept');
  await t.key('Escape');
  assert(await t.eval(() => window.__ls.tool) === 'addtext' && (await objs(t)).some((x) => x.text === 'Kept'), 'Escape with a box open: committed, still Add Text');
  // the page's own block can't be grabbed by its outline in Add Text, a typed box can
  await boxesOf(t, 0);
  const tb = (await t.eval(() => window.__lsEditBoxes.boxes(0))).find((x) => x.obj);
  const z = await t.eval(() => window.__ls.zoom);
  assert(await t.eval(([x, y]) => !!window.__lsBlocks.outlineAt(0, x, y), [tb.x + tb.w / 2, tb.y - 5 / z]), 'Add Text: a typed box has its outline');
  const pb = (await t.eval(() => window.__lsEditBoxes.boxes(0))).find((x) => x.ids);
  assert(!(await t.eval(([x, y]) => window.__lsBlocks.outlineAt(0, x, y), [pb.x + pb.w / 2, pb.y - 5 / z])), 'Add Text: the page’s own block has none');
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
