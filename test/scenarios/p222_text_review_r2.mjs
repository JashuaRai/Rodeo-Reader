// Review round 2 regressions. Keys typed after a text click belong to that
// click: a newer click doesn't take them (the older one opens with them and
// commits first); a dialog opened meanwhile holds the opening until it
// closes, then the editor opens focused with the keys; Delete Page settles
// the pending text first, so undo brings the page back with it. A line an
// earlier edit took is a boundary. A 10 pt mark raised 6 pt on 12 pt text
// belongs to its line. ⌘Z during the editor's width drag cancels it. The
// hover outline is exactly what a click opens. The gutter warms nothing.
// Closing a tab ends its text edit copy (no pdf.js worker left).
import { addPatches } from '../pdfcheck.mjs';
import { assert, FIX, truth, shown, select, commitSame, objLines, snapPage, diffPage, historyState, editArea, inkLost, patchRects } from './lib_reflow.mjs';

const objs = (t, p = 0) => t.eval((p) => window.__ls.doc.pages[p].objects.map((o) => ({ id: o.id, text: o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('|') })), p);
const go = (t, p, y) => t.eval(([p, y]) => { window.__ls.features.scrollToPage(window.__ls.doc.pages[p], false); const c = window.__ls.toClient(p, 0, y); document.getElementById('viewport').scrollBy(0, c.y - 400); }, [p, y]);
const clickAt = async (t, p, x, y) => { const c = await t.pt(p, x, y); await t.win.mouse.click(c.x, c.y); };

