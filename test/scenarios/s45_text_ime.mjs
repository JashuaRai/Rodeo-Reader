// Escape / ⌘Enter while an input method is composing belong to the
// composition; they must not commit the text.
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  await t.tool('text');
  await t.click(0, 130, 792 - 607);
  const open = () => t.eval(() => window.__ls.editor.isOpen);
  const send = (init, onWindow) => t.eval(([init, onWindow]) => {
    const target = onWindow ? document.body : window.__ls.editor.active.el;
    target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  }, [init, onWindow]);
  await send({ key: 'Escape', isComposing: true });
  assert(await open(), 'Escape while composing committed the editor');
  await send({ key: 'Escape', keyCode: 229 });
  assert(await open(), 'Escape with keyCode 229 committed the editor');
  await send({ key: 'Enter', metaKey: true, isComposing: true });
  assert(await open(), '⌘Enter while composing committed the editor');
  // focus left the box: the window handler must ignore composition keys too
  await t.eval(() => document.activeElement.blur());
  await send({ key: 'Escape', isComposing: true }, true);
  assert(await open(), 'Escape while composing (window) committed the editor');
  await send({ key: 's', isComposing: true }, true);
  assert((await t.eval(() => window.__ls.tool)) === 'text', 'composition key switched tools');
  await t.eval(() => window.__ls.editor.active.el.focus());
  // a real composition (CDP), then Escape as the IME sends it
  const cdp = await t.win.context().newCDPSession(t.win);
  await cdp.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 229 });
  assert(await open(), 'Escape during a real composition committed the editor');
  await cdp.send('Input.insertText', { text: '日' });
  assert((await t.editorText()).join('').includes('日'), 'composition committed into the text');
  await t.key('Escape');
  assert(!(await open()), 'plain Escape still commits');
  console.log(t.errors().join('\n'));
  await t.close();
};
