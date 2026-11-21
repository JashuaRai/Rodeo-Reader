// Find shows what Save writes after Recognize Text with Redo replaces a page's
// old invisible layer (integ review r1, item 2): the old layer's words are no
// longer found, the new ones are, before Save and after Save and reopen.
import { execFileSync } from 'node:child_process';
import { findCount } from './lib_find.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  let t = await launch('test/fixtures/rev_replace.pdf');
  assert((await findCount(t, 'STALEPHRASE')) === 1, 'the old layer is found before Redo');
  const r = await t.eval(async () => {
    const p = window.__ls.doc.pages[0];
    const j = window.__lsOcr.start([p], { redo: true });
    await j.promise;
    return { replaces: p.ocrReplacesLayer, lines: p.ocr?.lines.map((l) => l.text) };
  });
  assert(r.replaces && r.lines.some((l) => /Silver lantern/.test(l)), 'Redo replaced the layer: ' + JSON.stringify(r));
  const before = { stale: await findCount(t, 'STALEPHRASE'), fresh: await findCount(t, 'Silver lantern') };
  const out = OUT + 'p244.pdf';
  await t.save(out);
  const tx = execFileSync('pdftotext', ['-f', '1', '-l', '1', out, '-'], { encoding: 'utf8' });
  await t.close();
  t = await launch(out);
  const after = { stale: await findCount(t, 'STALEPHRASE'), fresh: await findCount(t, 'Silver lantern') };
  console.log('before save', JSON.stringify(before), 'after reopen', JSON.stringify(after), 'saved has stale', /STALEPHRASE/.test(tx));
  assert(!/STALEPHRASE/.test(tx) && /Silver lantern/.test(tx), 'Save wrote the new layer only');
  assert(before.stale === 0 && before.fresh === 1, 'Find before Save: ' + JSON.stringify(before));
  assert(after.stale === 0 && after.fresh === 1, 'Find after reopen: ' + JSON.stringify(after));
  await t.close();
};
