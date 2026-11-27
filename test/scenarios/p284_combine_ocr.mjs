// Combine Files carries a page's recognized text: recognize a scanned page in an open tab
// (not saved), stage another file, add the open tab with Add Open Documents, delete every page
// but that one and the file's first two, Combine, save: the recognized words are in the saved
// file's text, once.
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { root, assert, install, labeled, pageLabels, qpdfOk } from './lib_organize.mjs';

export default async ({ launch }) => {
  const fa = await labeled(TMP + 'cbA.pdf', 'Alpha', 5);
  const t = await launch(root + 'test/fixtures/rev_mixed.pdf');
  await t.idle();
  await install(t);
  const n = await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[1]]); await j.promise; return j.ocred; });
  assert(n === 1, 'page 2 recognized');
  assert(await t.eval(() => window.__ls.doc.pages[1].ocr?.lines.some((l) => /Silver lantern/.test(l.text))), 'test setup: the recognized words');
  const n0 = await t.eval(() => window.__ls.doc.pages.length);
  await t.eval(async (f) => { await window.__lsCombine.start(f); }, [fa]);
  await t.win.waitForFunction(() => window.__ls.doc?.combining && window.__lsOrganize.isOpen(), null, { timeout: 20000 });
  await t.eval(async () => { await window.__lsCombine.addOpen(); });
  await t.win.waitForFunction((n) => window.__ls.doc.pages.length === 5 + n, n0, { timeout: 10000 });
  // keep Alpha 1-2 and the open tab's page 2
  await t.eval((n) => { window.__lsOrganize.setSel([2, 3, 4, 5, ...Array.from({ length: n - 2 }, (_, i) => 7 + i)]); return window.__ls.run('deletePage'); }, n0);
  await t.win.waitForFunction(() => window.__ls.doc.pages.length === 3, null, { timeout: 10000 });
  await t.win.click('#organize .org-two .btn.primary');
  await t.win.waitForFunction(() => window.__ls.doc?.name === 'Combined', null, { timeout: 20000 });
  await t.idle(300);
  assert((await t.eval(() => window.__ls.doc.pages.length)) === 3, 'three pages combined');
  const out = TMP + 'p284_ocr.pdf';
  await t.save(out);
  assert(qpdfOk(out), 'qpdf --check');
  const pages = execFileSync('pdftotext', [out, '-']).toString().split('\f');
  const hits = (pages[2].match(/Silver lantern/g) || []).length;
  assert(hits === 1, 'the recognized words on the combined page, once: ' + hits);
  assert(pageLabels(out).slice(0, 2).join() === 'Alpha 1,Alpha 2', 'the other file comes first: ' + pageLabels(out));
  assert(pages.slice(0, 2).every((p) => !/Silver lantern/.test(p)), 'the words only on their page');
  const errs = t.errors();
  assert(!errs.length, 'errors: ' + errs.join('\n'));
};
