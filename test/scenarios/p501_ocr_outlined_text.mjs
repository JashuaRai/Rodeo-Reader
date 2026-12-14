// A page whose words are drawn as outlines (no text, no image, as some Print to PDF output
// is) is read by Recognize Text, and its lines get edit boxes without a click.
import { assert, boxesOf } from './lib_editboxes.mjs';
export default async ({ launch }) => {
  const t = await launch('test/fixtures/outlined_text.pdf');
  await t.idle(500);
  const r = await t.eval(async () => {
    window.__ls.run('ocr.recognize', { from: 1, to: 1 });
    while (!window.__lsOcr.job) await new Promise((r) => setTimeout(r, 20));
    const j = window.__lsOcr.job;
    await j.promise;
    return { ocred: j.ocred, skipped: j.skipped, tool: window.__ls.tool, text: window.__ls.doc.pages[0].ocr?.lines.map((l) => l.text).join(' ') };
  });
  assert(r.ocred === 1 && r.tool === 'text', 'outlined page recognized: ' + JSON.stringify(r));
  assert(/INVOICE/.test(r.text) && /Brightline/.test(r.text), 'its words read: ' + r.text);
  const boxes = (await boxesOf(t, 0)).filter((b) => b.kind === 'text');
  assert(boxes.length > 5, 'recognized lines have boxes: ' + boxes.length);
  if (t.errors().length) throw new Error(t.errors().join('\n'));
};
