// A kept layer's invisible word that coincides with printed text the user covered stays
// in Export Flattened (integ review r3, finding 3): which words are invisible comes from
// their own text operators; objects never remove text, so it is carried; the covered
// printed word goes by the flattened rule.
import { findWords, fileWords } from './lib_find.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/rev3_coincident.pdf');
  const j = await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]], { redo: true }); await j.promise; return j.kept; });
  assert(j?.visible === 1, 'Redo kept the old layer');
  await t.eval(async () => {
    const c = document.createElement('canvas');
    c.width = 146; c.height = 26;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 146, 26);
    await window.__ls.features.addImageObject(c, 146, 26, { page: window.__ls.doc.pages[0], x: 36, y: 19 });
  });
  await t.idle(300);
  const find = await findWords(t, 0);
  const normal = OUT + 'p260.pdf', flat = OUT + 'p260_flat.pdf';
  await t.save(normal);
  await t.save(flat, true);
  const a = fileWords(normal, 0), b = fileWords(flat, 0);
  console.log(JSON.stringify({ find: find.headerref || 0, normal: a.headerref || 0, flat: b.headerref || 0, flatLetterhead: b.letterhead || 0 }));
  assert((find.headerref || 0) === 1 && (a.headerref || 0) === 1 && (b.headerref || 0) === 1, 'the kept invisible word must be once in Find and both files');
  assert(!b.letterhead, 'the covered printed letterhead came back in the flattened text');
  await t.close();
};
