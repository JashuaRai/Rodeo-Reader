// Typing while editing text must never switch tools, even if the text box
// lost focus (clicked a panel field, or typed before the editor opened).
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  const Y = (y) => 792 - y;
  const tool = () => t.eval(() => window.__ls.tool);
  await t.tool('text');
  await t.click(0, 130, Y(607));
  assert(await t.eval(() => !!document.activeElement.closest('.text-editor')), 'editor has focus after opening');
  // focus drifts away (e.g. a panel control, a toolbar button)
  await t.eval(() => document.activeElement.blur());
  await t.type('slvmbwh');
  assert((await tool()) === 'text', 'tool keys switched tool while editing: ' + (await tool()));
  const txt = (await t.editorText()).join('\n');
  assert(txt.includes('slvmbwh'), 'letters went into the text: ' + txt);
  await t.key('Escape');
  // editor closed: tool keys work again
  await t.key('v');
  assert((await tool()) === 'move', 'v switches to move when not editing');
  console.log(t.errors().join('\n'));
  await t.close();
};
