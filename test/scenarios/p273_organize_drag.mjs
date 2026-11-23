// Organize Pages: moving pages by dragging, with the real mouse. One page and several pages
// (grabbed by any of them) to the start, the end and the middle; the insertion marker; the
// grid scrolling by itself near its bottom edge; Escape cancels (nothing changed); one Undo
// step per move, Redo; the moved pages selected. Then Save: the order as shown.
import { TMP } from '../tmp.mjs';
import { assert, install, open, sel, clickCell, dragTo, labeled, pageLabels, qpdfOk } from './lib_organize.mjs';

export default async ({ launch }) => {
  const file = await labeled(TMP + 'org40.pdf', 'Page', 40);
  const t = await launch(file);
  await t.idle();
  await install(t);
  await open(t);
  const order = () => t.eval(() => window.__ls.doc.pages.map((p) => p.index + 1).join());
  const seq = (...parts) => parts.flat().join();
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const undo = async () => { await t.eval(() => window.__ls.run('undo')); await t.idle(200); };
  const top = () => t.eval(() => (window.__o.scroller().scrollTop = 0));
  const all = range(1, 40).join();

  // one page (5) to the start
  await top();
  await dragTo(t, 4, 0);
  assert((await order()) === seq(5, range(1, 4), range(6, 40)), 'page 5 to the start: ' + (await order()));
  assert((await sel(t)).join() === '0', 'the moved page is selected: ' + (await sel(t)));
  await undo();
  assert((await order()) === all, 'undo');

  // pages 2, 3, 9 (grabbed by page 9) into the gap between 6 and 7
  await top();
  await clickCell(t, 1);
  await clickCell(t, 2, ['Shift']);
  await clickCell(t, 8, ['Meta']);
  await dragTo(t, 8, 6);
  assert((await order()) === seq(1, 4, 5, 6, 2, 3, 9, 7, 8, range(10, 40)), 'three pages into the middle: ' + (await order()));
  assert((await sel(t)).join() === '4,5,6', 'the moved pages are selected: ' + (await sel(t)));
  await undo();
  assert((await order()) === all, 'one undo for the multi-page move');
  await t.eval(() => window.__ls.run('redo'));
  await t.idle(200);
  assert((await order()) === seq(1, 4, 5, 6, 2, 3, 9, 7, 8, range(10, 40)), 'redo of the move');
  await undo();

  // pages 1-3 to the very end: the marker shows, and the grid scrolls down by itself while
  // the pointer rests at its bottom edge (the end gap comes into reach)
  await top();
  await t.eval(() => window.__ls.run('deselect'));
  await clickCell(t, 0);
  await clickCell(t, 2, ['Shift']);
  const a = await t.eval(() => window.__o.cellPoint(1));
  await t.win.mouse.move(a.x, a.y);
  await t.win.mouse.down();
  await t.win.mouse.move(a.x + 20, a.y + 20, { steps: 3 });
  const box = await t.eval(() => { const r = window.__o.scroller().getBoundingClientRect(); return { bottom: r.bottom, left: r.left }; });
  await t.win.mouse.move(a.x, box.bottom - 6, { steps: 4 });
  const marker = await t.eval(() => !document.querySelector('.org-marker').hidden);
  await t.win.waitForFunction(() => { const s = window.__o.scroller(); return s.scrollTop + s.clientHeight >= s.scrollHeight - 2; }, null, { timeout: 15000 });
  const end = await t.eval(() => window.__o.gapPoint(40));
  await t.win.mouse.move(end.x + 30, end.y, { steps: 4 });
  await t.win.mouse.up();
  await t.idle(300);
  assert(marker, 'the insertion marker showed during the drag');
  assert((await order()) === seq(range(4, 40), 1, 2, 3), 'pages 1-3 to the end: ' + (await order()));
  assert((await sel(t)).join() === '37,38,39', 'moved pages selected at the end: ' + (await sel(t)));
  await undo();
  assert((await order()) === all, 'undo of the move to the end');

  // a gap at the end of a row (6 across: after page 12, before page 13 in the next row)
  await top();
  await clickCell(t, 20);
  // (rows 2 to 4 in view, so the gap is under the pointer at the release: a drop counts only
  // over the grid, W5-J review r1)
  await t.eval(() => {
    window.__o.setAcross(6); // (the 6 across this step is written for; another scenario may have left the size)
    const s = window.__o.scroller(), G = window.__o.geo(), top = (i) => 16 + Math.floor(i / G.cols) * G.rowH;
    s.scrollTop = (top(11) + top(20)) / 2 + G.rowH / 2 - s.clientHeight / 2;
    window.__o.sync();
  });
  {
    const a = await t.eval(() => { const r = [...document.querySelectorAll('.org-cell')].find((e) => e.querySelector('span').textContent === '21').querySelector('.org-box').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await t.win.mouse.move(a.x, a.y);
    await t.win.mouse.down();
    await t.win.mouse.move(a.x + 12, a.y + 8, { steps: 3 });
    const b = await t.eval(() => window.__o.gapPoint(12, true));
    await t.win.mouse.move(b.x, b.y, { steps: 6 });
    await t.win.mouse.up();
    await t.idle(200);
  }
  assert((await order()) === seq(range(1, 12), 21, range(13, 20), range(22, 40)), 'page 21 to the end of row 2: ' + (await order()));
  await undo();

  // Escape during a drag: cancelled, nothing changed, no undo step
  await top();
  const steps0 = await t.eval(() => window.__ls.history.stateId);
  const b = await t.eval(() => window.__o.cellPoint(3));
  await t.win.mouse.move(b.x, b.y);
  await t.win.mouse.down();
  await t.win.mouse.move(b.x + 200, b.y + 10, { steps: 5 });
  await t.win.keyboard.press('Escape');
  await t.win.mouse.up();
  await t.idle(200);
  assert((await order()) === all && (await t.eval(() => window.__ls.history.stateId)) === steps0, 'Escape cancels the drag');
  assert(await t.eval(() => window.__o.isOpen() && document.querySelector('.org-marker').hidden), 'the grid stays open, the marker goes');
  // after a real move, ⌘Z (key, then the menu's Undo) during a second drag only ends that drag
  await dragTo(t, 4, 0);
  const moved = await order();
  await t.win.mouse.move(b.x, b.y);
  await t.win.mouse.down();
  await t.win.mouse.move(b.x + 200, b.y + 10, { steps: 5 });
  await t.win.keyboard.press('Meta+Z');
  await t.win.mouse.up();
  await t.idle(200);
  assert((await order()) === moved, '⌘Z during a drag ended it and undid nothing: ' + (await order()));
  await t.win.mouse.move(b.x, b.y);
  await t.win.mouse.down();
  await t.win.mouse.move(b.x + 200, b.y + 10, { steps: 5 });
  await t.eval(() => window.__ls.run('undo'));
  await t.win.mouse.up();
  await t.idle(200);
  assert((await order()) === moved, 'menu Undo during a drag ended it and undid nothing');
  await undo();
  assert((await order()) === all, 'then Undo takes the move back');

  // dropping a page onto its own place changes nothing
  const steps1 = await t.eval(() => window.__ls.history.stateId);
  await dragTo(t, 3, 4);
  assert((await order()) === all && (await t.eval(() => window.__ls.history.stateId)) === steps1, 'a drop in its own gap is no edit');

  // final: three moves, then Save (12 across: every page in view, so each release is over its
  // gap; a drop counts only over the grid)
  await t.eval(() => window.__o.setAcross(12));
  await top();
  await dragTo(t, 39, 0); // 40 first
  await t.eval(() => window.__ls.run('deselect'));
  await clickCell(t, 10);
  await clickCell(t, 11, ['Shift']);
  await dragTo(t, 10, 2); // 10, 11 after page 1 (now: 40, 1, 10, 11, 2, ...)
  await t.eval(() => window.__ls.run('organize.toggle'));
  await t.idle(300);
  const out = TMP + 'p273_out.pdf';
  await t.save(out);
  assert(qpdfOk(out), 'qpdf --check');
  const got = pageLabels(out).map((s) => +s.split(' ')[1]).join();
  const want = seq(40, 1, 10, 11, range(2, 9), range(12, 39));
  assert(got === want, 'saved order: ' + got + ' want ' + want);
  await t.eval(() => window.__o.setAcross(6)); // (the default size back for later scenarios)
  const errs = t.errors();
  assert(!errs.length, 'errors: ' + errs.join('\n'));
};
