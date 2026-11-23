// Invariant a (post/kept-layer review r8): recognition does not move a printed word's
// highlight. For p356 and p357; not a scenario itself. Each seed makes a file of generated
// pages (test/gen/make_post_layouts.py: short repeated words, the same word several times
// on a line, a column, a table, over a scan line). Find each query (inside words too) and take
// every hit's rectangle on every page; select one hit of `is`. An erase in a blank corner (bottom right)
// of every page, then Recognize Text on all; Undo the erases (those pages lose their
// result: it was read with the erase), Redo them. After each: every printed word's hit has
// the same rectangle within half a point, in the same order (a hit recognition adds, a
// word read where nothing is printed, may come between: counted), and the selected hit is
// the same word; the walk of every page's saved form
// never starts again and leaves no visible character without its glyph (search.walk). Prints the seed of a failing file; LP_SEED=<seed> runs that one.
import { execFileSync } from 'node:child_process';

const Q = ['is', 'a', 'I', 'of', '12', '3', 'bill', 'item', 'paid'];
const PY = new URL('../.venv/bin/python', import.meta.url).pathname, GEN = new URL('../gen/make_post_layouts.py', import.meta.url).pathname;

export async function layoutInvariant({ launch, OUT }, { seeds, pages, erased = pages }) {
  const fails = [];
  let checks = 0;
  for (const seed of process.env.LP_SEED ? [+process.env.LP_SEED] : seeds) {
    const bad = (m) => { fails.push(`seed ${seed}: ${m}`); console.log(`BAD seed ${seed}: ${m}`); };
    const file = `${OUT}layouts_${seed}.pdf`;
    execFileSync(PY, [GEN, String(seed), String(pages), file]);
    const t = await launch(file, { timeout: 120000 });
    try {
      await t.eval(() => window.__ls.run('search.find'));
      await t.eval(() => window.__ls.search.setOptions({ wholeWord: false })); // (hits inside words too)
      const find = async (q) => {
        await t.win.fill('#find-q', q);
        await t.win.waitForFunction((q) => { const s = window.__ls.search.state(); return s.query === q && s.done && s.last.done; }, q, { timeout: 120000, polling: 50 });
      };
      const rects = () => t.eval(async () => {
        const a = window.__ls, out = [];
        for (let i = 0; i < a.doc.pages.length; i++) out.push((await a.search.geometry(i)).map((g) => { const xs = g.quads.flatMap((q) => [q[0], q[2], q[4], q[6]]), ys = g.quads.flatMap((q) => [q[1], q[3], q[5], q[7]]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; }));
        return out;
      });
      const snap = async () => { const s = {}; for (const q of Q) { await find(q); s[q] = await rects(); } return s; };
      const selected = () => t.eval(async () => {
        const a = window.__ls, c = a.search.state().cur;
        if (!c) return null;
        const j = a.search.list().filter(([p]) => p === c.page).findIndex(([, s]) => s === c.s), g = (await a.search.geometry(c.page))[j];
        const xs = g.quads.flatMap((q) => [q[0], q[2], q[4], q[6]]), ys = g.quads.flatMap((q) => [q[1], q[3], q[5], q[7]]);
        return { page: c.page, r: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
      });
      const close = (u, v) => u.length === v.length && u.every((x, k) => Math.abs(x - v[k]) <= 0.5);
      // (every printed hit before, in order, with its rectangle; hits recognition adds, words it
      // reads where nothing is printed, such as a table rule read as "I", come between: counted)
      let added = 0;
      const compare = (what, a, b) => {
        for (const q of Q) a[q].forEach((pg, i) => {
          checks++;
          let k = 0;
          const ok = pg.every((r) => { while (k < b[q][i].length && !close(r, b[q][i][k])) k++, added++; return k++ < b[q][i].length; });
          added += Math.max(0, b[q][i].length - k);
          if (!ok) bad(`${what}: "${q}" on p${i + 1}: ${JSON.stringify(pg.map((r) => r.map(Math.round)))} then ${JSON.stringify(b[q][i].map((r) => r.map(Math.round)))}`);
        });
      };
      // the selected hit: a seeded one of "is"
      const select = async (want) => {
        await find('is');
        for (let k = 0; k < 400; k++) {
          const s = await selected();
          if (s && s.page === want.page && close(s.r, want.r)) return true;
          await t.eval(() => window.__ls.search.step(1));
        }
        return false;
      };
      const before = await snap();
      const all = before.is.flatMap((pg, page) => pg.map((r) => ({ page, r })));
      const want = all[(seed * 7919) % Math.max(1, all.length)];
      const steps = [
        ['recognized', async () => {
          for (let i = 0; i < Math.min(erased, pages); i++) {
            await t.tool('marquee');
            await t.drag(i, [[566, 574], [592, 594]]);
            await t.eval(() => window.__ls.eraseSelection());
          }
          await t.idle(200);
          await t.eval(async () => { const j = window.__lsOcr.start(window.__ls.doc.pages); await j.promise; });
        }],
        ['undone', async () => { for (let i = 0; i < Math.min(erased, pages); i++) await t.eval(() => window.__ls.commands.undo()); }],
        ['redone', async () => { for (let i = 0; i < Math.min(erased, pages); i++) await t.eval(() => window.__ls.commands.redo()); }],
      ];
      for (const [what, step] of steps) {
        if (want && !(await select(want))) bad(`${what}: couldn't select the hit ${JSON.stringify(want)}`);
        await step();
        await t.idle(300);
        await find('is');
        await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.done && s.last.done; }, null, { timeout: 120000, polling: 50 });
        const s = await selected();
        checks++;
        if (want && !(s && s.page === want.page && close(s.r, want.r))) bad(`${what}: the selected hit went from ${JSON.stringify({ page: want.page, r: want.r.map(Math.round) })} to ${JSON.stringify(s && { page: s.page, r: s.r.map(Math.round) })}`);
        compare(what, before, await snap());
      }
      const walks = await t.eval(() => window.__ls.doc.pages.map((_, i) => window.__ls.search.walk(i)));
      if (walks.some((w) => !w)) bad(`${walks.filter((w) => !w).length} recognized pages without a saved form to check`);
      walks.forEach((w, i) => { if (w && (w.resync || w.lost)) bad(`p${i + 1}'s saved form: ${JSON.stringify(w)}`); });
      console.log(`seed ${seed}: ${pages} pages, ${all.length} hits of "is", ${added} hits recognition added (over three states)`);
    } catch (e) {
      bad(String(e?.message || e).split('\n')[0]); console.log(e?.stack);
    } finally {
      await t.close();
    }
  }
  console.log(`${checks} checks`);
  return fails;
}
