// Remove Page Numbers, review round 9: whether a removed number is still in
// the file's text is decided from the text Save leaves in its margin strip,
// read as number tokens (any spelling, language, padding or angle): copies
// spelled "Page: N / 7", "Seite N" (upright; turned and tracked), "Page 00N /
// 007" (upright and turned) and one inside a form all count as still
// present, and the saved text holds them; "Page 17" beside a removed 7 is
// another number (removed).
import { execFileSync } from 'node:child_process';
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/pn9_copies.pdf');
  await t.eval(() => window.__ls.run('hf.removeNumbers'));
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 60000 });
  await t.eval(() => window.__ls.pnReview.done());
  await t.eval(() => {
    const row = [...document.querySelectorAll('#modal-root [data-serie]')].find((r) => /“Page 1 of 7”/.test(r.textContent));
    const cb = row.querySelector('[data-series]');
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
  });
  await t.eval(() => window.__ls.pnReview.done());
  await t.win.click('#modal-root .modal-actions .btn.primary');
  await t.idle();
  const r = await t.eval(() => window.__ls.pnLastRemove);
  const out = OUT + 'p213_copies.pdf';
  await t.save(out);
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  await t.close();
  const pages = execFileSync('pdftotext', ['-raw', out, '-']).toString().split('\f').slice(0, 7).map((x) => x.replace(/\s+/g, ''));
  const copies = ['Page:1/7', 'Seite2', 'Page003/007', 'Page004/007', 'Seite5', 'Pg.6', 'Page17'];
  const kept = pages.filter((x, i) => x.includes(copies[i])).length, gone = pages.filter((x, i) => !x.includes(`Page${i + 1}of7`)).length;
  console.log('copies', JSON.stringify(r), 'copies kept', kept, 'footers gone', gone);
  assert(kept === 7 && gone === 7 && r.textStays === 6 && r.removed === 1, `copies: reported ${JSON.stringify(r)}; ${kept} copies in the saved text`);
  console.log('p213 ok');
};
