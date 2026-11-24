// New text with the Text tool: a click on empty paper makes a box that grows
// as you type (one line); a drag makes a box of the dragged width that wraps,
// shown while dragging. A drag released while the page is still loading
// keeps its width, and keys typed meanwhile land in the box.
import { assert, FIX, shown, commitSame, objLines } from './lib_reflow.mjs';

export default async ({ launch }) => {
  const t = await launch(FIX);
  await t.tool('addtext');
  const objs = () => t.eval(() => window.__ls.doc.pages[0].objects.length);
  const long = 'A new note typed on empty paper that is long enough to need several lines.';

  // click: auto width, one line
  await t.click(0, 120, 700); // (the whole line fits on the page: p404)
  let s = await shown(t);
  assert(s && !s.wrap, 'a click makes a growing box: ' + JSON.stringify(s));
  await t.type(long);
  s = await shown(t);
  assert(s.lines.length === 1 && s.lines[0].text === long, 'it stays one line: ' + JSON.stringify(s.lines));
  let { id } = await commitSame(t, 0, 'click box');
  assert((await objLines(t, 0, id)).lines.length === 1, 'committed one line');

  // drag: a box of that width that wraps, with a frame while dragging
  const a = await t.pt(0, 300, 640), b = await t.pt(0, 450, 655);
  await t.win.mouse.move(a.x, a.y);
  await t.win.mouse.down();
  await t.win.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 3 });
  await t.win.mouse.move(b.x, b.y, { steps: 3 });
  const frame = await t.eval(() => { const f = document.querySelector('.text-drag-box'); return f && f.getBoundingClientRect().width; });
  assert(frame > 100, 'the box shows while dragging: ' + frame);
  await t.win.mouse.up();
  await t.idle();
  assert(!(await t.eval(() => document.querySelector('.text-drag-box'))), 'the frame is gone after the release');
  s = await shown(t);
  assert(s && Math.abs(s.wrap - 150) < 0.6, 'a drag makes a 150-unit box: ' + JSON.stringify(s));
  await t.type(long);
  s = await shown(t);
  assert(s.lines.length >= 3 && s.lines.slice(0, -1).every((l) => l.soft), 'typing wraps inside it: ' + JSON.stringify(s.lines));
  ({ id } = await commitSame(t, 0, 'dragged box'));
  const o = await t.eval((id) => { const o = window.__ls.doc.pages[0].objects.find((x) => x.id === id); return { x: o.x, w: o.w, wrap: o.wrap }; }, id);
  assert(Math.abs(o.x - 300) < 0.6 && Math.abs(o.wrap - 150) < 0.6 && Math.abs(o.w - o.wrap) < 0.01, 'committed at the dragged place and width: ' + JSON.stringify(o));
  const n = await objs();
  await t.key('Meta+z');
  assert((await objs()) === n - 1, 'one undo removes the new box');

  // a mostly vertical drag is a click
  await t.drag(0, [[100, 740], [102, 770]]);
  s = await shown(t);
  assert(s && !s.wrap, 'a vertical drag makes a growing box: ' + JSON.stringify(s));
  await t.key('Escape');

  // released while the page is still loading: the width holds, typed keys land
  await t.eval(() => (window.__ls.textDelay = 900));
  const c = await t.pt(0, 80, 720), d = await t.pt(0, 200, 720);
  await t.win.mouse.move(c.x, c.y);
  await t.win.mouse.down();
  await t.win.mouse.move(d.x, d.y, { steps: 4 });
  await t.win.mouse.up();
  await t.type('Typed while it loads');
  assert(!(await t.eval(() => window.__ls.editor.isOpen)), 'still loading while typing');
  await t.idle();
  await t.eval(() => (window.__ls.textDelay = 0));
  s = await shown(t);
  assert(s && Math.abs(s.wrap - 120) < 0.6 && s.lines.map((l) => l.text).join('') === 'Typed while it loads', 'box from the drag, with the typed text: ' + JSON.stringify(s));
  ({ id } = await commitSame(t, 0, 'box dragged during a load'));
  console.log(t.errors().join('\n'));
  await t.close();
};
