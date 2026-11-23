// p263's matrix over timing (post/kept-layer review r5): after each case, Find in the
// session equals Find on the saved files reopened, per page, with highlights on their
// words (lib_session_saved.mjs).
// 1. Recognize Text finishing while Find is open with a query, and while it is closed.
// 2. Two documents recognized at once, in two windows (one with Find open).
// 3. An erase, a type and an Undo while Find's in-memory save of that page is held.
// 4. Save, Save As and Export Flattened started while Find's in-memory save is held:
//    they finish without it, and the files they wrote are what the session finds.
import { copyFileSync } from 'node:fs';
import { compareSaved, recognize, ocrPhrases, wordBox, erase, undo, typeSpot, typeAt, typedPhrases } from './lib_session_saved.mjs';

// hold Find's next in-memory save of page i (a page view saved alone; a Save's frozen
// pages aren't views of the page): window.__gate { entered, release() }
const arm = (t, i) => t.eval(async (i) => {
  const a = window.__ls, doc = a.doc, p = doc.pages[i];
  const { registerPageExportHook } = await import('./js/exporter.js');
  let open;
  const gate = new Promise((r) => (open = r));
  const g = (window.__gate = { entered: false, release: () => (g.unhook(), open()) });
  g.unhook = registerPageExportHook(async ({ doc: d, page }) => {
    if (g.entered || Object.getPrototypeOf(d) !== doc || Object.getPrototypeOf(page) !== p) return;
    g.entered = true;
    await gate;
  });
}, i);
const entered = (t) => t.win.waitForFunction(() => window.__gate.entered, null, { timeout: 60000, polling: 50 });
const release = async (t) => {
  await t.eval(() => window.__gate.release());
  await t.eval(() => window.__ls.run('search.find')); // (state().done speaks for the document Find searches)
  await t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 60000, polling: 50 }).catch(async (e) => {
    console.log('Find not done:', JSON.stringify(await t.eval(() => ({ s: window.__ls.search.state(), entries: window.__ls.doc.pages.map((_, i) => { const e = window.__ls.search.entry(i); return e ? { saved: !!e.raw?.saved, rec: e.rec === null ? 'pending' : !!e.rec } : null; }) }))));
    throw e;
  });
};
const find = async (t, q) => {
  await t.eval(() => window.__ls.run('search.find'));
  await t.win.locator('#find-q').waitFor({ state: 'visible' });
  await t.win.fill('#find-q', q);
  await t.win.waitForFunction((q) => window.__ls.search.state().query === q, q, { timeout: 30000 });
};
// helpers for a second window (what compareSaved uses)
const helpers = (win) => ({
  win,
  eval: (f, a) => win.evaluate(f, a),
  async idle(ms = 300) {
    await win.waitForTimeout(60);
    await win.waitForFunction(() => !window.__ls?.pending && document.getElementById('busy').hidden, null, { timeout: 120000 });
    await win.waitForTimeout(ms);
  },
  save: (p, f = false) => win.evaluate(([p, f]) => window.__ls.writeDoc(p, { flatten: f }), [p, f]),
});
async function secondWindow(t, path) {
  const p = t.app.waitForEvent('window');
  await t.app.evaluate(({ Menu, BrowserWindow }, file) => {
    const old = new Set(BrowserWindow.getAllWindows());
    Menu.getApplicationMenu().items.flatMap((i) => i.submenu?.items || []).find((i) => i.label === 'New Window').click();
    const w = BrowserWindow.getAllWindows().find((w) => !old.has(w));
    w.webContents.once('did-finish-load', () => w.webContents.send('open-path', file));
  }, path);
  const w = await p;
  await w.waitForFunction((f) => window.__ls?.doc?.path === f && document.querySelector('.page canvas.base')?.width > 10, path, { timeout: 60000, polling: 50 });
  await w.waitForTimeout(800);
  return helpers(w);
}

