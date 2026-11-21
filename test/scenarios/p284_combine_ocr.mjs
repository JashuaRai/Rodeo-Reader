// Combine Files carries a page's recognized text: recognize a scanned page in an open tab
// (not saved), combine that page with another file, save: the recognized words are in the
// saved file's text, once.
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
  await t.eval(() => window.__ls.run('combine.open'));
  await t.win.waitForSelector('.modal.combine');
  await t.eval(() => window.__lsCombine.addOpen());
  await t.eval(async (f) => { await window.__lsCombine.addPaths(f); }, [fa]);
  await t.eval(() => window.__lsCombine.setRange(0, '2'));
  await t.eval(() => window.__lsCombine.setRange(1, '1-2'));
  await t.win.click('.combine [data-a="combine"]');
  await t.win.waitForFunction(() => window.__ls.doc?.name === 'Combined', null, { timeout: 20000 });
  await t.idle(300);
  assert((await t.eval(() => window.__ls.doc.pages.length)) === 3, 'three pages combined');
  const out = TMP + 'p284_ocr.pdf';
  await t.save(out);
  assert(qpdfOk(out), 'qpdf --check');
  const pages = execFileSync('pdftotext', [out, '-']).toString().split('\f');
  const hits = (pages[0].match(/Silver lantern/g) || []).length;
  assert(hits === 1, 'the recognized words on the combined page, once: ' + hits);
  assert(pageLabels(out).slice(1).join() === 'Alpha 1,Alpha 2', 'the other file follows: ' + pageLabels(out));
  const errs = t.errors();
  assert(!errs.length, 'errors: ' + errs.join('\n'));
};
