// An object on top never hides recognized text from Find (integ review r1,
// item 5): a page-number stamp placed over a recognized word leaves the word
// found, as Save keeps it; a word under text that says the same is found once.
import { execFileSync } from 'node:child_process';
import { findCount } from './lib_find.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/rev_mixed.pdf');
  const ok = await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[1]]); await j.promise; return j.ocred; });
  assert(ok === 1, 'page 2 recognized');
  const n0 = await findCount(t, 'Silver');
  await t.eval(() => window.__ls.features.pagenumbers.applySet({ slots: { tl: 'Folio {page}' }, margins: { top: 1.65, left: 0.55 }, size: 26, from: 2, to: 2, start: 2 }));
  await t.idle();
  const cover = await t.eval(() => {
    const p = window.__ls.doc.pages[1], s = p.objects.find((o) => o.tag?.kind === 'hf'), w = p.ocr.lines.flatMap((l) => l.words).find((x) => /Silver/.test(x.text));
    return !!(s && w && s.x < w.x + w.w && w.x < s.x + s.w && s.y < w.y + w.h && w.y < s.y + s.h);
  });
  const n1 = await findCount(t, 'Silver');
  const out = OUT + 'p245.pdf';
  await t.save(out);
  const tx = execFileSync('pdftotext', ['-f', '2', '-l', '2', out, '-'], { encoding: 'utf8' });
  console.log(JSON.stringify({ before: n0, stampCoversWord: cover, after: n1, saved: (tx.match(/Silver/g) || []).length }));
  assert(cover, 'the stamp does not lie over the word (fixture or stamp moved)');
  assert(n0 === 1 && n1 === 1, `Find: ${n0} before the stamp, ${n1} after`);
  assert((tx.match(/Silver/g) || []).length === 1, 'the saved page has the word once');
  await t.close();
};
