// Redo on a page whose old layer is in register with the scan pairs words by their real
// glyph positions (integ review r3, finding 2): a proportional font puts character-count
// estimates far off; every word is there once, in Find and in both saved files.
import { findWords, fileWords, sameBag, bagDiff } from './lib_find.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/rev3_width.pdf');
  const j = await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]], { redo: true }); await j.promise; return j.kept; });
  assert(j?.visible === 1, 'Redo kept the old layer');
  const find = await findWords(t, 0);
  for (const flat of [false, true]) {
    const f = `${OUT}p259${flat ? '_flat' : ''}.pdf`;
    await t.save(f, flat);
    const file = fileWords(f, 0);
    const twice = Object.entries(file).filter(([, k]) => k > 1).map(([w]) => w);
    console.log(flat ? 'flattened' : 'saved', 'silver', file.silver || 0, 'twice:', twice.join(' ') || 'none', sameBag(find, file) ? 'same as Find' : 'DIFF ' + bagDiff(find, file));
    assert((file.silver || 0) === 1 && !twice.filter((w) => w !== 'the').length, `${flat ? 'flattened' : 'saved'}: words twice: ${twice}`);
    assert(sameBag(find, file), `${flat ? 'flattened' : 'saved'}: Find and the file differ: ${bagDiff(find, file)}`);
  }
  await t.close();
};
