// Combine Files: three PDFs and an image, with page ranges, an open edited tab (its unsaved
// edit as shown), a bad file (an error on its row; the others still combine), reordering by
// the buttons and by drag; the total; the new tab "Combined" (unsaved, Save asks where); the
// sources and their tab unchanged; the saved file passes qpdf --check with the right page
// count, order and text. Through the real dialog buttons and fields.
import { writeFileSync, statSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { root, assert, install, labeled, pageLabels, qpdfOk } from './lib_organize.mjs';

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
  const rows = () => t.eval(() => window.__lsCombine.rows());
  const total = () => t.eval(() => document.querySelector('.cb-total').textContent);
  const errAt = (i) => t.eval((i) => document.querySelectorAll('.cb-err')[i].textContent, i);

  // File > Combine Files… (the menu item)
  await t.app.evaluate(({ Menu, BrowserWindow }) => {
    const file = Menu.getApplicationMenu().items.find((i) => i.label === 'File');
    file.submenu.items.find((i) => i.label === 'Combine Files…').click(undefined, BrowserWindow.getAllWindows()[0]);
  });
  await t.win.waitForSelector('.modal.combine');
  assert(await t.eval(() => document.getElementById('main').inert), 'the app behind the dialog is inert');
  // Add Files… (the picker answers four files, one unreadable), again for a fifth, then Add Open Documents
  await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f })), [fa, bad, fb, img]);
  await t.win.click('.combine [data-a="add"]');
  await t.idle(200);
  await t.eval(() => window.__lsCombine.loaded());
  await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f })), [fc]);
  await t.win.click('.combine [data-a="add"]');
  await t.idle(200);
  await t.eval(() => window.__lsCombine.loaded());
  await t.win.click('.combine [data-a="open"]');
  await t.idle(200);
  let r = await rows();
  assert(r.map((x) => x.name).join() === 'cbA.pdf,cb_bad.pdf,cbB.pdf,photo_sign.jpg,cbC.pdf,cbT.pdf', 'rows: ' + r.map((x) => x.name));
  assert(r[0].count === 5 && r[2].count === 3 && r[3].count === 1 && r[4].count === 8 && r[5].count === 4, 'page counts: ' + JSON.stringify(r.map((x) => x.count)));
  assert(r[1].error && (await errAt(1)).length > 3, 'the bad file has an error on its row: ' + r[1].error);
  assert((await total()) === 'Total: 21 pages', 'total: ' + (await total()));

  // ranges, typed into the fields: a bad one is explained and blocks Combine
  const typeRange = async (i, v) => {
    const f = (await t.win.$$('.cb-range'))[i];
    await f.fill(v);
    await t.idle(100);
  };
  await typeRange(4, '2-3, 9');
  assert(/past the end/.test(await errAt(4)), 'past-the-end range explained: ' + (await errAt(4)));
  await t.win.click('.combine [data-a="combine"]');
  await t.idle(300);
  assert((await t.eval(() => window.__ls.tabs.length)) === 1 && /Fix the page range/.test(await t.eval(() => document.querySelector('#toast').textContent)), 'a bad range blocks Combine');
  await typeRange(4, 'x7');
  assert(/not a page or a range/.test(await errAt(4)), 'garbage range explained: ' + (await errAt(4)));
  await typeRange(4, '2-3, 7-');
  await typeRange(0, '4, 1');
  await typeRange(5, ' all ');
  assert((await errAt(4)) === '' && (await total()) === 'Total: 14 pages', 'total with ranges: ' + (await total()));

  // reorder: Move Up on the image row (3 -> 2); drag cbT (5) before cbA (0); Move Down on the bad row
  await t.eval(() => document.querySelectorAll('.cb-row')[3].querySelector('[data-a="up"]').click());
  await t.idle(100);
  await t.eval(() => {
    const rows = document.querySelectorAll('.cb-row'), dt = new DataTransfer();
    rows[5].dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
    rows[0].dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
    rows[0].dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await t.idle(100);
  r = await rows();
  assert(r.map((x) => x.name).join() === 'cbT.pdf,cbA.pdf,cb_bad.pdf,photo_sign.jpg,cbB.pdf,cbC.pdf', 'reordered: ' + r.map((x) => x.name));
  await t.eval(() => document.querySelectorAll('.cb-row')[2].querySelector('[data-a="down"]').click());
  await t.idle(100);
  r = await rows();
  assert(r[2].name === 'photo_sign.jpg' && r[3].name === 'cb_bad.pdf', 'move down: ' + r.map((x) => x.name));
  assert(r[0].range.trim() === 'all' && r[1].range === '4, 1' && r[5].range === '2-3, 7-', 'ranges travel with their rows: ' + JSON.stringify(r.map((x) => x.range)));

  // Combine (the bad row is skipped)
  await t.win.click('.combine [data-a="combine"]');
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc.name === 'Combined', null, { timeout: 20000 });
  await t.idle(400);
  const st = await t.eval(() => ({ n: window.__ls.doc.pages.length, dirty: document.querySelector('.tab.active').classList.contains('dirty'), savePath: window.__ls.doc.savePath, dialog: !!document.querySelector('.modal.combine'), rot: window.__ls.doc.pages.map((p) => p.userRotation) }));
  assert(st.n === 14 && st.dirty && !st.savePath && !st.dialog, 'combined tab: ' + JSON.stringify(st));
  assert(st.rot[1] === 90 && st.rot.filter(Boolean).length === 1, "the open tab's unsaved rotation came along: " + st.rot);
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
  const want = ['Tango 1', 'Tango 2', 'Tango 3', 'Tango 4', 'Alpha 4', 'Alpha 1', '', 'Bravo 1', 'Bravo 2', 'Bravo 3', 'Charlie 2', 'Charlie 3', 'Charlie 7', 'Charlie 8'];
  assert(got.join() === want.join(), 'saved pages: ' + JSON.stringify(got));
  const t2 = await launch(out);
  await t2.idle();
  const re = await t2.eval(() => ({ n: window.__ls.doc.pages.length, rot: window.__ls.doc.pages.map((p) => p.pdfPage?.rotate ?? 0) }));
  assert(re.n === 14 && re.rot[1] === 90, 'reopened: ' + JSON.stringify(re));
  await t2.close();
  const errs = t.errors().filter((l) => !/Indexing all PDF objects/.test(l)); // (pdf.js on the broken file)
  assert(!errs.length, 'errors: ' + errs.join('\n'));
};
