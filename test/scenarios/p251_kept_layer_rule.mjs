// A recognized word on a page whose Redo kept the old layer is added only where the
// kept text has no word with the same letters within two text heights, matched one to
// one (integ review r2, finding 2): a wrong old word ('Copper') leaves the recognized
// 'Silver'; the same word out of register is that word already. Find and both kinds
// of Save agree.
import { fileWords, findWords, sameBag, bagDiff } from './lib_find.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  for (const [fx, want] of [['rev2_wrong', { silver: 1, copper: 1 }], ['rev2_shifted', { silver: 1 }]]) {
    const t = await launch(`test/fixtures/${fx}.pdf`);
    const j = await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]], { redo: true }); await j.promise; return j.kept; });
    assert(j?.visible === 1, fx + ': Redo kept the old layer');
    const find = await findWords(t, 0);
    for (const flat of [false, true]) {
      const f = `${OUT}p251_${fx}${flat ? '_flat' : ''}.pdf`;
      await t.save(f, flat);
      const file = fileWords(f, 0);
      console.log(fx, flat ? 'flattened' : 'saved', JSON.stringify({ silver: file.silver || 0, copper: file.copper || 0 }), 'find', JSON.stringify({ silver: find.silver || 0, copper: find.copper || 0 }));
      for (const [k, n] of Object.entries(want)) assert((file[k] || 0) === n, `${fx}${flat ? ' flattened' : ''}: ${k} ${file[k] || 0}, want ${n}`);
      assert(sameBag(find, file), `${fx}${flat ? ' flattened' : ''}: Find and the file differ: ${bagDiff(find, file)}`);
    }
    await t.close();
  }
};
