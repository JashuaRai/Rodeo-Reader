// Text that grows past the paragraph's bottom extends the box downward and
// nothing else on the page moves; the box gets a warning tint while it covers
// content it didn't cover when it opened. The side handles change the wrap
// width and the text re-wraps live (the other side stays put); a handle drag
// that outlives the editor does nothing more. ⌘Z in the editor undoes typing.
import { assert, FIX, truth, shown, select, commitSame, objLines } from './lib_reflow.mjs';

const ink = (t, r) => t.eval(async (r) => {
  const { renderComposite } = await import('./js/render.js');
  const s = 2, c = await renderComposite(window.__ls.doc.pages[0], s, { objects: false });
  const d = c.getContext('2d').getImageData(r[0] * s, r[1] * s, r[2] * s, r[3] * s).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 384) n++;
  return n;
}, r);
const box = (t) => t.eval(() => {
  const a = window.__ls.editor.active, b = a.el.getBoundingClientRect();
  const p = a.view.toUnits(b.left, b.top), q = a.view.toUnits(b.right, b.bottom);
  return { x: p.x, y: p.y, right: q.x, bottom: q.y };
});
const handle = (t, side) => t.eval((side) => { const b = document.querySelector('.text-box .ed-h.' + side).getBoundingClientRect(); return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }; }, side);

export default async ({ launch }) => {
  const T = (await truth()).p1;
  const t = await launch(FIX);
  await t.tool('text');
  const Y = (y) => 792 - y;
  const footer = [70, Y(T.footer.y) - 8, 160, 11];
  const footerInk = await ink(t, footer);
  assert(footerInk > 50, 'footer drawn: ' + footerInk);

  // --- grows downward, tint on overlap, nothing else moves ---
  await t.click(0, 100, Y(T.over[0].y));
  await t.idle(200);
  let s = await shown(t);
  const b0 = await box(t);
  assert(s.lines.length === 3 && !s.overlap, 'opens without a warning: ' + JSON.stringify(s));
  assert(await select(t, 'footer.', 7), 'caret at the end');
  await t.type(' More words make the paragraph longer than it was before today.');
  await t.idle(200);
  s = await shown(t);
  const b1 = await box(t);
  assert(s.lines.length >= 4, 'wrapped onto more lines: ' + JSON.stringify(s.lines));
  assert(Math.abs(b1.y - b0.y) < 0.05 && Math.abs(b1.x - b0.x) < 0.05 && Math.abs(b1.right - b0.right) < 0.05 && b1.bottom > b0.bottom + 10, `box grew downward only: ${JSON.stringify(b0)} -> ${JSON.stringify(b1)}`);
  assert(s.overlap, 'tinted: the text now covers the footer');
  // the editor's own undo takes typing back (and the tint goes)
  for (let i = 0; i < 12 && (await shown(t)).lines.length > 3; i++) await t.key('Meta+z');
  await t.idle(200);
  s = await shown(t);
  assert(s.lines.length === 3 && s.lines[2].text === 'run into the footer.' && !s.overlap, '⌘Z in the editor undid the typing: ' + JSON.stringify(s));
  assert(await select(t, 'footer.', 7), 'caret at the end');
  await t.type(' More words make the paragraph longer than it was before today.');
  let { id } = await commitSame(t, 0, 'grown paragraph');
  assert(Math.abs((await ink(t, footer)) - footerInk) <= 2, 'the footer line itself is untouched');
  const o = await objLines(t, 0, id);
  assert(o.lines.length >= 4, 'committed longer: ' + o.lines.length);

  // --- side handles: narrower, live re-wrap, left edge fixed ---
  await t.click(0, 100, Y(T.ragged[1].y));
  s = await shown(t);
  const n0 = s.lines.length, w0 = s.wrap, bx = await box(t);
  let h = await handle(t, 'e');
  const z = await t.eval(() => window.__ls.zoom);
  await t.win.mouse.move(h.x, h.y);
  await t.win.mouse.down();
  await t.win.mouse.move(h.x - 80 * z, h.y + 5, { steps: 4 });
  s = await shown(t);
  assert(Math.abs(s.wrap - (w0 - 80)) < 0.5 && s.lines.length > n0, `narrower while dragging, re-wrapped live: ${w0} -> ${s.wrap}, ${n0} -> ${s.lines.length} lines`);
  await t.win.mouse.up();
  await t.idle();
  const bx2 = await box(t);
  assert(Math.abs(bx2.x - bx.x) < 0.05, 'left edge stayed');
  ({ id } = await commitSame(t, 0, 'after the handle drag'));
  let c = await objLines(t, 0, id);
  assert(Math.abs(c.wrap - s.wrap) < 0.01 && c.lines.length === s.lines.length, 'committed at the new width: ' + JSON.stringify(c).slice(0, 120));
  // undo restores the paragraph as it was; redo the new width
  await t.key('Meta+z');
  assert((await t.eval(() => window.__ls.doc.pages[0].objects.length)) === 1, 'one undo step for the width change');
  await t.key('Meta+Shift+z');

  // --- right-aligned: the west handle moves the left side, the right edge stays at 540 ---
  await t.click(0, 450, Y(T.right[1].y));
  s = await shown(t);
  const rw0 = s.wrap;
  h = await handle(t, 'w');
  await t.win.mouse.move(h.x, h.y);
  await t.win.mouse.down();
  await t.win.mouse.move(h.x - 60 * z, h.y, { steps: 3 });
  await t.win.mouse.up();
  await t.idle();
  s = await shown(t);
  assert(Math.abs(s.wrap - rw0 - 60) < 0.5 && s.lines.length < T.right.length, 'wider, fewer lines: ' + JSON.stringify(s));
  ({ id } = await commitSame(t, 0, 'right-aligned after the handle drag'));
  const right = await t.eval(async (id) => {
    const { layoutText } = await import('./js/render.js');
    return layoutText(window.__ls.doc.pages[0].objects.find((x) => x.id === id)).lines.map((l) => l.x + l.width);
  }, id);
  assert(right.every((r) => Math.abs(r - 540) < 0.6), 'right edge stayed: ' + JSON.stringify(right));

  // --- the editor closes in the middle of a handle drag: later moves do nothing ---
  await t.click(0, 300, Y(T.center[1].y));
  const before = await shown(t);
  h = await handle(t, 'e');
  await t.win.mouse.move(h.x, h.y);
  await t.win.mouse.down();
  await t.win.mouse.move(h.x + 10 * z, h.y, { steps: 2 });
  const mid = await shown(t);
  await t.eval(() => window.__ls.commitText());
  const committed = await t.eval(() => JSON.stringify(window.__ls.doc.pages[0].objects.at(-1).lines) + window.__ls.doc.pages[0].objects.at(-1).wrap);
  await t.win.mouse.move(h.x + 120 * z, h.y, { steps: 3 });
  await t.win.mouse.up();
  await t.idle();
  assert(!(await t.eval(() => window.__ls.editor.isOpen)), 'editor stays closed');
  assert(committed === (await t.eval(() => JSON.stringify(window.__ls.doc.pages[0].objects.at(-1).lines) + window.__ls.doc.pages[0].objects.at(-1).wrap)), 'moves after the commit changed nothing');
  assert(mid.wrap > before.wrap, 'the drag was live before the commit');
  console.log(t.errors().join('\n'));
  await t.close();
};
