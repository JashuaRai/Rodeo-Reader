// Combine Files, Acrobat's way: File > Combine Files… asks for files (one unreadable: left out,
// said), then every page shows in the Organize grid in a staging tab that is never Edited; the
// first page of each file carries its name, the rest the file's own numbers. Add open documents
// (an open tab's unsaved rotation comes along), Add files, a real drag, Delete, Escape and a
// double-click (neither leaves); Combine: the tab is "Combined", unsaved, the page view at page 1;
// the sources unchanged; the saved file passes qpdf --check in the arranged order. Then Cancel
// closes a staging tab without asking, and Save on one combines first. Through the real menu, buttons, mouse and keys.
import { writeFileSync, statSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { root, assert, install, labeled, pageLabels, qpdfOk, clickCell, dragTo } from './lib_organize.mjs';

export default async ({ launch }) => {
  const fa = await labeled(TMP + 'cbA.pdf', 'Alpha', 5), fb = await labeled(TMP + 'cbB.pdf', 'Bravo', 3), fc = await labeled(TMP + 'cbC.pdf', 'Charlie', 8);
  const tabFile = await labeled(TMP + 'cbT.pdf', 'Tango', 4);
  const bad = TMP + 'cb_bad.pdf';
  writeFileSync(bad, '%PDF-1.4\nthis is not a pdf at all\n');
  const img = root + 'test/fixtures/photo_sign.jpg';
  const sizeA = statSync(fa).size;
  const t = await launch(tabFile);
  await t.idle();
  await install(t);
  // an unsaved edit in the open tab: page 2 rotated
  await t.eval(() => { window.__ls.setPageSelection([window.__ls.doc.pages[1]]); return window.__ls.run('rotatePage'); });
  await t.idle();
  const pick = (files) => t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f })), files);
  const labels = () => t.eval(() => [...document.querySelectorAll('#organize .org-cell')].sort((a, b) => a._page && b._page ? window.__ls.doc.pages.indexOf(a._page) - window.__ls.doc.pages.indexOf(b._page) : 0).map((c) => c.querySelector('span u').textContent));
  const state = () => t.eval(() => ({
    n: window.__ls.doc.pages.length, name: window.__ls.doc.name, combining: !!window.__ls.doc.combining, tabs: window.__ls.tabs.length,
    grid: window.__lsOrganize.isOpen(), mode: document.getElementById('organize').classList.contains('combining'),
    dirty: document.querySelector('.tab.active').classList.contains('dirty'), title: document.getElementById('doc-title').textContent,
  }));
  const bar = (label) => `#organize .org-bar button[aria-label="${label}"]`;

  // File > Combine Files… (the menu item); the picker answers three files and a broken one
  await pick([fa, bad, fb, img]);
  await t.app.evaluate(({ Menu, BrowserWindow }) => {
    const file = Menu.getApplicationMenu().items.find((i) => i.label === 'File');
    file.submenu.items.find((i) => i.label === 'Combine Files…').click(undefined, BrowserWindow.getAllWindows()[0]);
  });
  await t.win.waitForFunction(() => window.__ls.doc?.combining && window.__lsOrganize.isOpen(), null, { timeout: 20000 });
  await t.eval(() => window.__orgQuiet());
  let s = await state();
  assert(s.n === 9 && s.tabs === 2 && s.mode && s.name === 'Combine Files', 'the staging tab in the grid: ' + JSON.stringify(s));
  assert(!s.dirty && !/Edited/.test(s.title), 'the staging tab is not Edited: ' + JSON.stringify(s));
  assert(/Left out cb_bad\.pdf/.test(await t.eval(() => document.querySelector('#toast').textContent)), 'the broken file was left out, said');
  let l = await labels();
  assert(l.join() === 'cbA.pdf,2,3,4,5,cbB.pdf,2,3,photo_sign.jpg', 'labels: ' + l);
  const shown = await t.eval(() => [...document.querySelectorAll('#organize .org-bar button')].filter((b) => b.offsetParent).map((b) => b.getAttribute('aria-label') || b.textContent));
  assert(shown.includes('Add Files…') && shown.includes('Add Open Documents') && shown.includes('Combine') && shown.includes('Cancel') && !shown.includes('Extract') && !shown.includes('Done') && !shown.includes('Combine Files…'), 'the bar in combine mode: ' + shown);

  // Add open documents (the bar's button): the open tab's 4 pages, its unsaved rotation too
  await t.win.click(bar('Add Open Documents'));
  await t.win.waitForFunction(() => window.__ls.doc.pages.length === 13, null, { timeout: 10000 });
  // Add files with nothing selected: at the end
  await t.eval(() => window.__lsOrganize.setSel([]));
  await pick([fc]);
  await t.win.click(bar('Add Files…'));
  await t.win.waitForFunction(() => window.__ls.doc.pages.length === 21, null, { timeout: 10000 });
  await t.eval(() => window.__orgQuiet());
  l = await labels();
  assert(l.slice(9).join() === 'cbT.pdf,2,3,4,cbC.pdf,2,3,4,5,6,7,8', 'added: ' + l);

  // a real drag: Tango 1 to the front; then Charlie 1 deleted with the Delete key
  await dragTo(t, 9, 0);
  await t.eval(() => window.__orgQuiet());
  l = await labels();
  assert(l.slice(0, 3).join() === 'cbT.pdf,cbA.pdf,2' && l[10] === 'cbT.pdf', 'after the drag: ' + l);
  await clickCell(t, 13);
  await t.key('Backspace');
  await t.win.waitForFunction(() => window.__ls.doc.pages.length === 20, null, { timeout: 10000 });
  // Escape and a double-click keep the grid
  await t.key('Escape');
  await clickCell(t, 3, [], true);
  await t.idle(300);
  s = await state();
  assert(s.grid && s.combining && s.n === 20 && !s.dirty, 'still combining: ' + JSON.stringify(s));

  // Combine
  await t.win.click('#organize .org-two .btn.primary');
  await t.win.waitForFunction(() => !window.__lsOrganize.isOpen() && window.__ls.doc.name === 'Combined', null, { timeout: 10000 });
  await t.idle(400);
  s = await state();
  const st = await t.eval(() => ({ savePath: window.__ls.doc.savePath, first: window.__ls.current === window.__ls.doc.pages[0], rot: window.__ls.doc.pages.map((p) => p.userRotation) }));
  assert(s.n === 20 && s.tabs === 2 && s.dirty && !s.combining && !st.savePath && st.first, 'combined: ' + JSON.stringify({ s, st }));
  assert(st.rot[10] === 90 && st.rot.filter(Boolean).length === 1, "the open tab's unsaved rotation came along: " + st.rot);
  const src = await t.eval(() => ({ n: window.__ls.tabs[0].doc.pages.length, rot: window.__ls.tabs[0].doc.pages[1].userRotation }));
  assert(src.n === 4 && src.rot === 90, 'the source tab unchanged: ' + JSON.stringify(src));
  assert(statSync(fa).size === sizeA, 'the source file unchanged');

  // Save asks where (a new document); the file is right
  const out = TMP + 'p280_combined.pdf';
  await t.app.evaluate(({ dialog }, p) => { global.offered = null; dialog.showSaveDialog = async (_w, o) => ((global.offered = o.defaultPath), { canceled: false, filePath: p }); }, out);
  await t.eval(() => window.__ls.run('save'));
  await t.idle(800);
  const offered = await t.app.evaluate(() => global.offered);
  assert(/Combined\.pdf$/.test(offered || ''), 'Save asked where, offering Combined.pdf: ' + offered);
  assert(qpdfOk(out), 'qpdf --check');
  const got = pageLabels(out);
  const want = ['Tango 1', 'Alpha 1', 'Alpha 2', 'Alpha 3', 'Alpha 4', 'Alpha 5', 'Bravo 1', 'Bravo 2', 'Bravo 3', '', 'Tango 2', 'Tango 3', 'Tango 4', 'Charlie 2', 'Charlie 3', 'Charlie 4', 'Charlie 5', 'Charlie 6', 'Charlie 7', 'Charlie 8'];
  assert(got.join() === want.join(), 'saved pages: ' + JSON.stringify(got));
  const t2 = await launch(out);
  await t2.idle();
  const re = await t2.eval(() => ({ n: window.__ls.doc.pages.length, rot: window.__ls.doc.pages.map((p) => p.pdfPage?.rotate ?? 0) }));
  assert(re.n === 20 && re.rot[10] === 90, 'reopened: ' + JSON.stringify(re));
  await t2.close();

  // Cancel: the staging tab closes, nothing asked, back to the tab before
  await t.app.evaluate(() => { global.asked = 0; });
  await t.eval((f) => window.__lsCombine.start([f]), fb);
  await t.win.waitForFunction(() => window.__ls.doc?.combining && window.__lsOrganize.isOpen(), null, { timeout: 10000 });
  await dragTo(t, 2, 0); // (an arrangement: still nothing to save)
  assert((await state()).dirty === false, 'arranged, still not Edited');
  await t.win.click('#organize .org-two .btn:not(.primary)');
  await t.win.waitForFunction(() => window.__ls.tabs.length === 3 - 1 && !window.__lsOrganize.isOpen(), null, { timeout: 10000 });
  s = await state();
  assert(s.name === 'p280_combined.pdf' && !s.combining, 'back on the combined (now saved) tab: ' + JSON.stringify(s));
  // Save on a staging tab combines first, then asks where
  await t.eval((f) => window.__lsCombine.start([f]), fb);
  await t.win.waitForFunction(() => window.__ls.doc?.combining && window.__lsOrganize.isOpen(), null, { timeout: 10000 });
  const out2 = TMP + 'p280_saved_staging.pdf';
  await t.app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }); }, out2);
  await t.eval(() => window.__ls.run('save'));
  await t.win.waitForFunction(() => !window.__ls.doc.combining && !window.__lsOrganize.isOpen() && window.__ls.doc.savePath, null, { timeout: 10000 });
  assert(qpdfOk(out2) && pageLabels(out2).join() === 'Bravo 1,Bravo 2,Bravo 3', 'Save combined, then saved: ' + pageLabels(out2));
  const errs = t.errors().filter((l) => !/Indexing all PDF objects/.test(l)); // (pdf.js on the broken file)
  assert(!errs.length, 'errors: ' + errs.join('\n'));
};
