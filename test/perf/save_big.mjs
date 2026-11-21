// Save probe for big documents (W1-B budgets).
//   env -u ELECTRON_RUN_AS_NODE node test/perf/save_big.mjs [file.pdf ...] [--repeat N]
// With no file arguments, uses PDFs from LP_CORPUS_DIR. For each file: open
// it, edit 3 pages (a text edit in the middle, a lasso move, new text), save
// to test/out/, and record wall time, the longest stretch the renderer's main
// thread was blocked, peak memory of every process, and output size versus
// input plus what the edits add. Exits 1 when a budget is missed:
//   wall: 455 pages < 10 s; 961 pages / 120 MB < 25 s (others: 25 s)
//   UI blocked: no stretch > 200 ms
//   renderer memory (the tab's working set): the peak a save adds over the
//   level just before it <= file size + 300 MB; after the save settles (GC
//   forced) <= 50 MB over that level; no growth over the saves (5 by default)
//   output <= 1.05 x input + added
// Nothing from the files is printed or copied: only numbers and page indexes.
import { readdirSync, statSync, existsSync } from 'node:fs';
import { launch, OUT } from '../driver.mjs';

const args = process.argv.slice(2);
const ri = args.indexOf('--repeat');
const repeat = ri >= 0 ? +args.splice(ri, 2)[1] : 5;
const corpus = (process.env.LP_CORPUS_DIR || '') ? process.env.LP_CORPUS_DIR.replace(/\/+$/, '') + '/' : '';
const files = args.length ? args : existsSync(corpus) ? readdirSync(corpus).filter((f) => f.endsWith('.pdf')).sort().map((f) => corpus + f) : [];
if (!files.length) { console.log('no files (corpus missing)'); process.exit(0); }
const MB = 1024 * 1024;
let failed = 0;

