// Remove Page Numbers on a 961-page text packet: the search (text content
// only) finishes within its budget with the window answering throughout, and
// "of page N," in body lines inside the top strip is not taken for numbering;
// the exact check follows in the background, and then every "Page N of 961"
// is ready to remove. (Synthetic: built here with pdf-lib.)
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
// tick every series listed under "Looks like page numbering"
const tickLikely = async (t) => {
  await t.eval(() => {
    let on = false;
    for (const e of document.querySelectorAll('#modal-root .pn-group, #modal-root [data-serie]')) {
      if (e.matches('.pn-group')) on = e.textContent === 'Looks like page numbering';
      else if (on) {
        const cb = e.querySelector('[data-series]');
        cb.checked = true;
        cb.dispatchEvent(new Event('change'));
      }
    }
  });
  await t.eval(() => window.__ls.pnReview.done());
};
const SEARCH_BUDGET_MS = 15000;

export default async ({ launch }) => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 961; i++) {
    const p = pdf.addPage([612, 792]);
    p.drawText(`Printed 11/20/2026   Record 00${12000 + i}`, { x: 54, y: 760, size: 9, font });
    for (let k = 0; k < 30; k++) p.drawText(`Body line ${k + 1} of page ${i + 1}, with numbers 12 and 3 of 4 in it.`, { x: 72, y: 700 - k * 18, size: 11, font });
    p.drawText(`Page ${i + 1} of 961`, { x: 280, y: 30, size: 10, font });
  }
  const file = TMP + 'p203_961.pdf';
  writeFileSync(file, await pdf.save());
  const t = await launch(file, { timeout: 300000 });
  await t.idle(1000);
  await t.eval(() => {
    // the longest gap between animation frames while it works
    window.__gap = 0;
    let last = performance.now();
    const tick = (now) => ((window.__gap = Math.max(window.__gap, now - last)), (last = now), window.__ls.pnReview !== null && requestAnimationFrame(tick));
    requestAnimationFrame(tick);
    window.__ls.run('hf.removeNumbers');
  });
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 60000 });
  await t.win.waitForFunction(() => window.__ls.pnReview.job.stage !== 'search', null, { timeout: 120000 });
  const search = await t.eval(() => ({ ms: window.__ls.pnReview.job.searchMs, gap: window.__gap, series: window.__ls.pnReview.series.map((s) => [s.sure, s.items.length]) }));
  await t.eval(() => window.__ls.pnReview.done());
  assert((await t.eval(() => window.__ls.pnReview.selected().length)) === 0, 'something was pre-checked');
  const c0 = performance.now();
  await tickLikely(t);
  console.log('checking the ticked series', Math.round(performance.now() - c0), 'ms');
  const all = await t.eval(() => ({ ms: window.__ls.pnReview.job.searchMs, gap: window.__gap, selected: window.__ls.pnReview.selected().length, count: document.querySelector('#modal-root .pn-count').textContent }));
  console.log(`search ${Math.round(search.ms)} ms (longest frame gap ${Math.round(search.gap)} ms); search + check ${Math.round(all.ms)} ms (gap ${Math.round(all.gap)} ms);`, search.series, all.count);
  // the only sure series ("of page 7," in body text near the top isn't one)
  assert(search.series.filter(([sure]) => sure).join() === 'true,961', 'the page numbers: ' + JSON.stringify(search.series));
  assert(search.ms < SEARCH_BUDGET_MS, `search took ${Math.round(search.ms)} ms (budget ${SEARCH_BUDGET_MS})`);
  assert(all.gap < 1000, `the window froze for ${Math.round(all.gap)} ms`);
  assert(all.selected === 961, 'ready to remove: ' + all.selected);
  await t.eval(() => document.querySelector('#modal-root .modal-actions .btn').click());
  await t.idle();
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  console.log('p203 ok');
};
