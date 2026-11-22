// A pasted blank line stays one blank line after commit + reopen; real
// consecutive breaks are kept; reopened, the caret is after trailing blank
// lines.
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/text_columns.pdf');
  await t.eval(() => (window.__ls.textCaretAtEnd = true)); // (written for the caret at the end of the text; w4-h puts it at the click, p296)
  const parsed = await t.eval(async () => {
    const { parseEditor } = await import('./js/texteditor.js');
    const cases = [
      '<div><span>a</span></div><div><span><br></span></div><div><span>b</span></div>',
      '<div>a<br><br></div><div>b</div>',
      '<div>a<br>b</div>',
      '<div><span>a</span><span><br></span></div>',
    ];
    return cases.map((h) => {
      const el = document.createElement('div');
      el.innerHTML = h;
      document.body.appendChild(el);
      const out = parseEditor(el, { family: 'Helvetica', size: 12 }).map((l) => l.runs.map((r) => r.text).join(''));
      el.remove();
      return out;
    });
  });
  console.log(JSON.stringify(parsed));
  assert(JSON.stringify(parsed) === JSON.stringify([['a', '', 'b'], ['a', '', 'b'], ['a', 'b'], ['a']]), 'parser: ' + JSON.stringify(parsed));
  await t.tool('text');
  await t.click(0, 80, 158);
  await t.eval(() => document.execCommand('selectAll'));
  await t.eval(() => {
    window.__ls.testClip = { text: 'one\n\ntwo' };
    window.__ls.editor.active.el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true }));
  });
  console.log('pasted', JSON.stringify(await t.editorText()));
  await t.key('Escape');
  const stored = await t.eval(() => window.__ls.doc.pages[0].objects[0].lines.map((l) => l.runs.map((r) => r.text).join('')));
  assert(JSON.stringify(stored) === JSON.stringify(['one', '', 'two']), 'committed: ' + JSON.stringify(stored));
  await t.click(0, 80, 158);
  const reopened = await t.editorText();
  assert(JSON.stringify(reopened) === JSON.stringify(['one', '', 'two']), 'reopened: ' + JSON.stringify(reopened));
  await t.key('Escape');
  // reopened with trailing blank lines, the caret is at the very end
  await t.click(0, 80, 158);
  await t.eval(() => { const ed = window.__ls.editor.active.el; ed.focus(); getSelection().selectAllChildren(ed); document.execCommand('insertText', false, 'alpha\n\n'); });
  await t.key('Escape');
  await t.click(0, 80, 158);
  await t.type('X');
  const tail = await t.editorText();
  assert(JSON.stringify(tail) === JSON.stringify(['alpha', '', 'X']), 'typing after reopen: ' + JSON.stringify(tail));
  await t.key('Escape');
  console.log(t.errors().join('\n'));
  await t.close();
};
