// Keys, deletes, paste and IME text typed while the text is still loading
// ("Reading text…", "Reading text with OCR…") reach the editor in order once
// it opens; Backspace / ⌥Backspace past the typed text delete existing text.
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  // the scan types during the real OCR step; the PDF during a slowed load
  for (const [file, x, y, wait, kept] of [['test/fixtures/scanned.pdf', 120, 185, 'OCR', 'Whitfie'], ['test/fixtures/text_columns.pdf', 80, 158, '', 'second li']]) {
    const t = await launch(file);
    await t.tool('text');
    if (!wait) await t.eval(() => (window.__ls.textDelay = 1500));
    const c = await t.pt(0, x, y);
    await t.win.mouse.click(c.x, c.y);
    await t.win.waitForFunction((w) => !document.getElementById('busy').hidden && document.getElementById('busy-text').textContent.includes(w), wait);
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
    assert(busyText && !(await t.eval(() => window.__ls.editor.isOpen)), 'still loading while typing');
    await t.idle();
    const txt = (await t.editorText()).join('\n');
    console.log(file, 'typed during "' + busyText + '" ->', JSON.stringify(txt.slice(-12)));
    assert(txt.endsWith(kept + 'saXPéかな'), 'type-ahead lost: ' + JSON.stringify(txt.slice(-20)));
    assert((await t.eval(() => window.__ls.tool)) === 'text', 'tool switched');
    assert(!(await t.eval(() => document.querySelector('.type-ahead'))), 'type-ahead field removed');
    await t.key('Escape');
    console.log(t.errors().join('\n'));
    await t.close();
  }
  // ⌥Backspace deletes the last word
  const t = await launch('test/fixtures/text_columns.pdf');
  await t.tool('text');
  await t.eval(() => (window.__ls.textDelay = 1500));
  const c = await t.pt(0, 80, 158);
  await t.win.mouse.click(c.x, c.y);
  await t.win.waitForFunction(() => !document.getElementById('busy').hidden);
  await t.win.keyboard.press('Alt+Backspace');
  await t.type('Y');
  await t.idle();
  const txt = (await t.editorText()).join('\n');
  assert(txt.endsWith('second Y'), '⌥Backspace during load: ' + JSON.stringify(txt.slice(-20)));
  await t.key('Escape');
  console.log(t.errors().join('\n'));
  await t.close();
};
