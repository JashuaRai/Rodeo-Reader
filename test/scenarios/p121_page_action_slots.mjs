// Page actions take their edit-queue slot at the user's action (app.js pageSlot), so the
// document counts as busy from then on and later edits queue behind them:
// 1. Insert Pages from File with a 5,000-page file: closing the window while it loads waits,
//    then asks (the import made the document edited);
// 2. Undo and Delete Page pressed while it loads run after the import, in order;
// 3. its anchor page removed by an edit queued ahead of it: the pages go in where the anchor
//    was (after the nearest page before it that is left), and the toast says so; Delete
//    Pages 75 ms after the picker returned (two 600-page files) runs after the import; a
//    second insert whose target went while its picker was open lands after the target's
//    earlier neighbour (at the command), and says so;
// 4. rotate, move and extract followed by Undo in the same task: the undo comes second.
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const root = new URL('../..', import.meta.url).pathname;
  const file = await makeBig(TMP + 'big40.pdf', 40);
  const huge = await makeBig(TMP + 'big5000v.pdf', 5000, { scanEvery: 0 });
  const t = await launch(file);
  await t.idle();
  const pick = (fs) => t.app.evaluate(({ dialog }, fs) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: fs })), fs);
  const mainBusy = () => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => !w.isDestroyed() && w.lasso?.busy));
  const state = () => t.eval(() => { const a = window.__ls; return { n: a.doc.pages.length, undo: a.history.undoStack.length, rot0: a.doc.pages[0].userRotation, edited: a.history.stateId !== a.savedTop }; });
  // the load is held 2.5 s (app.insertDelay) so there is time to act during it
  const untilLoading = () => t.win.waitForFunction(() => !document.getElementById('busy').hidden && /Adding pages/.test(document.getElementById('busy-text').textContent), null, { timeout: 20000 });
  const bad = [];
  const check = (c, m) => c || bad.push(m);

  // 1. clean document, a 5,000-page import, the window closed while it loads
  await t.app.evaluate(({ dialog }) => { globalThis.__asked = 0; dialog.showMessageBoxSync = () => (globalThis.__asked++, 2); }); // Cancel
  await t.eval(() => { const a = window.__ls; a.savedTop = a.history.stateId; a.savedSnap = null; a.setPageSelection([a.doc.pages[4]]); });
  await pick([huge]);
  await t.eval(() => { window.__ls.insertDelay = 2500; window.__ls.run('addPages'); });
  await untilLoading();
  const busy1 = await mainBusy();
  // (not busy: closing now would close the window with no prompt, losing the import)
  if (busy1) await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed()).close());
  await t.win.waitForTimeout(100);
  const during = { asked: await t.app.evaluate(() => globalThis.__asked), n: (await state()).n };
  await t.win.waitForFunction(() => window.__ls.doc.pages.length === 5040, null, { timeout: 120000 });
  for (let i = 0; i < 50 && busy1 && !(await t.app.evaluate(() => globalThis.__asked)); i++) await t.win.waitForTimeout(100);
  const asked = await t.app.evaluate(() => globalThis.__asked);
  check(busy1 && during.asked === 0 && during.n === 40 && asked === 1, 'close during a long Insert Pages: ' + JSON.stringify({ busy1, during, asked }));
  await t.idle();
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();

  // 2. a rotation, then the import with Undo and Delete Page pressed while it loads
  await t.eval(() => { const a = window.__ls; a.setPageSelection([a.doc.pages[0]]); return a.run('rotatePage'); });
  await t.idle();
  const s0 = await state();
  await t.eval(() => window.__ls.setPageSelection([window.__ls.doc.pages[4]]));
  await t.eval(() => { window.__ls.run('addPages'); });
  await untilLoading();
  await t.eval(() => { const a = window.__ls; a.run('undo'); a.setPageSelection([a.doc.pages[1]]); a.run('deletePage'); });
  await t.eval(() => window.__ls.mutate(() => {}, null)); // behind the import, its undo and the delete
  await t.idle();
  const s1 = await state();
  // the import, then its undo, then page 2 deleted: 39 pages, the rotation kept
  check(s0.rot0 === 90 && s1.n === 39 && s1.rot0 === 90 && s1.undo === s0.undo + 1, 'undo and delete during a long Insert Pages: ' + JSON.stringify({ s0, s1 }));
  // back to the 40 pages with page 1 rotated, whatever happened above
  await t.eval(async (u) => { const a = window.__ls; while (a.history.undoStack.length > u) { await a.run('undo'); await a.mutate(() => {}); } a.insertDelay = 0; }, s0.undo);
  await t.idle();

  // 3. the anchor (page 5) removed by a Delete Page queued ahead of the import
  await pick([root + 'test/fixtures/invoice.pdf']);
  const r3 = await t.eval(async () => {
    const a = window.__ls, old = a.doc.pages.slice();
    let open;
    a.mutate(() => new Promise((r) => (open = r))); // the queue is busy
    a.setPageSelection([old[4]]);
    a.run('deletePage'); // queued
    a.setPageSelection([old[4]]);
    a.run('addPages'); // its slot comes after the delete
    await new Promise((r) => setTimeout(r, 300));
    open();
    await new Promise((r) => setTimeout(r, 1500));
    await a.mutate(() => {});
    const i4 = a.doc.pages.indexOf(old[3]);
    return { n: a.doc.pages.length, nextIsNew: !old.includes(a.doc.pages[i4 + 1]), toast: document.getElementById('toast').textContent };
  });
  check(r3.n === 40 && r3.nextIsNew && /after page 4/.test(r3.toast) && /removed/.test(r3.toast), 'import whose anchor was deleted first: ' + JSON.stringify(r3));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();

  // 3b. the reviewer's case: page 9 selected, two 600-page files, Delete Pages 75 ms after the
  //     picker's answer is in (app.testPicked): the import goes in first (checkpoints of 40
  //     then 1240 pages), after page 9, then page 9 goes
  const f600a = await makeBig(TMP + 'big600a.pdf', 600, { scanEvery: 0 }), f600b = await makeBig(TMP + 'big600b.pdf', 600, { scanEvery: 0 });
  await pick([f600a, f600b]);
  const r3b = await t.eval(async () => {
    const a = window.__ls, old = a.doc.pages.slice(), u0 = a.history.undoStack.length;
    a.setPageSelection([old[8]]);
    a.testPicked = () => { a.testPicked = null; setTimeout(() => a.run('deletePage'), 75); }; // the selection: page 9
    a.run('addPages');
    for (let i = 0; i < 600 && a.history.undoStack.length < u0 + 2; i++) await new Promise((r) => setTimeout(r, 50));
    await a.mutate(() => {});
    const pages = a.doc.pages, i8 = pages.indexOf(old[7]), i10 = pages.indexOf(old[9]);
    return { n: pages.length, i8, i10, newAfter8: !old.includes(pages[i8 + 1]), sizes: a.history.undoStack.slice(u0).map((st) => st.pages.length) };
  });
  check(r3b.n === 1239 && r3b.newAfter8 && r3b.i10 === r3b.i8 + 1201 && r3b.sizes.join() === '40,1240', 'Delete Pages 75 ms after the picker returned: ' + JSON.stringify(r3b));
  await t.eval(async () => { const a = window.__ls; for (let k = 0; k < 2; k++) { a.run('undo'); await a.mutate(() => {}); await new Promise((r) => setTimeout(r, 100)); } }); // (a second Undo within 60 ms counts once)
  await t.idle();

  // 3c. a second Insert Pages asked for while the first loads, its picker answered only after
  //     the first import and a Delete of its target (page 9) have run: its three pages go
  //     after page 8 (the target's earlier neighbour at the command), and the toast says so
  const three = await makeBig(TMP + 'big3.pdf', 3, { scanEvery: 0 });
  await t.app.evaluate(({ dialog }, [first, second]) => {
    globalThis.__picks = 0;
    dialog.showOpenDialog = async () => {
      if (++globalThis.__picks === 1) return { canceled: false, filePaths: first };
      await new Promise((r) => (globalThis.__releasePick = r));
      return { canceled: false, filePaths: second };
    };
  }, [[f600a, f600b], [three]]);
  const r3c0 = await t.eval(async () => {
    const a = window.__ls, old = a.doc.pages.slice(), u0 = a.history.undoStack.length;
    window.__old3c = old;
    a.setPageSelection([old[8]]);
    a.testPicked = () => { a.testPicked = null; setTimeout(() => { a.run('deletePage'); a.run('addPages'); }, 80); };
    a.run('addPages');
    for (let i = 0; i < 600 && a.history.undoStack.length < u0 + 2; i++) await new Promise((r) => setTimeout(r, 50));
    await a.mutate(() => {});
    return { u0, n: a.doc.pages.length };
  });
  await t.app.evaluate(() => globalThis.__releasePick());
  const r3c = await t.eval(async (u0) => {
    const a = window.__ls, old = window.__old3c;
    for (let i = 0; i < 200 && a.history.undoStack.length < u0 + 3; i++) await new Promise((r) => setTimeout(r, 50));
    await a.mutate(() => {});
    const pages = a.doc.pages, i8 = pages.indexOf(old[7]);
    return { n: pages.length, after8: pages.slice(i8 + 1, i8 + 4).map((p) => p.source.pdf?.numPages ?? null), then: pages[i8 + 4]?.source.pdf?.numPages ?? null, toast: document.getElementById('toast').textContent };
  }, r3c0.u0);
  check(r3c0.n === 1239 && r3c.n === 1242 && r3c.after8.join() === '3,3,3' && r3c.then === 600 && /after page 8/.test(r3c.toast) && /removed/.test(r3c.toast), 'second insert whose target went while its picker was open: ' + JSON.stringify({ r3c0, r3c }));
  await t.eval(async () => { const a = window.__ls; for (let k = 0; k < 3; k++) { a.run('undo'); await a.mutate(() => {}); await new Promise((r) => setTimeout(r, 100)); } });
  await t.idle();

  // 4. rotate / move / extract, then Undo in the same task: undo takes back that action
  const r4 = await t.eval(async () => {
    const a = window.__ls, p = a.doc.pages, out = {};
    a.setPageSelection([p[2]]);
    a.run('rotatePage');
    a.run('undo');
    await new Promise((r) => setTimeout(r, 300));
    await a.mutate(() => {});
    out.rotate = { rot: p[2].userRotation, redo: a.history.redoStack.length };
    const p3 = a.doc.pages[2], p4 = a.doc.pages[3];
    a.movePagesTo([p3], a.doc.pages[10]);
    a.run('undo');
    await new Promise((r) => setTimeout(r, 300));
    await a.mutate(() => {});
    out.move = { back: a.doc.pages[2] === p3 && a.doc.pages[3] === p4, redo: a.history.redoStack.length };
    await a.mutate(() => { a.history.push(); a.doc.pages[6].userRotation = 90; a.features.refreshAll(); });
    a.setPageSelection([a.doc.pages[6]]);
    a.run('extractPages');
    a.run('undo'); // undoes the rotation in the original, after the copy was made
    await new Promise((r) => setTimeout(r, 1200));
    out.extract = { tabs: a.tabs.length, copyRot: a.tabs[1]?.doc?.pages[0]?.userRotation ?? (a.doc.pages.length === 1 ? a.doc.pages[0].userRotation : null), origRot: a.tabs[0].doc.pages[6].userRotation };
    return out;
  });
  check(r4.rotate.rot === 0 && r4.rotate.redo >= 1, 'rotate then undo in one task: ' + JSON.stringify(r4));
  check(r4.move.back && r4.move.redo >= 1, 'move then undo in one task: ' + JSON.stringify(r4));
  check(r4.extract.tabs === 2 && r4.extract.copyRot === 90 && r4.extract.origRot === 0, 'extract then undo in one task: ' + JSON.stringify(r4));
  await t.eval(() => { const a = window.__ls; for (const x of a.tabs) x.savedTop = x === a.tabs.find((y) => y.doc === a.doc) ? a.history.stateId : x.history.stateId; a.savedTop = a.history.stateId; a.savedSnap = null; });
  assert(!bad.length, bad.join('\n'));
  const errs = t.errors().filter((e) => !/Warning: /.test(e));
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
