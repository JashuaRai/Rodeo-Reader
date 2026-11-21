// What the user takes out leaves nothing on screen: a paragraph opened, emptied (⌘A,
// Delete) and committed shows plain paper with no box, and Undo brings text and box back;
// a deleted text object and a lassoed-away paragraph leave no box. A press on a block's
// outline picks it (stronger box, no editor); Delete removes it in one Undo step with the
// same pixels as open, select all, delete, commit; Escape and a click elsewhere let go.
import { assert, near, boxesOf, showPage } from './lib_editboxes.mjs';

const snap = (t, i, key) => t.eval(async ([i, key]) => {
  const { renderComposite } = await import('./js/render.js');
  const c = await renderComposite(window.__ls.doc.pages[i], 2);
  (window.__snaps ||= {})[key] = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
}, [i, key]);
const differ = (t, a, b) => t.eval(([a, b]) => { const x = window.__snaps[a], y = window.__snaps[b]; let n = 0; for (let k = 0; k < x.length; k += 4) if (Math.abs(x[k] - y[k]) + Math.abs(x[k + 1] - y[k + 1]) + Math.abs(x[k + 2] - y[k + 2]) > 30) n++; return n; }, [a, b]);
// dark pixels inside a page-unit box (2 px a unit)
const ink = (t, i, b) => t.eval(async ([i, b]) => {
  const { renderComposite } = await import('./js/render.js');
  const c = await renderComposite(window.__ls.doc.pages[i], 2), g = c.getContext('2d');
  const d = g.getImageData(Math.floor(b.x * 2), Math.floor(b.y * 2), Math.ceil(b.w * 2), Math.ceil(b.h * 2)).data;
  let n = 0;
  for (let k = 0; k < d.length; k += 4) if (d[k] + d[k + 1] + d[k + 2] < 600) n++;
  return n;
}, [i, b]);
const overlaps = (boxes, r) => boxes.filter((b) => b.x < r.x + r.w - 1 && r.x + 1 < b.x + b.w && b.y < r.y + r.h - 1 && r.y + 1 < b.y + b.h);
const histDepth = (t) => t.eval(() => window.__ls.history.undoStack.length);

