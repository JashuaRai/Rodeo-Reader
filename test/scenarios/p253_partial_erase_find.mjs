// Find keeps a partly erased recognized word that Save keeps (integ review r2,
// finding 4): recognized words go by the shared ink rule only (ocrpage.js), Find
// adds no erase test of its own.
import { findCount, fileWords } from './lib_find.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/rev_mixed.pdf');
  assert((await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[1]]); await j.promise; return j.ocred; })) === 1, 'recognized');
  await t.tool('marquee');
  await t.drag(1, [[38.68, 123.2], [38.68 + 67.82, 123.2 + 12.24]]);
  await t.eval(() => window.__ls.eraseSelection());
  await t.idle(500);
  const inOcr = await t.eval(() => window.__ls.doc.pages[1].ocr.lines.some((l) => l.words.some((w) => w.text === 'Silver')));
  const find = await findCount(t, 'Silver');
  const out = OUT + 'p253.pdf';
  await t.save(out);
  const file = fileWords(out, 1).silver || 0;
  console.log(JSON.stringify({ inOcr, find, file }));
  assert(inOcr && file === 1, 'the partly erased word stays (page.ocr, Save): ' + JSON.stringify({ inOcr, file }));
  assert(find === file, `Find ${find}, saved ${file}`);
  await t.close();
};
