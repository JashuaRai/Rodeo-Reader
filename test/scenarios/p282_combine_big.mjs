// Combine Files on five 400-page files (2,000 pages; two vector pages to one 200 dpi scan):
// the time to read them into the staging tab and from Combine to the "Combined" tab, memory
// (after a forced GC) before, with the staging tab in the grid, and after combining; nothing
// rendered for it (no page held beyond the views on screen). Budget: the tab grows by at most
// what open tabs of the same files would hold (the p110 rule, twice the bytes: the app's copy
// for Save and pdf.js's worker copy) plus 250 MB (the tab's own views, thumbnails and pdf.js
// page objects, as for any open tab). Then Save: 2,000 pages, qpdf --check.
import { copyFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
import { gcMemory } from '../perf/bigdoc.mjs';
import { assert, install, qpdfOk } from './lib_organize.mjs';

const BUDGET = { readMs: 15000, combineMs: 8000, extraMB: 250 };
export default async ({ launch }) => {
  const src = await makeBig(TMP + 'big400.pdf', 400);
  const files = [1, 2, 3, 4, 5].map((k) => (copyFileSync(src, TMP + `big400_${k}.pdf`), TMP + `big400_${k}.pdf`));
  const bytes = files.reduce((n, f) => n + statSync(f).size, 0), fileMB = Math.round(bytes / 2 ** 20);
  const t = await launch();
  await t.idle();
  await install(t);
  const m0 = await gcMemory(t);
  const readMs = await t.eval(async (f) => { const t0 = performance.now(); await window.__lsCombine.start(f); return performance.now() - t0; }, files);
  const total = await t.eval(() => window.__lsCombine.staging()?.pages.length);
  assert(total === 2000, 'staged pages: ' + total);
  await t.eval(() => window.__orgQuiet());
  const m1 = await gcMemory(t);
  const comb = await t.eval(async () => {
    const t0 = performance.now();
    document.querySelector('#organize .org-two .btn.primary').click();
    while (performance.now() - t0 < 60000 && !(window.__ls.doc?.name === 'Combined' && !window.__lsOrganize.isOpen())) await new Promise((r) => setTimeout(r, 20));
    return { ms: performance.now() - t0, n: window.__ls.doc?.pages.length };
  });
  await t.idle(1500);
  const m2 = await gcMemory(t);
  const held = await t.eval(async () => {
    const { pageHeld } = await import('./js/pdfengine.js');
    const a = window.__ls;
    return a.doc.pages.filter((p) => pageHeld(p.pdfPage) && !a.views.get(p)?.visible).length;
  });
  const grow = m2.tab - m0.tab;
  console.log(`p282: ${fileMB} MB in five files; read ${Math.round(readMs)} ms, combine ${Math.round(comb.ms)} ms; memory MB ${m0.tab} -> staged ${m1.tab} -> combined ${m2.tab} (+${grow}); footprint ${m0.tabFootprint} -> ${m1.tabFootprint} -> ${m2.tabFootprint}`);
  assert(comb.n === 2000, 'combined pages: ' + comb.n);
  assert(readMs <= BUDGET.readMs, `reading five files into the staging tab ${Math.round(readMs)} ms (budget ${BUDGET.readMs})`);
  assert(comb.ms <= BUDGET.combineMs, `combine ${Math.round(comb.ms)} ms (budget ${BUDGET.combineMs})`);
  assert(grow <= 2 * fileMB + BUDGET.extraMB, `memory grew ${grow} MB for ${fileMB} MB of files (budget ${2 * fileMB + BUDGET.extraMB})`);
  assert(held <= 4, 'pages held off screen (rendered for combining?): ' + held);
  const out = TMP + 'p282_combined.pdf';
  const s0 = Date.now();
  await t.save(out);
  console.log(`p282: saved 2,000 pages in ${Date.now() - s0} ms`);
  assert(qpdfOk(out), 'qpdf --check');
  const pages = Number(execFileSync('qpdf', ['--show-npages', out]).toString().trim());
  assert(pages === 2000, 'saved page count ' + pages);
  const errs = t.errors();
  assert(!errs.length, 'errors: ' + errs.join('\n'));
};
