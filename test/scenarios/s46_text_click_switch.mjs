// Text tool: while editing, one click on other text commits and opens it;
// a click on empty page only commits.
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/text_columns.pdf');
  await t.eval(() => (window.__ls.textCaretAtEnd = true)); // (written for the caret at the end of the text; w4-h puts it at the click, p296)
  await t.tool('text');
  await t.click(0, 80, 158);
  await t.type('X');
  const c = await t.pt(0, 150, 86); // "BLACK RED", a different block
  await t.win.mouse.click(c.x, c.y);
  await t.type('Y'); // typed right away, may still be loading
  await t.idle();
  assert(await t.eval(() => window.__ls.editor.isOpen), 'one click opened the other text');
  const txt = (await t.editorText()).join('\n');
  assert(txt === 'BLACK REDY', 'editing the clicked text: ' + JSON.stringify(txt));
  const objs = () => t.eval(() => window.__ls.doc.pages[0].objects.map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('\n')));
  assert((await objs()).some((s) => s.endsWith('second lineX')), 'first edit committed: ' + JSON.stringify(await objs()));
  // empty area: the edit commits; the click opens a box for what is typed
  // next, and with nothing typed no box is left behind
  await t.click(0, 400, 500);
  await t.key('Escape');
  assert(!(await t.eval(() => window.__ls.editor.isOpen)), 'Escape closes the empty box');
  assert((await objs()).length === 2, 'no new text box: ' + JSON.stringify(await objs()));
  // clicking an edited text object again reopens it in one click too
  await t.click(0, 80, 158);
  const left = await t.eval(() => {
    const r = document.querySelector('.ed-h.w').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await t.win.mouse.click(left.x, left.y);
  assert((await t.editorText())[0] === 'Left column first line', 'a handle click over blank paper keeps the editor open');
  const right = await t.pt(0, 210, 158);
  assert(await t.eval(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.ed-h.e'), right), 'the width handle is over the right column');
  await t.win.mouse.move(right.x, right.y);
  await t.win.mouse.down();
  await t.win.mouse.move(right.x + 20, right.y, { steps: 3 });
  assert(await t.eval(() => window.__ls.editor.active?.obj.wrap > 0), 'the overlapping handle still resizes');
  await t.win.keyboard.press('Escape');
  await t.win.mouse.up();
  assert((await t.editorText())[0] === 'Left column first line', 'cancelling the resize keeps the editor open');
  await t.click(0, 210, 158);
  assert((await t.editorText())[0] === 'Right column first line', 'switched to the right column: ' + JSON.stringify(await t.editorText()));
  await t.key('Escape');
  console.log(t.errors().join('\n'));
  await t.close();
};
