// Recognize Text ends in Edit Text, so the recognized lines' boxes show without another
// click; a page with nothing to read leaves the tool as it was.
import { assert, boxesOf } from './lib_editboxes.mjs';
const recognize = (t) => t.eval(async () => {
  window.__ls.run('ocr.recognize', { from: 1, to: window.__ls.doc.pages.length });
  while (!window.__lsOcr.job) await new Promise((r) => setTimeout(r, 20));
  const j = window.__lsOcr.job;
  await j.promise;
  return { ocred: j.ocred, tool: window.__ls.tool };
});
export default async ({ launch }) => {
  const t = await launch('test/fixtures/scanned.pdf');
  await t.idle(500);
  assert((await t.eval(() => window.__ls.tool)) === 'move', 'starts with Select');
  const r = await recognize(t);
  assert(r.ocred > 0 && r.tool === 'text', 'after Recognize Text: ' + JSON.stringify(r));
  const boxes = (await boxesOf(t, 0)).filter((b) => b.kind === 'text');
  assert(boxes.length > 5, 'recognized lines have boxes: ' + boxes.length);
  if (t.errors().length) throw new Error(t.errors().join('\n'));

  const v = await launch('test/fixtures/clean_mixed.pdf');
  await v.idle(500);
  const r2 = await recognize(v);
  assert(r2.ocred === 0 && r2.tool === 'move', 'nothing read: the tool stays: ' + JSON.stringify(r2));
  if (v.errors().length) throw new Error(v.errors().join('\n'));
};
