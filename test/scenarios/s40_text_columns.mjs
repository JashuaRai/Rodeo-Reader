// Editing one column must not touch the column next to it, even when the
// gutter after a long line is narrower than a word space.
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/text_columns.pdf');
  // dark pixels of the page composite in a unit rect
  const ink = (r, objects = true) => t.eval(async ([r, objects]) => {
    const { renderComposite } = await import('./js/render.js');
    const s = 2, c = await renderComposite(window.__ls.doc.pages[0], s, { objects });
    const d = c.getContext('2d').getImageData(r[0] * s, r[1] * s, r[2] * s, r[3] * s).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 384) n++;
    return n;
  }, [r, objects]);
  const lines = await t.eval(async () => {
    const a = window.__ls;
    const m = await (await import('./js/textmodel.js')).getTextModel(a, a.doc.pages[0]);
    return m.lines.map((l) => l.text);
  });
  assert(!lines.some((s) => s.includes('Left') && s.includes('Right')), 'columns merged: ' + JSON.stringify(lines));
  const RIGHT2 = [203, 168, 140, 16], LEFT = [70, 150, 131, 34];
  const before = await ink(RIGHT2), leftBefore = await ink(LEFT);
  await t.tool('text');
  await t.click(0, 80, 158);
  const txt = await t.editorText();
  assert(JSON.stringify(txt) === JSON.stringify(['Left column first line', 'Left column second line']), 'edits the left column: ' + JSON.stringify(txt));
  await t.eval(() => document.execCommand('selectAll'));
  await t.key('Backspace');
  await t.key('Escape');
  const after = await ink(RIGHT2), leftAfter = await ink(LEFT);
  console.log('right column ink', before, '->', after, 'left', leftBefore, '->', leftAfter);
  assert(before > 100 && after > 0.95 * before, 'right column lost ink: ' + before + ' -> ' + after);
  assert(leftAfter < 0.05 * leftBefore, 'left column erased: ' + leftBefore + ' -> ' + leftAfter);
  console.log(t.errors().join('\n'));
  await t.close();
};
