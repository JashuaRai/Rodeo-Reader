// The limits of the Remove tool's Whole mark mode: too much connected, empty paper, printed and
// recognized text, ruled lines; the switch, its key and what is remembered; Brush as it was.
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { fixtures, assert, keep, against, point, layers, undoDepth, mark, hint } from './lib_marks.mjs';
export default async ({ launch }) => {
  const F = fixtures(), t = await launch(F.file), HUGE = 7, BLANK = 8;
  const mode = () => t.eval(() => ({ mode: window.__ls.opts.eraseMode, tool: window.__ls.tool, on: document.querySelector('#panel [data-erase].on')?.dataset.erase, size: !!document.querySelector('#panel [data-opt=brush]'), cursor: getComputedStyle(document.querySelector('.page')).cursor }));
  // the switch, the key, the session
  await t.tool('heal');
  let s = await mode();
  assert(s.mode === 'brush' && s.on === 'brush' && s.size && s.cursor === 'none', 'Brush at first: ' + JSON.stringify(s));
  await t.eval(() => document.querySelector('[data-erase=mark]').click());
  s = await mode();
  assert(s.mode === 'mark' && s.on === 'mark' && !s.size && s.cursor === 'crosshair', 'Whole mark: ' + JSON.stringify(s));
  assert(/Point at a mark/.test(await hint(t)), 'its hint: ' + (await hint(t)));
  await t.eval(() => document.getElementById('viewport').focus());
  await t.key('Shift+B');
  assert((await mode()).mode === 'brush' && /Paint over/.test(await hint(t)), '⇧B: the brush');
  await t.key('Shift+B');
  assert((await mode()).mode === 'mark', '⇧B: whole mark');
  await t.key('v');
  await t.key('b');
  s = await mode();
  assert(s.tool === 'heal' && s.mode === 'mark', 'remembered when the tool is left');
  await t.key('v');
  await t.key('Shift+B');
  s = await mode();
  assert(s.tool === 'heal' && s.mode === 'mark', '⇧B with another tool chooses Remove, as before');

  const nothing = async (p, x, y, what) => {
    const m = await point(t, p, x, y), n = await layers(t, p), d = await undoDepth(t);
    assert(!m, what + ': shown: ' + JSON.stringify(m));
    await t.click(p, x, y);
    assert((await layers(t, p)) === n && (await undoDepth(t)) === d, what + ': something changed');
  };
  // too much connected: nothing goes, and the hint says why until the pointer is off it
  const on = await t.eval(async (p) => {
    const R = await import('./js/render.js'), pg = window.__ls.doc.pages[p], c = await R.areaRegion(pg, { x: 0, y: 0, w: pg.width, h: pg.height }, 1), d = c.getContext('2d').getImageData(0, 600, c.width, 1).data;
    for (let x = 0; x < c.width; x++) if (d[x * 4] < 60) return x;
    return null;
  }, HUGE);
  await nothing(HUGE, on + 0.5, 600.5, 'the huge scribble');
  assert((await hint(t)) === 'Too much is connected here: use the brush', 'the hint says so: ' + (await hint(t)));
  await nothing(HUGE, 100, 700, 'empty paper');
  assert(/Point at a mark/.test(await hint(t)), 'the hint is back');

  // printed words: a click on one takes it, never its line's neighbours; it leaves Find and the file, the others stay
  await keep(t, BLANK, 'was');
  await t.eval((p) => { const a = window.__ls; a.current = a.doc.pages[p]; a.setZoom(1.2); a.scrollToPage(a.doc.pages[p], false); }, BLANK);
  const word = await point(t, BLANK, 75.5, 100.2); // the stem of "Vital"
  assert(word && word.w < 40 && word.h < 22, 'a printed word: ' + JSON.stringify(word));
  await t.click(BLANK, 75.5, 100.2);
  const r = await against(t, BLANK, 'was', [[66, 92, 40, 16]]);
  assert(!r.left && !r.lost && r.skippedLost > 100, 'only there: ' + JSON.stringify(r));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();

  // a ruled line itself: that line alone
  const rule = await point(t, BLANK, 250, 400);
  assert(rule && rule.w > 250 && rule.h < 8, 'the ruled line: ' + JSON.stringify(rule));
  await t.click(BLANK, 250, 400);
  const q = await against(t, BLANK, 'was', [[70, 398, 262, 4]]);
  assert(!q.left && !q.lost && q.skippedLost > 500, 'the line alone: ' + JSON.stringify(q));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();

  // letters nobody recognized, on a scan: a click on one never runs along the row
  const letter = await point(t, 0, 340.8, 396);
  assert(!letter || (letter.w < 24 && letter.h < 24), 'an unread letter: ' + JSON.stringify(letter));

  // two clicks in a row, the second at once: both go, two steps
  const a = F.pages[0].at, d0 = await undoDepth(t);
  await point(t, 0, ...a);
  const c1 = await t.pt(0, ...a), c2 = await t.pt(0, 300, 400.4);
  await t.win.mouse.click(c1.x, c1.y);
  await t.win.mouse.click(c2.x, c2.y);
  await t.idle();
  assert((await undoDepth(t)) === d0 + 2 && (await layers(t, 0)) === 2, 'two clicks, two steps');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert((await layers(t, 0)) === 1, 'one Undo, one mark');

  // erased words: what Find and the saved file hold
  const P = 8;
  await point(t, P, 75.5, 100.2);
  await t.click(P, 75.5, 100.2);
  await t.save(TMP + 'p461.pdf');
  const txt = execFileSync('pdftotext', ['-f', '9', '-l', '9', '-layout', TMP + 'p461.pdf', '-'], { encoding: 'utf8' });
  assert((txt.match(/Vital/g) || []).length < 2 && (txt.match(/were taken at the start/g) || []).length === 2, 'the word is out of the file, the rest is in it: ' + txt);

  // Brush: a stroke, as ever; nothing of the other mode shows
  await t.key('Shift+B');
  assert((await mode()).mode === 'brush' && !(await mark(t)), 'back to the brush');
  const n = await layers(t, 5), d1 = await undoDepth(t);
  await keep(t, 5, 'brush');
  await t.drag(5, [[350, 400], [420, 400]]);
  assert((await layers(t, 5)) === n + 1 && (await undoDepth(t)) === d1 + 1, 'a brush stroke is one patch, one step');
  const b = await against(t, 5, 'brush', [[338, 388, 94, 24]]);
  assert(!b.left && !b.lost && b.skippedLost > 50, 'what it was rubbed over: ' + JSON.stringify(b));
  const bad = t.errors().filter((l) => !/willReadFrequently/.test(l));
  assert(!bad.length, bad.join('\n'));
  console.log('p461 ok');
  await t.close();
};
