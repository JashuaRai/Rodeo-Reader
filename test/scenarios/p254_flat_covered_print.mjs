// Export Flattened carries a kept old layer's invisible words only (integ review r2,
// finding 5): printed text under a placed white image stays out of the flattened
// file's text after Redo as before it; the kept layer's word over blank paper is in.
import { fileWords } from './lib_find.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/rev_retained.pdf');
  await t.eval(async () => {
    const c = document.createElement('canvas');
    c.width = 146; c.height = 26;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 146, 26);
    await window.__ls.features.addImageObject(c, 146, 26, { page: window.__ls.doc.pages[0], x: 36, y: 19 });
  });
  await t.idle(300);
  const before = OUT + 'p254_before.pdf', after = OUT + 'p254_after.pdf';
  await t.save(before, true);
  const j = await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]], { redo: true }); await j.promise; return j.kept; });
  assert(j?.visible === 1, 'Redo kept the old layer');
  await t.save(after, true);
  const b = fileWords(before, 0), a = fileWords(after, 0);
  console.log(JSON.stringify({ before: { letterhead: b.letterhead || 0 }, after: { letterhead: a.letterhead || 0, kept: a.keptblanktoken || 0 } }));
  assert(!b.letterhead && !a.letterhead, 'covered printed text came back in the flattened text');
  assert(a.keptblanktoken === 1, 'the kept layer word is missing');
  await t.close();
};
