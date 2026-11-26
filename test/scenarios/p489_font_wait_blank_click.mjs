// An edit whose face is still loading (bold just toggled) and a click on bare paper of a scan not
// recognized as a whole: the edit ends once the face is in (it stayed open, its text never placed).
// The face's load is held by standing in for it on the open edit.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';

const F = TMP + 'p489.pdf';
const hold = (t) => t.eval(() => {
  const ed = window.__ls.editor, a = ed.active;
  a.fontRefit = new Promise((r) => (window.releaseFace = r)).finally(() => { if (ed.active === a) a.fontRefit = null; window.__ls.textFontChanged(); });
  window.__ls.textFontChanged();
});

export default async ({ launch }) => {
  execFileSync('qpdf', ['--empty', '--pages', 'test/fixtures/post_fresh_clean.pdf', 'test/fixtures/post_fresh_clean.pdf', '--', F]); // (two scanned pages)
  // where "schedule" is, from a recognized copy
  let t = await launch(F);
  await t.eval(async () => { await window.__lsOcr.start([window.__ls.doc.pages[0]]).promise; });
  const at = await t.eval(() => {
    const w = window.__ls.doc.pages[0].ocr.lines.flatMap((l) => l.words).find((w) => w.text === 'schedule');
    return [w.x, w.y, w.w, w.h];
  });
  await t.close();

  t = await launch(F);
  await t.tool('text');
  await t.click(0, at[0] + 4, at[1] + at[3] / 2);
  assert.ok(await t.eval(() => window.__ls.editor.isOpen), 'the line opens');
  assert.ok(await t.selectText('schedule'));
  await t.type('register');
  await hold(t);
  assert.ok(!(await t.eval(() => window.__ls.doc.pages[1]._textModel?.ocrDone)), 'the next page is not recognized yet');
  await t.click(1, 20, 20); // (bare paper there, no ink near)
  await t.idle(300);
  assert.ok(await t.eval(() => window.__ls.editor.isOpen), 'the edit waits for its face');
  await t.eval(() => window.releaseFace());
  await t.win.waitForFunction(() => !window.__ls.editor.isOpen, null, { polling: 30, timeout: 5000 });
  const texts = await t.eval(() => window.__ls.doc.pages[0].objects.filter((o) => o.kind === 'text').map((o) => JSON.stringify(o.runs ?? o.lines ?? o.text)));
  assert.ok(texts.some((s) => s.includes('register')), 'the edit is placed: ' + texts);
  assert.deepEqual(t.errors(), []);
};
