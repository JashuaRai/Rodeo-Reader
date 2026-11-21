// Text tool extras. Resting on a paragraph outlines what a click will open
// (from the page's text model; gone over empty paper and with another tool).
// Choosing the Text tool readies the current page, so the first click is
// warm. Words the user erased with a pixel edit never come back: the line
// with them doesn't open (a message says why) and its paragraph opens only
// its untouched lines. Spelling: the system checker in the editor only, with
// suggestions in the context menu, toggled from the Edit menu and
// remembered. ⌘Z in the editor undoes typing and never the document.
import { TMP } from '../tmp.mjs';
import { addPatches } from '../pdfcheck.mjs';
import { assert, FIX, truth, shown, select, lineRefused } from './lib_reflow.mjs';

const hoverBox = (t) => t.eval(() => {
  const h = document.querySelector('.text-hover');
  if (!h || h.hidden) return null;
  const v = window.__ls.views.get(window.__ls.doc.pages[0]), b = h.getBoundingClientRect();
  const p = v.toUnits(b.left, b.top), q = v.toUnits(b.right, b.bottom);
  return { x: p.x, y: p.y, w: q.x - p.x, h: q.y - p.y };
});

export default async ({ launch }) => {
  const T = (await truth()).p1;
  const Y = (y) => 792 - y;
  let t = await launch(FIX, { userData: TMP + 'p220profile' });
  await t.eval(() => window.__ls.run('spelling.toggle')); // a fresh profile: start from "on"
  if (!(await t.eval(() => window.__ls.spelling))) await t.eval(() => window.__ls.run('spelling.toggle'));

  // --- the first click after choosing the tool is warm ---
  await t.eval(() => {
    window.__tm = [];
    document.getElementById('viewport').addEventListener('pointerdown', () => (window.__down = performance.now()), true);
    const ed = window.__ls.editor, open = ed.open.bind(ed);
    ed.open = (...a) => { const r = open(...a); window.__tm.push(performance.now() - window.__down); return r; };
  });
  await t.tool('text');
  await t.win.waitForFunction(() => window.__ls.doc.pages[0]._textWarmed, null, { timeout: 15000 });
  const c = await t.pt(0, 100, Y(T.ragged[1].y));
  await t.win.mouse.click(c.x, c.y);
  await t.idle();
  const first = await t.eval(() => window.__tm[0]);
  console.log('first click after choosing the Text tool:', Math.round(first), 'ms');
  assert(first < 150, `first click ${first} ms, warm budget 150`);
  await t.key('Escape');

  // --- hover outline ---
  await t.move(0, 100, Y(T.justified[2].y));
  await t.move(0, 101, Y(T.justified[2].y));
  await t.win.waitForFunction(() => { const h = document.querySelector('.text-hover'); return h && !h.hidden; }, null, { timeout: 5000 });
  const hb = await hoverBox(t);
  assert(hb && Math.abs(hb.x - 72) < 3 && Math.abs(hb.w - 301) < 6 && hb.h > 60 && hb.h < 80, 'outline around the justified paragraph: ' + JSON.stringify(hb));
  await t.move(0, 300, 760);
  assert(!(await hoverBox(t)), 'no outline over empty paper');
  await t.move(0, 100, Y(T.justified[2].y));
  assert(await hoverBox(t), 'outline again');
  await t.tool('move');
  assert(!(await hoverBox(t)), 'no outline with another tool');
  await t.tool('text');

  // --- erased words stay erased ---
  // a white patch over "Staff" on the ragged paragraph's second line
  await addPatches(t, 0, [{ x: 238.5, y: Y(T.ragged[1].y) - 9.5, w: 25, h: 12.5 }]);
  const objs = () => t.eval(() => window.__ls.doc.pages[0].objects.length);
  const n0 = await objs();
  await t.click(0, 100, Y(T.ragged[1].y));
  assert(lineRefused(await shown(t)), 'the erased line does not open (an empty box at the click instead)');
  await t.key('Escape');
  assert((await objs()) === n0, 'the empty box leaves nothing behind');
  assert(/erased or covered/.test(await t.eval(() => document.getElementById('toast').textContent)), 'a message says why');
  await t.click(0, 100, Y(T.ragged[3].y));
  let s = await shown(t);
  assert(s && !s.lines.some((l) => /Staff|changes made/.test(l.text)) && s.lines[0].text.startsWith('completed on schedule'), 'the paragraph opens below the erased line only: ' + JSON.stringify(s?.lines));
  await t.key('Escape');

  // --- ⌘Z in the editor: typing only ---
  await t.click(0, 100, Y(T.over[1].y));
  const undoN = await t.eval(() => window.__ls.history.undoStack.length);
  assert(await select(t, 'footer.', 7), 'caret');
  await t.type(' abc');
  for (let i = 0; i < 6; i++) await t.key('Meta+z');
  s = await shown(t);
  assert(s && s.lines.at(-1).text === 'run into the footer.', 'typing undone: ' + JSON.stringify(s?.lines));
  assert((await t.eval(() => window.__ls.history.undoStack.length)) === undoN && (await t.eval(() => window.__ls.editor.isOpen)), 'the document history untouched, the editor still open');

  // --- spelling ---
  assert(await t.eval(() => window.__ls.editor.active.el.spellcheck === true && document.documentElement.spellcheck === false), 'checker on in the editor, off elsewhere');
  await t.type(' teh');
  assert(await select(t, 'teh', 1), 'caret in the misspelled word');
  const menu = await t.app.evaluate(({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents;
    wc.emit('context-menu', { preventDefault() {} }, { isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the', 'ten'] });
    return (globalThis.__spellMenu || []).map((i) => i.label || i.role || i.type);
  });
  assert(menu[0] === 'the' && menu.includes('Learn Spelling') && menu.includes('paste'), 'suggestions in the context menu: ' + JSON.stringify(menu));
  await t.app.evaluate(() => globalThis.__spellMenu[0].click());
  await t.idle();
  assert((await shown(t)).lines.at(-1).text.endsWith('footer. the'), 'suggestion replaced the word: ' + JSON.stringify((await shown(t)).lines.at(-1)));
  await t.key('Escape');
  await t.eval(() => window.__ls.run('spelling.toggle'));
  assert(!(await t.eval(() => window.__ls.spelling)), 'turned off');
  await t.close();
  // remembered
  t = await launch(FIX, { userData: TMP + 'p220profile' });
  await t.tool('text');
  await t.click(0, 100, Y(T.over[1].y));
  assert(await t.eval(() => window.__ls.spelling === false && window.__ls.editor.active.el.spellcheck === false), 'off after a restart');
  await t.key('Escape');
  await t.eval(() => window.__ls.run('spelling.toggle'));
  console.log(t.errors().join('\n'));
  await t.close();
};
