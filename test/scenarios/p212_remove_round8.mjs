// Remove Page Numbers, review round 8: hidden copies "Pg. N / 10" with
// letter spacing from 0 to 0.4 em and a kern inside the page word, upright
// and turned 5 degrees. Gaps are optional boundaries when a copy is matched
// (with them and without them): every copy counts, so the report says what
// the saved text holds.
import { execFileSync } from 'node:child_process';
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/pn8_tracked.pdf');
  await t.eval(() => window.__ls.run('hf.removeNumbers'));
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 60000 });
  await t.eval(() => window.__ls.pnReview.done());
  await t.eval(() => {
    const row = [...document.querySelectorAll('#modal-root [data-serie]')].find((r) => /“Page 1 of 10”/.test(r.textContent));
    const cb = row.querySelector('[data-series]');
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
  });
  await t.eval(() => window.__ls.pnReview.done());
  await t.win.click('#modal-root .modal-actions .btn.primary');
  await t.idle();
  const r = await t.eval(() => window.__ls.pnLastRemove);
  const toast = await t.eval(() => document.getElementById('toast').textContent);
  const out = OUT + 'p212_tracked.pdf';
  await t.save(out);
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  await t.close();
  // (letter spacing comes out of pdftotext as spaces: compare without them)
  const pages = execFileSync('pdftotext', ['-raw', out, '-']).toString().split('\f').slice(0, 10).map((x) => x.replace(/\s+/g, ''));
  const kept = pages.filter((x, i) => x.includes(`Pg.${i + 1}/10`)).length, gone = pages.filter((x, i) => !x.includes(`Page${i + 1}of10`)).length;
  console.log('tracked', JSON.stringify(r), 'copies kept', kept, 'footers gone', gone);
  assert(kept === 10 && gone === 10 && r.removed === 0 && r.textStays === 10 && /still present as text/.test(toast), `tracked: reported ${JSON.stringify(r)}, ${kept} copies in the saved text`);
  console.log('p212 ok');
};
