// A stamp doesn't bring back a layer that Redo replaced (integ review r2, finding 1):
// Save checks and strips the old layer in the page's own content streams only, so a
// page with a replaced layer and objects is written like one without objects.
import { fileWords, findWords, sameBag, bagDiff } from './lib_find.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/rev_replace.pdf');
  const r = await t.eval(async () => { const p = window.__ls.doc.pages[0]; const j = window.__lsOcr.start([p], { redo: true }); await j.promise; return p.ocrReplacesLayer; });
  assert(r, 'Redo replaced the layer');
  await t.eval(() => window.__ls.features.pagenumbers.applySet({ slots: { bc: 'CHECKSTAMP' }, size: 18, from: 1, to: 1 }));
  await t.idle(300);
  const out = OUT + 'p250.pdf';
  await t.save(out);
  const file = fileWords(out, 0), find = await findWords(t, 0);
  console.log(JSON.stringify({ stale: file.stalephrase || 0, silver: file.silver || 0, stamp: file.checkstamp || 0 }));
  assert(!file.stalephrase && file.silver === 1 && file.checkstamp === 1, 'saved page: ' + JSON.stringify(file));
  assert(sameBag(find, file), 'Find and Save differ: ' + bagDiff(find, file));
  await t.close();
};
