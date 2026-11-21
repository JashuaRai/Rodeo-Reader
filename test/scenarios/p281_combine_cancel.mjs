// Combine Files, the harder paths: Cancel midway (no tab left, every reader destroyed);
// closing the dialog destroys the rows' readers; a password-protected PDF asks with the
// existing prompt (the dialog steps aside and comes back; no password: an error on its row);
// links and form fields kept in the saved file; started from Organize Pages, the result
// opens in the grid.
import { execSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { root, assert, install, open, labeled, qpdfOk } from './lib_organize.mjs';

export default async ({ launch }) => {
  const fa = await labeled(TMP + 'cbA.pdf', 'Alpha', 5), fb = await labeled(TMP + 'cbB.pdf', 'Bravo', 3), fc = await labeled(TMP + 'cbC.pdf', 'Charlie', 8);
  const pw = TMP + 'cb_pw.pdf';
  execSync(`qpdf --encrypt secret owner 256 -- "${fb}" "${pw}"`);
  const forms = root + 'test/fixtures/struct_forms.pdf', links = root + 'test/fixtures/pn2_linkap.pdf';
  const t = await launch(fa);
  await t.idle();
  await install(t);
  const C = (fn, arg) => t.eval(fn, arg);
  const rows = () => C(() => window.__lsCombine.rows());

  // Cancel midway: a slow job (1.2 s per file), Cancel while it reads the second file
  await C(() => window.__ls.run('combine.open'));
  await t.win.waitForSelector('.modal.combine');
  await C(async (f) => { await window.__lsCombine.addPaths(f); }, [fa, fb, fc]);
  const readers = await C(() => (window.__readers = window.__lsCombine.session().rows.map((r) => r.f.pdf.loadingTask), window.__readers.length));
  assert(readers === 3, 'three readers');
  await C(() => (window.__ls.combineDelay = 1200));
  await t.win.click('.combine [data-a="combine"]');
  await t.win.waitForFunction(() => /file 2 of 3/.test(document.querySelector('.cb-ptext')?.textContent || ''), null, { timeout: 10000 });
  assert(await C(() => !document.querySelector('.cb-progress').hidden), 'the progress line shows');
  await t.win.click('.combine [data-a="stop"]');
  await t.idle(2000);
  await C(() => (window.__ls.combineDelay = 0));
  const after = await C(() => ({ tabs: window.__ls.tabs.length, names: window.__ls.tabs.map((x) => x.doc?.name), dialog: !!document.querySelector('.modal.combine'), session: !!window.__lsCombine.session(), destroyed: window.__readers.map((x) => x.destroyed) }));
  assert(after.tabs === 1 && after.dialog && after.session, 'after Cancel no tab is made and the dialog stays: ' + JSON.stringify(after));
  assert(!after.destroyed.some(Boolean), 'every row keeps its reader after Cancel: ' + after.destroyed);
  assert(/cancelled/.test(await C(() => document.querySelector('#toast').textContent)), 'Cancel said so');
  // the rows are still usable: Combine again makes all 16 pages
  await t.win.click('.combine [data-a="combine"]');
  await t.win.waitForFunction(() => window.__ls.doc?.name === 'Combined', null, { timeout: 20000 });
  await t.idle(300);
  assert((await C(() => window.__ls.doc.pages.length)) === 16 && (await C(() => window.__readers.every((x) => !x.destroyed))), 'Combine after a Cancel uses every row, the readers now the tab\'s');
  await C(() => { const a = window.__ls; a.savedTop = a.history.stateId; a.savedSnap = null; return a.features.runCommand('closeTab'); });
  await t.idle(300);

  // closing the dialog (Cancel button) destroys the rows' readers too
  await C(() => window.__ls.run('combine.open'));
  await t.win.waitForSelector('.modal.combine');
  await C(async (f) => { await window.__lsCombine.addPaths(f); }, [fc]);
  await C(() => (window.__readers = window.__lsCombine.session().rows.map((r) => r.f.pdf.loadingTask)));
  await t.win.click('.combine [data-a="cancel"]');
  await t.idle(300);
  assert(await C(() => window.__readers.every((x) => x.destroyed) && !window.__lsCombine.session()), 'Cancel destroys the readers');

  // a password-protected PDF: the existing prompt, then the dialog back with its rows
  await C(() => window.__ls.run('combine.open'));
  await t.win.waitForSelector('.modal.combine');
  await C((f) => { window.__lsCombine.addPaths(f); }, [fa, pw]);
  await t.win.waitForSelector('#modal-root input[type=password]', { timeout: 10000 });
  assert(!(await C(() => !!document.querySelector('.modal.combine'))), 'the dialog stepped aside for the prompt');
  await t.win.fill('#modal-root input', 'secret');
  await t.win.click('#modal-root [data-ok]');
  await t.win.waitForSelector('.modal.combine');
  await C(() => window.__lsCombine.loaded());
  await t.idle(200);
  let r = await rows();
  assert(r.length === 2 && r[1].count === 3 && !r[1].error, 'password row read: ' + JSON.stringify(r));
  assert((await C(() => document.querySelectorAll('.cb-row').length)) === 2, 'the dialog came back with both rows');
  // no password: an error on its row, the others go on
  await C((f) => { window.__lsCombine.addPaths(f); }, [pw, fc]);
  await t.win.waitForSelector('#modal-root input[type=password]', { timeout: 10000 });
  await t.win.click('#modal-root [data-x]');
  await t.win.waitForSelector('.modal.combine');
  await C(() => window.__lsCombine.loaded());
  await t.idle(200);
  r = await rows();
  assert(r.length === 4 && /No password/.test(r[2].error || '') && r[3].count === 8, 'cancelled password: ' + JSON.stringify(r));
  // links and forms come along
  await C(async (f) => { await window.__lsCombine.addPaths(f); }, [forms, links]);
  await t.win.click('.combine [data-a="combine"]');
  await t.win.waitForFunction(() => window.__ls.doc?.name === 'Combined', null, { timeout: 20000 });
  await t.idle(400);
  const n = await C(() => window.__ls.doc.pages.length);
  const out = TMP + 'p281_combined.pdf';
  await t.save(out);
  assert(qpdfOk(out), 'qpdf --check');
  const annots = async (tt, from = 0) => tt.eval(async (from) => {
    const out = {};
    for (const p of window.__ls.doc.pages.slice(from)) for (const a of await p.pdfPage.getAnnotations()) out[a.subtype] = (out[a.subtype] || 0) + 1;
    return out;
  }, from);
  const t2 = await launch(out);
  await t2.idle();
  const got = await annots(t2);
  const pages2 = await t2.eval(() => window.__ls.doc.pages.length);
  await t2.close();
  const t3 = await launch(forms);
  await t3.idle();
  const wantF = await annots(t3);
  await t3.eval((p) => window.__ls.openPath(p), links);
  await t3.win.waitForFunction(() => window.__ls.tabs.length === 2);
  await t3.idle();
  const wantL = await annots(t3);
  await t3.close();
  console.log('annotations', JSON.stringify({ got, wantF, wantL }));
  assert(pages2 === n && n > 16, 'page count of the saved file: ' + pages2 + ' / ' + n);
  assert((got.Widget || 0) >= (wantF.Widget || 0) && (wantF.Widget || 0) > 0, 'form fields kept: ' + JSON.stringify({ got, wantF }));
  assert((got.Link || 0) >= (wantL.Link || 0) && (wantL.Link || 0) > 0, 'links kept: ' + JSON.stringify({ got, wantL }));

  // from Organize Pages: the result opens in the grid
  await C(() => window.__ls.showTab(0));
  await t.idle(300);
  await open(t);
  await t.win.click('.org-bar .btn:text-is("Combine Files…")');
  await t.win.waitForSelector('.modal.combine');
  await C(async (f) => { await window.__lsCombine.addPaths(f); }, [fb, fc]);
  await t.win.click('.combine [data-a="combine"]');
  await t.win.waitForFunction(() => window.__ls.doc?.name === 'Combined' && window.__ls.doc.pages.length === 11, null, { timeout: 20000 });
  await t.idle(400);
  assert(await C(() => window.__lsOrganize.isOpen() && document.querySelector('.org-count').textContent === '11 pages'), 'the combined document opened in Organize Pages');
  const errs = t.errors().filter((l) => !/Indexing all PDF objects|Invalid object ref|parse invalid object/.test(l)); // (pdf.js reading the fixtures' odd objects)
  assert(!errs.length, 'errors: ' + errs.join('\n'));
};
