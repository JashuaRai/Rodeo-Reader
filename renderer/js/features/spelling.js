// Spelling in the text editor: the system checker's red underlines while
// editing (nothing is drawn into the page), suggestions in the context menu
// (main/spelling.js). Edit > Check Spelling While Typing turns it off and on;
// the choice is remembered.
import { registerFeature } from '../features.js';

const KEY = 'lp.spelling';
const saved = () => {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
};

registerFeature({
  id: 'spelling',
  menu: [{ menu: 'Edit', label: 'Check Spelling While Typing', cmd: 'spelling.toggle', separatorBefore: true }],
  noDoc: ['spelling.toggle'],
  commands: {
    'spelling.toggle': (ctx) => {
      const on = !ctx.app.spelling;
      ctx.app.spelling = on;
      try {
        localStorage.setItem(KEY, on ? 'on' : 'off');
      } catch {}
      const ed = ctx.app.editor?.active;
      if (ed) ed.el.spellcheck = on;
      ctx.toast(on ? 'Spelling is checked while you type.' : 'Spelling is no longer checked.');
    },
  },
  init(ctx) {
    ctx.app.spelling = saved();
    ctx.host.onFeat?.('spelling-replace', (word, s) => replaceWord(ctx.app, word, s));
  },
});

// A suggestion from the context menu: the misspelled word at the caret (the
// right-click put it there, or selected the word) becomes the suggestion.
function replaceWord(app, word, s) {
  const ed = app.editor?.active, sel = getSelection();
  if (!ed || !sel.rangeCount || !ed.el.contains(sel.anchorNode)) return;
  if (sel.toString() !== word) {
    const at = sel.getRangeAt(0).cloneRange();
    for (const [a, b] of [['forward', 'backward'], ['backward', 'forward']]) {
      sel.removeAllRanges();
      sel.addRange(at.cloneRange());
      sel.collapseToStart();
      sel.modify('move', a, 'word');
      sel.modify('extend', b, 'word');
      if (sel.toString().trim() === word) break;
    }
  }
  if (sel.toString().trim() !== word) return;
  app.editor.step('spelling');
  app.editor.endStep();
  document.execCommand('insertText', false, sel.toString().replace(word, s));
}
