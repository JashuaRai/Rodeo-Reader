// Erasing on a page whose Redo kept a shifted old layer: Find and both saved files agree
// (integ review r3, finding 1): the kept word goes or stays by the exporter's glyph rule
// in Find, in a normal Save and in Export Flattened alike.
import { findWords, fileWords, sameBag, bagDiff } from './lib_find.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/rev2_shifted.pdf');
  const j = await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]], { redo: true }); await j.promise; return j.kept; });
  assert(j?.visible === 1, 'Redo kept the old layer');
  const fails = [];
  let n = 0;
  for (const [x, y, w, h] of [[38, 79, 68, 24], [36, 102, 69, 20], [65, 79, 43, 45]]) {
    await t.tool('marquee');
    await t.drag(0, [[x, y], [x + w, y + h]]);
    await t.eval(() => window.__ls.eraseSelection());
    await t.idle(500);
    const find = await findWords(t, 0);
    for (const flat of [false, true]) {
      const f = `${OUT}p258_${++n}${flat ? '_flat' : ''}.pdf`;
      await t.save(f, flat);
      const file = fileWords(f, 0);
      const what = `erase ${w}x${h} at (${x}, ${y})${flat ? ' flattened' : ''}`;
      console.log(sameBag(find, file) ? 'same' : 'DIFF', what, sameBag(find, file) ? '' : bagDiff(find, file));
      if (!sameBag(find, file)) fails.push(`${what}: ${bagDiff(find, file)}`);
    }
    await t.eval(() => window.__ls.commands.undo());
    await t.idle(300);
  }
  assert(!fails.length, fails.join('\n'));
  await t.close();
};