for (const file of files) {
  const size = statSync(file).size;
  const name = file.split('/').pop().replace(/\.pdf$/, '');
  const t = await launch(file, { timeout: 300000 });
  try {
    await t.idle(1000);
    const tabNow = async () => Math.round(Math.max(0, ...(await t.app.evaluate(({ app }) => app.getAppMetrics().filter((x) => x.type === 'Tab').map((x) => x.memory.workingSetSize)))) / 1024);
    const openMB = await tabNow();
    const n = await t.eval(() => window.__ls.doc.pages.length);
    const mid = Math.floor(n / 2);
    const pagesEdited = [mid, Math.min(n - 1, mid + 7), Math.max(0, mid - 7)];
    // 1. text edit on the middle page: the first text line the app finds there
    await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), mid);
    await t.idle(800);
    const line = await t.eval(async (i) => {
      const { getTextModel } = await import('./js/textmodel.js');
      const p = window.__ls.doc.pages[i];
      const m = await getTextModel(window.__ls, p, { ocr: p.source.type !== 'pdf' });
      const ln = m.lines.find((l) => l.text.trim().length > 3 && !l.angle);
      return ln ? { x: ln.x + 2, y: (ln.top + ln.bottom) / 2, kind: ln.source } : null;
    }, mid);
    if (line) {
      await t.tool('text');
      await t.click(mid, line.x, line.y);
      await t.type('X');
      await t.key('Escape');
    }
    // 2. lasso move
    await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), pagesEdited[1]);
    await t.idle(800);
    await t.tool('lasso');
    await t.lassoRect(pagesEdited[1], 100, 150, 120, 60);
    await t.dragTo(pagesEdited[1], [160, 180], pagesEdited[1], [200, 260]);
    // 3. new text on another page (looked at first, as when the user types there)
    await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), pagesEdited[2]);
    await t.idle(800);
    await t.eval(async (i) => {
      const { familyStyle } = await import('./js/fonts.js');
      const { newTextObject } = await import('./js/textmodel.js');
      const { withBox } = await import('./js/render.js');
      const p = window.__ls.doc.pages[i];
      const style = { ...familyStyle('Helvetica'), size: 12, color: '#000000' };
      const o = newTextObject(60, 40, style);
      p.objects = [...p.objects, withBox({ ...o, lines: [{ dx: 0, runs: [{ text: 'Reviewed 11/20', style }] }] })];
    }, pagesEdited[2]);
    await t.idle(500);
    const edits = await t.eval((idx) => idx.map((i) => { const p = window.__ls.doc.pages[i]; return p.layers.length + p.objects.length; }), pagesEdited);

    const editMB = await tabNow();
    let added = 0;
    const cdp = await t.win.context().newCDPSession(t.win);
    const tab = () => t.app.evaluate(({ app }) => app.getAppMetrics().filter((m) => m.type === 'Tab').map((m) => [m.memory.workingSetSize, m.memory.peakWorkingSetSize]).sort((x, y) => y[0] - x[0])[0]);
    const tabMB = async () => Math.round((await tab())[0] / 1024);
    // JS heap plus ArrayBuffer storage of the page (what the save itself
    // allocates), apart from the working set, which pdf.js workers, decoded
    // images and background rendering also move
    let heapMB = 0;
    const settle = async () => {
      for (let k = 0; k < 3; k++) { await cdp.send('HeapProfiler.collectGarbage'); await new Promise((r) => setTimeout(r, 400)); }
      const h = await cdp.send('Runtime.getHeapUsage');
      heapMB = Math.round((h.usedSize + (h.backingStorageSize || 0)) / MB);
      return tabMB();
    };
    const runs = [];
    for (let rep = 0; rep < repeat; rep++) {
      const before = await settle();
      const heap0 = heapMB;
      // (watchers start after the forced GC, which is itself a long pause)
      await new Promise((r) => setTimeout(r, 300));
      await t.eval(() => {
        window.__blocked = 0;
        window.__obs?.disconnect();
        window.__obs = new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__blocked = Math.max(window.__blocked, e.duration); });
        window.__obs.observe({ entryTypes: ['longtask'] });
        let last = performance.now();
        window.__gap = 0;
        clearInterval(window.__gapTimer);
        window.__gapTimer = setInterval(() => { const now = performance.now(); window.__gap = Math.max(window.__gap, now - last - 10); last = now; }, 10);
      });

      const life0 = Math.round((await tab())[1] / 1024);
      let peak = before, saving = true;
      const poll = (async () => { while (saving) { peak = Math.max(peak, await tabMB().catch(() => 0)); await new Promise((r) => setTimeout(r, 50)); } })();
      const out = `${OUT}save_big_${name}.pdf`;
      const t0 = Date.now();
      await t.save(out);
      const wall = (Date.now() - t0) / 1000;
      saving = false;
      await poll;
      const life1 = Math.round((await tab())[1] / 1024);
      if (life1 > life0) peak = Math.max(peak, life1);
      const ui = await t.eval(async () => { await new Promise((r) => setTimeout(r, 300)); clearInterval(window.__gapTimer); return { longtask: Math.round(window.__blocked), gap: Math.round(window.__gap) }; });
      const after = await settle();
      const heapRetained = heapMB - heap0;
      const outSize = statSync(out).size;
      if (rep === 0) {
        added = await t.eval(async (idx) => {
          const { exportPdf } = await import('./js/exporter.js');
          const d = window.__ls.doc;
          const sub = (clean) => Object.assign(Object.create(Object.getPrototypeOf(d)), d, {
            pages: idx.map((i) => (clean ? Object.assign(Object.create(Object.getPrototypeOf(d.pages[i])), d.pages[i], { layers: [], objects: [] }) : d.pages[i])),
          });
          return (await exportPdf(sub(false))).length - (await exportPdf(sub(true))).length;
        }, pagesEdited);
        await settle();
      }
      const wallBudget = n >= 400 && n < 600 && size < 60 * MB ? 10 : 25;
      const blocked = Math.max(ui.longtask, ui.gap);
      const r = { wall, blocked, before, peakAdded: peak - before, retained: after - before, after, heapRetained, heap: heapMB, outMB: +(outSize / MB).toFixed(1), outVsIn: +(outSize / size).toFixed(3) };
      runs.push(r);
      const miss = [
        wall > wallBudget && `wall ${wall}s > ${wallBudget}s`,
        blocked > 200 && `UI blocked ${blocked} ms > 200 ms`,
        r.peakAdded > size / MB + 300 && `save added ${r.peakAdded} MB at its peak > ${Math.round(size / MB + 300)} MB`,
        r.retained > 50 && `save kept ${r.retained} MB`,
        outSize > 1.05 * size + Math.max(0, added) && `output ${outSize} > ${Math.round(1.05 * size + Math.max(0, added))}`,
      ].filter(Boolean);
      if (miss.length) failed++;
      console.log(JSON.stringify({ file: name, pages: n, inMB: +(size / MB).toFixed(1), save: rep + 1, openMB, editMB, ...r, addedKB: Math.round(added / 1024), miss }));
    }
    const growth = runs[runs.length - 1].after - runs[0].after;
    if (runs.length > 1 && growth > 50) (failed++, console.log(`${name}: memory grew ${growth} MB over ${runs.length} saves`));
    else console.log(`${name}: growth over ${runs.length} saves ${growth} MB`);
  } finally {
    await t.close();
  }
}
console.log(failed ? `${failed} budget miss(es)` : 'all budgets met');
process.exit(failed ? 1 : 0);
