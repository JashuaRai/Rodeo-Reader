// Of glyphs that spell the same, a match takes the one on its own baseline that goes on
// from its neighbours (post/kept-layer review r7, minor 3). post_placement.pdf has, over a
// scan, "I finished" and "I completed" each beside a standalone "I" close by, the second
// smaller and 6 pt lower. Recognized, each phrase's highlight starts on its own "I", and
// "I" alone has four hits, each on a different "I". Fails on a15503a.
export default async ({ launch }) => {
  const fails = [];
  const check = (what, ok, got) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${got}`); if (!ok) fails.push(`${what}: ${got}`); };
  const t = await launch('test/fixtures/post_placement.pdf');
  await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]]); await j.promise; });
  await t.eval(() => window.__ls.run('search.find'));
  const find = async (q) => {
    const nq = await t.eval(async (q) => (await import('./js/features/search-index.js')).normalizeQuery(q).text, q);
    await t.win.fill('#find-q', q);
    await t.win.waitForFunction((q) => { const s = window.__ls.search.state(); return s.query === q && s.done && s.last.done; }, nq, { timeout: 45000, polling: 40 });
    return t.eval(async () => (await window.__ls.search.geometry(0)).map((g) => g.quads.map((q) => [q[0], q[1], q[4], q[5]].map(Math.round))));
  };
  for (const [q, x, top] of [['I finished', 64, 50], ['I completed', 64, 88]]) {
    const g = await find(q);
    check(`"${q}": one hit, its first box on the phrase's own "I"`, g.length === 1 && g[0][0][0] === x && Math.abs(g[0][0][1] - top) <= 1, JSON.stringify(g));
  }
  // (the four capital I's: starts at x 56 and 64 above y 120; an i inside a word is a hit too)
  const g = (await find('I')).filter((h) => [56, 64].includes(h[0][0]) && h[0][1] < 120);
  const starts = g.map((h) => h[0][0] + ',' + h[0][1]);
  check('"I": each of the four on its own "I"', g.length === 4 && new Set(starts).size === 4, JSON.stringify(g));
  await t.close();
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p351 ok');
};
