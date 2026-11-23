// Organize pages in the sidebar: click / Shift-click / Cmd-click selection, drag to
// move the selection, rotate / delete / insert blank / insert from file / extract to
// a new tab on the selection (context menu and Page menu commands), one undo step
// each; then the same operations on a 961-page document, timed.
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const root = new URL('../..', import.meta.url).pathname;
  const file = await makeBig(TMP + 'big40.pdf', 40);
  const t = await launch(file);
  await t.idle();
  // in-page helpers: thumbnail element of page index i, a click with modifiers
  await t.eval(() => {
    const a = window.__ls;
    window.__th = (i) => a.thumbEl(i); // (thumbnail groups far from view are out of the DOM)
    window.__clickThumb = (i, mods = {}) => window.__th(i).dispatchEvent(new MouseEvent('click', { bubbles: true, ...mods }));
    window.__sel = () => a.pageSelection().map((p) => a.doc.pages.indexOf(p) + 1);
    window.__ids = () => a.doc.pages.map((p) => p.id);
  });
  const sel = () => t.eval(() => window.__sel());

  // selection
  await t.eval(() => window.__clickThumb(2));
  assert((await sel()).join() === '3', 'click: ' + (await sel()));
  assert(await t.eval(() => window.__ls.current === window.__ls.doc.pages[2]), 'click did not go to page 3');
  await t.eval(() => window.__clickThumb(5, { shiftKey: true }));
  assert((await sel()).join() === '3,4,5,6', 'shift-click: ' + (await sel()));
  await t.eval(() => window.__clickThumb(4, { metaKey: true }));
  assert((await sel()).join() === '3,4,6', 'cmd-click toggle: ' + (await sel()));
  assert(await t.eval(() => [2, 3, 5].every((i) => window.__th(i).classList.contains('selected')) && !window.__th(4).classList.contains('selected')), 'selected classes');

  // rotate the selection (Page menu command): one undo step
  const ids0 = await t.eval(() => window.__ids());
  await t.eval(() => window.__ls.run('rotatePage'));
  await t.idle();
  let rot = await t.eval(() => window.__ls.doc.pages.map((p) => p.userRotation));
  assert(rot[2] === 90 && rot[3] === 90 && rot[5] === 90 && rot[4] === 0 && rot.filter((r) => r).length === 3, 'rotate selection: ' + rot.slice(0, 8));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  rot = await t.eval(() => window.__ls.doc.pages.map((p) => p.userRotation));
  assert(rot.every((r) => r === 0), 'one undo un-rotates all three');

  // drag the selection (grabbed by page 4) onto page 1: 3,4,6 move in front of it
  // (a pointer drag, the page drag shared with Organize Pages: features/pagedrag.js)
  await t.eval(() => (document.getElementById('thumbs').scrollTop = 0));
  const thr = (i) => t.eval((i) => { const r = window.__th(i).querySelector('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top }; }, i);
  const from = await thr(3), to = await thr(0);
  await t.win.mouse.move(from.x, from.y);
  await t.win.mouse.down();
  await t.win.mouse.move(from.x, from.y - 20, { steps: 3 });
  await t.win.mouse.move(to.x, to.top + 8, { steps: 6 });
  await t.win.mouse.up();
  await t.idle();
  let ids = await t.eval(() => window.__ids());
  const want = [ids0[2], ids0[3], ids0[5], ids0[0], ids0[1], ids0[4], ...ids0.slice(6)];
  assert(ids.join() === want.join(), 'drag moved: ' + ids.slice(0, 8) + ' want ' + want.slice(0, 8));
  assert((await t.eval(() => window.__th(0).querySelector('span').textContent)) === '1' && (await t.eval(() => window.__th(5).querySelector('span').textContent)) === '6', 'labels renumbered');
  assert((await sel()).join() === '1,2,3', 'selection follows the moved pages: ' + (await sel()));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert((await t.eval(() => window.__ids())).join() === ids0.join(), 'one undo restores the order');

  // context menu on a selected thumbnail: delete the selection (3 pages), undo
  await t.eval(() => { window.__clickThumb(2); window.__clickThumb(5, { shiftKey: true }); }); // 3..6
  const menu = async (i, label) => {
    await t.eval(([i, label]) => {
      const th = window.__th(i), r = th.getBoundingClientRect();
      th.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 5, clientY: r.top + 5 }));
      const item = [...document.querySelectorAll('.ctx-menu div')].find((d) => d.textContent.startsWith(label));
      if (!item) throw new Error('no menu item ' + label + ' in ' + [...document.querySelectorAll('.ctx-menu div')].map((d) => d.textContent));
      item.click();
    }, [i, label]);
    await t.idle();
  };
  await menu(3, 'Delete 4 pages');
  assert((await t.eval(() => window.__ls.doc.pages.length)) === 36, 'delete 4 selected pages');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert((await t.eval(() => window.__ids())).join() === ids0.join(), 'undo of delete');

  // insert blank after the selection's last page; insert pages from a file after it
  await t.eval(() => { window.__clickThumb(2); window.__clickThumb(3, { shiftKey: true }); }); // 3..4
  await menu(2, 'Insert blank page after');
  ids = await t.eval(() => window.__ids());
  assert(ids.length === 41 && !ids0.includes(ids[4]) && ids[3] === ids0[3], 'blank after page 4: ' + ids.slice(0, 6));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), root + 'test/fixtures/invoice.pdf');
  await t.eval(() => { window.__clickThumb(2); window.__clickThumb(3, { shiftKey: true }); });
  await menu(2, 'Insert pages from file after');
  ids = await t.eval(() => window.__ids());
  const added = ids.length - 40;
  assert(added >= 1 && ids[3] === ids0[3] && !ids0.includes(ids[4]) && ids[4 + added] === ids0[4], 'pages from file after page 4: ' + ids.slice(0, 8));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert((await t.eval(() => window.__ids())).join() === ids0.join(), 'undo of insert from file');

  // extract the selection (pages 3-4) to a new tab; the original is untouched; the new
  // tab keeps working after the original is closed (shared pdf.js document)
  await t.eval(() => { window.__clickThumb(2); window.__clickThumb(3, { shiftKey: true }); });
  await t.eval(() => window.__ls.run('extractPages'));
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc.pages.length === 2 && window.__ls.views.get(window.__ls.current)?.paintedAt);
  const ex = await t.eval(() => ({ name: window.__ls.doc.name, n: window.__ls.doc.pages.length, rot: window.__ls.doc.pages.map((p) => p.userRotation), dirty: document.querySelector('.tab.active').classList.contains('dirty') }));
  assert(ex.n === 2 && /pages 3-4/.test(ex.name) && ex.dirty, 'extract: ' + JSON.stringify(ex));
  assert((await t.eval(() => window.__ls.tabs[0].doc.pages.length)) === 40, 'extract changed the original');
  await t.eval(() => window.__ls.showTab(0));
  await t.idle();
  await t.eval(() => { const a = window.__ls; a.savedTop = a.history.stateId; a.savedSnap = null; return a.features.runCommand('closeTab'); });
  await t.idle(500);
  const after = await t.eval(async () => {
    const a = window.__ls;
    a.setZoom(a.zoom * 1.3); // renders the extracted pages again from the shared document
    for (let i = 0; i < 200 && !(a.views.get(a.current)?.paintedAt && a.views.get(a.current).renderedScale === a.views.get(a.current).displayScale()); i++) await new Promise((r) => setTimeout(r, 20));
    const v = a.views.get(a.current);
    return { tabs: a.tabs.length, painted: !!v?.paintedAt, scaleOk: Math.abs(v.renderedScale - v.displayScale()) < 1e-4 };
  });
  assert(after.tabs === 1 && after.painted && after.scaleOk, 'extracted tab after closing the original: ' + JSON.stringify(after));
  await t.eval(() => { const a = window.__ls; a.savedTop = a.history.stateId; a.savedSnap = null; return a.features.runCommand('closeTab'); });
  await t.idle();

  // an open, changed text edit is finished before Extract (and the other page actions) copy pages
  const textOf = (tab, i) => t.eval(([tab, i]) => window.__ls.tabs[tab].doc.pages[i].objects.filter((o) => o.kind === 'text').map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join(' ')).join('|'), [tab, i]);
  const typeInto = async (i, s) => {
    await t.eval((i) => window.__ls.goToPage(i + 1), i);
    await t.idle(300);
    await t.tool('text');
    const c = await t.pt(i, 120, 704 - 3 * 14.5 + 3);
    await t.win.mouse.click(c.x, c.y);
    await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 20000 });
    await t.idle(200);
    await t.win.keyboard.type(s, { delay: 15 });
  };
  await t.eval((p) => window.__ls.openPath(p), file);
  await t.win.waitForFunction(() => window.__ls.doc?.pages.length === 40 && window.__ls.views.get(window.__ls.current)?.paintedAt);
  await t.idle();
  await typeInto(2, 'EXTRACTME');
  await t.eval(() => { window.__clickThumb(2); window.__clickThumb(3, { shiftKey: true }); });
  await t.eval(() => window.__ls.run('extractPages'));
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.views.get(window.__ls.current)?.paintedAt);
  await t.idle();
  const exText = await textOf(1, 0), srcText = await textOf(0, 2);
  assert(srcText.includes('EXTRACTME') && exText.includes('EXTRACTME'), 'extract with an open edit: source ' + srcText + ' / extracted ' + exText);
  await t.eval(() => { const a = window.__ls; a.savedTop = a.history.stateId; a.savedSnap = null; return a.features.runCommand('closeTab'); });
  await t.idle(300);
  // Extract while the text click is still loading (1.5 s): the copy gets what was typed too
  await t.eval(() => window.__ls.goToPage(7));
  await t.idle(300);
  await t.tool('text');
  await t.eval(() => (window.__ls.textDelay = 1500));
  const c7 = await t.pt(6, 120, 704 - 3 * 14.5 + 3);
  await t.win.mouse.click(c7.x, c7.y);
  await t.win.keyboard.type('QQZ', { delay: 15 });
  await t.eval(() => { window.__clickThumb(6); return window.__ls.run('extractPages'); });
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc.pages.length === 1 && window.__ls.views.get(window.__ls.current)?.paintedAt, null, { timeout: 20000 });
  await t.idle();
  await t.eval(() => (window.__ls.textDelay = 0));
  const ex2 = { copy: await textOf(1, 0), orig: await textOf(0, 6) };
  assert(ex2.copy.includes('QQZ') && ex2.orig.includes('QQZ'), 'extract while text loads: ' + JSON.stringify(ex2));
  await t.eval(() => { const a = window.__ls; a.savedTop = a.history.stateId; a.savedSnap = null; return a.features.runCommand('closeTab'); });
  await t.idle(300);
  // the same, and a dialog opens while it waits: the new tab comes forward only once the
  // dialog is closed (extract runs in the edit queue for the tab it was asked in, then
  // waits for no drag and no dialog, like opening a file)
  await t.eval(() => window.__ls.goToPage(8));
  await t.idle(300);
  await t.tool('text');
  await t.eval(() => (window.__ls.textDelay = 1200));
  const c8 = await t.pt(7, 120, 704 - 3 * 14.5 + 3);
  await t.win.mouse.click(c8.x, c8.y);
  const asked = await t.eval(() => { const a = window.__ls; a.setPageSelection([a.doc.pages[7]]); a.run('extractPages'); a.run('page.prompt'); return { tabs: a.tabs.length, open: a.editor.isOpen }; });
  assert(asked.tabs === 1 && !asked.open, 'test setup: the text click should still be loading: ' + JSON.stringify(asked));
  await t.win.waitForSelector('#modal-root [data-in]', { timeout: 5000 });
  await t.win.waitForTimeout(2200);
  const under = await t.eval(() => ({ tabs: window.__ls.tabs.length, front: window.__ls.doc.pages.length }));
  await t.win.keyboard.press('Escape');
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc.pages.length === 1, null, { timeout: 20000 });
  await t.eval(() => (window.__ls.textDelay = 0));
  assert(under.front === 40, 'extracted tab came forward under an open dialog: ' + JSON.stringify(under));
  await t.idle();
  await t.eval(() => { const a = window.__ls; a.savedTop = a.history.stateId; a.savedSnap = null; return a.features.runCommand('closeTab'); });
  await t.idle(300);
  await typeInto(4, 'ROTATEME');
  await t.eval(() => { window.__clickThumb(4); });
  await t.eval(() => window.__ls.run('rotatePage'));
  await t.idle();
  const rr = await t.eval(() => ({ open: window.__ls.editor.isOpen, rot: window.__ls.doc.pages[4].userRotation }));
  assert(!rr.open && rr.rot === 90 && (await textOf(0, 4)).includes('ROTATEME'), 'rotate with an open edit: ' + JSON.stringify(rr));
  await t.eval(() => window.__ls.run('undo')); // the rotation
  await t.idle();
  assert((await t.eval(() => window.__ls.doc.pages[4].userRotation)) === 0 && (await textOf(0, 4)).includes('ROTATEME'), 'one undo takes back only the rotation');
  await t.tool('move');

  // deleting pages 1 and 30 while page 30 is on screen: the page after it takes its
  // place on screen, and becomes current, announced once
  await t.eval(() => window.__ls.goToPage(30));
  await t.idle(400);
  const del = await t.eval(async () => {
    const a = window.__ls, vp = document.getElementById('viewport');
    const p30 = a.doc.pages[29], p31 = a.doc.pages[30];
    const top0 = a.views.get(p30).el.getBoundingClientRect().top - vp.getBoundingClientRect().top;
    a.setPageSelection([a.doc.pages[0], p30]);
    const ev = [];
    const off = a.features.on('page-current', (p) => ev.push(a.doc.pages.indexOf(p)));
    await a.run('deletePage');
    await a.mutate(() => {});
    await new Promise((r) => setTimeout(r, 600));
    off();
    const top1 = a.views.get(p31).el.getBoundingClientRect().top - vp.getBoundingClientRect().top;
    return { ev, cur: a.doc.pages.indexOf(a.current), want: a.doc.pages.indexOf(p31), top0: Math.round(top0), top1: Math.round(top1) };
  });
  assert(del.ev.length === 1 && del.ev[0] === del.want && del.cur === del.want && Math.abs(del.top1 - del.top0) < 30, 'delete 1 and 30: ' + JSON.stringify(del));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(400);

  // a thumbnail removed while off screen is drawn again after undo
  await t.eval(() => { window.__ls.goToPage(1); document.getElementById('thumbs').scrollTop = 0; });
  await t.idle(400);
  await t.eval(() => { window.__ls.setPageSelection([window.__ls.doc.pages[33]]); return window.__ls.run('deletePage'); });
  await t.idle(300);
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);
  await t.eval(() => window.__th(33).scrollIntoView());
  await t.win.waitForTimeout(1200);
  assert(await t.eval(() => window.__th(33).querySelector('canvas').width > 1), 'thumbnail of the restored page stays blank');

  // two files at once: inserted together, one undo step takes both out
  await t.app.evaluate(({ dialog }, fs) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: fs })), [root + 'test/fixtures/invoice.pdf', root + 'test/fixtures/rotated.pdf']);
  const before2 = await t.eval(() => ({ n: window.__ls.doc.pages.length, undo: window.__ls.history.undoStack.length }));
  await t.eval(() => { window.__clickThumb(5); });
  await t.eval(() => window.__ls.run('addPages'));
  await t.idle(500);
  const after2 = await t.eval(() => ({ n: window.__ls.doc.pages.length, undo: window.__ls.history.undoStack.length }));
  assert(after2.n > before2.n + 1 && after2.undo === before2.undo + 1, 'two files, one step: ' + JSON.stringify({ before2, after2 }));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert((await t.eval(() => window.__ls.doc.pages.length)) === before2.n, 'one undo removes both files');

  // a failing second file: nothing inserted, and the first file's source isn't kept
  await t.app.evaluate(({ dialog }, fs) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: fs })), [root + 'test/fixtures/invoice.pdf', root + 'test/fixtures/no-such-file.pdf']);
  const before3 = await t.eval(() => ({ n: window.__ls.doc.pages.length, undo: window.__ls.history.undoStack.length, sources: window.__ls.doc.sources.length }));
  await t.eval(() => { window.__destroyed = 0; window.__ls.run('addPages'); });
  await t.idle(800);
  const after3 = await t.eval(() => ({ n: window.__ls.doc.pages.length, undo: window.__ls.history.undoStack.length, sources: window.__ls.doc.sources.length, staged: window.__ls.lastStaged?.map((w) => !!w.deref()?.destroyed) }));
  assert(after3.n === before3.n && after3.undo === before3.undo && after3.sources === before3.sources && after3.staged?.length === 1 && after3.staged.every(Boolean), 'failed multi-file insert: ' + JSON.stringify({ before3, after3 }));

  // 961 pages: select all, rotate, undo, move 300 pages to the end, delete 500, undo; each timed
  const big = await makeBig(TMP + 'big961v.pdf', 961, { scanEvery: 0 });
  await t.eval((p) => window.__ls.openPath(p), big);
  await t.win.waitForFunction(() => window.__ls.doc?.pages.length === 961 && window.__ls.views.get(window.__ls.current)?.paintedAt, null, { timeout: 60000 });
  await t.idle();
  const times = await t.eval(async () => {
    const a = window.__ls, out = {};
    const time = async (k, fn) => {
      const t0 = performance.now();
      await fn();
      await a.mutate(() => {});
      await new Promise((r) => requestAnimationFrame(r));
      out[k] = Math.round(performance.now() - t0);
    };
    await time('selectAll', () => { window.__clickThumb(0); window.__clickThumb(960, { shiftKey: true }); });
    if (a.pageSelection().length !== 961) throw new Error('range select of 961: ' + a.pageSelection().length);
    await time('rotate961', () => a.run('rotatePage'));
    if (!a.doc.pages.every((p) => p.userRotation === 90)) throw new Error('not all rotated');
    await time('undo', () => a.run('undo'));
    await time('select300', () => { window.__clickThumb(100); window.__clickThumb(399, { shiftKey: true }); });
    await time('move300', () => a.movePagesTo(a.pageSelection(), null));
    if (a.doc.pages.at(-1) !== a.pageSelection().at(-1)) throw new Error('move to end');
    await time('undoMove', () => a.run('undo'));
    await time('select500', () => { window.__clickThumb(0); window.__clickThumb(499, { shiftKey: true }); });
    await time('delete500', () => a.run('deletePage'));
    if (a.doc.pages.length !== 461) throw new Error('delete 500: ' + a.doc.pages.length);
    await time('undoDelete', () => a.run('undo'));
    if (a.doc.pages.length !== 961) throw new Error('undo delete 500');
    return out;
  });
  console.log('961-page organize ms', JSON.stringify(times));
  for (const [k, ms] of Object.entries(times)) assert(ms < 400, `961 pages: ${k} took ${ms} ms`);
  const errs = t.errors().filter((e) => !/Warning: /.test(e) && !/no-such-file/.test(e)); // (the failing insert above reports its error)
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
