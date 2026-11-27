// Combine Files, the harder paths: Cancel on a staging tab leaves no tab and destroys the
// readers it held (its own files' and Add Files' ones), while a reader it shares with an open
// tab (Add Open Documents) stays alive; a password-protected PDF asks with the existing prompt
// (no password: that file is left out, said, the others go on); links and form fields are kept
// in the saved file; Combine Files… in Organize Pages' bar shows the staging tab in the grid.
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
  const pick = (files) => t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f })), files);
  const staged = (n) => t.win.waitForFunction((n) => window.__ls.doc?.combining && window.__lsOrganize.isOpen() && window.__ls.doc.pages.length === n, n, { timeout: 20000 });
  const cancel = async () => {
    await t.win.click('#organize .org-two .btn:not(.primary)');
    await t.win.waitForFunction(() => !window.__lsCombine.staging() && window.__ls.tabs.every((x) => !x.doc?.combining), null, { timeout: 10000 });
    await t.idle(200);
  };
  const toast = () => C(() => document.querySelector('#toast').textContent);

  // Cancel: no tab left, every reader the staging tab held destroyed (Add Files' one too)
  await C(async (f) => { await window.__lsCombine.start(f); }, [fb, fc]);
  await staged(11);
  await pick([fa]);
  await C(() => window.__lsOrganize.setSel([]));
  await t.win.click('#organize .org-bar button[aria-label="Add Files…"]');
  await staged(16);
  const readers = await C(() => (window.__readers = window.__ls.doc.sources.map((s) => s.pdf.loadingTask), window.__readers.length));
  assert(readers === 3, 'three readers in the staging tab: ' + readers);
  assert(await C(() => window.__readers.every((x) => !x.destroyed)), 'the readers are live while staging');
  await cancel();
  let after = await C(() => ({ tabs: window.__ls.tabs.length, names: window.__ls.tabs.map((x) => x.doc?.name), destroyed: window.__readers.map((x) => x.destroyed), grid: window.__lsOrganize.isOpen() }));
  assert(after.tabs === 1 && after.names[0] === 'cbA.pdf' && !after.grid, 'after Cancel only the first tab, in the page view: ' + JSON.stringify(after));
  assert(after.destroyed.every(Boolean), 'Cancel destroyed every staged reader: ' + after.destroyed);

  // Add Open Documents shares the open tab's reader: Cancel leaves it working
  await C(() => (window.__own = window.__ls.doc.sources[0].pdf.loadingTask));
  await C(async (f) => { await window.__lsCombine.start(f); }, [fc]);
  await staged(8);
  await t.win.click('#organize .org-bar button[aria-label="Add Open Documents"]');
  await staged(13);
  await C(() => (window.__readers = window.__ls.doc.sources.map((s) => s.pdf.loadingTask)));
  await cancel();
  after = await C(async () => ({ own: window.__own.destroyed, staged: window.__readers.filter((x) => x !== window.__own).map((x) => x.destroyed), page: (await window.__ls.doc.sources[0].pdf.getPage(5)).pageNumber }));
  assert(!after.own && after.page === 5 && after.staged.length === 1 && after.staged[0], 'the open tab keeps its reader, the staged one is destroyed: ' + JSON.stringify(after));

  // a password-protected PDF: the existing prompt, then its pages in the staging tab
  C((f) => { window.__lsCombine.start(f); }, [fa, pw]);
  await t.win.waitForSelector('#modal-root input[type=password]', { timeout: 10000 });
  await t.win.fill('#modal-root input', 'secret');
  await t.win.click('#modal-root [data-ok]');
  await staged(8);
  await cancel();
  // no password: that file is left out, said; the others go on
  C((f) => { window.__lsCombine.start(f); }, [pw, fc]);
  await t.win.waitForSelector('#modal-root input[type=password]', { timeout: 10000 });
  await t.win.click('#modal-root [data-x]');
  await staged(8);
  assert(/Left out cb_pw\.pdf: No password given/.test(await toast()), 'the protected file was left out, said: ' + (await toast()));

  // links and forms come along (Add Files at the end, then Combine)
  await pick([forms, links]);
  await C(() => window.__lsOrganize.setSel([]));
  await t.win.click('#organize .org-bar button[aria-label="Add Files…"]');
  await t.win.waitForFunction(() => window.__ls.doc.pages.length > 8, null, { timeout: 20000 });
  await C(() => window.__orgQuiet());
  await t.win.click('#organize .org-two .btn.primary');
  await t.win.waitForFunction(() => window.__ls.doc?.name === 'Combined' && !window.__lsOrganize.isOpen(), null, { timeout: 20000 });
  await t.idle(400);
  const n = await C(() => window.__ls.doc.pages.length);
  const out = TMP + 'p281_combined.pdf';
  await t.save(out);
  assert(qpdfOk(out), 'qpdf --check');
  const annots = async (tt) => tt.eval(async () => {
    const out = {};
    for (const p of window.__ls.doc.pages) for (const a of await p.pdfPage.getAnnotations()) out[a.subtype] = (out[a.subtype] || 0) + 1;
    return out;
  });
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
  assert(pages2 === n && n > 8, 'page count of the saved file: ' + pages2 + ' / ' + n);
  assert((got.Widget || 0) >= (wantF.Widget || 0) && (wantF.Widget || 0) > 0, 'form fields kept: ' + JSON.stringify({ got, wantF }));
  assert((got.Link || 0) >= (wantL.Link || 0) && (wantL.Link || 0) > 0, 'links kept: ' + JSON.stringify({ got, wantL }));

  // from Organize Pages' bar: the staging tab shows in the grid, in combine mode
  await C(() => window.__ls.showTab(0));
  await t.idle(300);
  await open(t);
  await pick([fb, fc]);
  await t.win.click('#organize .org-bar button[aria-label="Combine Files…"]');
  await staged(11);
  await C(() => window.__orgQuiet());
  const s = await C(() => ({ mode: document.getElementById('organize').classList.contains('combining'), count: document.querySelector('.org-count').textContent, name: window.__ls.doc.name }));
  assert(s.mode && s.count === '11 pages' && s.name === 'Combine Files', 'Combine Files… from the grid: the staging tab in combine mode: ' + JSON.stringify(s));
  await cancel();
  const errs = t.errors().filter((l) => !/Indexing all PDF objects|Invalid object ref|parse invalid object/.test(l)); // (pdf.js reading the fixtures' odd objects)
  assert(!errs.length, 'errors: ' + errs.join('\n'));
};
