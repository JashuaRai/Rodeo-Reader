// The selected hit stays itself on a recognized page that is read again (post/kept-layer,
// found hardening round 6). A saved form is read again after every edit of its page; its
// glyphs are known by what they are (item text, origin, which such item), so an edit
// elsewhere on the page keeps the selection on its hit, as the release (e7df612) did
// with recognized words. Its own word erased, it goes to the next hit after it.
// Fails on d97680b: the selection left the page after any edit there.
import { findCount } from './lib_find.mjs';
import { recognize, erase, undo, typeAt, typeSpot } from './lib_session_saved.mjs';

export default async ({ launch }) => {
  const fails = [];
  const check = (what, ok, got) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${got}`); if (!ok) fails.push(`${what}: ${got}`); };
  const t = await launch('test/fixtures/post_fresh_clean.pdf');
  await recognize(t, [0, 1]);
  await findCount(t, 'the');
  // the selected hit's word on page 1, and a word elsewhere on the page
  const sel = async () => {
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 30000 });
    await t.idle(400);
    return t.eval(() => {
      const a = window.__ls, c = a.search.state().cur;
      const q = a.search.quads(c.page)[a.search.list().filter(([p]) => p === c.page).findIndex(([, s]) => s === c.s)]?.[0];
      return { page: c.page, k: c.k, at: q && [Math.round((q[0] + q[4]) / 2), Math.round((q[1] + q[5]) / 2)] };
    });
  };
  const first = await sel();
  check('selected on page 1', first.page === 0 && first.k === 1, JSON.stringify(first));
  const other = await t.eval(() => { const l = window.__ls.doc.pages[0].ocr.lines.at(-1), w = l.words[0]; return [w.x - 1, w.y - 1, w.w + 2, w.h + 2]; });
  await erase(t, 0, other);
  let now = await sel();
  check('another word erased on its page: the same hit', now.page === 0 && JSON.stringify(now.at) === JSON.stringify(first.at), JSON.stringify(now));
  await typeAt(t, 0, await typeSpot(t, 0, 'beside'), 'today');
  now = await sel();
  check('text typed on its page: the same hit', now.page === 0 && JSON.stringify(now.at) === JSON.stringify(first.at), JSON.stringify(now));
  await undo(t);
  await undo(t);
  now = await sel();
  check('both undone: the same hit', now.page === 0 && JSON.stringify(now.at) === JSON.stringify(first.at), JSON.stringify(now));
  // its own word erased: the next hit after it
  const own = await t.eval(([x, y]) => { const w = window.__ls.doc.pages[0].ocr.lines.flatMap((l) => l.words).find((w) => x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + w.h); return w && [w.x - 1, w.y - 1, w.w + 2, w.h + 2]; }, first.at);
  await erase(t, 0, own);
  now = await sel();
  check('its own word erased: the next hit', now.k === 1 && JSON.stringify(now.at) !== JSON.stringify(first.at), JSON.stringify(now));
  await t.close();
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p348 ok');
};
