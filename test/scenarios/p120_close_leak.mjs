// Closing a document frees it: after a 600-page file is opened, scrolled,
// edited (an object, a text edit, which starts the text-edit reader) and its tab
// closed, a forced GC leaves no pdf.js worker of it, none of its page objects
// or source bytes (WeakRefs), and the tab process within 100 MB of where it was
// before the file was opened: its phys_footprint (macOS's own accounting, what
// Activity Monitor shows). The working set is printed too; it also counts
// pages the allocator freed that macOS hasn't taken back yet. Before that, three
// Insert Pages from File attempts with a PDF that fails to parse leave no worker.
import { writeFileSync } from 'node:fs';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
import { gcMemory } from '../perf/bigdoc.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const file = await makeBig(TMP + 'big600.pdf', 600);
  const t = await launch(undefined, { dpr: 2 });
  await t.win.waitForTimeout(1500);
  const pdfWorkers = () => t.win.workers().filter((w) => /pdf\.worker/.test(w.url())).length; // (not the app's one upload worker)
  // (the app's one upload worker, started by the first picture of any document: its buffers are the app's)
  await t.eval(async () => { const c = new OffscreenCanvas(1700, 2200); c.getContext('2d').fillRect(0, 0, 9, 9); (await window.lsToGpu(c.transferToImageBitmap())).close(); });
  const m0 = await gcMemory(t);
  const workers0 = pdfWorkers();
  await t.eval((p) => window.__ls.openPath(p), file);
  await t.win.waitForFunction(() => window.__ls.doc?.pages.length === 600 && window.__ls.views.get(window.__ls.current)?.paintedAt, null, { timeout: 60000 });
  await t.idle(500);
  for (const n of [100, 300, 500, 2]) {
    await t.eval((n) => window.__ls.goToPage(n), n);
    await t.idle(400);
  }
  // a PDF that fails to parse, inserted three times: its loading task (worker) is destroyed each time
  const broken = TMP + 'broken.pdf';
  writeFileSync(broken, '%PDF-1.7\nthis is not a PDF body\n');
  await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), broken);
  const wb0 = pdfWorkers();
  for (let k = 0; k < 3; k++) {
    await t.eval(() => window.__ls.run('addPages'));
    await t.win.waitForFunction(() => /went wrong/.test(document.getElementById('toast').textContent), null, { timeout: 10000 });
    await t.eval(() => { document.getElementById('toast').textContent = ''; return window.__ls.mutate(() => {}); });
  }
  await t.win.waitForTimeout(800);
  const wb1 = pdfWorkers();
  assert(wb1 <= wb0 && (await t.eval(() => window.__ls.doc.pages.length)) === 600, `workers after three failed inserts: ${wb0} -> ${wb1}`);
  // an object and a text edit on page 2
  await t.eval(async () => {
    const a = window.__ls, c = document.createElement('canvas');
    c.width = c.height = 100;
    c.getContext('2d').fillRect(0, 0, 100, 100);
    a.features.addImageObject(c, 60, 60, { page: a.doc.pages[1], x: 200, y: 200 });
    await a.mutate(() => {});
  });
  await t.tool('text');
  const p = await t.pt(1, 120, 704 - 3 * 14.5 + 3);
  await t.win.mouse.click(p.x, p.y);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 20000 });
  await t.win.keyboard.type('LEAK', { delay: 15 });
  await t.eval(() => window.__ls.commitText());
  await t.idle(500);
  const during = { workers: pdfWorkers(), mem: await gcMemory(t) };
  await t.eval(async () => {
    const a = window.__ls, { sourceBytes } = await import('./js/pdfengine.js');
    window.__refs = { doc: new WeakRef(a.doc), page: new WeakRef(a.doc.pages[1]), last: new WeakRef(a.doc.pages[599]), bytes: new WeakRef(await sourceBytes(a.doc.sources[0])), pdfPage: new WeakRef(a.doc.pages[1].pdfPage) };
    a.savedTop = a.history.stateId;
    a.savedSnap = null;
    return a.features.runCommand('closeTab');
  });
  await t.idle(1000);
  let left = null;
  for (let i = 0; i < 6; i++) {
    await gcMemory(t);
    left = await t.eval(() => Object.fromEntries(Object.entries(window.__refs).map(([k, w]) => [k, !!w.deref()])));
    if (!Object.values(left).some(Boolean)) break;
    await t.win.waitForTimeout(500);
  }
  await t.win.waitForTimeout(1500);
  const m1 = await gcMemory(t);
  const res = { workers0, workersDuring: during.workers, workersAfter: pdfWorkers(), left, tab0: m0.tab, tabDuring: during.mem.tab, tab1: m1.tab, fp0: m0.tabFootprint, fp1: m1.tabFootprint };
  console.log(JSON.stringify(res));
  assert(res.workersAfter <= workers0, 'pdf.js workers left after closing: ' + JSON.stringify(res));
  assert(!Object.values(left).some(Boolean), 'still reachable after closing: ' + JSON.stringify(left));
  assert(m1.tabFootprint != null && m1.tabFootprint - m0.tabFootprint <= 100, `tab footprint after closing ${m1.tabFootprint} MB, before opening ${m0.tabFootprint} MB`);
};
