// Combine Files, review r1: a bad row never spoils the good ones, and a row that fails at
// Combine leaves every row usable (item 1); pages from a password-protected file keep their
// links, form fields and own rotation in the saved file, through Combine and through Insert
// Pages from File in the grid (item 2); an open document's row shows the pages it will give
// (item 4); a range like "1 2" is refused (item 5); a closed dialog keeps no open document
// (item 9); no password prompt after the dialog is gone (item 10).
import { writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { root, assert, install, open, labeled, pageLabels, qpdfOk } from './lib_organize.mjs';

export default async ({ launch }) => {
  const fa = await labeled(TMP + 'cbA.pdf', 'Alpha', 5), fb = await labeled(TMP + 'cbB.pdf', 'Bravo', 3);
  const doc12 = await labeled(TMP + 'org12.pdf', 'Page', 12), three = await labeled(TMP + 'cb3.pdf', 'Three', 3);
  const damaged = TMP + 'damaged.png';
  writeFileSync(damaged, 'this is plain text, not a PNG\n');
  // a protected file with a form field, links and a rotated page 1
  const forms = root + 'test/fixtures/struct_forms.pdf', rot = TMP + 'cb_forms_rot.pdf', prot = TMP + 'cb_forms_pw.pdf';
  execSync(`qpdf --rotate=+90:1 "${forms}" "${rot}"`);
  execSync(`qpdf --encrypt secret owner 256 -- "${rot}" "${prot}"`);
  const t = await launch(doc12);
  await t.idle();
  await install(t);
  const C = (fn, arg) => t.eval(fn, arg);
  const rows = () => C(() => window.__lsCombine.rows());
  const openDlg = async () => { await C(() => window.__ls.run('combine.open')); await t.win.waitForSelector('.modal.combine'); };
  const closeTab = () => C(() => { const a = window.__ls; a.savedTop = a.history.stateId; a.savedSnap = null; return a.features.runCommand('closeTab'); });
  const answer = async (pw) => {
    await t.win.waitForSelector('#modal-root input[type=password]', { timeout: 10000 });
    await t.win.fill('#modal-root input', pw);
    await t.win.click('#modal-root [data-ok]');
  };

  // item 1: a good PDF, a damaged image, another good PDF
  await openDlg();
  await C(async (f) => { await window.__lsCombine.addPaths(f); }, [fa, damaged, fb]);
  let r = await rows();
  assert(r[1].error && r[0].count === 5 && r[2].count === 3 && !r[0].error && !r[2].error, 'the damaged image is refused when added: ' + JSON.stringify(r));
  // a row that fails at Combine time: nothing is made, the others stay usable
  await C(() => (window.__ls.combineFailOn = 'cbB.pdf'));
  await t.win.click('.combine [data-a="combine"]');
  await t.idle(500);
  r = await rows();
  assert((await C(() => window.__ls.tabs.length)) === 1 && r[2].error && !r[0].error, 'a failing row: no tab, an error on that row: ' + JSON.stringify(r));
  await C(() => (window.__ls.combineFailOn = null));
  await C(() => { window.__lsCombine.remove(2); window.__lsCombine.remove(1); });
  await C(async (f) => { await window.__lsCombine.addPaths(f); }, [fb]);
  await t.win.click('.combine [data-a="combine"]');
  await t.win.waitForFunction(() => window.__ls.doc?.name === 'Combined', null, { timeout: 20000 });
  await t.idle(300);
  assert((await C(() => window.__ls.doc.pages.length)) === 8, 'the first PDF still combines after the failure: ' + (await C(() => window.__ls.doc.pages.length)));
  const out1 = TMP + 'p283_retry.pdf';
  await t.save(out1);
  assert(pageLabels(out1).join() === 'Alpha 1,Alpha 2,Alpha 3,Alpha 4,Alpha 5,Bravo 1,Bravo 2,Bravo 3', 'retry output: ' + pageLabels(out1));
  await closeTab();
  await t.idle(300);

  // item 2: the protected file through Combine, then through Insert Pages from File in the grid
  const annots = (tt) => tt.eval(async () => {
    const out = { rot: window.__ls.doc.pages.map((p) => p.pdfPage.rotate) };
    for (const p of window.__ls.doc.pages) for (const a of await p.pdfPage.getAnnotations()) out[a.subtype] = (out[a.subtype] || 0) + 1;
    return out;
  });
  const t0 = await launch(rot);
  await t0.idle();
  const want = await annots(t0);
  await t0.close();
  assert(want.Widget > 0 && want.Link > 0 && want.rot[0] === 90, 'test setup: the unprotected file: ' + JSON.stringify(want));
  await openDlg();
  await C((f) => { window.__lsCombine.addPaths(f); }, [prot]);
  await answer('secret');
  await t.win.waitForSelector('.modal.combine');
  await C(() => window.__lsCombine.loaded());
  await t.win.click('.combine [data-a="combine"]');
  await t.win.waitForFunction(() => window.__ls.doc?.name === 'Combined', null, { timeout: 20000 });
  await t.idle(300);
  const out2 = TMP + 'p283_protected.pdf';
  await t.save(out2);
  assert(qpdfOk(out2), 'qpdf --check (combined protected file)');
  const t2 = await launch(out2);
  await t2.idle();
  const got2 = await annots(t2);
  await t2.close();
  assert(got2.Widget === want.Widget && got2.Link === want.Link && got2.rot.join() === want.rot.join(), 'Combine kept the protected file\'s fields, links and rotation: ' + JSON.stringify({ got2, want }));
  await closeTab();
  await t.idle(300);
  // Insert Pages from File in the grid, at the start
  await open(t);
  await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), prot);
  await t.eval(() => (window.__o.scroller().scrollTop = 0));
  const g0 = await t.eval(() => window.__o.gapPoint(0));
  await t.win.mouse.move(g0.x - 30, g0.y);
  await t.win.mouse.move(g0.x + 1, g0.y, { steps: 3 });
  await t.win.waitForSelector('.org-plus:not([hidden])');
  await t.win.click('.org-plus');
  await t.win.click('.org-menu div:text-is("Pages from File…")');
  await answer('secret');
  await t.win.waitForFunction(() => window.__ls.doc.pages.length > 12, null, { timeout: 20000 });
  await t.idle(300);
  const nIns = await t.eval(() => window.__ls.doc.pages.length - 12);
  const out3 = TMP + 'p283_inserted.pdf';
  await t.save(out3);
  assert(qpdfOk(out3), 'qpdf --check (inserted protected file)');
  const t3 = await launch(out3);
  await t3.idle();
  const got3 = await annots(t3);
  await t3.close();
  assert(got3.Widget === want.Widget && got3.Link === want.Link && got3.rot.slice(0, nIns).join() === want.rot.join(), 'Insert Pages kept the protected file\'s fields, links and rotation: ' + JSON.stringify({ got3, want }));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);
  await t.eval(() => window.__ls.run('organize.toggle'));
  await t.idle(200);

  // item 4: a slow three-page insert into the 12-page tab, Combine opened meanwhile
  await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), three);
  await C(() => (window.__ls.insertDelay = 1500));
  await C(() => { window.__ls.setPageSelection([window.__ls.doc.pages[11]]); window.__ls.run('addPages'); });
  await t.win.waitForFunction(() => !document.getElementById('busy').hidden, null, { timeout: 5000 });
  await C(() => window.__ls.run('combine.open'));
  await t.win.waitForSelector('.modal.combine', { timeout: 10000 });
  await C(() => window.__lsCombine.addOpen());
  await t.win.waitForFunction(() => window.__ls.doc.pages.length === 15, null, { timeout: 10000 });
  await t.idle(300);
  await C(() => (window.__ls.insertDelay = 0));
  r = await rows();
  const shown = await C(() => ({ count: document.querySelector('.cb-count').textContent, total: document.querySelector('.cb-total').textContent }));
  assert(r[0].count === 15 && shown.count === '15 pages' && shown.total === 'Total: 15 pages', 'the row follows the insert: ' + JSON.stringify({ r, shown }));
  await t.win.click('.combine [data-a="combine"]');
  await t.win.waitForFunction(() => window.__ls.doc?.name === 'Combined', null, { timeout: 20000 });
  assert((await C(() => window.__ls.doc.pages.length)) === 15, 'combined what the row showed');
  await closeTab();
  await t.idle(300);

  // item 5: "1 2" is no range
  assert(await C(() => /not a page or a range/.test(window.__lsCombine.parseRange('1 2', 3).error || '')), '"1 2" refused');
  assert(await C(() => window.__lsCombine.parseRange('1-2, 3', 3).pages.join() === '0,1,2' && window.__lsCombine.parseRange('2-', 3).pages.join() === '1,2' && window.__lsCombine.parseRange('-2', 3).pages.join() === '0,1'), 'good ranges still read');

  // item 9: Add Open Documents, Cancel, close that tab: the document is freed
  await C((f) => window.__ls.openPath(f), fb);
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2);
  await t.idle(300);
  await openDlg();
  await C(() => window.__lsCombine.addOpen());
  await C(() => (window.__wr = new WeakRef(window.__ls.doc)));
  await t.win.click('.combine [data-a="cancel"]');
  await t.idle(200);
  await closeTab();
  await t.idle(500);
  const cdp = await t.win.context().newCDPSession(t.win);
  await cdp.send('HeapProfiler.collectGarbage');
  await t.win.waitForTimeout(500);
  await cdp.send('HeapProfiler.collectGarbage');
  assert(await C(() => !window.__wr.deref()), 'the cancelled dialog kept no open document');

  // item 10: a slow protected file, Cancel while it reads: no password prompt afterwards
  await t.app.evaluate(({ ipcMain }, p) => {
    const fs = process.mainModule.require('fs');
    ipcMain.removeHandler('load-file');
    ipcMain.handle('load-file', async (_e, path) => {
      await new Promise((r) => setTimeout(r, 1500));
      return { name: path.split('/').pop(), path, kind: 'pdf', bytes: fs.readFileSync(path) };
    });
  }, prot);
  await openDlg();
  await C((f) => { window.__lsCombine.addPaths(f); }, [prot]);
  await t.idle(100);
  await t.win.click('.combine [data-a="cancel"]');
  await t.win.waitForTimeout(2500);
  assert(!(await C(() => !!document.querySelector('#modal-root input[type=password]'))), 'no password prompt after the dialog was cancelled');
  const errs = t.errors().filter((l) => !/Invalid object ref|parse invalid object|Indexing all PDF objects/.test(l)); // (pdf.js on the fixture's odd objects)
  assert(!errs.length, 'errors: ' + errs.join('\n'));
};
