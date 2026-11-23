// Highlights sit on the glyphs where the content stream draws them: TJ
// numbers inside one pdf.js item (balanced, so the item's width says
// nothing), Tz with Tw, Tc. Matches are exact there; text whose glyphs can't
// be placed (no positions) highlights its share of the item; vertical and right-to-left
// text, its whole item.
import { readFileSync } from 'node:fs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const BOX = JSON.parse(readFileSync(new URL('../fixtures/search_text.json', import.meta.url)));

export default async ({ launch }) => {
  const t = await launch('test/fixtures/search_text.pdf');
  const settle = () => t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 30000 }).then(() => t.idle(200));
  const geo = async (q, pi) => {
    await t.win.fill('#find-q', q);
    await t.win.waitForFunction((q) => window.__ls.search.state().query !== null, q);
    await settle();
    return t.eval((pi) => window.__ls.search.geometry(pi), pi);
  };
  await t.eval(() => window.__ls.run('search.find'));
  await settle();
  const bad = [];
  for (const [q, pi, key] of [['QRS', 6, 'qrs'], ['XYZ', 6, 'xyz'], ['text', 6, 'tz'], ['Ibis', 5, 'ibis'], ['Zebra', 0, 'zebra']]) {
    const g = (await geo(q, pi))[0];
    const qd = g?.quads[0] || [];
    const x0 = Math.min(qd[0], qd[6]), x1 = Math.max(qd[2], qd[4]), want = BOX[key];
    const ok = g && g.exact && g.quads.length === 1 && Math.abs(x0 - want.x) < 0.5 && Math.abs(x1 - want.x - want.w) < 1;
    console.log(q, ok ? 'ok' : 'WRONG', JSON.stringify({ exact: g?.exact, x0: +x0.toFixed(2), x1: +x1.toFixed(2), want: [+want.x.toFixed(2), +(want.x + want.w).toFixed(2)] }));
    if (!ok) bad.push(q);
  }
  assert(!bad.length, 'misplaced highlights: ' + bad.join(', '));

  // no placed glyphs (vertical, right-to-left, or none known): not exact
  const u = await t.eval(async () => {
    const I = await import('./js/features/search-index.js');
    const raw = (flags) => ({ n: 1, str: ['abcdef'], fonts: ['f'], font: new Uint16Array(1), flags: new Uint8Array([flags]), geo: new Float32Array([10, 0, 0, -10, 100, 200, 60, 0.8, 0.2]) });
    const out = {};
    for (const [k, f, placed] of [['placed', 0, true], ['unplaced', 0, false], ['vertical', 1, false], ['rtl', 2, false]]) {
      const r0 = raw(f), e = I.buildEntry({ objects: [], layers: [], ocr: null, source: { type: 'pdf' } }, r0);
      const nq = I.normalizeQuery('cd'), key = I.foldKey({}, nq);
      const m = I.matchEntry(e, I.compileQuery(nq.text, key), key, false);
      // a placed item: glyph k from x = 100 + 10k to 110 + 10k
      const pos = placed ? { items: [Int32Array.from([0, 1, 2, 3, 4, 5])], quads: [0, 1, 2, 3, 4, 5].map((k) => [100 + 10 * k, 192, 110 + 10 * k, 192, 110 + 10 * k, 202, 100 + 10 * k, 202]) } : null;
      const g = I.matchGeometry(e, m[0], m[1], pos);
      const xs = g.quads[0].filter((_, i) => i % 2 === 0);
      out[k] = { exact: g.exact, x: [Math.min(...xs), Math.max(...xs)].map((v) => +v.toFixed(1)) };
    }
    return out;
  });
  console.log('units', JSON.stringify(u));
  assert(u.placed.exact && u.placed.x[0] === 120 && u.placed.x[1] === 140, 'placed glyphs');
  // (part of an item whose glyphs can't be placed: its share of the item, never the whole,
  // post/kept-layer review r6; right-to-left text: the whole item)
  assert(!u.unplaced.exact && u.unplaced.x[0] === 120 && u.unplaced.x[1] === 140, 'unplaced: not its share of the item');
  assert(!u.rtl.exact && u.rtl.x[0] === 100 && u.rtl.x[1] === 160, 'rtl: not the whole item');
  assert(!u.vertical.exact, 'vertical');

  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  await t.close();

  // two REPEAT lines 5 pt apart, the first drawn in fill-and-clip mode (its glyphs
  // can't be placed): each match is highlighted on its own line, never borrowing
  // the other line's glyphs (search_layouts.pdf page 11)
  const u2 = await launch('test/fixtures/search_layouts.pdf');
  await u2.eval(() => window.__ls.run('search.find'));
  await u2.win.fill('#find-q', 'EPE');
  await u2.win.waitForFunction(() => window.__ls.search.state().done && window.__ls.search.state().last.done);
  const ep = await u2.eval(async () => (await window.__ls.search.geometry(10)).map((g) => ({ exact: g.exact, q: g.quads[0].map((v) => +v.toFixed(1)) })));
  const ys = ep.map((g) => (g.q[1] + g.q[5]) / 2);
  console.log('EPE', JSON.stringify(ep));
  // page 11 is 520 x 720: the baselines are at y = 70 (clipped line) and 75
  assert(ep.length === 2, 'EPE: want two matches, got ' + ep.length);
  assert(JSON.stringify(ep[0].q) !== JSON.stringify(ep[1].q), 'EPE: both matches got the same quad');
  assert(ys.some((y) => y < 70) && ys.some((y) => y > 70), 'EPE: a highlight is on the wrong line: ' + ys);
  console.log('p178 ok');
};
