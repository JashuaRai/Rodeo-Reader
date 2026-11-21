// Spelling suggestions in the text editor's context menu (the renderer turns
// the checker on for the editor only: renderer/js/features/spelling.js).
const { Menu } = require('electron');

exports.register = (api) => {
  const seen = new WeakSet();
  const attach = (wc) => {
    if (seen.has(wc)) return;
    seen.add(wc);
    wc.on('context-menu', (_e, p) => {
      if (!p.isEditable || !p.misspelledWord) return;
      const items = [
        // (the editor replaces the word itself: it knows where the caret is)
        ...p.dictionarySuggestions.slice(0, 6).map((s) => ({ label: s, click: () => api.send(wc, 'spelling-replace', p.misspelledWord, s) })),
        ...(p.dictionarySuggestions.length ? [] : [{ label: 'No Guesses Found', enabled: false }]),
        { type: 'separator' },
        { label: 'Learn Spelling', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
      ];
      // test runs never put a native menu on screen: the items are kept for the check
      if (api.HIDDEN) return void (globalThis.__spellMenu = items);
      Menu.buildFromTemplate(items).popup({ window: api.BrowserWindow.fromWebContents(wc) });
    });
  };
  for (const w of api.windows) attach(w.webContents);
  api.app.on('web-contents-created', (_e, wc) => attach(wc));
};
