// A selection drawn while earlier work is still in the edit queue stays when that work ends: an
// undo or redo asked for before it was drawn, a selection drag dropped where no page is and put
// back. (Before: the undo's end dropped every selection, the put-back replaced it with the old one.)
// The selection there when the undo was asked for still ends with it.
import { mouse } from './lib_marquee.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/scanned.pdf', { userData: TMP + 'profile-p384' });
  const m = await mouse(t);
  await t.eval(() => window.__ls.inspector?.pinned() || window.__ls.run('view.inspector')); // (pinned, in this scenario's own profile: the page stays put while a selection comes and goes, w6)
  await t.idle(200);
  await m.zoom(1);
  await t.eval(async () => {
    const R = await import('./js/render.js');
    window.__hold = () => { let open; const g = new Promise((r) => (open = r)); R.testGates.work = () => g; window.__open = () => { R.testGates.work = null; open(); }; };
  });
  const A = await m.client(0, 80, 90), B = [A[0] + 250, A[1] + 110], C = [A[0] + 20, A[1] + 300], D = [C[0] + 250, C[1] + 120];
  const mid = [A[0] + 125, A[1] + 55], gutter = await m.client(0, -20, 300);
  const st = () => t.eval(() => ({ objs: window.__ls.doc.pages[0].objects.length, layers: window.__ls.doc.pages[0].layers.length, undo: window.__ls.history.undoStack.length }));
  const start = async () => {
    await t.idle();
    await t.eval(() => { const a = window.__ls; a.run('deselect'); while (a.history.undoStack.length) a.history.undo(); });
    await m.fresh();
    await m.drag(A, B);
    await m.done();
    await t.eval(() => window.__hold());
  };
  const opened = async () => { await t.win.waitForTimeout(60); await t.eval(() => window.__open()); await t.idle(); };
  const isCD = async (what) => { const s = await m.sel(), e = await m.rect(0, C, D); assert(s && m.off(s, e) < 1, `${what}: ${JSON.stringify({ s, e })}`); };

  // a move still landing, an undo asked for, a new rectangle drawn
  await start();
  await m.drag(mid, [mid[0], mid[1] + 420]);
  await t.win.waitForTimeout(50);
  await t.eval(() => window.__ls.run('undo'));
  await m.drag(C, D);
  await opened();
  assert(!(await st()).objs && !(await st()).layers, 'the move was undone: ' + JSON.stringify(await st()));
  await isCD('drawn after Undo was asked for');
  // and a redo
  await t.eval(() => { window.__ls.run('deselect'); window.__ls.run('redo'); });
  await t.idle();
  assert((await st()).objs === 1, 'redone');
  await t.eval(() => window.__ls.run('undo'));
  await start();
  await m.drag(mid, gutter);
  await t.win.waitForTimeout(50);
  await m.drag(C, D);
  await opened();
  const s1 = await st();
  assert(!s1.objs && !s1.layers && !s1.undo, 'the drop in the gutter was put back: ' + JSON.stringify(s1));
  await isCD('drawn after a drop in the gutter');
  // it erases like any other
  await t.win.keyboard.press('Backspace');
  await t.idle();
  assert((await st()).layers === 1 && !(await m.sel()), 'Delete on it');

  // nothing newer: the put-back brings the old selection back, an undo ends the one there
  await start();
  await m.drag(mid, gutter);
  await opened();
  const s2 = await m.sel();
  assert(s2 && m.off(s2, await m.rect(0, A, B)) < 1, 'put back: ' + JSON.stringify(s2));
  await t.win.keyboard.press('Backspace');
  await t.idle();
  await m.drag(C, D);
  await m.done();
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert(!(await m.sel()) && !(await st()).layers, 'an undo ends the selection there when it was asked for');
  // a page gone with the undo takes the selection on it along
  await t.eval(() => window.__ls.run('blankPage'));
  await t.idle(500);
  await t.eval(() => { const a = window.__ls; a.scrollToPage(a.doc.pages[1], false); });
  await t.win.waitForTimeout(300);
  await m.fresh();
  const P = await m.client(1, 100, 100);
  await t.eval(() => window.__ls.run('undo'));
  await m.drag(P, [P[0] + 100, P[1] + 60]);
  await t.idle();
  assert(await t.eval(() => !window.__ls.sel || window.__ls.doc.pages.includes(window.__ls.sel.page)), 'no selection on a page that is gone');
  const bad = t.errors().filter((l) => !/willReadFrequently/.test(l));
  assert(!bad.length, bad.join('\n'));
  await t.close();
};