export default async ({ launch }) => {
  const T = await truth(), R = T.p1, S = T.p6;
  const Y = (y) => 792 - y;
  let t = await launch(FIX);
  await t.tool('text');

  // --- 1. keys typed for A stay A's, keys typed for B are B's ---
  await snapPage(t, 0);
  const h0 = JSON.parse(await historyState(t))[0];
  await t.eval(() => (window.__ls.textDelay = 700));
  await clickAt(t, 0, 115, Y(R.ragged[1].y));
  await t.win.keyboard.type('AONLY');
  await clickAt(t, 0, 115, Y(R.over[1].y));
  await t.win.keyboard.type('BONLY');
  await t.idle();
  await t.eval(() => (window.__ls.textDelay = 0));
  let s = await shown(t);
  const btext = s.lines.map((l) => l.text).join('');
  assert(/footer/.test(btext) && btext.includes('BONLY') && !btext.includes('AONLY'), 'B has only its own keys: ' + btext.slice(-40));
  await t.key('Escape');
  let o = await objs(t);
  assert(o.length === 2 && o.some((x) => /quarterly/.test(x.text) && x.text.includes('AONLY') && !x.text.includes('BONLY')), 'A opened with its keys and committed: ' + JSON.stringify(o.map((x) => x.text.slice(0, 30))));
  assert(JSON.parse(await historyState(t))[0] === h0 + 2, 'two undo steps, one per paragraph');
  await t.key('Meta+z');
  await t.key('Meta+z');
  assert((await diffPage(t, 0)).n === 0 && (await objs(t)).length === 0, 'two undos: the page as it was');

  // --- 2. a dialog opened while the click loads: the editor opens after it, with the keys ---
  await t.eval(() => (window.__ls.textDelay = 500));
  await clickAt(t, 0, 115, Y(R.ragged[2].y));
  await t.win.keyboard.type('X');
  await t.eval(() => window.__ls.run('page.prompt'));
  await t.win.waitForTimeout(1200);
  assert(!(await t.eval(() => window.__ls.editor.isOpen)), 'nothing opens under the dialog');
  await t.win.keyboard.press('Escape'); // dismisses the dialog
  await t.idle();
  await t.eval(() => (window.__ls.textDelay = 0));
  const ed = await t.eval(() => ({ open: window.__ls.editor.isOpen, focused: !!document.activeElement?.closest('.text-editor'), text: window.__ls.editor.active?.el.textContent || '' }));
  assert(ed.open && ed.focused && ed.text.includes('X'), 'after the dialog: open, focused, with the key: ' + JSON.stringify({ ...ed, text: ed.text.slice(0, 30) }));
  await t.key('Escape');
  await t.key('Meta+z');

  // --- a tool change while a click with keys loads: it still opens, takes them, commits ---
  await t.eval(() => (window.__ls.textDelay = 500));
  await clickAt(t, 0, 115, Y(R.ragged[2].y));
  await t.win.keyboard.type('KEPT');
  await t.tool('move');
  await t.idle();
  await t.eval(() => (window.__ls.textDelay = 0));
  o = await objs(t);
  assert(!(await t.eval(() => window.__ls.editor.isOpen)) && (await t.eval(() => window.__ls.tool)) === 'move' && o.some((x) => x.text.includes('KEPT')), 'keys kept and committed after the tool change: ' + JSON.stringify(o.map((x) => x.text.slice(0, 30))));
  await t.key('Meta+z');
  await t.tool('text');

  // --- 3. Delete Page settles the pending text first ---
  await t.eval(() => (window.__ls.textDelay = 500));
  await clickAt(t, 0, 115, Y(R.ragged[1].y));
  await t.win.keyboard.type('ONTHEPAGE');
  await t.eval(() => window.__ls.run('deletePage'));
  await t.idle();
  await t.eval(() => (window.__ls.textDelay = 0));
  assert((await t.eval(() => window.__ls.doc.pages.length)) === 5, 'page deleted');
  await t.key('Meta+z');
  o = await objs(t);
  assert((await t.eval(() => window.__ls.doc.pages.length)) === 6 && o.some((x) => x.text.includes('ONTHEPAGE')), 'undo brings the page back with the typed text: ' + JSON.stringify(o.map((x) => x.text.slice(0, 30))));
  await t.key('Meta+z');
  assert((await objs(t)).length === 0, 'and one more undo takes the text edit back');
  await t.close();

  // --- 4. a line taken by an earlier edit is a boundary ---
  t = await launch(FIX);
  await t.tool('text');
  await t.click(0, 115, Y(R.ragged[2].y), ['Alt']);
  assert(await select(t, R.ragged[2].text.slice(-6), 6), 'caret at the end of the line');
  await t.type(' MIDDLE');
  await t.key('Escape');
  await snapPage(t, 0);
  await t.click(0, 115, Y(R.ragged[1].y));
  s = await shown(t);
  assert(s && s.lines.length === 2 && s.lines[1].text.trimEnd() === R.ragged[1].text, 'only the untouched lines above open: ' + JSON.stringify(s?.lines));
  assert(await select(t, 'The quarterly', 0), 'caret');
  await t.type('X');
  const { id } = await commitSame(t, 0, 'above the earlier edit');
  const d4 = await diffPage(t, 0, 'orig', await editArea(t, 0, id));
  assert(d4.n === 0, 'nothing below the boundary moved: ' + JSON.stringify(d4));

  // --- 5. a 10 pt mark raised 6 pt on 12 pt text ---
  await go(t, 5, Y(S.big[0].y));
  await snapPage(t, 5);
  await t.click(5, 115, Y(S.big[0].y));
  s = await shown(t);
  assert(s && s.lines.map((l) => l.text).join('').includes('statement1 has'), 'the mark is in its line: ' + JSON.stringify(s?.lines));
  const lost = await inkLost(t, 5, await patchRects(t, 5));
  assert(lost < 0.03, `opened: every original glyph still shown (${(lost * 100).toFixed(1)}% lost)`);
  assert(await select(t, 'The second', 0), 'caret');
  await t.type('After a short delay, ');
  await commitSame(t, 5, 'raised 10 on 12');
  const left = await t.eval(async ([p, m]) => {
    const { renderComposite } = await import('./js/render.js');
    const c = await renderComposite(window.__ls.doc.pages[p], 2, { objects: false });
    const dd = c.getContext('2d').getImageData((m.x - 1) * 2, (792 - m.y - 9) * 2, 9 * 2, 12 * 2).data;
    let n = 0;
    for (let i = 0; i < dd.length; i += 4) if (dd[i] + dd[i + 1] + dd[i + 2] < 500) n++;
    return n;
  }, [5, S.bigMark]);
  assert(left === 0, 'nothing of the old mark is left: ' + left);

  // --- 6. ⌘Z during the editor's width drag cancels it ---
  await go(t, 0, Y(R.center[1].y));
  await t.click(0, 300, Y(R.center[1].y));
  const w0 = (await shown(t)).wrap;
  const h = await t.eval(() => { const b = document.querySelector('.text-box .ed-h.e').getBoundingClientRect(); return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }; });
  const z = await t.eval(() => window.__ls.zoom);
  await t.win.mouse.move(h.x, h.y);
  await t.win.mouse.down();
  await t.win.mouse.move(h.x - 40 * z, h.y, { steps: 3 });
  await t.win.keyboard.press('Meta+z');
  const during = await t.eval(() => !!window.__ls.drag);
  await t.win.mouse.move(h.x - 60 * z, h.y, { steps: 2 });
  await t.win.mouse.up();
  await t.idle();
  s = await shown(t);
  assert(!during && s && Math.abs(s.wrap - w0) < 0.01, '⌘Z cancelled the drag and put the width back: ' + JSON.stringify({ during, w0, w: s?.wrap }));
  await t.key('Escape');

  // --- 7. hover outlines exactly what a click opens ---
  // (lines 0-1 are an object now and line 2 too; a fresh page: the over paragraph has no edits)
  await t.close();
  t = await launch(FIX);
  await t.tool('text');
  await addPatches(t, 0, [{ x: 238.5, y: Y(R.ragged[1].y) - 9.5, w: 25, h: 12.5 }]);
  await t.eval(async () => { const a = window.__ls; await (await import('./js/textmodel.js')).textModelFor(a, a.doc.pages[0]); });
  const hv = async (y) => {
    await t.move(0, 116, y);
    await t.move(0, 115, y);
    await t.win.waitForTimeout(250);
    return t.eval(() => { const b = document.querySelector('.text-hover'); if (!b || b.hidden) return null; const v = window.__ls.views.get(window.__ls.doc.pages[0]), r = b.getBoundingClientRect(), p = v.toUnits(r.left, r.top), q = v.toUnits(r.right, r.bottom); return { y: p.y, h: q.y - p.y }; });
  };
  assert(!(await hv(Y(R.ragged[1].y))), 'no outline on the covered line');
  const below = await hv(Y(R.ragged[3].y));
  await t.click(0, 115, Y(R.ragged[3].y));
  const opened = (await shown(t)).lines.length;
  await t.key('Escape');
  assert(below && Math.abs(below.h - opened * 14) < 6 && opened === R.ragged.length - 2, `outline as tall as what opens: ${JSON.stringify(below)}, ${opened} lines`);

  // --- 8. the gutter warms nothing ---
  await t.win.waitForFunction(() => window.__ls.doc.pages[0]._textWarmed, null, { timeout: 15000 }); // (one warm-up at a time)
  // (the hover's own warm-up: Show Editable Boxes, w4-h, reads every page in view by design)
  const boxesOn = await t.eval(() => window.__lsEditBoxes?.on());
  if (boxesOn) await t.eval(() => window.__ls.run('editboxes.toggle'));
  await go(t, 1, 200);
  await t.move(1, 115, 200);
  await t.move(1, -8, 200);
  await t.win.waitForTimeout(1500);
  const gutterModel = await t.eval(() => !!(window.__ls.doc.pages[1]._textModel || window.__ls.doc.pages[1]._textWarm));
  if (boxesOn) await t.eval(() => window.__ls.run('editboxes.toggle'));
  assert(!gutterModel, 'no model for a page the pointer left for the gutter');

  // --- 9. closing a tab ends its edit copy (also one opened only in idle time) ---
  const pdfWorkers = () => t.win.workers().filter((w) => /pdf\.worker/.test(w.url())).length;
  for (let i = 0; i < 50 && pdfWorkers() < 2; i++) await t.win.waitForTimeout(100);
  const w1 = pdfWorkers();
  assert(w1 >= 2, 'display copy and edit copy: ' + w1);
  await t.eval(() => window.__ls.run('closeTab'));
  await t.idle(800);
  assert(pdfWorkers() === 0, `closing the tab ended both pdf.js workers: ${w1} -> ${pdfWorkers()}`);
  console.log(t.errors().join('\n'));
  await t.close();
};
