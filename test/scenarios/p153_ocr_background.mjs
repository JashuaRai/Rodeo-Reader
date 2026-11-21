// Recognize Text runs in the background: the page keeps scrolling and editing,
// a helper that dies only fails its own pages, Stop ends it, and progress shows.
import { execFileSync } from 'node:child_process';
import { benchPdf } from '../ocrbench.mjs';

export default async ({ launch }) => {
  const t = await launch(benchPdf(40), { timeout: 60000 });
  // main-thread stalls while it runs: the longest gap between 16 ms ticks
  await t.eval(() => {
    window.__gap = 0;
    let last = performance.now();
    window.__tick = setInterval(() => {
      const now = performance.now();
      window.__gap = Math.max(window.__gap, now - last);
      last = now;
    }, 16);
  });
  await t.eval(() => { window.__lsOcr.start(window.__ls.doc.pages); });
  // scroll down a page at a time while it works
  for (let i = 0; i < 6; i++) {
    await t.eval(() => document.getElementById('viewport').scrollBy(0, 500));
    await t.win.waitForTimeout(150);
  }
  const mid = await t.eval(() => ({ done: window.__lsOcr.job?.done, status: document.getElementById('ocr-status').textContent }));
  console.log('while running:', JSON.stringify(mid));
  if (!/^OCR \d+ \/ 40/.test(mid.status)) throw new Error('no progress text');
  // an edit while it runs: erase a block on page 1 (lasso + Delete), then undo
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[0], false));
  await t.idle(100);
  await t.tool('lasso');
  await t.lassoRect(0, 70, 300, 300, 40);
  await t.key('Backspace');
  const layers = await t.eval(() => window.__ls.doc.pages[0].layers.length);
  if (layers !== 1) throw new Error('edit during OCR did not apply');
  // one of this app's helpers dies mid-run (a PID it reports, whose parent is this
  // app: never a command pattern): only the page it had fails
  const busy = await t.eval(async () => {
    for (let k = 0; k < 100; k++) {
      const b = (await window.__ls.features.host.feat('ocr-info', { session: window.__lsOcr.session })).busy.filter((x) => x.mine);
      if (b.length) return b.map((x) => x.pid);
      await new Promise((r) => setTimeout(r, 50));
    }
    return [];
  });
  const appPid = t.app.process().pid;
  const victim = busy.find((pid) => +execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)]).toString().trim() === appPid);
  if (!victim) throw new Error(`no busy helper of this app (pid ${appPid}) to kill: ${busy}`);
  process.kill(victim, 'SIGKILL');
  const res = await t.eval(async () => {
    const j = window.__lsOcr.job;
    await j.promise;
    return { done: j.done, ocred: j.ocred, failed: j.failed, ms: j.ms, gap: window.__gap };
  });
  console.log(`40 pages: ${res.ocred} read, ${res.failed.length} failed (${res.failed.map((f) => f.page + ': ' + f.error).join('; ')}), ${res.ms} ms, ${(res.ocred / (res.ms / 1000)).toFixed(1)} pages/s, longest main-thread gap ${res.gap.toFixed(0)} ms`);
  if (res.done !== 40) throw new Error('not every page was handled');
  if (res.ocred < 30) throw new Error('a dead helper stopped the rest');
  if (!res.failed.some((f) => /helper stopped/.test(f.error))) throw new Error('the killed helper failed no page');
  // the page erased mid-run: its result (read before or after the erase) has no words in the erased block
  const inBlock = await t.eval(() => window.__ls.doc.pages[0].ocr?.lines.filter((l) => l.y + l.h / 2 > 300 && l.y + l.h / 2 < 340).length);
  if (inBlock) throw new Error('OCR words left under the erased block');
  // failed pages are read again (the rest are skipped as done)
  const again = await t.eval(async () => { const j = window.__lsOcr.start(window.__ls.doc.pages); await j.promise; return { ocred: j.ocred, skipped: j.skipped, failed: j.failed.length }; });
  console.log('second run:', JSON.stringify(again));
  // (plus page 1 when it was read before the erase: pixels changed since, so it's read again)
  if (again.ocred < res.failed.length || again.ocred > res.failed.length + 1 || again.failed) throw new Error('retry of failed pages');
  // the longest main-thread gap, as the median of three runs: the one above and two
  // redo runs of every page that do the same (scroll while it works, then erase a
  // block on page 1 during recognition; only the first kills a helper)
  const gaps = [res.gap];
  for (let k = 0; k < 2; k++) {
    await t.eval(() => { window.__gap = 0; window.__job = window.__lsOcr.start(window.__ls.doc.pages, { redo: true }); });
    await t.eval(() => document.getElementById('viewport').scrollTo(0, 0));
    for (let i = 0; i < 6; i++) {
      await t.eval(() => document.getElementById('viewport').scrollBy(0, 500));
      await t.win.waitForTimeout(150);
    }
    await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[0], false));
    await t.idle(100);
    await t.tool('lasso');
    await t.lassoRect(0, 70, 380 + 60 * k, 300, 40);
    await t.key('Backspace');
    const r = await t.eval(async () => { const j = window.__job; const during = j.done < 40; await j.promise; return { gap: window.__gap, during, layers: window.__ls.doc.pages[0].layers.length }; });
    if (!r.during || r.layers !== 2 + k) throw new Error(`redo run ${k + 1}: the erase did not land during recognition ${JSON.stringify(r)}`);
    gaps.push(r.gap);
  }
  const gap = [...gaps].sort((a, b) => a - b)[1];
  console.log(`longest main-thread gap per run: ${gaps.map((g) => g.toFixed(0)).join(', ')} ms, median ${gap.toFixed(0)} ms`);
  if (gap > 400) throw new Error(`the UI stalled ${gap.toFixed(0)} ms (median of three runs)`);
  // Stop: a fresh run with redo stops promptly and leaves the status bar
  const stop = await t.eval(async () => {
    const j = window.__lsOcr.start(window.__ls.doc.pages, { redo: true });
    await new Promise((r) => setTimeout(r, 1200));
    const t0 = performance.now();
    window.__ls.commands['ocr.stop']();
    await j.promise;
    return { done: j.done, cancelled: j.cancelled, after: performance.now() - t0, hidden: document.getElementById('ocr-status').hidden };
  });
  console.log('stop:', JSON.stringify(stop));
  if (!stop.cancelled || stop.done >= 40 || stop.after > 3000 || !stop.hidden) throw new Error('Stop did not stop');
  await t.eval(() => clearInterval(window.__tick));
  const errs = t.errors().filter((e) => !/OCR helper stopped/.test(e));
  if (errs.length) throw new Error(errs.join('\n'));
};
