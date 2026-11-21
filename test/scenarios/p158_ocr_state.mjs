// page.ocr follows the pixels: undo of an edit brings back the results read before it; a layer undone while a page is being read makes it read again;
// OCR results make the tab Edited (Save clears it, results arriving during a Save
// don't); the text tool's cached lines follow page.ocr; ocr-page isn't lost when
// page.ocr is read right after an edit.
import { TMP } from '../tmp.mjs';
import { benchPdf } from '../ocrbench.mjs';
const angle = (o) => { const a = o.lines.map((l) => (Math.atan2(l.quad[3] - l.quad[1], l.quad[2] - l.quad[0]) * 180) / Math.PI).sort((x, y) => x - y); return a[a.length >> 1]; };

export default async ({ launch }) => {
  let t = await launch('test/fixtures/ocr_suite.pdf');
  const dirty = () => t.eval(() => !!document.querySelector('.tab.active.dirty'));
  if (await dirty()) throw new Error('dirty before anything happened');
  // 7. results are unsaved work
  await t.eval(async () => (await window.__lsOcr.start([window.__ls.doc.pages[3]])).promise);
  if (!(await dirty())) throw new Error('OCR results left the tab clean');
  await t.eval((p) => { window.__ls.doc.savePath = p; }, `${TMP}p158_saved.pdf`);
  await t.eval(() => window.__ls.run('save'));
  await t.idle();
  if (await dirty()) throw new Error('Save did not clear Edited');

  // 6. an erase, read again, then undo: page.ocr is the first read again; redo: the second
  const lines = () => t.eval(() => window.__ls.doc.pages[3].ocr?.lines.length ?? null);
  const n0 = await lines();
  await t.eval(async () => {
    const p = window.__ls.doc.pages[3], ctx = window.__ls.features;
    const { makeCanvas } = await import('./js/raster.js');
    const c = makeCanvas(10, 10), g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 10, 10);
    await ctx.mutate(() => { ctx.history().push(); p.layers = [...p.layers, { kind: 'patch', id: 1e9 + 2, x: 40, y: 120, w: 540, h: 300, canvas: c }]; ctx.refresh(p); });
    await window.__lsOcr.start([p]).promise; // pixels changed: read again
  });
  const n1 = await lines();
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  const n2 = await lines();
  const plan2 = await t.eval(async () => (await window.__lsOcr.plan(window.__ls.doc.pages[3], false)).skip);
  await t.eval(() => window.__ls.run('redo'));
  await t.idle();
  const n3 = await lines();
  console.log(`page 4 lines: read ${n0}, after erase + read ${n1}, undo ${n2} (plan: ${plan2}), redo ${n3}`);
  if (!(n1 < n0) || n2 !== n0 || plan2 !== 'done' || n3 !== n1) throw new Error('page.ocr does not follow undo/redo');

  // 11. reading page.ocr right after an edit still gets its ocr-page
  const ev = await t.eval(async () => {
    const p = window.__ls.doc.pages[0], ctx = window.__ls.features;
    await window.__lsOcr.start([p]).promise;
    const seen = [];
    const off = ctx.on('ocr-page', (q) => q === p && seen.push(q.ocr.lines.length));
    const { makeCanvas } = await import('./js/raster.js');
    const l = p.ocr.lines[2], c = makeCanvas(10, 10), g = c.getContext('2d');
    g.fillStyle = '#eee'; g.fillRect(0, 0, 10, 10);
    let read;
    await ctx.mutate(() => {
      ctx.history().push();
      p.layers = [...p.layers, { kind: 'patch', id: 1e9, x: l.x - 2, y: l.y - 2, w: l.w + 4, h: l.h + 4, canvas: c }];
      read = p.ocr.lines.length; // the getter, before page-edited runs
      ctx.refresh(p);
    });
    for (let k = 0; k < 50 && !seen.length; k++) await new Promise((r) => setTimeout(r, 20));
    off();
    return { read, seen };
  });
  console.log('read right after the edit:', ev.read, 'lines; ocr-page saw', ev.seen);
  if (!ev.seen.length) throw new Error('ocr-page lost after an early read');

  // 6b. a layer undone while its page is being read: read again from the pixels left
  const re = await t.eval(async () => {
    const p = window.__ls.doc.pages[4], ctx = window.__ls.features;
    const { makeCanvas } = await import('./js/raster.js');
    const c = makeCanvas(10, 10), g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 10, 10);
    await ctx.mutate(() => { ctx.history().push(); p.layers = [...p.layers, { kind: 'patch', id: 1e9 + 1, x: 60, y: 100, w: 480, h: 200, canvas: c }]; ctx.refresh(p); });
    const patch = p.layers.at(-1);
    const j = window.__lsOcr.start([p], { redo: true });
    for (let k = 0; k < 200 && !(j.renderMs > 0); k++) await new Promise((r) => setTimeout(r, 5));
    window.__ls.run('undo'); // pixels it read are gone before its result comes back
    await j.promise;
    return { applies: !!p.ocr, usesPatch: p.ocr ? p.ocr.baseLayers.includes(patch) : null, layers: p.layers.length, failed: j.failed.length };
  });
  console.log('layer undone mid-read:', JSON.stringify(re));
  if (!re.applies || re.usesPatch || re.layers !== 0 || re.failed) throw new Error('a result read from undone pixels was kept');
  await t.close();

  // 10. the text tool: a model built by per-click OCR gives way to Recognize Text, and
  // a layer that was already there when the page was read doesn't "consume" its lines
  t = await launch('test/fixtures/scanned.pdf');
  const tm = await t.eval(async () => {
    const ctx = window.__ls.features, p = window.__ls.doc.pages[0];
    const m0 = await ctx.getTextModel(window.__ls, p, { ocr: true }); // the click path's own OCR
    const legacy = m0.lines.filter((l) => l.source === 'ocr').length;
    // a full-page layer (transparent) before the read
    const { makeCanvas } = await import('./js/raster.js');
    await ctx.mutate(() => { ctx.history().push(); p.layers = [...p.layers, { kind: 'patch', id: 1e9 + 3, x: 0, y: 0, w: p.width, h: p.height, canvas: makeCanvas(20, 20) }]; ctx.refresh(p); });
    await window.__lsOcr.start([p], { redo: true }).promise;
    const m1 = await ctx.getTextModel(window.__ls, p);
    const follows = m1.ocrOf === p.ocr && m1.lines.filter((l) => l.source === 'ocr').length === p.ocr.lines.length;
    const { hitLine, isConsumed } = await import('./js/textmodel.js');
    const L = p.ocr.lines[3];
    const hit = hitLine(p, m1, L.x + L.w / 2, L.y + L.h / 2);
    return { legacy, follows, hit: hit?.text, consumed: hit ? isConsumed(p, hit) : null, want: L.text };
  });
  console.log('text tool:', JSON.stringify(tm));
  if (!tm.legacy || !tm.follows) throw new Error('the per-click OCR model survived Recognize Text');
  if (tm.hit !== tm.want || tm.consumed) throw new Error('a layer from before the read consumed its lines');
  await t.close();

  // 7b. results arriving during a Save leave the tab Edited
  t = await launch(benchPdf(40), { timeout: 60000 });
  const during = await t.eval(async (p) => {
    window.__ls.doc.savePath = p;
    const j = window.__lsOcr.start(window.__ls.doc.pages);
    while (j.ocred < 3) await new Promise((r) => setTimeout(r, 50));
    const before = j.ocred;
    await window.__ls.run('save');
    const after = j.ocred;
    await j.promise;
    return { before, after, dirty: !!document.querySelector('.tab.active.dirty') };
  }, `${TMP}p158_during.pdf`);
  console.log('save during OCR:', JSON.stringify(during));
  if (!during.dirty) throw new Error('results after the save started were marked saved');
  if (t.errors().length) throw new Error(t.errors().join('\n'));
};
