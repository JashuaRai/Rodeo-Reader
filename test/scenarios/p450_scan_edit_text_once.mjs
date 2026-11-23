// A recognized line edited, saved, reopened and edited again leaves each string once (batch
// review A: the second edit left the first one's text searchable; textOpBoxes left out the
// glyphless text Save writes, which paints nothing, so Save never took it out). Four edits of
// one word, each saved and reopened; then that word erased. After each: the saved text has
// the new word once, none of the old ones, the rest of the line once; Find says the same in
// the session and in the reopened file. Fails on df75c00.
import { execFileSync } from 'node:child_process';
import { findCount } from './lib_find.mjs';
import { showPage } from './lib_editboxes.mjs';
export default async ({ launch, OUT }) => {
  const fails = [], SEQ = ['schedule', 'ledger', 'roster', 'notice', 'record', null];
  const check = (what, ok, got) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${JSON.stringify(got)}`); if (!ok) fails.push(`${what}: ${JSON.stringify(got)}`); };
  let f = 'test/fixtures/post_fresh_clean.pdf', at = null, rest = null;
  for (let k = 1; k < SEQ.length; k++) {
    const [was, now] = [SEQ[k - 1], SEQ[k]], what = now ? `edit ${k}, ${was} to ${now}` : `${was} erased`;
    const t = await launch(f);
    if (k === 1) {
      await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]]); await j.promise; });
      ({ at, rest } = await t.eval(() => {
        const l = window.__ls.doc.pages[0].ocr.lines.find((l) => l.words.some((w) => w.text === 'schedule')), w = l.words.find((w) => w.text === 'schedule');
        return { at: [w.x, w.y, w.w, w.h], rest: l.words.filter((q) => q !== w).map((q) => q.text) };
      }));
    }
    if (now) {
      await t.tool('text');
      await showPage(t, 0);
      await t.click(0, at[0] + 4, at[1] + at[3] / 2);
      if (!(await t.eval(() => window.__ls.editor.isOpen)) || !(await t.selectText(was))) throw new Error(`${what}: not opened`);
      await t.type(now);
      await t.key('Escape');
    } else {
      await t.tool('marquee');
      await t.drag(0, [[at[0] - 3, at[1] - 2], [at[0] + at[2] + 3, at[1] + at[3] + 2]]);
      await t.eval(() => window.__ls.eraseSelection());
    }
    await t.win.waitForFunction(() => !window.__ls.pending, null, { polling: 20 });
    const words = [...SEQ.filter(Boolean), ...rest], live = {}, saved = {}, re = {};
    for (const w of words) live[w] = await findCount(t, w);
    f = `${OUT}p450_${k}.pdf`;
    await t.eval((f) => window.__ls.writeDoc(f), f);
    const text = execFileSync('pdftotext', ['-layout', f, '-'], { encoding: 'utf8' });
    for (const w of words) saved[w] = text.toLowerCase().split(w.toLowerCase()).length - 1;
    await t.eval((f) => window.__ls.openPath(f), f);
    await t.win.waitForFunction((f) => window.__ls.doc?.path === f, f, { timeout: 30000 });
    for (const w of words) re[w] = await findCount(t, w);
    check(`${what}: each word once`, SEQ.filter(Boolean).every((w) => saved[w] === (w === now ? 1 : 0)) && rest.every((w) => saved[w] >= 1), saved);
    check(`${what}: Find in the session`, JSON.stringify(live) === JSON.stringify(re), { live, reopened: re });
    check(`${what}: Find and the saved text`, words.every((w) => re[w] === saved[w]), { reopened: re, saved });
    await t.close();
  }
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p450 ok');
};
