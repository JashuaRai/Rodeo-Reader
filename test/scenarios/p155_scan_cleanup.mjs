// Straighten Pages and Whiten Background: only pages that are one scan and nothing
// else (a page with real text keeps it as text), one undo step, Save writes them in
// the file's own terms (turned content, a replaced image), a run can be stopped.
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { benchPdf } from '../ocrbench.mjs';
const root = new URL('../..', import.meta.url).pathname;

export default async ({ launch }) => {
  let t = await launch('test/fixtures/ocr_suite.pdf');
  const skew = (i, file) => t.eval(async ([i, file]) => {
    const { renderComposite } = await import('./js/render.js');
    const { openPdf, renderRegion } = await import('./js/pdfengine.js');
    let c;
    if (file) {
      const pdf = await openPdf(new Uint8Array((await window.host.loadFile(file)).bytes));
      c = await renderRegion(await pdf.getPage(i + 1), { scale: 2 });
    } else {
      const p = window.__ls.doc.pages[i];
      c = await renderComposite(p, 2, { objects: false });
    }
    return (window.__lsOcr.skewOf(c) * 180) / Math.PI;
  }, [i, file]);
  const s4 = await skew(3), s1 = await skew(0), s2 = await skew(1);
  // page 4 turned a quarter: text running down, 2 degrees off
  const s4side = await t.eval(async () => {
    const { renderComposite } = await import('./js/render.js');
    const { makeCanvas } = await import('./js/raster.js');
    const p = window.__ls.doc.pages[3], c = await renderComposite(p, 2, { objects: false });
    const r = makeCanvas(c.height, c.width), g = r.getContext('2d');
    g.translate(r.width, 0);
    g.rotate(Math.PI / 2);
    g.drawImage(c, 0, 0);
    return (window.__lsOcr.skewOf(r) * 180) / Math.PI;
  });
  console.log(`detected skew: page 4 ${s4.toFixed(2)} deg, page 1 ${s1.toFixed(2)}, page 2 (sideways) ${s2.toFixed(2)}, page 4 turned sideways ${s4side.toFixed(2)}`);
  if (Math.abs(s4 + 2) > 0.15 || Math.abs(s1) > 0.15 || Math.abs(s2) > 0.15 || Math.abs(s4side + 2) > 0.15) throw new Error('skew detection');

  const hist0 = await t.eval(() => window.__ls.history.undoStack.length);
  const n = await t.eval(async () => (await window.__ls.commands['scan.straighten']({ from: 1, to: 10 })).promise);
  await t.idle();
  const after = await skew(3);
  console.log(`straightened ${n} page(s); page 4 now ${after.toFixed(2)} deg`);
  if (n !== 1) throw new Error('only page 4 is skewed (2 and 3 are turned whole, 1 is straight, 8 has text, 10 is vector): ' + n);
  if (Math.abs(after) > 0.15) throw new Error('page 4 still skewed on screen');
  if ((await t.eval(() => window.__ls.history.undoStack.length)) !== hist0 + 1) throw new Error('one undo step for the whole range');
  const layer = await t.eval(() => { const l = window.__ls.doc.pages[3].layers[0]; return { canvas: l.canvas.constructor.name, exportedBy: l.exportedBy }; });
  if (layer.canvas !== 'HTMLImageElement') throw new Error('the straightened page is kept as ' + layer.canvas);

  // Whiten every page: only scans change; the letterhead page keeps its text as text
  const nw = await t.eval(async () => (await window.__ls.commands['scan.whiten']({ from: 1, to: 10 })).promise);
  const why = await t.eval(() => window.__lsOcr.lastFix?.why);
  console.log('whitened', nw, 'page(s)');
  const px = (pts) => t.eval(async (pts) => {
    const { renderComposite } = await import('./js/render.js');
    const c = await renderComposite(window.__ls.doc.pages[0], 1, { objects: false });
    return pts.map(([x, y]) => c.getContext('2d').getImageData(x, y, 1, 1).data[0]);
  }, pts);
  const paper = await px([[30, 30], [580, 760], [300, 700]]);
  console.log('page 1 paper after whiten', paper);
  if (paper.some((v) => v < 250)) throw new Error('whiten');
  const dark = await t.eval(async () => {
    const { renderComposite } = await import('./js/render.js');
    const d = (await renderComposite(window.__ls.doc.pages[0], 2, { objects: false })).getContext('2d').getImageData(144, 150, 300, 40).data;
    let m = 255;
    for (let i = 0; i < d.length; i += 4) m = Math.min(m, d[i]);
    return m;
  });
  if (dark > 80) throw new Error('whiten washed out the ink: ' + dark);
  const layers = await t.eval(() => window.__ls.doc.pages.map((p) => p.layers.map((l) => l.scanFix).join('+')));
  console.log('per page:', layers.join(' | '));
  if (layers[7] || layers[9]) throw new Error('the letterhead page or the vector page was changed');
  const out = `${TMP}p155.pdf`;
  await t.save(out);
  // the saved page 4 is straight (its own content turned), page 8 keeps its letterhead text
  const saved4 = await skew(3, out);
  console.log(`saved page 4 skew ${saved4.toFixed(2)} deg`);
  if (Math.abs(saved4) > 0.2) throw new Error('saved page 4 not straight');
  if (!execFileSync('pdftotext', ['-f', '8', '-l', '8', out, '-']).toString().includes('Vector Letterhead')) throw new Error('page 8 text lost');
  const ratio = statSync(out).size / statSync(root + 'test/fixtures/ocr_suite.pdf').size;
  console.log(`saved size ${(ratio * 100).toFixed(0)}% of the original`);
  if (ratio > 1.3) throw new Error('save grew past 1.3x');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  if ((await t.eval(() => window.__ls.doc.pages[0].layers.length)) !== 0) throw new Error('undo of whiten');
  if (t.errors().length) throw new Error(t.errors().join('\n'));
  await t.close();

  // Stop: a long run stops promptly, keeps the pages done, one undo step
  t = await launch(benchPdf(40), { timeout: 60000 });
  const st = await t.eval(async () => {
    const j = window.__ls.commands['scan.whiten']({ from: 1, to: 40 });
    const run = await j;
    await new Promise((r) => setTimeout(r, 1500));
    const status = document.getElementById('ocr-status').textContent;
    const t0 = performance.now();
    window.__ls.commands['ocr.stop']();
    const n = await run.promise;
    return { n, status, after: performance.now() - t0, hidden: document.getElementById('ocr-status').hidden, undo: window.__ls.history.undoStack.length };
  });
  console.log('stop:', JSON.stringify(st));
  if (!/^Whiten \d+ \/ 40/.test(st.status) || !(st.n > 0 && st.n < 40) || st.after > 3000 || !st.hidden || st.undo !== 1) throw new Error('stop');
  if (t.errors().length) throw new Error(t.errors().join('\n'));
};
