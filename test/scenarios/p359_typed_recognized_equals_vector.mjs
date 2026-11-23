// A typed word's highlight on a recognized page equals its highlight on a vector page
// (post/kept-layer review r8, invariant b). Seeded layouts of two to five typed boxes, made
// the same in two tabs, a recognized scan (its saved form) and a vector page (its objects):
// on one baseline (touching, 0.01 pt apart, small and large gaps), stacked, overlapping, a
// wrapped paragraph, turned; the same text in each or texts that continue each other; style
// runs (bold, italic, size, colour) anywhere, inside words too. For every query, every hit's
// rectangle is the same in both tabs within half a point, in the same order, and the walk
// over the saved form never starts again. A failing seed is printed; LP_SEED=<seed> runs one.
import { layout, build } from './lib_typed_layouts.mjs';

export async function typedEquality({ launch }, seeds0) {
  const fails = [];
  let checks = 0;
  const seeds = process.env.LP_SEED ? [+process.env.LP_SEED] : seeds0;
  const t = await launch('test/fixtures/post_fresh_clean.pdf');
  await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]]); await j.promise; });
  await t.eval(() => window.__ls.openPath(window.__ls.doc.path.replace('post_fresh_clean', 'post_vector_page')));
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2, null, { timeout: 30000 });
  await t.idle(300);
  // a style to start from: the text tool's
  await t.tool('addtext');
  await t.click(0, 400, 500);
  await t.win.keyboard.insertText('x');
  await t.key('Escape');
  const style = await t.eval(() => { const o = window.__ls.doc.pages[0].objects.at(-1); return o.lines[0].runs[0].style; });
  await t.eval(() => window.__ls.commands.undo());
  await t.idle(200);
  const remove = (ids) => t.eval(async (ids) => { const a = window.__ls, page = a.doc.pages[0]; await a.features.mutate(() => { a.features.history().push(); page.objects = page.objects.filter((o) => !ids.includes(o.id)); a.features.refresh?.(page); }); }, ids);
  const hits = async (queries) => {
    await t.eval(() => window.__ls.run('search.find'));
    await t.eval(() => window.__ls.search.setOptions({ wholeWord: false })); // (hits inside words too; the boxes' area only: the scan's own words are above it)
    const out = {};
    for (const q of queries) {
      await t.win.fill('#find-q', q);
      await t.win.waitForFunction((q) => { const s = window.__ls.search.state(); return s.query === q && s.done && s.last.done; }, q, { timeout: 45000, polling: 40 });
      out[q] = await t.eval(async () => (await window.__ls.search.geometry(0)).map((g) => { const xs = g.quads.flatMap((q) => [q[0], q[2], q[4], q[6]]), ys = g.quads.flatMap((q) => [q[1], q[3], q[5], q[7]]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; }).filter((r) => r[1] > 285));
    }
    return out;
  };
  for (const seed of seeds) {
    const spec = layout(seed);
    try {
      const got = [];
      for (const tab of [0, 1]) {
        await t.eval((i) => window.__ls.showTab(i), tab);
        await t.idle(150);
        const ids = await build(t, spec, style);
        await t.idle(200);
        got.push(await hits(spec.queries));
        if (tab === 0) {
          const w = await t.eval(() => window.__ls.search.walk(0));
          if (!w || w.resync || w.lost) fails.push(`seed ${seed} (${spec.mode}): the saved form's walk: ${JSON.stringify(w)}`);
        }
        await remove(ids);
      }
      for (const q of spec.queries) {
        checks++;
        const [A, B] = [got[0][q], got[1][q]];
        const same = A.length === B.length && A.every((r, k) => r.every((v, i) => Math.abs(v - B[k][i]) <= 0.5));
        if (!same) {
          const m = `seed ${seed} (${spec.mode}): "${q}" recognized ${JSON.stringify(A.map((r) => r.map(Math.round)))}, vector ${JSON.stringify(B.map((r) => r.map(Math.round)))}`;
          fails.push(m);
          console.log('BAD ' + m);
        }
      }
    } catch (e) {
      fails.push(`seed ${seed}: ${String(e?.message || e).split('\n')[0]}`);
      console.log(`BAD seed ${seed}: ${e?.stack}`);
    }
  }
  await t.close();
  console.log(`${seeds.length} layouts, ${checks} queries compared`);
  return fails;
}
export default async (env) => {
  const fails = await typedEquality(env, Array.from({ length: 40 }, (_, i) => 35901 + i));
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p359 ok');
};
