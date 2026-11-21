// Save probe for big documents (W1-B budgets).
//   env -u ELECTRON_RUN_AS_NODE node test/perf/save_big.mjs [file.pdf ...] [--repeat N]
// With no file arguments, uses PDFs from LP_CORPUS_DIR. For each file: open
// it, edit 3 pages (a text edit in the middle, a lasso move, new text), save
// to test/out/, and record wall time, the longest stretch the renderer's main
// thread was blocked, peak memory of every process, and output size versus
// input plus what the edits add. Exits 1 when a budget is missed:
//   wall: 455 pages < 10 s; 961 pages / 120 MB < 25 s (others: 25 s)
//   UI blocked: no stretch > 200 ms
//   peak tab memory while saving < 2 x file size + 600 MB (working set,
//   polled every 200 ms; the process's lifetime peak, which includes opening
//   and rendering, is reported too)
//   output <= 1.05 x input + added
// Nothing from the files is printed or copied: only numbers and page indexes.
import { readdirSync, statSync, existsSync } from 'node:fs';
import { launch, OUT } from '../driver.mjs';

const args = process.argv.slice(2);
const ri = args.indexOf('--repeat');
const repeat = ri >= 0 ? +args.splice(ri, 2)[1] : 1;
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
    // 3. new text on another page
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
    for (let rep = 0; rep < repeat; rep++) {
      await t.eval(() => {
        window.__blocked = 0;
        window.__obs?.disconnect();
        window.__obs = new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__blocked = Math.max(window.__blocked, e.duration); });
        window.__obs.observe({ entryTypes: ['longtask'] });
        // and a timer: a gap between ticks is time the thread couldn't run it
        let last = performance.now();
        window.__gap = 0;
        clearInterval(window.__gapTimer);
        window.__gapTimer = setInterval(() => { const now = performance.now(); window.__gap = Math.max(window.__gap, now - last - 10); last = now; }, 10);
      });
      const peak = new Map(); // pid -> working set during the save (KB)
      const life = new Map(); // pid -> the process's lifetime peak (KB)
      const metrics = () => t.app.evaluate(({ app }) => app.getAppMetrics().map((x) => [x.pid, x.type, x.memory.workingSetSize, x.memory.peakWorkingSetSize])).catch(() => []);
      const before = new Map((await metrics()).map(([pid, type, ws]) => [pid, ws]));
      let saving = true;
      const poll = (async () => {
        while (saving) {
          for (const [pid, type, ws, pk] of await metrics()) {
            peak.set(pid, { type, kb: Math.max(peak.get(pid)?.kb || 0, ws), before: before.get(pid) || 0 });
            life.set(pid, pk || 0);
          }
          await new Promise((r) => setTimeout(r, 200));
        }
      })();
      const out = `${OUT}save_big_${name}.pdf`;
      const t0 = Date.now();
      await t.save(out);
      const wall = (Date.now() - t0) / 1000;
      saving = false;
      await poll;
      const ui = await t.eval(async () => { await new Promise((r) => setTimeout(r, 300)); clearInterval(window.__gapTimer); return { longtask: Math.round(window.__blocked), gap: Math.round(window.__gap) }; });
      const outSize = statSync(out).size;
      if (rep === 0) {
      // what the edits add: the edited pages exported alone, with and without them
      added = await t.eval(async (idx) => {
        const { exportPdf } = await import('./js/exporter.js');
        const d = window.__ls.doc;
        const sub = (clean) => Object.assign(Object.create(Object.getPrototypeOf(d)), d, {
          pages: idx.map((i) => (clean ? Object.assign(Object.create(Object.getPrototypeOf(d.pages[i])), d.pages[i], { layers: [], objects: [] }) : d.pages[i])),
        });
        return (await exportPdf(sub(false))).length - (await exportPdf(sub(true))).length;
      }, pagesEdited);
      }
      const procs = [...peak.entries()].map(([pid, p]) => ({ type: p.type, mb: Math.round(p.kb / 1024), beforeMB: Math.round(p.before / 1024), lifetimeMB: Math.round((life.get(pid) || 0) / 1024) }));
      const tab = procs.find((p) => p.type === 'Tab') || { mb: 0, beforeMB: 0 };
      const tabMB = tab.mb, saveMB = tab.mb - tab.beforeMB;
      const wallBudget = n >= 400 && n < 600 && size < 60 * MB ? 10 : 25;
      const memBudget = Math.round((2 * size) / MB + 600);
      const sizeBudget = Math.round(1.05 * size + Math.max(0, added));
      const blocked = Math.max(ui.longtask, ui.gap);
      const miss = [
        wall > wallBudget && `wall ${wall}s > ${wallBudget}s`,
        blocked > 200 && `UI blocked ${blocked} ms > 200 ms`,
        tabMB > memBudget && `tab ${tabMB} MB > ${memBudget} MB (${tab.beforeMB} MB before saving, ${editMB} after the edits, ${openMB} MB right after opening)`,
        outSize > sizeBudget && `output ${outSize} > ${sizeBudget}`,
      ].filter(Boolean);
      if (miss.length) failed++;
      console.log(JSON.stringify({ file: name, pages: n, inMB: +(size / MB).toFixed(1), edits, line: line?.kind, wall, ui, tabMB, openMB, editMB, saveMB, memBudget, procs, outMB: +(outSize / MB).toFixed(1), addedKB: Math.round(added / 1024), outVsIn: +(outSize / size).toFixed(3), miss }));
    }
  } finally {
    await t.close();
  }
}
console.log(failed ? `${failed} budget miss(es)` : 'all budgets met');
process.exit(failed ? 1 : 0);
