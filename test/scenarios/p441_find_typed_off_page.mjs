// Typed text that lies over a page's edge (a box a file brought, one put there before drags
// stopped at the edge): Find has what the saved file's readers have, on a vector page and an
// image page, upright and turned. (p362's seed 36211: a resize dragged a box 2 pt over the left
// edge; 9 hits in the session, 8 in the saved file.) Fails on ec6985c.
import { settled } from './lib_find.mjs';
export default async ({ launch, OUT }) => {
  const fails = [];
  for (const file of ['post_vector_page.pdf', 'scanned_page.jpg']) {
    const t = await launch('test/fixtures/' + file);
    const [W, H] = await t.eval(() => { const p = window.__ls.doc.pages[0]; return [p.width, p.height]; });
    const k = W / 612;
    await t.eval(async (k) => {
      const a = window.__ls, p = a.doc.pages[0], { newTextObject } = await import('./js/textmodel.js'), { withBox } = await import('./js/render.js'), { familyStyle } = await import('./js/fonts.js');
      const style = { ...familyStyle('Helvetica'), size: 12 * k, color: '#000000' };
      const o = withBox({ ...newTextObject(50 * k, 500 * k, style), lines: [{ dx: 0, runs: [{ text: 'filed filed filed \u{1D400} invoice', style }] }] });
      await a.features.mutate(() => { a.features.history().push(); p.objects = [...p.objects, o]; a.features.refresh?.(p); });
    }, k);
    await t.eval(() => window.__ls.run('search.find'));
    const at = [[60, 500, 0], [0, 500, 0], [-2, 500, 0], [-5, 500, 0], [-12, 500, 0], [-24, 500, 0], [-40, 500, 0], [540, 500, 0], [560, 500, 0], [600, 500, 0], [-60, 300, 30], [520, 300, -40], [300, -9, 0], [300, -20, 0], [300, 785, 0], [300, 800, 0], [-40, 20, 90]];
    for (const [x, y, rot] of at) {
      const py = y > 700 ? H / k - 792 + y : y;
      await t.eval(async ([x, y, rot]) => { const a = window.__ls, p = a.doc.pages[0], { withBox } = await import('./js/render.js'); await a.features.mutate(() => { a.features.history().push(); p.objects = p.objects.map((o) => withBox({ ...o, ax: x, y, rot })); a.features.refresh?.(p); }); }, [x * k, py * k, rot]);
      const out = `${OUT}p441.pdf`, live = {}, saved = {};
      for (const q of ['filed', 'invoice']) {
        await t.win.fill('#find-q', q);
        await settled(t);
        live[q] = (await t.eval(() => window.__ls.search.state().pages))[0]?.[1] || 0;
      }
      await t.save(out);
      await t.eval((f) => window.__ls.openPath(f), out);
      await t.win.waitForFunction((f) => window.__ls.doc?.path === f && window.__ls.doc.pages.length, out, { timeout: 30000 });
      await t.eval(() => window.__ls.run('search.find'));
      for (const q of ['filed', 'invoice']) {
        await t.win.fill('#find-q', q);
        await t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 30000 });
        saved[q] = (await t.eval((q) => window.__ls.search.countPages(q), q))[0]?.[1] || 0;
      }
      await t.eval(() => window.__ls.commands.closeTab());
      await t.win.waitForFunction(() => window.__ls.tabs.length === 1);
      await t.eval(() => window.__ls.showTab(0));
      await t.eval(() => window.__ls.run('search.find'));
      const ok = JSON.stringify(live) === JSON.stringify(saved);
      console.log(`${ok ? 'ok  ' : 'BAD '} ${file} at ${x},${y} turned ${rot}: ${JSON.stringify(live)} in the session, ${JSON.stringify(saved)} saved`);
      if (!ok) fails.push(`${file} at ${x},${y} turned ${rot}: ${JSON.stringify(live)} / ${JSON.stringify(saved)}`);
    }
    await t.close();
  }
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p441 ok');
};
