// Keys, deletes, paste and IME text typed while the text is still loading
// ("Reading text…", "Reading text with OCR…") reach the editor in order once
// it opens; Backspace / ⌥Backspace past the typed text delete existing text.
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  // the scan types during the real OCR step; the PDF during a slowed load
  const input = async (file, x, y, wait, loading = true) => {
    const t = await launch(file);
    await t.eval(() => (window.__ls.textCaretAtEnd = true)); // (written for the caret at the end of the text; w4-h puts it at the click, p296)
    await t.tool('text');
    if (loading && !wait) await t.eval(() => (window.__ls.textDelay = 1500));
    const c = await t.pt(0, x, y);
    await t.win.mouse.click(c.x, c.y);
    if (loading) await t.win.waitForFunction((w) => !document.getElementById('busy').hidden && document.getElementById('busy-text').textContent.includes(w), wait);
    else await t.idle();
    const original = loading ? null : (await t.editorText()).join('\n');
    await t.win.keyboard.press('Backspace');
    await t.win.keyboard.press('Backspace');
    await t.type('sab');
    await t.win.keyboard.press('Backspace');
    await t.type('X');
    // pasted text (hidden runs use the private clipboard)
    await t.eval(() => {
      window.__ls.testClip = { text: 'P' };
      document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true }));
    });
    await t.win.keyboard.insertText('é'); // text committed by an input method
    // and a composition still open when the editor takes over
    const cdp = await t.win.context().newCDPSession(t.win);
    await cdp.send('Input.imeSetComposition', { text: 'かな', selectionStart: 2, selectionEnd: 2 });
    const busyText = await t.eval(() => document.getElementById('busy').hidden ? '' : document.getElementById('busy-text').textContent);
    if (loading) assert(busyText && !(await t.eval(() => window.__ls.editor.isOpen)), 'still loading while typing');
    await t.idle();
    const txt = (await t.editorText()).join('\n');
    console.log(file, busyText || 'loaded', JSON.stringify(txt.slice(-20)));
    assert((await t.eval(() => window.__ls.tool)) === 'text', 'tool switched');
    assert(!(await t.eval(() => document.querySelector('.type-ahead'))), 'type-ahead field removed');
    await t.key('Escape');
    console.log(t.errors().join('\n'));
    await t.close();
    return { original, txt };
  };
  const scan = ['test/fixtures/scanned.pdf', 120, 185, 'OCR'];
  const duringOCR = await input(...scan), open = await input(...scan, false);
  // OCR can group the same scan differently after a model change. Compare the
  // entire edit to the text that opens first, including both initial deletes.
  assert(open.original.length > 2 && open.txt === open.original.slice(0, -2) + 'saXPéかな', 'edit after OCR: ' + JSON.stringify(open));
  assert(duringOCR.txt === open.txt, 'type-ahead during OCR: ' + JSON.stringify(duringOCR.txt));
  const vector = await input('test/fixtures/text_columns.pdf', 80, 158, '');
  assert(vector.txt.endsWith('second lisaXPéかな'), 'vector type-ahead lost: ' + JSON.stringify(vector.txt));
  // edits at the boundary between typed and existing text, during the load
  // and after it, must come out the same
  const run = async (slow, keys) => {
    const t = await launch('test/fixtures/text_columns.pdf');
    await t.eval(() => (window.__ls.textCaretAtEnd = true)); // (written for the caret at the end of the text; w4-h puts it at the click, p296)
    await t.tool('text');
    if (slow) await t.eval(() => (window.__ls.textDelay = 1300));
    const c = await t.pt(0, 80, 158);
    await t.win.mouse.click(c.x, c.y);
    if (slow) await t.win.waitForFunction(() => !document.getElementById('busy').hidden);
    else await t.idle();
    const cdp = await t.win.context().newCDPSession(t.win);
    for (const k of keys) {
      if (k === 'ime') {
        await cdp.send('Input.imeSetComposition', { text: 'かな', selectionStart: 2, selectionEnd: 2 });
        await cdp.send('Input.insertText', { text: '仮名' });
      } else if (k === 'paste') {
        await t.eval(() => {
          window.__ls.testClip = { text: 'PASTE\nnew' };
          document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true }));
        });
      } else await (k.length === 1 ? t.type(k) : t.win.keyboard.press(k));
    }
    if (slow) assert(!(await t.eval(() => window.__ls.editor.isOpen)), 'typed during the load');
    await t.idle();
    const txt = (await t.editorText()).join('\n');
    await t.key('Escape');
    await t.close();
    return txt;
  };
  for (const [keys, want] of [
    [['X', 'Alt+Backspace', 'Y'], 'second Y'],
    [['X', 'Meta+Backspace', 'Y'], 'first line\nY'],
    [['X', 'Backspace', 'Y'], 'second lineY'],
    [['Delete', 'Y'], 'second lineY'],
    [['Alt+Backspace', 'Y'], 'second Y'],
    // caret moves
    [['A', 'B', 'C', 'ArrowLeft', 'Backspace', 'X'], 'lineAXC'],
    [['A', 'B', 'C', 'Shift+ArrowLeft', 'Shift+ArrowLeft', 'X'], 'lineAX'],
    [['A', 'Alt+ArrowLeft', 'X'], 'second XlineA'],
    [['Meta+ArrowLeft', 'X'], 'first line\nXLeft column second line'],
    [['Home', 'X', 'End', 'Y'], ''],
    [['ArrowUp', 'X'], ''],
    [['Shift+Alt+ArrowLeft', 'Backspace', 'Z'], 'second Z'],
    // keys whose native effect isn't the obvious one (macOS): ⇧Home selects
    // to the document start, ⌥↑ / ⌃A go to the paragraph start, ⌘A
    [['A', 'B', 'C', 'Shift+Home', 'X'], ''],
    [['Meta+a', 'X'], ''],
    [['A', 'B', 'C', 'Alt+ArrowUp', 'X'], ''],
    [['Shift+Alt+ArrowUp', 'X'], ''],
    [['A', 'B', 'C', 'Control+a', 'X'], ''],
    [['A', 'B', 'C', 'Control+h', 'Control+b', 'X'], 'lineAXB'],
    // PageUp/PageDown, ⌘Home/End, ⌃↑/↓ and ⌘Delete do nothing natively;
    // ⇧PageUp/Down select to the ends, ⌘↑/↓ go there, ⌃←/→ to the line's
    [['A', 'B', 'C', 'PageUp', 'X'], 'lineABCX'],
    [['A', 'B', 'C', 'Shift+PageUp', 'X'], ''],
    [['A', 'B', 'C', 'ArrowLeft', 'Shift+PageDown', 'X'], 'lineABX'],
    [['A', 'B', 'C', 'Meta+Home', 'X'], 'lineABCX'],
    [['A', 'B', 'C', 'Meta+ArrowDown', 'X'], ''],
    [['A', 'B', 'C', 'Shift+Meta+ArrowUp', 'X'], ''],
    [['A', 'B', 'C', 'Control+ArrowLeft', 'X'], ''],
    [['A', 'B', 'C', 'Control+ArrowUp', 'X'], 'lineABCX'],
    [['A', 'B', 'C', 'ArrowLeft', 'Meta+Delete', 'X'], 'lineABXC'],
    [['A', 'B', 'C', 'ArrowLeft', 'Alt+Delete', 'X'], 'lineABX'],
    // IME, paste and deletes in order (the editor's own composition too)
    [['ime', 'paste', 'Alt+Backspace', 'Z'], 'line仮名PASTE\nZ'],
    [['A', 'ime', 'Backspace', 'paste', 'Meta+Backspace', 'Z'], 'lineA仮PASTE\nZ'],
  ]) {
    const during = await run(true, keys), after = await run(false, keys);
    console.log(keys.join(' '), JSON.stringify(during.slice(-14)), JSON.stringify(after.slice(-14)));
    assert(during === after && during.endsWith(want), `${keys.join(' ')}: during load ${JSON.stringify(during)}, after ${JSON.stringify(after)}`);
  }
  // any other ⌃ key during the load (⌃T transpose here) is swallowed: no
  // effect, by design (a documented limit; after loading it transposes)
  const swallowed = await run(true, ['A', 'B', 'C', 'ArrowLeft', 'Control+t', 'X']);
  assert(swallowed.endsWith('lineABXC'), '⌃T during load has no effect: ' + JSON.stringify(swallowed.slice(-12)));
};
