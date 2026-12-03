// A clicked paragraph opens as one box at its own width; typing, deleting and
// pasting re-wrap it inside that width, keeping its alignment (justified with
// a ragged last line), first-line and hanging indents; hard line ends (an
// address block, list items) stay. Opening and committing without a change
// moves nothing; the committed object lays out exactly as the editor showed
// it; reopening shows the same lines; one edit is one undo step.
import { assert, FIX, truth, shown, caret, select, commitSame, objLines, scrollTo } from './lib_reflow.mjs';

const edges = (t, id) => t.eval(async (id) => {
  const { layoutText } = await import('./js/render.js');
  const o = window.__ls.doc.pages[0].objects.find((x) => x.id === id);
  return layoutText(o).lines.map((l) => ({ x: l.x, right: l.x + l.width, soft: !!l.soft }));
}, id);
const joined = (lines) => lines.map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim();
const clean = (t) => t.eval(() => ({ objects: window.__ls.doc.pages[0].objects.length, layers: window.__ls.doc.pages[0].layers.length }));

export default async ({ launch }) => {
  const T = (await truth()).p1;
  const t = await launch(FIX);
  await t.tool('text');
  const Y = (y) => 792 - y;

  // --- ragged paragraph: opens whole, as it was ---
  await t.click(0, 100, Y(T.ragged[0].y));
  let s = await shown(t);
  assert(s && s.blocks === 1, 'the paragraph opens as one box: ' + JSON.stringify(s));
  assert(s.lines.length === T.ragged.length && s.lines.every((l, i) => l.text.trimEnd() === T.ragged[i].text && l.soft === (i < T.ragged.length - 1)), 'opened with its own lines, wraps soft: ' + JSON.stringify(s.lines));
  assert(s.wrap > 290 && s.wrap < 300.5, 'wrap width is the column: ' + s.wrap);
  await t.key('Escape');
  assert(JSON.stringify(await clean(t)) === '{"objects":0,"layers":0}', 'no change, nothing left behind: ' + JSON.stringify(await clean(t)));

  // typing at the start pushes words down the lines
  await t.click(0, 100, Y(T.ragged[0].y));
  assert(await caret(t, 'The quarterly'), 'caret placed');
  await t.type('Yesterday, ');
  s = await shown(t);
  const before = joined(T.ragged);
  assert(joined(s.lines) === 'Yesterday, ' + before, 'typed text in place: ' + joined(s.lines).slice(0, 60));
  assert(s.lines.length >= T.ragged.length && s.lines[0].text.startsWith('Yesterday, The quarterly') && s.lines[0].text.length < T.ragged[0].text.length + 11, 'first line re-wrapped: ' + JSON.stringify(s.lines[0]));
  assert(s.lines.slice(0, -1).every((l) => l.soft) && !s.lines.at(-1).soft, 'all wraps soft: ' + JSON.stringify(s.lines.map((l) => l.soft)));
  let { id } = await commitSame(t, 0, 'ragged after typing');
  let o = await objLines(t, 0, id);
  assert(o.wrap === s.wrap && joined(o.lines) === 'Yesterday, ' + before, 'committed: ' + JSON.stringify(o).slice(0, 200));
  let e = await edges(t, id);
  assert(e.every((l) => l.x > 71.9 && l.x < 72.1 && l.right <= 72 + o.wrap + 0.01), 'lines inside the box: ' + JSON.stringify(e));
  // undo / redo: one step
  await t.key('Meta+z');
  assert(JSON.stringify(await clean(t)) === '{"objects":0,"layers":0}', 'one undo takes the whole edit back');
  await t.key('Meta+Shift+z');
  assert((await clean(t)).objects === 1, 'redo brings it back');

  // reopening shows the same lines; deleting the first line pulls the rest up
  await t.click(0, 100, Y(T.ragged[2].y));
  s = await shown(t);
  assert(JSON.stringify(s.lines.map((l) => l.text)) === JSON.stringify(o.lines.map((l) => l.text)), 'reopened with the committed lines: ' + JSON.stringify(s.lines));
  const n0 = s.lines.length;
  assert(await select(t, s.lines[0].text), 'select the first line');
  await t.key('Backspace');
  s = await shown(t);
  assert(s.lines.length === n0 - 1 && joined(s.lines) === joined(o.lines.slice(1)), 'lines pulled up after a delete: ' + JSON.stringify(s.lines));
  ({ id } = await commitSame(t, 0, 'ragged after deleting'));

  // pasting two lines: a hard break inside the paragraph, wraps around it
  await t.click(0, 100, Y(T.ragged[1].y));
  assert(await select(t, 'Staff training was'), 'select words');
  await t.eval(() => { window.__ls.testClip = { text: 'one\ntwo three' }; window.__ls.editor.active.el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true })); });
  s = await shown(t);
  const hard = s.lines.findIndex((l) => !l.soft);
  assert(s.blocks === 2 && s.lines[hard].text.endsWith('visit. one') && s.lines[hard + 1].text.startsWith('two three completed'), 'pasted break is hard: ' + JSON.stringify(s.lines));
  ({ id } = await commitSame(t, 0, 'ragged after pasting'));
  o = await objLines(t, 0, id);
  assert(o.lines.filter((l) => !l.soft).length === 2, 'committed with one hard break inside: ' + JSON.stringify(o.lines));

  // --- justified paragraph with a first-line indent ---
  await t.click(0, 100, Y(T.justified[1].y));
  s = await shown(t);
  assert(s.align === 'justify' && s.lines.length === T.justified.length && s.lines.every((l, i) => l.text.trimEnd() === T.justified[i].text), 'justified paragraph opens whole: ' + JSON.stringify(s));
  assert(s.lines[0].dx > 17.9 && s.lines[0].dx < 18.1 && s.lines.slice(1).every((l) => Math.abs(l.dx) < 0.1), 'first-line indent: ' + JSON.stringify(s.lines.map((l) => l.dx)));
  assert(await caret(t, 'keeps both'), 'caret');
  await t.type('really ');
  ({ id } = await commitSame(t, 0, 'justified after typing'));
  e = await edges(t, id);
  o = await objLines(t, 0, id);
  assert(e.length >= T.justified.length && Math.abs(e[0].x - 90) < 0.1 && e.slice(1).every((l) => Math.abs(l.x - 72) < 0.1), 'indent kept: ' + JSON.stringify(e.map((l) => l.x)));
  assert(e.slice(0, -1).every((l) => Math.abs(l.right - (72 + o.wrap)) < 0.6), 'wrapped lines stretched to both edges: ' + JSON.stringify(e.map((l) => l.right)));
  assert(e.at(-1).right < 72 + o.wrap - 20, 'last line ragged: ' + e.at(-1).right);

  // --- hanging indent: the list is one box, each item its own hard line; an item re-wraps
  // under its text, the items after it move down by the line it grew ---
  await t.click(0, 100, Y(T.list[1].y));
  s = await shown(t);
  assert(s.lines.length === T.list.length && s.blocks === 3 && s.lines.every((l, i) => l.text.trimEnd() === T.list[i].text && Math.abs(72 + l.dx - T.list[i].x) < 0.1 && l.soft === (i + 1 < T.list.length && T.list[i + 1].x > 72.1)), 'the whole list opens, its items hard lines: ' + JSON.stringify(s.lines));
  assert(await caret(t, 'number.', 7), 'caret at the end of item 1');
  await t.type(' It goes on long enough to need a third line.');
  ({ id } = await commitSame(t, 0, 'list item'));
  e = await edges(t, id);
  assert(e.length === T.list.length + 1 && e.every((l, i) => Math.abs(l.x - [72, 90, 90, 72, 72, 90][i]) < 0.1), 'hanging indent kept: ' + JSON.stringify(e));
  const items = await t.eval(() => window.__ls.doc.pages[0].objects.length);

  // --- address block: a longer line wraps without joining the hard line ends ---
  await t.click(0, 420, Y(T.address[1].y));
  s = await shown(t);
  assert(!s.wrap && s.blocks === 4 && s.lines.every((l, i) => l.text === T.address[i].text && !l.soft), 'address lines stay lines: ' + JSON.stringify(s));
  assert(await caret(t, 'Suite 400', 9), 'caret');
  await t.type(', Building B, North Wing');
  ({ id } = await commitSame(t, 0, 'address'));
  o = await objLines(t, 0, id);
  assert(o.lines.some((l) => l.soft) && o.lines[0].text === T.address[0].text && o.lines[1].text === T.address[1].text &&
    joined(o.lines.slice(2, -1)) === 'Suite 400, Building B, North Wing' && o.lines.at(-1).text === T.address.at(-1).text &&
    !o.lines.at(-2).soft, 'the extended address line wraps while the other lines keep their breaks: ' + JSON.stringify(o.lines));

  // --- right-aligned and centred paragraphs keep their edge / centre ---
  for (const [key, x, edge] of [['right', 450, (l) => l.right - 540], ['center', 300, (l) => (l.x + l.right) / 2 - 300]]) {
    await t.click(0, x, Y(T[key][1].y));
    s = await shown(t);
    assert(s.align === key && s.lines.length === T[key].length && s.lines.slice(0, -1).every((l) => l.soft), `${key} paragraph opens whole: ` + JSON.stringify(s));
    assert(await caret(t, T[key][0].text.slice(0, 8)), 'caret');
    await t.type('Every bit of ');
    ({ id } = await commitSame(t, 0, key));
    e = await edges(t, id);
    assert(e.length >= T[key].length && e.every((l) => Math.abs(edge(l)) < 0.6), `${key} edge kept: ` + JSON.stringify(e));
  }
  assert((await t.eval(() => window.__ls.doc.pages[0].objects.length)) === items + 3, 'one object per edited paragraph');
  await scrollTo(t, 0, 0);
  await t.shot('p210_reflow');
  console.log(t.errors().join('\n'));
  await t.close();
};
