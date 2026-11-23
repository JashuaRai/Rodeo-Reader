// Every box opened without typing is as printed (lib_printed.mjs): 1 the report's stack set in
// thirty ways (test/gen/make_spread.py: character, word and horizontal spacing, unequal matrices,
// pieces, condensed faces, justified, a face with no bold); 2 the fixtures of the other text
// scenarios, as made and after an edit of every box saved and reopened; 3 a line that can't be
// drawn as printed (forced) leaves the big box: it and its neighbours open in the smaller boxes
// they had, the boxes and a click agree, nothing is left. (P395=1,2,3; P395_ONLY=names)
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { assert } from './lib_blocks.mjs';
import { showPage, partition } from './lib_editboxes.mjs';
import { printed, modelOf, compareOpen } from './lib_printed.mjs';
import { makeBigBox } from '../gen/make_bigbox_fixtures.mjs';
import { TMP } from '../tmp.mjs';

const on = (k) => !process.env.P395 || process.env.P395.split(',').includes(String(k));
const only = process.env.P395_ONLY?.split(',');
export default async ({ launch }) => {
  if (on(1)) {
    const made = JSON.parse(execFileSync('test/.venv/bin/python', ['test/gen/make_spread.py', TMP + 'spread95'], { encoding: 'utf8' }));
    for (const f of made) {
      const name = f.split('/').at(-1).slice(0, -4);
      if (only && !only.includes(name)) continue;
      const t = await launch(f);
      await t.tool('text');
      await showPage(t, 0);
      const r = await printed(t, 0, name, { zooms: ['tz60', 'm6x9', 'justarial', 'unicode', 'tc2'].includes(name) ? [1, 1.36, 1.49, 2, 2.16, 3] : [1.49, 3], min: 2 });
      console.log(`1 ${name}: ${r.opened} openings, worst ${r.worst}`);
      const errs = t.errors();
      await t.close();
      assert(!errs.length, `${name}: console errors: ` + errs.join('\n'));
    }
  }
  if (on(2)) {
    const F = ['word_letter', 'clean_mixed', 'text_columns', 'invoice', 'text_reflow', 'search_layouts', 'pn3_tablecell'];
    for (const n of F) {
      if (only && !only.includes(n)) continue;
      let file = `test/fixtures/${n}.pdf`;
      if (!existsSync(file)) continue;
      for (const round of ['as made', 'edited, saved, reopened']) {
        const t = await launch(file);
        await t.tool('text');
        const pages = Math.min(6, await t.eval(() => window.__ls.doc.pages.length));
        let worst = 0, opened = 0;
        for (let i = 0; i < pages; i++) {
          if (!(await showPage(t, i)).some((b) => b.ids)) continue;
          const r = await printed(t, i, `${n} page ${i + 1}, ${round}`, { zooms: [1.49], min: round === 'as made' ? 1 : 2 });
          worst = Math.max(worst, r.worst);
          opened += r.opened;
        }
        console.log(`2 ${n}, ${round}: ${opened} openings, worst ${worst}`);
        if (round === 'as made') {
          // (each box of the first page: its last letter typed again after a Backspace and a letter more, and one taken)
          await showPage(t, 0);
          const boxes = (await showPage(t, 0)).filter((b) => b.ids && !b.turn);
          for (const b of boxes) {
            const L = await modelOf(t, 0, b.ids), l = L.at(-1);
            if (l.angle) continue;
            await t.click(0, l.x + Math.min(4, (l.r - l.x) / 2), l.base - 0.3 * l.size);
            if (!(await t.eval(() => window.__ls.editor.isOpen))) continue;
            await t.key('Meta+ArrowRight');
            await t.key('Backspace');
            await t.type('e');
            await t.key('Escape');
          }
          file = TMP + `p395_${n}.pdf`;
          await t.save(file);
        }
        await t.close();
      }
    }
  }
  if (on(3)) {
    const file = TMP + 'bigbox95.pdf', pages = await makeBigBox(file), i = pages.findIndex((p) => p.name === 'letter');
    const t = await launch(file);
    await t.tool('text');
    const before = (await showPage(t, i)).filter((b) => b.ids);
    const big = before.sort((a, b) => b.ids.length - a.ids.length)[0], L = await modelOf(t, i, big.ids);
    await t.eval(async () => ((await import('./js/textmodel.js')).printedTest.off = (s) => (/^Dear friends/.test(s) ? 40 : 0)));
    const dear = L.find((l) => /^Dear/.test(l.text)), first = L[0];
    await t.click(i, first.x + 4, first.base - 3);
    const ids = await t.eval((i) => window.__ls.doc.pages[i].layers.flatMap((y) => y.srcLines || []), i);
    assert(ids.includes(first.id) && !ids.includes(dear.id) && ids.length < big.ids.length, `3: the line that can't be drawn is left out: ${ids.length} of ${big.ids.length}`);
    const c = await compareOpen(t, i, await modelOf(t, i, big.ids.filter((x) => ids.includes(x))));
    assert(!c.bad.length, '3: the smaller box is as printed: ' + JSON.stringify(c.bad));
    await t.key('Escape');
    await t.eval(async () => ((await import('./js/textmodel.js')).printedTest.off = null));
    await partition(t, i, 'letter after the fallback');
    const after = (await showPage(t, i)).filter((b) => b.ids);
    assert(after.length > before.length && after.some((b) => b.ids.length === 1 && b.ids[0] === dear.id), `3: its boxes: ${after.map((b) => b.ids.length)}`);
    await printed(t, i, 'letter after the fallback');
    console.log(`3: the box of ${big.ids.length} opened as ${ids.length}; boxes ${after.map((b) => b.ids.length)}`);
    const errs = t.errors();
    await t.close();
    assert(!errs.length, 'console errors: ' + errs.join('\n'));
  }
};
