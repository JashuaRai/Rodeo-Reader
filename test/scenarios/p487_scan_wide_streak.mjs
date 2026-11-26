// A scanner streak a few pixels wide through a grainy line (a crop of the work order in the
// rough-scan test pack). A word is deleted: the streak stays whole where it was, and the words that
// move up leave it behind (it came back thin and slanted, its rest moved with the words).
import assert from 'node:assert/strict';

export default async ({ launch }) => {
  const t = await launch('test/fixtures/scan_wide_streak.png');
  // how dark each column is through the edited line, between its letters and just above and below it
  const columns = () => t.eval(async () => {
    const { renderComposite } = await import('app://lasso/js/render.js');
    const c = await renderComposite(window.__ls.doc.pages[0], 1), g = c.getContext('2d'), out = [];
    for (let x = 380; x < 420; x++) out.push(Math.max(...Array.from({ length: 12 }, (_, i) => g.getImageData(x, 112 + i * 4, 1, 1).data[0])));
    return out;
  });
  const before = await columns(), streak = before.flatMap((v, i) => (v < 120 ? [i] : []));
  assert.ok(streak.length >= 2, 'the streak is not where it was: ' + before);
  await t.tool('text');
  await t.click(0, 200, 142);
  assert.ok(await t.selectText('west '), `Opened ${await t.editorText()}`);
  await t.key('Backspace');
  await t.key('Escape');
  await t.idle(800);
  const after = await columns();
  for (const i of streak) assert.ok(after[i] < 135, `the streak is broken at ${380 + i}: ${after}`);
  // none of it came along: no new column that dark from end to end beside the line's letters
  const moved = await t.eval(async () => {
    const { renderComposite } = await import('app://lasso/js/render.js');
    const c = await renderComposite(window.__ls.doc.pages[0], 1), d = c.getContext('2d').getImageData(0, 112, 380, 48), hits = [];
    for (let x = 0; x < 380; x++) { let n = 0; for (let y = 0; y < 48; y++) n += d.data[(y * 380 + x) * 4] < 150; if (n > 38) hits.push(x); }
    return hits;
  });
  assert.deepEqual(moved, [], 'a piece of the streak moved with the words');
  // the word the streak crosses is drawn again, not carried with the streak's pixels in it
  const drawn = await t.eval(() => window.__ls.doc.pages[0].objects.some((o) => Object.values(o.kept?.pieces || {}).some((run) => run.some((p) => p[2] === false))));
  assert.ok(drawn, 'no word was drawn again');
};
