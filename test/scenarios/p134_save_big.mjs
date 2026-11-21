// Saving a big document: 481 pages, ~120 MB of incompressible image streams
// (generated here, under the test TMP), with text added on 3 pages and a
// page hook registered (there always is one in the app).
// Budgets: one save that is both under 25 s and never blocks the UI thread
// for more than 200 ms; output within 5% of the input plus what was added;
// untouched pages carried over byte for byte; renderer memory: the tab's peak
// during every save under 2 x the file size + 600 MB, the peak a save adds
// over the tab's memory just before it at most the file size + 300 MB, and
// after the save settles (with a GC) at most 50 MB over the level before it,
// without growing over five saves in a row.
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { writeFileSync, statSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, py } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const PAGES = 481, MB = 1024 * 1024;

async function build(path) {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < PAGES; i++) {
    const p = d.addPage([612, 792]);
    // 500 x 500 gray noise: ~250 KB that no compression shrinks
    const img = d.context.register(d.context.stream(deflateSync(randomBytes(500 * 500), { level: 1 }), { Type: 'XObject', Subtype: 'Image', Width: 500, Height: 500, ColorSpace: 'DeviceGray', BitsPerComponent: 8, Filter: 'FlateDecode' }));
    p.node.setXObject(PDFName.of('Im'), img);
    p.node.addContentStream(d.context.register(d.context.flateStream('q 300 0 0 300 280 20 cm /Im Do Q')));
    p.drawText(`Page ${i + 1} of the synthetic packet`, { x: 72, y: 720, size: 14, font });
    for (let l = 0; l < 20; l++) p.drawText(`Line ${l + 1}: progress note text for testing saves, entry ${i * 20 + l}.`, { x: 72, y: 690 - l * 16, size: 10, font });
  }
  writeFileSync(path, await d.save());
}

