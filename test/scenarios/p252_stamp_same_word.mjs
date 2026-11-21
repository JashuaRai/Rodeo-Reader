// An object is never a duplicate of a recognized word (integ review r2, finding 3):
// a stamp that says the same word over a recognized one leaves both, in Find and in
// the saved file.
import { findCount, fileWords } from './lib_find.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/rev_mixed.pdf');
  assert((await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[1]]); await j.promise; return j.ocred; })) === 1, 'recognized');
  await t.eval(() => window.__ls.features.pagenumbers.applySet({ slots: { tl: 'Silver' }, margins: { top: 1.81, left: 0.55 }, size: 26, from: 2, to: 2 }));
  await t.idle(300);
  const find = await findCount(t, 'Silver');
  const out = OUT + 'p252.pdf';
  await t.save(out);
  const file = fileWords(out, 1).silver || 0;
  console.log(JSON.stringify({ find, file }));
  assert(find === 2 && file === 2, `Find ${find}, saved ${file}, want 2 and 2`);
  await t.close();
};