export default async ({ launch, OUT }) => {
  const fails = [], tally = { n: 0, checked: 0, unchecked: 0 };
  const opts = { fails, tally, OUT, tag: 'p345' };
  const clean = { file: 'post_fresh_clean', pages: [0] };
  const kind = async (t, k) => ({ ...k, phrases: [...(k.phrases || []), ...(await ocrPhrases(t, k.pages))] });

  // 1. recognition finishing while Find is open with a query, and while it is closed
  for (const open of [true, false]) {
    const t = await launch('test/fixtures/post_fresh_clean.pdf');
    await find(t, 'schedule');
    if (!open) await t.eval(() => window.__ls.run('search.close'));
    if (!(await recognize(t, [0]))) fails.push('1: nothing recognized');
    if (open) {
      await t.win.waitForFunction(() => window.__ls.search.state().done && window.__ls.search.state().total > 0, null, { timeout: 60000, polling: 50 }).catch(() => fails.push('1: Find open during recognition never found schedule'));
    }
    await compareSaved(t, await kind(t, clean), `recognized with Find ${open ? 'open' : 'closed'}`, opts);
    await t.close();
  }

  // 2. two documents recognized at once, in two windows (the first with Find open)
  {
    const a = `${OUT}p345_win1.pdf`, b = `${OUT}p345_win2.png`;
    copyFileSync('test/fixtures/post_fresh_clean.pdf', a);
    copyFileSync('test/fixtures/post_image_landscape_300.png', b);
    const t = await launch(a), w2 = await secondWindow(t, b);
    await find(t, 'schedule');
    const start = (w) => w.eval(() => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]]); window.__j = j.promise.then(() => j.ocred); });
    await Promise.all([start(t), start(w2)]);
    const n = await Promise.all([t.eval(() => window.__j), w2.eval(() => window.__j)]);
    if (n[0] !== 1 || n[1] !== 1) fails.push(`2: recognized ${n}`);
    await compareSaved(t, await kind(t, clean), 'recognized beside another window', opts);
    await compareSaved(w2, await kind(w2, { file: 'post_image_landscape_300.png', pages: [0] }), 'recognized beside another window', opts);
    await w2.win.close().catch(() => {});
    await t.close();
  }

  // 3. an erase, a type and an Undo while Find's in-memory save of the page is held
  {
    const t = await launch('test/fixtures/post_fresh_clean.pdf');
    await recognize(t, [0]);
    const k = await kind(t, clean);
    const spot = await typeSpot(t, 0, 'beside'), word = 'today';
    k.phrases.push(...typedPhrases(spot, word));
    await find(t, 'schedule');
    await t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 60000 });
    // an erase while the page is held (the erase itself sends the page to be saved again)
    await arm(t, 0);
    await erase(t, 0, await wordBox(t, 0, false));
    await entered(t);
    // and a type while that is held
    await typeAt(t, 0, spot, word);
    await release(t);
    await compareSaved(t, k, 'erase, then type, while Find saves the page', opts);
    // an Undo while held, and another
    await arm(t, 0);
    await undo(t);
    await entered(t);
    await undo(t);
    await release(t);
    await compareSaved(t, k, 'two Undos while Find saves the page', opts);
    await t.close();
  }

  // 4. Save, Save As and Export Flattened while Find's in-memory save is held
  {
    const a = `${OUT}p345_saves.pdf`, as = `${OUT}p345_saves_as.pdf`, flat = `${OUT}p345_saves_flat.pdf`;
    copyFileSync('test/fixtures/post_fresh_clean.pdf', a);
    const t = await launch(a);
    await recognize(t, [0]);
    const k = await kind(t, clean);
    await t.app.evaluate(({ dialog }, paths) => {
      globalThis.__paths = paths;
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: globalThis.__paths.shift() });
    }, [as, flat]);
    await arm(t, 0);
    await find(t, 'schedule');
    await entered(t);
    const done = await t.eval(async () => {
      const c = window.__ls.commands;
      const r = await Promise.race([Promise.all([c.save(), c.saveAs(), c.exportFlat()]), new Promise((r) => setTimeout(() => r('timeout'), 120000))]);
      return { r, held: !window.__ls.search.state().done };
    });
    if (done.r === 'timeout' || !done.held) fails.push(`4: saves while Find's save is held: ${JSON.stringify(done)}`);
    await release(t);
    // (copies: a file open in a tab opens as that tab)
    const files = [['Save', a], ['Save As', as], ['Export Flattened', flat]].map(([n, f]) => { const c = f.replace(/\.pdf$/, '_copy.pdf'); copyFileSync(f, c); return [n, c]; });
    await compareSaved(t, k, 'Save, Save As and Export Flattened while Find indexes', { ...opts, files });
    await t.close();
  }

  console.log(`highlights: ${tally.checked} hits checked on their words, ${tally.unchecked} on no word of the page; placed without their glyphs: ${tally.share || 0} by their share of an item, ${tally.whole || 0} as a whole item`);
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p345 ok');
};
