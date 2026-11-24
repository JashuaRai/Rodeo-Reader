// The user's crash: 23 minutes with the Text tool on a 1241-page packet, then 100 pages deleted: the
// page's JavaScript heap was full (V8, 4 GB). Every page the Text tool rested on kept a parse of the
// whole file. A made-up packet of that size: pages rested on and edited keep nothing the size of the
// file; deleting 100 and 300 pages costs next to nothing, ten times over; Undo brings them back with
// their edits, Redo takes them; Save writes the right pages.
import { execFileSync } from 'node:child_process';
import { makePacket } from '../gen/make_packet.mjs';
import { TMP } from '../tmp.mjs';
import { install } from './lib_organize.mjs';
const bad = [];
const check = (c, m) => { if (c) return; if (process.env.P338_SOFT) (bad.push(m), console.log('CHECK FAILED: ' + m.slice(0, 300))); else throw new Error(m); };

export default async ({ launch }) => {
  const file = await makePacket(TMP + 'p338-1241.pdf', 1241, { objects: 24 });
  const t = await launch(file);
  await t.idle(1000);
  await install(t);
  const w = t.win, cdp = await w.context().newCDPSession(w);
  // MB of live JavaScript heap, after a forced collection
  const heap = async () => { for (let q = 0; q < 2; q++) await cdp.send('HeapProfiler.collectGarbage'); return Math.round((await cdp.send('Runtime.getHeapUsage')).usedSize / 1e6); };
  const foot = () => t.app.evaluate(({ app }) => app.getAppMetrics().filter((m) => m.type === 'Tab').reduce((s, m) => s + m.memory.workingSetSize, 0) / 1024 | 0);
  const numbers = {};
  await t.eval(() => { window.__long = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push(Math.round(e.duration)); }).observe({ type: 'longtask' }); });

  // ---------- the Text tool resting on page after page ----------
  await t.eval(() => window.__ls.setTool('text'));
  const vp = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 200 }; });
  const rest = async (n) => {
    await t.eval((n) => window.__ls.goToPage(n), n);
    await w.mouse.move(vp.x + (n % 5) * 9, vp.y + (n % 7) * 8, { steps: 2 });
    return w.waitForFunction((n) => { const p = window.__ls.doc.pages[n - 1]; return p._textWarmed && p._fontResources; }, n, { timeout: 30000, polling: 100 }).then(() => true, () => false);
  };
  for (let n = 1; n <= 8; n++) await rest(n); // (the last six keep their text model)
  await t.idle(5000);
  const h1 = await heap();
  let warmed = 0;
  for (let n = 9; n <= 24; n++) warmed += await rest(n);
  await t.idle(5000); // (the shared parse is let go when nobody reads it)
  const h2 = await heap();
  numbers.rested = [h1, h2];
  check(warmed >= 13, 'the Text tool read the pages it rested on: ' + warmed);
  check(h2 - h1 <= 30, `16 more pages rested on with the Text tool keep nothing the size of the file: ${h1} to ${h2} MB`);

  // ---------- twenty edits ----------
  await t.eval(async () => {
    const a = window.__ls, { maskFromRect } = await import('./js/raster.js'), { newTextObject } = await import('./js/textmodel.js'), { withBox } = await import('./js/render.js');
    a.setTool('move');
    for (let i = 0; i < 18; i++) {
      const n = 2 + i * 13;
      a.goToPage(n);
      await new Promise((r) => setTimeout(r, 200));
      const p = a.doc.pages[n - 1], ws = p.workScale;
      if (i % 3 === 0) { a.history.push(); const o = newTextObject(100, 300, { family: 'Helvetica, sans-serif', size: 11, color: '#000000' }); o.lines[0].runs[0].text = 'Typed ' + i; p.objects = [...p.objects, withBox(o)]; }
      else if (i % 3 === 1) { a.setSelection(p, maskFromRect(100 * ws, 200 * ws, 200 * ws, 40 * ws)); await a.commands.delete(); }
      else { a.setSelection(p, maskFromRect(100 * ws, 200 * ws, 200 * ws, 40 * ws)); await a.liftSelection(false); }
    }
    a.selectObject(null);
  });
  // two of the file's own text, as typed into it
  for (const n of [40, 60]) {
    await t.eval((n) => { window.__ls.setTool('text'); window.__ls.goToPage(n); }, n);
    await t.idle(900);
    const p = await t.pt(n - 1, 100, 72);
    await w.mouse.click(p.x, p.y);
    if (!(await w.waitForFunction(() => document.activeElement?.closest('.text-editor'), null, { timeout: 15000 }).then(() => 1, () => 0))) continue;
    await w.keyboard.type('x');
    await w.keyboard.press('Escape');
    await t.idle(900);
  }
  await t.eval(() => window.__ls.setTool('move'));
  await t.idle(5000);
  const edited = await t.eval(() => window.__ls.history.undoStack.length);
  check(edited >= 19, 'the session has its edits: ' + edited);

  // ---------- deletes ----------
  const state = () => t.eval(() => window.__ls.doc.pages.map((p) => p.id + ':' + p.objects.length + ':' + p.layers.length).join());
  const s0 = await state(), n0 = 1241;
  const h0 = await heap(), f0 = await foot();
  const count = () => t.eval(() => window.__ls.doc.pages.length);
  for (const N of [100, 300]) {
    await t.eval(() => { window.__long = []; });
    await t.eval((N) => { const a = window.__ls; a.setPageSelection(a.doc.pages.slice(30, 30 + N)); a.run('deletePage'); }, N);
    await w.waitForFunction((n) => window.__ls.doc.pages.length === n, n0 - N, { timeout: 10000 });
    await t.idle(2000);
    const h = await heap(), long = await t.eval(() => Math.max(0, ...window.__long));
    numbers['delete ' + N] = [h0, h, 'longest task ' + long];
    check(h - h0 <= 25, `${N} pages deleted: the heap ${h0} to ${h} MB`);
    check(long <= 400, `${N} pages deleted: the longest task ${long} ms`);
    const s1 = await state();
    await t.eval(() => window.__ls.commands.undo());
    await t.idle(600);
    check((await state()) === s0, `Undo brings all ${N} back, in place, with their edits`);
    await t.eval(() => window.__ls.commands.redo());
    await t.idle(600);
    check((await state()) === s1 && (await count()) === n0 - N, `Redo takes the ${N} again`);
    await t.eval(() => window.__ls.commands.undo());
    await t.idle(600);
  }
  // ten in a row, undone, from the grid with its key
  for (let q = 0; q < 10; q++) {
    await t.eval(() => window.__ls.run('organize.toggle'));
    await w.waitForFunction(() => window.__lsOrganize.isOpen(), null, { timeout: 10000 });
    await t.eval(() => window.__o.setSel(Array.from({ length: 100 }, (_, i) => 30 + i)));
    await w.keyboard.press('Delete');
    await w.waitForFunction((n) => window.__ls.doc.pages.length === n, n0 - 100, { timeout: 10000 });
    await t.eval(() => window.__o.close());
    await t.eval(() => window.__ls.commands.undo());
    await t.idle(300);
  }
  await t.idle(2000);
  const h9 = await heap(), f9 = await foot();
  numbers['ten deletes undone'] = [h0, h9, 'footprint ' + f0 + ' to ' + f9];
  check((await state()) === s0, 'ten deletes undone: as before');
  check(h9 - h0 <= 25 && f9 - f0 <= 250, `ten deletes do not add up: heap ${h0} to ${h9} MB, footprint ${f0} to ${f9} MB`);

  // ---------- Save ----------
  await t.eval(() => { const a = window.__ls; a.setPageSelection(a.doc.pages.slice(30, 130)); a.run('deletePage'); });
  await w.waitForFunction((n) => window.__ls.doc.pages.length === n, n0 - 100, { timeout: 10000 });
  const out = TMP + 'p338-out.pdf';
  await t.eval((o) => window.__ls.writeDoc(o, {}), out);
  const text = (n) => execFileSync('pdftotext', ['-f', String(n), '-l', String(n), out, '-']).toString();
  const pages = +/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [out]).toString())[1];
  check(pages === 1141 && /Synthetic page 30\b/.test(text(30)) && /Synthetic page 131\b/.test(text(31)) && /Synthetic page 1240\b|^\s*$/.test(text(1140)), 'Save writes the right pages: ' + pages);
  await t.idle(5000);
  const hs = await heap();
  numbers.saved = hs;
  check(hs - h0 <= 60, `after Save the heap ${h0} to ${hs} MB`);
  console.log('p338', JSON.stringify(numbers));
  const errs = t.errors();
  await t.close();
  check(!errs.length, 'console errors: ' + errs.join('\n'));
  if (bad.length) throw new Error(bad.length + ' checks failed:\n' + bad.join('\n'));
};