export default async ({ launch, OUT }) => {
  const src = TMP + 'p134_big120.pdf';
  if (!existsSync(src)) await build(src);
  const size = statSync(src).size;
  const t = await launch(src, { timeout: 180000 });
  const cdp = await t.win.context().newCDPSession(t.win);
  const tab = () => t.app.evaluate(({ app }) => app.getAppMetrics().filter((m) => m.type === 'Tab').map((m) => [m.memory.workingSetSize, m.memory.peakWorkingSetSize]).sort((a, b) => b[0] - a[0])[0]);
  const tabMB = async () => Math.round((await tab())[0] / 1024);
  const lifePeakMB = async () => Math.round((await tab())[1] / 1024);
  const settle = async () => {
    for (let k = 0; k < 3; k++) { await cdp.send('HeapProfiler.collectGarbage'); await new Promise((r) => setTimeout(r, 400)); }
    return tabMB();
  };
  const n = await t.eval(() => window.__ls.doc.pages.length);
  assert(n === PAGES, 'pages ' + n);
  const edited = [240, 247, 233];
  // (each page is looked at first, as when the user types on it)
  for (const i of edited) {
    await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), i);
    await t.idle(400);
  }
  await t.eval(async (idx) => {
    const { familyStyle } = await import('./js/fonts.js');
    const { newTextObject } = await import('./js/textmodel.js');
    const { withBox } = await import('./js/render.js');
    const style = { ...familyStyle('Helvetica'), size: 12, color: '#000000' };
    for (const [k, i] of idx.entries()) {
      const p = window.__ls.doc.pages[i];
      p.objects = [...p.objects, withBox({ ...newTextObject(60, 40, style), lines: [{ dx: 0, runs: [{ text: 'Reviewed ' + k, style }] }] })];
    }
  }, edited);
  await t.idle();
  // (the shipped app always has a page hook registered: measured with one)
  await t.eval(async () => {
    const { registerPageExportHook } = await import('./js/exporter.js');
    window.__unhook = registerPageExportHook(() => {});
  });
  await t.eval(() => {
    window.__blocked = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__blocked = Math.max(window.__blocked, e.duration); }).observe({ entryTypes: ['longtask'] });
  });
  const out = OUT + 'p134_big.pdf';
  const runs = [];
  for (let k = 0; k < 5; k++) {
    const before = await settle();
    // (after the forced GC, itself a long pause, has been reported)
    await new Promise((r) => setTimeout(r, 300));
    await t.eval(() => (window.__blocked = 0));
    let peak = before, saving = true;
    const life0 = await lifePeakMB();
    const poll = (async () => { while (saving) { peak = Math.max(peak, await tabMB()); await new Promise((r) => setTimeout(r, 50)); } })();
    const t0 = Date.now();
    await t.save(out);
    const wall = (Date.now() - t0) / 1000;
    saving = false;
    await poll;
    // (a peak between two polls: the process's lifetime peak, when it rose)
    const life1 = await lifePeakMB();
    if (life1 > life0) peak = Math.max(peak, life1);
    const blocked = Math.round(await t.eval(async () => (await new Promise((r) => setTimeout(r, 200)), window.__blocked)));
    const after = await settle();
    runs.push({ wall, blocked, before, peak, peakAdded: peak - before, retained: after - before, after });
  }
  console.log(JSON.stringify({ inMB: +(size / MB).toFixed(1), runs }));
  const added = await t.eval(async (idx) => {
    const { exportPdf } = await import('./js/exporter.js');
    const d = window.__ls.doc;
    const sub = (clean) => Object.assign(Object.create(Object.getPrototypeOf(d)), d, { pages: idx.map((i) => (clean ? Object.assign(Object.create(Object.getPrototypeOf(d.pages[i])), d.pages[i], { layers: [], objects: [] }) : d.pages[i])) });
    return (await exportPdf(sub(false))).length - (await exportPdf(sub(true))).length;
  }, edited);
  const outSize = statSync(out).size;
  console.log(JSON.stringify({ outMB: +(outSize / MB).toFixed(1), addedKB: Math.round(added / 1024) }));
  qpdfCheck(out);
  assert(outSize <= 1.05 * size + added, `output ${outSize} > 1.05 x ${size} + ${added}`);
  // (a noisy machine: one of the runs meets the time and blocking budgets together)
  assert(runs.some((r) => r.wall < 25 && r.blocked <= 200), 'no save was both under 25 s and blocked the UI 200 ms or less: ' + JSON.stringify(runs.map((r) => [r.wall, r.blocked])));
  const fileMB = size / MB;
  for (const [k, r] of runs.entries()) {
    assert(r.peak < 2 * fileMB + 600, `save ${k + 1}: the tab reached ${r.peak} MB (ceiling ${Math.round(2 * fileMB + 600)})`);
    assert(r.peakAdded <= fileMB + 300, `save ${k + 1} added ${r.peakAdded} MB at its peak (budget ${Math.round(fileMB + 300)})`);
    assert(r.retained <= 50, `save ${k + 1} kept ${r.retained} MB after it settled`);
  }
  assert(runs[4].after - runs[0].after <= 50, `memory grew ${runs[4].after - runs[0].after} MB over five saves`);
  // untouched pages: every stream byte for byte the same as in the input
  const same = py(`import sys,json,pikepdf
a=pikepdf.open(sys.argv[1]);b=pikepdf.open(sys.argv[2]);bad=[]
for i in (0,1,100,239,241,480):
  pa=a.pages[i];pb=b.pages[i]
  ca=pa.obj.Contents;cb=pb.obj.Contents
  ra=b''.join(c.read_raw_bytes() for c in (ca if isinstance(ca,pikepdf.Array) else [ca]))
  rb=b''.join(c.read_raw_bytes() for c in (cb if isinstance(cb,pikepdf.Array) else [cb]))
  ia=pa.Resources.XObject.Im.read_raw_bytes();ib=pb.Resources.XObject.Im.read_raw_bytes()
  if ra!=rb or ia!=ib: bad.append(i)
print(json.dumps(bad))`, src, out);
  assert(!same.length, 'untouched pages were re-encoded: ' + same);
  // the file streamed out in pieces is byte for byte what pdf-lib's save makes
  const same2 = await t.eval(async () => {
    const { PDFDocument, StandardFonts } = await import('./vendor/pdf-lib.mjs');
    const { writeOut } = await import('./js/exporter.js');
    const make = async () => {
      const d = await PDFDocument.create();
      d.setCreationDate(new Date(0));
      d.setModificationDate(new Date(0));
      const f = await d.embedFont(StandardFonts.Helvetica);
      for (let i = 0; i < 40; i++) d.addPage().drawText('page ' + i, { x: 50, y: 700, size: 20, font: f });
      return d;
    };
    const a = await (await make()).save();
    const parts = [];
    await writeOut(await make(), { begin() {}, put: (b) => parts.push(b.slice()), end() {}, abort() {} });
    const b = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) b.set(p, o), (o += p.length);
    return a.length === b.length && a.every((v, i) => v === b[i]);
  });
  assert(same2, 'the streamed file differs from what pdf-lib saves');
  assert(!t.errors().length, t.errors().join('\n'));
};
