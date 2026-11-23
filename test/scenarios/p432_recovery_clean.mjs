// Clean paths leave nothing in Recovery: Undo back to the saved state, Save, Close with Don't Save,
// quitting; an unsaved change is there within a moment, in folders only this user can read and with
// no document name in them; a journal that can't be written leaves editing alone. Then what an
// update costs on a 1200-page document with 300 edits, and that updates don't pile up on disk.
import { makeBig } from '../gen/make_big.mjs';
import { profile, copyOf, journals, until, settled, assert, sleep } from './lib_recovery.mjs';
import { statSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
export default async ({ launch }) => {
  const userData = profile('p432'), file = copyOf('word_letter.pdf', TMP + 'p432.pdf');
  let t = await launch(file, { userData });
  const rotate = async () => { await t.eval(() => { const a = window.__ls; a.setPageSelection([a.doc.pages[0]]); a.run('rotatePage'); }); await t.idle(); };
  const state = () => journals(userData).some((j) => j.state);
  assert(!journals(userData).length, 'opening a file keeps nothing');
  await rotate();
  await until(state, 'journal after a step', 5000);
  const R = userData + '/Recovery/', id = readdirSync(R)[0];
  assert((statSync(R + id).mode & 0o777) === 0o700, 'folder mode');
  for (const f of readdirSync(R + id)) assert((statSync(`${R}${id}/${f}`).mode & 0o077) === 0 && !/p432|word/.test(f), 'mode of ' + f);
  await t.eval(() => window.__ls.run('undo'));
  await until(() => !state(), 'Undo back to clean', 5000);
  await t.eval(() => window.__ls.run('redo'));
  await until(state, 'Redo', 5000);
  await t.eval(() => window.__ls.run('save'));
  await until(() => !state(), 'Save', 10000);
  await rotate();
  await until(state, 'a step after Save', 5000);
  await t.app.evaluate(({ dialog }) => (dialog.showMessageBox = async () => ({ response: 1 }))); // Don't Save
  await t.eval(() => window.__ls.run('closeTab'));
  await until(() => !journals(userData).length, "Don't Save", 5000);
  // text in an open box, not committed
  await t.eval((p) => window.__ls.openPath(p), file);
  await t.idle();
  await t.tool('addtext');
  await t.click(0, 300, 60);
  await t.type('still open');
  await until(() => journals(userData).some((j) => j.state?.changes), 'typing in an open box', 8000);
  await t.key('Escape');
  await t.eval(() => window.__ls.run('undo'));
  await until(() => !state(), 'undone', 5000);
  // not writable: editing goes on, one line on the console, and it comes back
  rmSync(R, { recursive: true, force: true });
  writeFileSync(R.slice(0, -1), 'in the way');
  await rotate();
  await sleep(1500);
  await rotate();
  assert((await t.eval(() => window.__ls.doc.pages[0].userRotation)) !== undefined && t.errors().length === 1 && /recovery:/.test(t.errors()[0]), 'a failing write: ' + t.errors());
  rmSync(R.slice(0, -1));
  await rotate();
  await until(state, 'written again', 8000);
  await t.app.evaluate(({ dialog, app }) => { dialog.showMessageBoxSync = () => 1; app.quit(); });
  await until(() => !journals(userData).length, 'quit with Don\'t Save', 10000);
  await t.close();

  const big = await makeBig(TMP + 'rec1200.pdf', 1200);
  t = await launch(big, { userData, timeout: 120000 });
  await t.eval(() => { window.__gaps = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__gaps.push(Math.round(e.duration)))).observe({ entryTypes: ['longtask'] }); });
  const cost = async (what, fn) => {
    const s0 = await t.eval(() => ({ ...window.__ls.recovery.stats }));
    await t.eval(() => (window.__gaps.length = 0));
    await t.eval(fn);
    const s = await settled(t);
    console.log(what, JSON.stringify({ writes: s.writes - s0.writes, snapMs: +s.snapMs.toFixed(1), totalMs: Math.round(s.totalMs), bytes: s.bytes - s0.bytes, longTasks: await t.eval(() => window.__gaps.slice()) }));
    return s;
  };
  const add = `(k) => { const a = window.__ls, f = a.features; return f.mutate(({ history }) => { history.push(); for (let i = 0; i < k; i++) { const p = a.doc.pages[(i * 4) % 1200], o = f.newTextObject(100, 100 + i % 600, { family: 'Helvetica, sans-serif', weight: 400, size: 12, color: '#000' }); p.objects = [...p.objects, { ...o, lines: [{ dx: 0, runs: [{ text: 'edit ' + i, style: o.style }] }] }]; } }, { doc: a.doc, page: a.doc.pages[0] }); }`;
  await cost('300 edits, first write:', `(${add})(300)`);
  for (let i = 0; i < 3; i++) {
    await cost('one edit more:', `(${add})(1)`);

  }
  const heap = () => t.eval(() => performance.memory.usedJSHeapSize);
  const size = () => { const j = journals(userData)[0]; return { files: j.files.length, kb: Math.round(j.files.filter((f) => !f.startsWith('src-')).reduce((n, f) => n + statSync(`${R}${j.id}/${f}`).size, 0) / 1024) }; };
  const h0 = await heap(), d0 = size();
  for (let i = 0; i < 120; i++) { await t.eval(() => { const a = window.__ls; return a.features.mutate(({ page, history }) => { if (!history.undoStack.length) return; page.objects = page.objects.map((o, k) => (k ? o : { ...o, x: o.x + 1, ax: o.ax + 1 })); }, { doc: a.doc, page: a.doc.pages[0] }); }); await settled(t); }
  const d1 = size();
  console.log('120 updates:', JSON.stringify({  d0, d1, heapMB: +((await heap() - h0) / 1e6).toFixed(1) }));
  const w = await t.eval(() => window.__ls.recovery.stats.writes);
  assert(w >= 120 && d1.files < 60 && d1.kb < 3 * d0.kb + 200, 'journal grows with updates');
};
