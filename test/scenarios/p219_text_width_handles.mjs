// Width handles as drags under the app's rules. Move tool: a selected text
// object has side handles; dragging one shows the re-wrapped text over the
// page while the document stays as it was, and the release commits it as one
// undo step; Escape drops the preview. A box of fixed lines keeps its hard
// line ends at any width (the user's resize request, p320). In the open editor the side
// handle is a drag too: other keys wait while it is live and Escape puts the
// width back.
import { assert, FIX, truth, shown, select, commitSame, objLines } from './lib_reflow.mjs';

const handle = (t, sel) => t.eval((sel) => { const b = document.querySelector(sel)?.getBoundingClientRect(); return b && { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }; }, sel);
const joined = (lines) => lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim();

export default async ({ launch }) => {
  const T = (await truth()).p1;
  const t = await launch(FIX);
  const Y = (y) => 792 - y;
  const z = await t.eval(() => window.__ls.zoom);
  await t.tool('text');
  // a committed paragraph and a committed box of fixed lines
  await t.click(0, 100, Y(T.ragged[1].y));
  assert(await select(t, 'meeting.', 8), 'caret');
  await t.type(' Thanks.');
  const { id: para } = await commitSame(t, 0, 'paragraph');
  await t.click(0, 420, Y(T.address[2].y));
  assert(await select(t, 'Suite 400', 9), 'caret');
  await t.type('X');
  const { id: addr } = await commitSame(t, 0, 'address');
  assert(!(await objLines(t, 0, addr)).wrap, 'the address is a box of fixed lines');

  await t.tool('move');
  const state = () => t.eval(() => { const p = window.__ls.doc.pages[0]; return { objects: p.objects, n: window.__ls.history.undoStack.length }; });
  const objs = () => t.eval(() => window.__ls.doc.pages[0].objects);

  // --- paragraph: narrower; the document is unchanged until the release ---
  await t.click(0, 100, Y(T.ragged[2].y));
  const before = await objLines(t, 0, para);
  let h = await handle(t, '.sel-box .h.e');
  assert(h, 'width handle shown on a text object');
  const sameObjects = () => t.eval(() => window.__lsObjs === window.__ls.doc.pages[0].objects);
  await t.eval(() => (window.__lsObjs = window.__ls.doc.pages[0].objects));
  const undo0 = await t.eval(() => window.__ls.history.undoStack.length);
  await t.win.mouse.move(h.x, h.y);
  await t.win.mouse.down();
  await t.win.mouse.move(h.x - 90 * z, h.y + 3, { steps: 4 });
  await t.eval(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  assert(await t.eval(() => !!document.querySelector('.wrap-preview')), 'the new layout is previewed');
  assert(await sameObjects(), 'the document is unchanged while the button is down');
  await t.win.mouse.up();
  await t.idle();
  let after = await objLines(t, 0, para);
  assert(Math.abs(after.wrap - (before.wrap - 90)) < 0.6 && after.lines.length > before.lines.length && joined(after.lines) === joined(before.lines), `re-wrapped narrower: ${before.wrap} -> ${after.wrap}, ${before.lines.length} -> ${after.lines.length} lines`);
  assert(!(await t.eval(() => document.querySelector('.wrap-preview'))), 'preview gone');
  const lay = await t.eval(async (id) => {
    const { layoutText } = await import('./js/render.js');
    const o = window.__ls.doc.pages[0].objects.find((x) => x.id === id);
    return { x: o.x, lines: layoutText(o).lines.map((l) => [l.x, l.width]) };
  }, para);
  assert(Math.abs(lay.x - 72) < 0.1 && lay.lines.every(([x, w]) => x + w <= 72 + after.wrap + 0.01), 'left edge kept, lines inside: ' + JSON.stringify(lay));
  assert((await t.eval(() => window.__ls.history.undoStack.length)) === undo0 + 1, 'one undo step');
  await t.key('Meta+z');
  assert((await objLines(t, 0, para)).wrap === before.wrap, 'undo puts the width back');
  await t.key('Meta+Shift+z');

  // --- Escape during the drag: nothing changes ---
  await t.eval(() => (window.__lsObjs = window.__ls.doc.pages[0].objects));
  h = await handle(t, '.sel-box .h.e');
  await t.win.mouse.move(h.x, h.y);
  await t.win.mouse.down();
  await t.win.mouse.move(h.x + 60 * z, h.y, { steps: 3 });
  await t.eval(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await t.win.keyboard.press('Escape');
  await t.win.mouse.up();
  await t.idle();
  assert(await sameObjects(), 'Escape: the document is as it was');
  assert(!(await t.eval(() => document.querySelector('.wrap-preview'))), 'Escape: preview gone');
  assert(await t.eval((id) => window.__ls.views.get(window.__ls.doc.pages[0]).objEls.get(id)?.el.style.visibility !== 'hidden', para), 'Escape: the object shows again');

  // --- a box of fixed lines, wider: every line stays a hard line; narrower than a line, it wraps; wider again, it unwraps ---
  await t.click(0, 420, Y(T.address[1].y));
  const a0 = await objLines(t, 0, addr);
  h = await handle(t, '.sel-box .h.e');
  await t.win.mouse.move(h.x, h.y);
  await t.win.mouse.down();
  await t.win.mouse.move(h.x + 200 * z, h.y, { steps: 4 });
  await t.win.mouse.up();
  await t.idle();
  const a1 = await objLines(t, 0, addr);
  const texts = (o) => JSON.stringify(o.lines.map((l) => l.text));
  // (not past the page's edge: its handle stays in reach)
  assert(a1.wrap > 140 && a1.wrap < 212 && texts(a1) === texts(a0) && !a1.lines.some((l) => l.soft), 'fixed lines stay as they are: ' + JSON.stringify(a1));
  const drag = async (dx) => {
    h = await handle(t, '.sel-box .h.e');
    await t.win.mouse.move(h.x, h.y);
    await t.win.mouse.down();
    await t.win.mouse.move(h.x + dx * z, h.y, { steps: 4 });
    await t.win.mouse.up();
    await t.idle();
    return objLines(t, 0, addr);
  };
  const a2 = await drag(-120);
  assert(a2.lines.some((l) => l.soft) && a2.lines.filter((l) => !l.soft).length === a0.lines.length && joined(a2.lines) === joined(a0.lines), 'narrower than a line: it wraps, the hard ends stay: ' + JSON.stringify(a2));
  const a3 = await drag(120);
  assert(texts(a3) === texts(a0) && !a3.lines.some((l) => l.soft), 'wider again: it unwraps: ' + JSON.stringify(a3));

  // --- the editor's side handle is a drag: keys wait, Escape puts the width back ---
  await t.tool('text');
  await t.click(0, 300, Y(T.center[1].y));
  const s0 = await shown(t);
  h = await handle(t, '.text-box .ed-h.e');
  await t.win.mouse.move(h.x, h.y);
  await t.win.mouse.down();
  await t.win.mouse.move(h.x + 40 * z, h.y, { steps: 3 });
  const s1 = await shown(t);
  await t.win.keyboard.press('Meta+b');
  await t.win.keyboard.type('Q');
  await t.win.keyboard.press('Escape');
  await t.win.mouse.up();
  await t.idle();
  const s2 = await shown(t);
  assert(s1.wrap > s0.wrap + 30, 'live while dragging');
  assert(s2 && Math.abs(s2.wrap - s0.wrap) < 0.01, 'Escape put the width back: ' + JSON.stringify([s0.wrap, s2?.wrap]));
  assert(JSON.stringify(s2.lines) === JSON.stringify(s0.lines), 'keys during the drag did nothing: ' + JSON.stringify(s2.lines));
  await t.key('Escape');
  console.log(t.errors().join('\n'));
  await t.close();
};
