// Page numbers drawn inside a form inside a form: Save rewrites forms nested
// up to four deep, so they are removed, and the count is Save's own answer:
// the saved file has no number left, and keeps the body text.
import { execFileSync } from 'node:child_process';
import { pdftext } from '../pdfcheck.mjs';
// each page's text in content order, spaces collapsed
const raw = (f) => execFileSync('pdftotext', ['-raw', f, '-']).toString().split('\f').slice(0, -1).map((x) => x.replace(/\s+/g, ' ').trim());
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
  assert(r.removed === 3 && r.textStays === 0, 'counts: ' + JSON.stringify(r));
  assert(/Removed 3 page numbers\./.test(toast) && !/still present/.test(toast), 'toast: ' + toast);
  const out = OUT + 'p197.pdf', flat = OUT + 'p197_flat.pdf';
  await t.save(out);
  await t.save(flat, true);
  const txt = pdftext(out).split('\f');
  assert([1, 2, 3].every((p) => !txt[p - 1].includes(`Page ${p} of 3`) && txt[p - 1].includes(`Body text of page ${p}`)), 'the numbers should be gone from the text (as reported), the body kept');
  // page by page, the text is exactly what it was without the number
  const was = raw('test/fixtures/pn_nested.pdf'), now = raw(out);
  for (let p = 1; p <= 3; p++) {
    const want = was[p - 1].replace(`Page ${p} of 3`, ' ').replace(/\s+/g, ' ').trim();
    assert(was[p - 1].includes(`Page ${p} of 3`) && now[p - 1] === want, `p197 page ${p} text:\n${was[p - 1]}\n${now[p - 1]}`);
  }
  assert(!/Page \d of 3/.test(pdftext(flat)), 'flattened export still has the numbers');
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  console.log('p197 ok');
};
