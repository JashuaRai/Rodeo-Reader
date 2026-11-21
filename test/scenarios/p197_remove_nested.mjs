// Page numbers drawn inside a form inside a form: Save can't drop that text,
// so after Remove they are covered on the page but counted (and told) as
// still present as hidden text, never as removed. The saved file indeed
// still has their text; Export Flattened PDF has none.
import { pdftext } from '../pdfcheck.mjs';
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

export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/pn_nested.pdf');
  await t.eval(() => window.__ls.run('hf.removeNumbers'));
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 60000 });
  await t.eval(() => window.__ls.pnReview.done());
  await tickLikely(t);
  const n = await t.eval(() => window.__ls.pnReview.selected().length);
  assert(n === 3, 'selected: ' + n);
  await t.win.click('#modal-root .modal-actions .btn.primary');
  await t.idle();
  const r = await t.eval(() => window.__ls.pnLastRemove);
  const toast = await t.eval(() => document.getElementById('toast').textContent);
  console.log(r, toast);
  assert(r.removed === 0 && r.textStays === 3, 'counts: ' + JSON.stringify(r));
  assert(/Removed 0 page numbers\./.test(toast) && /3 numbers are erased on the page but still present as text; Export Flattened PDF removes them/.test(toast), 'toast: ' + toast);
  const out = OUT + 'p197.pdf', flat = OUT + 'p197_flat.pdf';
  await t.save(out);
  await t.save(flat, true);
  const txt = pdftext(out).split('\f');
  assert([1, 2, 3].every((p) => txt[p - 1].includes(`Page ${p} of 3`) && txt[p - 1].includes(`Body text of page ${p}`)), 'the hidden text should still be there (as reported)');
  assert(!/Page \d of 3/.test(pdftext(flat)), 'flattened export still has the numbers');
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  console.log('p197 ok');
};
