// Organize Pages actions on the selection, each through the existing page operation, one
// Undo step each, with Redo, while the grid shows and follows: Delete (key; every page
// refused), Rotate left / right (strip), Insert Blank Page (strip; the "+" at the start and
// in a gap), Pages from File (two files, in the order picked, into a gap), the context menu,
// Extract; the result selected and the scroll kept. Then Save and reopen: order and text.
import { TMP } from '../tmp.mjs';
import { assert, install, open, sel, clickCell, labeled, pageLabels, qpdfOk } from './lib_organize.mjs';

export default async ({ launch }) => {
  const file = await labeled(TMP + 'org12.pdf', 'Page', 12);
  const fa = await labeled(TMP + 'orgA.pdf', 'Alpha', 2), fb = await labeled(TMP + 'orgB.pdf', 'Bravo', 1);
  const t = await launch(file);
  await t.idle();
  await install(t);
  await open(t);
  const labels = () => t.eval(() => window.__ls.doc.pages.map((p) => (p.source.type === 'blank' ? 'blank' : `${p.source.key === window.__ls.doc.sources[0].key ? 'P' : 'x'}${p.index + 1}`)));
  const ids = () => t.eval(() => window.__ids());
  const undo = async () => { await t.eval(() => window.__ls.run('undo')); await t.idle(200); };
  const redo = async () => { await t.eval(() => window.__ls.run('redo')); await t.idle(200); };
  const strip = async (label) => { await t.win.click(`.org-bar [aria-label="${label}"]`); await t.idle(300); };
  const cellsShown = () => t.eval(() => window.__o.sync(), [...document.querySelectorAll('.org-cell span')].length);
  const ids0 = await ids();

  // Delete by key: pages 3, 5; one undo brings both back; redo removes them again
  await clickCell(t, 2);
  await clickCell(t, 4, ['Meta']);
  await t.win.keyboard.press('Backspace');
  await t.idle(300);
  let now = await ids();
  assert(now.length === 10 && !now.includes(ids0[2]) && !now.includes(ids0[4]), 'delete pages 3 and 5');
  assert((await sel(t)).length === 0, 'nothing selected after a delete');
  assert((await t.eval(() => document.querySelectorAll('.org-cell').length)) === 10, 'the grid follows the delete');
  await undo();
  assert((await ids()).join() === ids0.join(), 'one undo restores both pages');
  assert((await t.eval(() => document.querySelectorAll('.org-cell').length)) === 12, 'the grid follows the undo');
  await redo();
  assert((await ids()).length === 10, 'redo deletes again');
  await undo();
  // every page: refused, as the existing command
  await t.win.keyboard.press('Meta+A');
  await t.win.keyboard.press('Delete');
  await t.idle(300);
  assert((await ids()).length === 12 && /every page/.test(await t.eval(() => document.querySelector('#toast').textContent)), 'deleting every page is refused');

  // Rotate right then left from the strip; one undo step each
  await clickCell(t, 1);
  await clickCell(t, 3, ['Shift']);
  await strip('Rotate Right');
  let rot = await t.eval(() => window.__ls.doc.pages.map((p) => p.userRotation));
  assert(rot.join() === '0,90,90,90,0,0,0,0,0,0,0,0', 'rotate right: ' + rot);
  assert((await sel(t)).join() === '1,2,3', 'the rotated pages stay selected');
  await t.eval(() => window.__orgQuiet());
  const thumb = await t.eval(() => { const c = document.querySelectorAll('.org-cell canvas')[1]; return { w: c.width, h: c.height }; });
  assert(thumb.w > thumb.h, 'the rotated thumbnail is landscape: ' + JSON.stringify(thumb));
  await strip('Rotate Left');
  await strip('Rotate Left');
  rot = await t.eval(() => window.__ls.doc.pages.map((p) => p.userRotation));
  assert(rot.slice(1, 4).join() === '270,270,270', 'rotate left twice: ' + rot);
  await undo();
  await undo();
  rot = await t.eval(() => window.__ls.doc.pages.map((p) => p.userRotation));
  assert(rot.slice(1, 4).join() === '90,90,90', 'undo of two rotations: ' + rot);
  await redo();
  rot = await t.eval(() => window.__ls.doc.pages.map((p) => p.userRotation));
  assert(rot.slice(1, 4).join() === '0,0,0', 'redo of a rotation: ' + rot);
  await undo();
  await undo();
  assert((await t.eval(() => window.__ls.doc.pages.every((p) => !p.userRotation))), 'all rotations undone');

  // Insert Blank Page from the strip: after the last selected page (page 4)
  await clickCell(t, 3);
  await strip('Insert Blank Page');
  let L = await labels();
  assert(L[4] === 'blank' && L.length === 13, 'blank after page 4: ' + L);
  assert((await sel(t)).join() === '4', 'the new page is selected');
  await undo();
  // with nothing selected: at the end
  await t.eval(() => window.__ls.run('deselect'));
  await strip('Insert Blank Page');
  L = await labels();
  assert(L[12] === 'blank', 'blank at the end with no selection: ' + L);
  await undo();

  // the "+" at the very start (hover the left edge of page 1), then Blank Page
  const plus = async (g, atEnd = false) => {
    const p = await t.eval(([g, atEnd]) => window.__o.gapPoint(g, atEnd), [g, atEnd]);
    await t.win.mouse.move(p.x - 30, p.y);
    await t.win.mouse.move(p.x + (atEnd ? -1 : 1), p.y, { steps: 3 });
    await t.win.waitForSelector('.org-plus:not([hidden])', { timeout: 3000 });
    const gap = await t.eval(() => +document.querySelector('.org-plus').dataset.gap);
    await t.win.click('.org-plus');
    await t.win.waitForSelector('.org-menu');
    return gap;
  };
  await t.eval(() => window.__o.scroller().scrollTop = 0);
  assert((await plus(0)) === 0, 'the + at the start is gap 0');
  await t.win.click('.org-menu div:text-is("Blank Page")');
  await t.idle(300);
  L = await labels();
  assert(L[0] === 'blank' && L[1] === 'P1', 'blank at the start: ' + L);
  await undo();
  assert((await plus(3)) === 3, 'the + between pages 3 and 4');
  await t.win.click('.org-menu div:text-is("Blank Page")');
  await t.idle(300);
  L = await labels();
  assert(L[3] === 'blank' && L[2] === 'P3' && L[4] === 'P4', 'blank in a gap: ' + L);
  await undo();

  // Pages from File into the gap after page 6: two files, in the order picked, one undo step
  await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f })), [fb, fa]);
  assert((await plus(6)) === 6, 'the + between pages 6 and 7');
  await t.win.click('.org-menu div:text-is("Pages from File…")');
  await t.idle(500);
  L = await labels();
  const names = await t.eval(() => window.__ls.doc.pages.map((p) => p.source.key && window.__ls.doc.sources.find((s) => s.key === p.source.key)?.path?.split('/').pop()));
  assert(L.length === 15 && names.slice(6, 9).join() === 'orgB.pdf,orgA.pdf,orgA.pdf' && L[5] === 'P6' && L[9] === 'P7', 'two files after page 6, in the order picked: ' + names);
  assert((await sel(t)).join() === '6,7,8', 'the inserted pages are selected: ' + (await sel(t)));
  await undo();
  assert((await ids()).join() === ids0.join(), 'one undo takes out both files');
  await redo();
  assert((await ids()).length === 15, 'redo puts them back');
  await undo();
  // the strip's Insert from File…: at the start is not possible, so after the selection
  await clickCell(t, 11);
  await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), fb);
  await strip('Insert from File…');
  L = await labels();
  assert(L.length === 13 && L[12] === 'x1', 'file after the last page: ' + L);
  await undo();

  // the context menu: rotate the right-clicked selection; delete
  await clickCell(t, 7);
  await clickCell(t, 8, ['Shift']);
  const ctxMenu = async (i, label) => {
    const c = await t.eval((i) => window.__o.cellPoint(i), i);
    await t.win.mouse.click(c.x, c.y, { button: 'right' });
    await t.win.waitForSelector('.org-menu');
    await t.win.click(`.org-menu div:text-is("${label}")`);
    await t.idle(300);
  };
  await ctxMenu(8, 'Rotate 2 pages right');
  rot = await t.eval(() => window.__ls.doc.pages.map((p) => p.userRotation));
  assert(rot[7] === 90 && rot[8] === 90 && rot.filter(Boolean).length === 2, 'context menu rotate: ' + rot);
  await undo();
  await ctxMenu(10, 'Delete page'); // right-click on an unselected page selects only it
  assert((await ids()).length === 11 && !(await ids()).includes(ids0[10]), 'context menu delete of the right-clicked page');
  await undo();

  // scroll position kept after an action (4 across on a short window: scroll a bit first)
  await t.eval(() => window.__o.setAcross(4));
  await t.eval(() => (window.__o.scroller().scrollTop = 200));
  await t.eval(() => window.__orgQuiet());
  await clickCell(t, 5);
  const st0 = await t.eval(() => window.__o.scroller().scrollTop);
  await strip('Rotate Right');
  const st1 = await t.eval(() => window.__o.scroller().scrollTop);
  assert(st0 === st1, `scroll kept: ${st0} -> ${st1}`);
  await undo();

  // Extract: a new tab with those pages (no undo step); the grid follows the front tab
  await clickCell(t, 1);
  await clickCell(t, 2, ['Shift']);
  await strip('Extract');
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc.pages.length === 2);
  await t.idle(300);
  assert(await t.eval(() => window.__o.isOpen() && document.querySelector('.org-count').textContent === '2 pages'), 'the grid shows the extracted tab');
  assert((await t.eval(() => window.__ls.tabs[0].doc.pages.length)) === 12, 'extract left the original');
  await t.eval(() => { const a = window.__ls; a.savedTop = a.history.stateId; a.savedSnap = null; return a.features.runCommand('closeTab'); });
  await t.idle(400);
  assert(await t.eval(() => window.__o.isOpen() && /^(12 pages|\d+ of 12 selected)$/.test(document.querySelector('.org-count').textContent) && window.__o.geo().n === 12), 'back on the original in the grid');

  // a set of changes, then Save and reopen: order, rotation and text as shown
  await clickCell(t, 0);
  await strip('Rotate Right'); // page 1 turned
  await clickCell(t, 11);
  await t.win.keyboard.press('Backspace'); // page 12 gone
  await t.idle(200);
  await t.eval(() => window.__o.scroller().scrollTop = 0);
  await plus(2);
  await t.win.click('.org-menu div:text-is("Pages from File…")'); // Bravo after page 2
  await t.idle(500);
  await t.eval(() => window.__ls.run('organize.toggle'));
  await t.idle(300);
  const out = TMP + 'p272_out.pdf';
  await t.save(out);
  assert(qpdfOk(out), 'qpdf --check');
  const got = pageLabels(out);
  const want = ['Page 1', 'Page 2', 'Bravo 1', 'Page 3', 'Page 4', 'Page 5', 'Page 6', 'Page 7', 'Page 8', 'Page 9', 'Page 10', 'Page 11'];
  assert(got.join() === want.join(), 'saved order: ' + got);
  const t2 = await launch(out);
  await t2.idle();
  const re = await t2.eval(() => ({ n: window.__ls.doc.pages.length, rot: window.__ls.doc.pages[0].pdfPage.rotate }));
  assert(re.n === 12 && re.rot === 90, 'reopened: ' + JSON.stringify(re));
  await t2.close();
  const errs = t.errors();
  assert(!errs.length, 'errors: ' + errs.join('\n'));
};