export default async ({ launch }) => {
  const t = await launch('test/fixtures/clean_mixed.pdf');
  await t.tool('text');
  const P = 1;
  const orig = await showPage(t, P);
  await snap(t, P, 'orig');
  const para = orig.find((b) => b.kind === 'text' && b.h > 60);
  const objs0 = await t.eval((i) => window.__ls.doc.pages[i].objects.length, P);
  assert((await ink(t, P, para)) > 500, 'the paragraph has ink to start with');

  // 1. open, select all, delete, commit: plain paper, no box; Undo brings both back
  await t.click(P, para.x + 20, para.y + 6);
  await t.win.keyboard.press('Meta+a');
  await t.win.keyboard.press('Backspace');
  await t.key('Escape');
  let now = await boxesOf(t, P);
  assert((await t.eval((i) => window.__ls.doc.pages[i].objects.length, P)) === objs0, 'no empty text object left');
  assert(!overlaps(now, para).length, 'no box where the paragraph was: ' + JSON.stringify(overlaps(now, para)));
  const left = await ink(t, P, para);
  assert(left < 5, 'plain paper where the paragraph was (dark pixels ' + left + ')');
  const marks = await t.eval((i) => [...window.__ls.views.get(window.__ls.doc.pages[i]).inner.querySelectorAll('.text-hover:not([hidden]), .text-box, .editor-wrap')].length, P);
  assert(marks === 0, 'no hover outline, editor frame or placeholder left: ' + marks);
  await snap(t, P, 'emptied');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);
  now = await boxesOf(t, P);
  assert(now.some((b) => near(b, para)) && now.length === orig.length, 'Undo: the box is back');
  await snap(t, P, 'undone');
  assert((await differ(t, 'orig', 'undone')) === 0, 'Undo: the text is back, pixel for pixel');

  // 2. a press on the outline picks the block; Escape and a click elsewhere let it go
  const z = await t.eval(() => window.__ls.zoom);
  const edge = { x: para.x - 3 / z, y: para.y + para.h / 2 };
  await t.click(P, edge.x, edge.y);
  let pk = await t.eval(() => window.__lsEditBoxes.picked());
  assert(pk && near(pk, para) && !(await t.eval(() => !!window.__ls.editor.active)), 'outline press: the block is picked, no editor: ' + JSON.stringify(pk));
  assert(await t.eval((i) => !!window.__ls.views.get(window.__ls.doc.pages[i]).inner.querySelector('.eb-layer .eb-picked'), P), 'the picked box has the stronger style');
  await t.key('Escape');
  assert(!(await t.eval(() => window.__lsEditBoxes.picked())), 'Escape lets it go');
  await t.click(P, edge.x, edge.y);
  await t.click(P, 590, 780); // blank paper far from any block: a new box, empty, goes again
  await t.key('Escape');
  assert(!(await t.eval(() => window.__lsEditBoxes.picked())), 'a click elsewhere lets it go');
  // 3. Delete removes it: one Undo step, the same pixels as open / select all / delete / commit
  await t.click(P, edge.x, edge.y);
  const d0 = await histDepth(t);
  await t.key('Delete');
  await t.idle(300);
  now = await boxesOf(t, P);
  assert((await histDepth(t)) === d0 + 1, 'one Undo step');
  assert(!overlaps(now, para).length && (await t.eval((i) => window.__ls.doc.pages[i].objects.length, P)) === objs0, 'Delete: no box, no object');
  await snap(t, P, 'deleted');
  assert((await differ(t, 'emptied', 'deleted')) === 0, 'Delete on a picked block = open, select all, delete, commit (pixels)');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);
  await snap(t, P, 'undone2');
  assert((await differ(t, 'orig', 'undone2')) === 0 && (await boxesOf(t, P)).length === orig.length, 'Undo: block and box back');

  // 4. a text object: picked by its outline, Backspace removes it; a deleted object leaves no box
  await t.click(P, 300, 760);
  await t.type('A typed note');
  await t.key('Escape');
  const ob = await t.eval((i) => { const o = window.__ls.doc.pages[i].objects.at(-1); return { id: o.id, x: o.x, y: o.y, w: o.w, h: o.h }; }, P);
  assert((await boxesOf(t, P)).some((b) => b.obj === ob.id), 'the typed note has a box');
  await t.click(P, ob.x + ob.w + 3 / z, ob.y + ob.h / 2);
  pk = await t.eval(() => window.__lsEditBoxes.picked());
  assert(pk?.obj === ob.id, 'outline press on the note picks it: ' + JSON.stringify(pk));
  await t.key('Backspace');
  await t.idle(300);
  assert(!(await t.eval(([i, id]) => window.__ls.doc.pages[i].objects.some((o) => o.id === id), [P, ob.id])) && !(await boxesOf(t, P)).some((b) => b.obj === ob.id), 'Backspace: the note and its box are gone');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);
  assert((await boxesOf(t, P)).some((b) => b.obj === ob.id), 'Undo: the note and its box back');
  await t.tool('move');
  await t.click(P, ob.x + 4, ob.y + ob.h / 2);
  await t.eval(() => window.__ls.run('delete'));
  await t.idle(200);
  await t.tool('text');
  assert(!(await boxesOf(t, P)).some((b) => b.obj === ob.id), 'deleted with the Select tool: no box left');

  // 5. a paragraph lassoed away (marquee + Delete): no box over it
  const tight = orig.find((b) => b.kind === 'text' && b.y > para.y + para.h && b.h > 25);
  await t.tool('marquee');
  await t.drag(P, [[tight.x - 4, tight.y - 3], [tight.x + tight.w + 4, tight.y + tight.h + 3]]);
  await t.eval(() => window.__ls.run('delete'));
  await t.idle(300);
  await t.tool('text');
  now = await boxesOf(t, P);
  assert(!overlaps(now, tight).length, 'lassoed away: no box over it: ' + JSON.stringify(overlaps(now, tight)));
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
