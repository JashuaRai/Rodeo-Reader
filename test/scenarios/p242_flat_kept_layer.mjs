// Export Flattened keeps all of an old OCR layer that Redo kept (integ review
// r1 item 3): a scan with a painted letterhead keeps its old invisible layer
// on Redo; a word of that layer over blank paper is in the normal Save and in
// the flattened export too, once.
import { execFileSync } from 'node:child_process';
const assert = (c, m) => { if (!c) throw new Error(m); };
const text = (f) => execFileSync('pdftotext', ['-f', '1', '-l', '1', '-layout', f, '-'], { encoding: 'utf8' });
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/rev_retained.pdf');
  const j = await t.eval(async () => {
    const j = window.__lsOcr.start([window.__ls.doc.pages[0]], { redo: true });
    await j.promise;
    return { kept: j.kept, ocred: j.ocred };
  });
  assert(j.ocred === 1 && j.kept?.visible === 1, 'Redo kept the old layer: ' + JSON.stringify(j));
  const normal = OUT + 'p242_normal.pdf', flat = OUT + 'p242_flat.pdf';
  await t.save(normal);
  await t.save(flat, true);
  for (const [name, f] of [['normal', normal], ['flattened', flat]]) {
    const tx = text(f);
    const n = (tx.match(/KEPTBLANKTOKEN/g) || []).length;
    console.log(name, 'KEPTBLANKTOKEN x', n, '| Silver lantern', /Silver lantern/.test(tx));
    assert(n === 1, `${name}: the kept layer's word ${n} times`);
    assert(/Silver lantern/.test(tx), `${name}: the recognized words are missing`);
  }
  assert(!t.errors().filter((e) => !/Warning: /.test(e)).length, t.errors().join('\n'));
  await t.close();
};
