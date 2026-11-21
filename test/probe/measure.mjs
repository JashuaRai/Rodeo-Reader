// probe: the numbers quoted in docs/MEASUREMENTS.md, for one document, hidden.
//   PACKAGED=1 env -u ELECTRON_RUN_AS_NODE node test/probe/measure.mjs <file.pdf>
// Prints one line of numbers (times, rates, memory), never document text.
import { launch, OUT } from '../driver.mjs';
import { basename } from 'node:path';

const file = process.argv[2];
const res = { file: basename(file, '.pdf') };
const t = await launch(undefined, { timeout: 120000 });
await t.win.waitForTimeout(1500);

// peak memory over the whole run: the page (Tab) process and every process of the app
let peakTab = 0, peakAll = 0, stop = false;
const sampler = (async () => {
  while (!stop) {
    try {
      const m = await t.app.evaluate(({ app }) => app.getAppMetrics().map((x) => [x.type, x.memory.workingSetSize]));
      peakAll = Math.max(peakAll, m.reduce((s, [, kb]) => s + kb, 0));
      peakTab = Math.max(peakTab, ...m.filter(([ty]) => ty === 'Tab').map(([, kb]) => kb));
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
})();
const secs = (ms) => +(ms / 1000).toFixed(2);

// open: the file read and its pages laid out; first page: painted
const o = await t.eval(async (f) => {
  const a = window.__ls, t0 = performance.now();
  a.openPath(f);
  while (!a.doc?.pages.length) await new Promise((r) => setTimeout(r, 5));
  const opened = performance.now() - t0;
  while (!a.views.get(a.current)?.paintedAt) await new Promise((r) => setTimeout(r, 5));
  return { opened, painted: performance.now() - t0, pages: a.doc.pages.length };
}, file);
res.pages = o.pages;
res.openS = secs(o.opened);
res.firstPageS = secs(o.painted);
await t.idle(1000);

// scroll top to bottom one screen at a time, every 16 ms: the longest main-thread
// stall (a 5 ms timer's worst lateness) and long tasks over 50 ms
res.scroll = await t.eval(async () => {
  const vp = document.getElementById('viewport');
  let long = 0, longest = 0;
  const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) (long++, (longest = Math.max(longest, e.duration))); });
  po.observe({ entryTypes: ['longtask'] });
  let last = performance.now(), stall = 0, on = true;
  const tick = () => { const n = performance.now(); stall = Math.max(stall, n - last - 5); last = n; if (on) setTimeout(tick, 5); };
  tick();
  const t0 = performance.now();
  vp.scrollTop = 0;
  while (vp.scrollTop + vp.clientHeight < vp.scrollHeight - 2) {
    vp.scrollBy(0, vp.clientHeight);
    await new Promise((r) => setTimeout(r, 16));
  }
  const s = (performance.now() - t0) / 1000;
  await new Promise((r) => setTimeout(r, 300));
  on = false;
  po.disconnect();
  return { s: +s.toFixed(1), longestStallMs: Math.round(stall), longTasks: long, longestTaskMs: Math.round(longest) };
});
await t.eval(() => window.__ls.goToPage(1));
await t.idle(500);

// Find a common word: first hit, all hits
res.find = await t.eval(async () => {
  const a = window.__ls;
  a.run('search.find');
  await new Promise((r) => setTimeout(r, 50));
  const input = document.getElementById('find-q');
  const t0 = performance.now();
  input.value = 'the';
  input.dispatchEvent(new Event('input'));
  let first = null;
  for (;;) {
    const s = a.search.state();
    if (first == null && s.total > 0) first = performance.now() - t0;
    if (s.done && s.query === 'the') break;
    await new Promise((r) => setTimeout(r, 10));
  }
  const s = a.search.state();
  return { firstHitS: +((first ?? 0) / 1000).toFixed(2), allHitsS: +((performance.now() - t0) / 1000).toFixed(2), hits: s.total };
});
await t.eval(() => window.__ls.run('search.close'));

// typing in a paragraph on a middle page (Text tool): a key's work in the page
// (edit, re-wrap, layout), and real keys wall clock to the next frame
const mid = Math.floor(o.pages / 2);
res.typing = null;
await t.tool('text');
for (let k = 0; k < 8 && !res.typing; k++) {
  const pi = Math.min(o.pages - 1, mid + k);
  const ln = await t.eval(async (pi) => {
    const { getTextModel } = await import('./js/textmodel.js');
    const a = window.__ls, p = a.doc.pages[pi];
    a.features.scrollToPage(p, false);
    const m = await getTextModel(a, p, { ocr: p.source.type !== 'pdf' || !(p.vectorText?.length) });
    const b = m.blocks.find((b) => b.lines.length >= 2 && b.lines[0].w > 80 && Math.abs(b.lines[0].angle || 0) < 0.02);
    return b && { x: b.lines[0].x + Math.min(20, b.lines[0].w / 3), y: (b.lines[0].top + b.lines[0].bottom) / 2 };
  }, pi);
  if (!ln) continue;
  await t.click(pi, ln.x, ln.y);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 60000 }).catch(() => {});
  if (!(await t.eval(() => window.__ls.editor.isOpen))) continue;
  const inPage = await t.eval(() => {
    const a = window.__ls.editor.active, times = [];
    for (let i = 0; i < 100; i++) {
      const t0 = performance.now();
      document.execCommand('insertText', false, 'abcdefghij '[i % 11]);
      a.el.getBoundingClientRect();
      times.push(performance.now() - t0);
    }
    times.sort((x, y) => x - y);
    return { mean: times.reduce((s, x) => s + x, 0) / times.length, p95: times[94] };
  });
  const t0 = Date.now();
  await t.win.keyboard.type('x'.repeat(100));
  await t.eval(() => new Promise((r) => requestAnimationFrame(() => r())));
  res.typing = { page: pi + 1, inPageMs: +inPage.mean.toFixed(2), inPageP95Ms: +inPage.p95.toFixed(2), wallMs: +((Date.now() - t0) / 100).toFixed(2) };
  await t.key('Escape');
  await t.idle();
}

// Save after one text edit
await t.tool('move');
const save = async (name) => {
  const t0 = Date.now();
  await t.save(OUT + `measure_${res.file}_${name}.pdf`);
  return secs(Date.now() - t0);
};
res.saveOneEditS = await save('edit');

// Recognize Text on 40 scanned pages (Redo on: pages with an old layer are read too)
res.ocr = await t.eval(async () => {
  const a = window.__ls, o = window.__lsOcr, pages = [];
  for (const p of a.doc.pages) {
    if (pages.length >= 40) break;
    if (!(await o.plan(p, true)).skip) pages.push(p);
  }
  if (!pages.length) return { pages: 0 };
  const t0 = performance.now();
  const j = o.start(pages, { redo: true });
  await j.promise;
  const s = (performance.now() - t0) / 1000;
  return { pages: pages.length, read: j.ocred, failed: j.failed.length, s: +s.toFixed(1), pagesPerS: +(j.ocred / s).toFixed(1) };
});

// Save after stamping every page
await t.eval(() => window.__ls.features.pagenumbers.applySet({ slots: { bc: 'Page {page} of {total}' } }));
await t.idle(500);
res.saveAllStampedS = await save('stamped');

stop = true;
await sampler;
res.peakTabMB = Math.round(peakTab / 1024);
res.peakAllMB = Math.round(peakAll / 1024);
const errs = t.errors().filter((e) => !/Warning: /.test(e));
if (errs.length) res.consoleErrors = errs.length;
console.log('MEASURE ' + JSON.stringify(res));
await t.close();
process.exit(0);
