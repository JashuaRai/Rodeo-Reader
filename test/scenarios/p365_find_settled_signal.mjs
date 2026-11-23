// Find's settled signal across an edit, and everything that takes a hit, while the page's
// re-read is held (integrator, on 60a8f96: after an Undo, settled with the old hits for
// 130 ms, then none, then the new ones; p350 and p358 failed under load on it). A recognized
// page (its re-read is an in-memory save, held by an export hook) and a plain one (rebuilt
// in the sweep 120 ms later), two typed boxes, for Undo, Redo, an erase, a move and a delete:
// 1. Not settled in the same tick as the assignment that makes an edit.
// 2. Sampled every few ms until it settles: once unsettled it never says settled with hits,
//    a count or a list that aren't the page's; on the recognized page the old hits go and
//    stay gone till the new ones are in, on the plain one they stay till replaced.
// 3. In that window Next, Previous, the list, a repaint and a click on a row drawn before the
//    edit throw nothing; that row selects its own hit or leaves the selection, never takes
//    another hit. Fails on 60a8f96.
import { settled } from './lib_find.mjs';
const wait = (t, f, a) => t.win.waitForFunction(f, a, { timeout: 45000, polling: 20 });
export default async ({ launch }) => {
  const fails = [];
  let n = 0, samples = 0;
  const check = (what, ok, got) => { n++; if (!ok) (fails.push(`${what}: ${JSON.stringify(got)}`), console.log(`BAD  ${what}: ${JSON.stringify(got)}`)); };
  for (const ocr of [true, false]) {
    const t = await launch('test/fixtures/post_fresh_clean.pdf'), where = ocr ? 'recognized' : 'plain';
    if (ocr) await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]]); await j.promise; });
    const ids = [];
    for (const y of [420, 480]) { await t.tool('addtext'); await t.click(0, 120, y); await t.win.keyboard.insertText('a fee'); await t.key('Escape'); ids.push(await t.eval(() => window.__ls.doc.pages[0].objects.at(-1).id)); }
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.fill('#find-q', 'fee');
    await wait(t, () => window.__ls.search.state().query === 'fee');
    await t.eval(() => window.__ls.search.showList());
    await settled(t);
    // hold every re-read of the page from here on, until released
    await t.eval(async () => {
      const a = window.__ls, doc = a.doc, p = doc.pages[0], { registerPageExportHook } = await import('./js/exporter.js');
      const H = (window.__hold = { on: false, held: 0, open: () => {} });
      registerPageExportHook(async ({ doc: d, page }) => { if (H.on && Object.getPrototypeOf(d) === doc && Object.getPrototypeOf(page) === p) { H.held++; await new Promise((r) => (H.open = r)); } });
    });
    // 1. in the same tick
    const tick = await t.eval(async () => {
      const a = window.__ls, p = a.doc.pages[0], r = [];
      r.push(a.search.state().done);
      await a.features.mutate(() => { a.features.history().push(); p.objects = [...p.objects]; r.push(a.search.state().done); p.layers = [...p.layers]; r.push(a.search.state().done); });
      return r;
    });
    check(`${where}: settled before the edit, not in its own tick`, tick[0] === true && tick[1] === false && tick[2] === false, tick);
    await t.eval(() => window.__ls.commands.undo());
    await settled(t);
    const ACTS = {
      undo: [1, () => window.__ls.commands.undo()],
      redo: [2, () => window.__ls.commands.redo()],
      'move the first box': [2, async (ids) => { const a = window.__ls, p = a.doc.pages[0]; await a.features.mutate(() => { a.features.history().push(); p.objects = p.objects.map((o) => (o.id === ids[0] ? { ...o, ax: o.ax + 30, x: o.x + 30 } : o)); a.features.refresh?.(p); }); }],
      'delete the first box': [1, async (ids) => { const a = window.__ls, p = a.doc.pages[0]; await a.features.mutate(() => { a.features.history().push(); p.objects = p.objects.filter((o) => o.id !== ids[0]); a.features.refresh?.(p); }); }],
      'undo the delete': [2, () => window.__ls.commands.undo()],
    };
    for (const [name, [want, act]] of Object.entries(ACTS)) {
      await settled(t);
      t.logs.splice(0);
      await t.win.evaluate(`window.__act = ${act}; 0`);
      const r = await t.eval(async ([ids, ocr]) => {
        const a = window.__ls, H = window.__hold, now = () => performance.now(), t0 = now();
        const I = await import('./js/features/search-index.js');
        const idOf = () => { const c = a.search.state().cur, e = c && a.search.entry(c.page); return e ? I.glyphKey(e, c.s) : null; };
        const look = () => { const s = a.search.state(); return { done: s.done, total: s.total, list: a.search.list().length, drawn: a.search.quads(0).length, count: document.querySelector('#find-count').textContent, side: document.querySelector('.sr-head').textContent }; };
        const rows = [...document.querySelectorAll('.sr-row')], second = rows.at(-1), [lp, ls] = a.search.list().at(-1), rowId = I.glyphKey(a.search.entry(lp), ls), out = [], got = [];
        H.on = ocr; H.held = 0;
        await window.__act(ids);
        out.push({ at: Math.round(now() - t0), ...look() });
        // the window: whatever takes a hit, at once and while the re-read is held
        for (let k = 0; now() - t0 < 420; k++) {
          const before = look();
          out.push({ at: Math.round(now() - t0), ...before });
          if (k % 6 === 1) a.search.step(1);
          if (k % 6 === 2) a.search.step(-1);
          if (k % 6 === 3) (a.search.showList(), a.features.redrawOverlays?.(a.doc.pages[0]));
          if (k % 6 === 4 && second) { const was = idOf(); second.dispatchEvent(new MouseEvent('click', { bubbles: true })); if (!second.isConnected) document.querySelector('.sr-space')?.appendChild(second), second.dispatchEvent(new MouseEvent('click', { bubbles: true })); got.push([was, idOf()]); }
          if (k % 6 === 5) await a.search.geometry(0);
          await new Promise((r) => setTimeout(r, 7));
        }
        const held = H.held;
        H.on = false;
        H.open();
        return { out, got, held, rowId, rows: rows.length };
      }, [ids, ocr]);
      await settled(t);
      const end = await t.eval(() => { const s = window.__ls.search.state(); return { total: s.total, list: window.__ls.search.list().length, drawn: window.__ls.search.quads(0).length, count: document.querySelector('#find-count').textContent, side: document.querySelector('.sr-head').textContent }; });
      const what = `${where}, ${name}`;
      check(`${what}: settled on the page's hits`, end.total === want && end.list === want && end.drawn === want && end.count.endsWith(`of ${want}`) && end.side.startsWith(`${want} match`), end);
      const i0 = r.out.findIndex((x) => !x.done), w = r.out.slice(Math.max(0, i0));
      samples += w.length;
      check(`${what}: unsettled from the edit`, i0 === 0, r.out[0]);
      const lie = w.filter((x) => x.done && !(x.total === want && x.list === want && x.drawn === want && x.count.endsWith(`of ${want}`) && x.side.startsWith(`${want} match`)));
      check(`${what}: never settled on anything else`, !lie.length, lie.slice(0, 2));
      check(`${what}: count, list and highlights are one set of hits`, w.every((x) => x.total === x.list && x.total === x.drawn), w.find((x) => !(x.total === x.list && x.total === x.drawn)));
      if (ocr) check(`${what}: the old hits went and stayed gone while the re-read was held`, r.held >= 1 && w.slice(2).every((x) => x.total === 0 && !x.done), { held: r.held, seen: [...new Set(w.map((x) => x.total))] });
      else check(`${what}: the old hits, then the new, nothing between`, !w.some((x) => x.total !== want && x.total !== 2 && x.total !== 1), [...new Set(w.map((x) => x.total))]);
      check(`${what}: a row drawn before the edit took its own hit or left the selection`, r.got.length && r.got.every(([was, is]) => is === r.rowId || is === was), { row: r.rowId, got: r.got.slice(0, 4) });
      check(`${what}: nothing thrown`, !t.logs.some((l) => /pageerror|\[error\]/.test(l)), t.logs.filter((l) => /pageerror|\[error\]/.test(l)).slice(0, 2));
    }
    await t.close();
  }
  console.log(`${n} checks, ${samples} samples`);
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p365 ok');
};
