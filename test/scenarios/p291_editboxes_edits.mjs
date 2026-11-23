// Show Editable Boxes after edits: an erased line gets no box and no marker, and a click
// there starts a new text box; a committed edit's lines give way to its object's
// box; Undo and Redo bring each state's boxes back; the open block has no box while the
// editor is open; zoom, rotate and reorder keep every box over its text.
import { assert, near, boxesOf, showPage, clickOpens, boxesOnScreen } from './lib_editboxes.mjs';

export default async ({ launch }) => {
  const t = await launch('test/fixtures/clean_mixed.pdf');
  await t.tool('text');
  const P = 1;
  const orig = await showPage(t, P);
  const lines = await t.eval((i) => window.__lsEditBoxes.lines(i), P);
  const key = (b) => b.map((x) => [x.kind, ...['x', 'y', 'w', 'h'].map((k) => x[k].toFixed(2))].join(' ')).join('|');
  console.log(`page ${P + 1}: ${orig.length} boxes, ${lines.length} lines`);

  // 1. open a paragraph: its box is hidden while the editor is open, the others stay
  const para = orig.find((b) => b.kind === 'text' && b.h > 30);
  const l0 = lines.find((l) => l.y >= para.y - 0.1 && l.y + l.h <= para.y + para.h + 0.1);
  await t.click(P, l0.x + 10, l0.y + l0.h / 2);
  const open = await boxesOf(t, P);
  assert(!open.some((b) => near(b, para)), 'the open paragraph has no box while it is edited');
  assert(open.length === orig.length - 1, `the other boxes stay while it is open (${open.length} vs ${orig.length})`);
  await t.key('End');
  await t.type(' More words.');
  await t.key('Escape');
  const edited = await boxesOf(t, P);
  const obj = await t.eval((i) => { const o = window.__ls.doc.pages[i].objects.at(-1); return { id: o.id, kind: o.kind }; }, P);
  assert(obj.kind === 'text', 'the edit committed a text object');
  const objBox = await t.eval(([i, id]) => { const o = window.__ls.doc.pages[i].objects.find((x) => x.id === id); return { x: o.x, y: o.y, w: o.w, h: o.h }; }, [P, obj.id]);
  assert(edited.some((b) => b.kind === 'text' && near(b, objBox, 0.5)), 'the committed text has its object box');
  assert(!edited.some((b) => near(b, para)), 'the paragraph’s old box is gone');
  const r = await clickOpens(t, P, objBox.x + 5, objBox.y + 5);
  assert(r.kind === 'object' && r.id === obj.id, 'a click inside the object box opens that object: ' + JSON.stringify(r));

  // 2. Undo / Redo
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);
  assert(key(await boxesOf(t, P)) === key(orig), 'Undo: the original boxes');
  await t.eval(() => window.__ls.run('redo'));
  await t.idle(300);
  assert(key(await boxesOf(t, P)) === key(edited), 'Redo: the edited boxes');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);

  // 3. erase a speck of a line (remove brush): that line gets no box and nothing else marks
  // it (the user took something out: it stays off); a click there starts a new text box
  const target = lines.find((l) => l.w > 200 && l.y > para.y + para.h + 5) || lines.find((l) => l.w > 200);
  await t.tool('heal');
  await t.drag(P, [[target.x + 30, target.y + target.h / 2], [target.x + 34, target.y + target.h / 2]]);
  await t.tool('text');
  const erased = await boxesOf(t, P);
  assert(!erased.some((b) => b.x <= target.x + 31 && target.x + 31 <= b.x + b.w && b.y <= target.y + target.h / 2 && target.y + target.h / 2 <= b.y + b.h), 'no box over the erased line: ' + JSON.stringify(erased));
  assert(erased.every((b) => b.kind === 'text' || b.kind === 'object'), 'no other kind of mark');
  const marks = await t.eval((i) => { const v = window.__ls.views.get(window.__ls.doc.pages[i]); return { title: v.el.title, layer: [...v.inner.querySelector('.eb-layer').children].map((e) => e.className) }; }, P);
  assert(!marks.title && marks.layer.every((c) => c === 'eb-text' || c === 'eb-object'), 'no tooltip, no dashed or other marker: ' + JSON.stringify(marks));
  const r2 = await clickOpens(t, P, target.x + target.w - 10, target.y + target.h / 2);
  assert(r2.kind === 'none', 'a click on the erased line opens nothing (w5-i: Edit Text makes no box): ' + JSON.stringify(r2));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);
  assert(key(await boxesOf(t, P)) === key(orig), 'Undo of the erase: the original boxes');

  // 4. zoom, rotate, reorder: every box over its text on screen
  const check = async (what) => {
    const s = await boxesOnScreen(t, P2());
    assert(s.n === s.boxes && s.n > 0 && s.worst < 1.5, `${what}: boxes on screen ${JSON.stringify(s)}`);
    return s;
  };
  let at = P;
  const P2 = () => at;
  await check('at 100%');
  for (const z of [2, 0.6]) {
    await t.eval((z) => window.__ls.setZoom(z), z);
    await t.idle(300);
    await showPage(t, at);
    console.log(`zoom ${z}:`, JSON.stringify(await check('zoom ' + z)));
  }
  await t.eval(() => window.__ls.setZoom(1));
  await t.eval((i) => (window.__ls.scrollToPage(window.__ls.doc.pages[i], false), window.__ls.run('rotatePage')), at);
  await t.idle(400);
  await showPage(t, at);
  console.log('rotated:', JSON.stringify(await check('rotated 90')));
  assert(key(await boxesOf(t, at)) === key(orig), 'rotated: the same boxes (page units)');
  await t.eval(() => window.__ls.run('undo'));
  await t.eval(() => window.__ls.movePagesTo([window.__ls.doc.pages[1]], window.__ls.doc.pages[0]));
  await t.idle(400);
  at = 0;
  await showPage(t, at);
  assert(key(await boxesOf(t, at)) === key(orig), 'reordered: the page keeps its boxes at its new place');
  console.log('reordered:', JSON.stringify(await check('reordered')));
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
