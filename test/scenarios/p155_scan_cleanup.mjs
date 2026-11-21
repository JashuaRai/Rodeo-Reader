// Straighten Pages and Whiten Background: undoable full-page edits; a page that
// had OCR text is read again, so the saved file stays searchable.
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const t = await launch('test/fixtures/ocr_suite.pdf');
  const skew = (i) => t.eval(async (i) => {
    const { renderComposite } = await import('./js/render.js');
    const p = window.__ls.doc.pages[i];
    return (window.__lsOcr.skewOf(await renderComposite(p, p.workScale, { objects: false })) * 180) / Math.PI;
  }, i);
  const s4 = await skew(3), s1 = await skew(0), s2 = await skew(1);
  // page 4 turned a quarter: text running down, 2 degrees off
  const s4side = await t.eval(async () => {
    const { renderComposite } = await import('./js/render.js');
    const { makeCanvas } = await import('./js/raster.js');
    const p = window.__ls.doc.pages[3], c = await renderComposite(p, p.workScale, { objects: false });
    const r = makeCanvas(c.height, c.width), g = r.getContext('2d');
    g.translate(r.width, 0);
    g.rotate(Math.PI / 2);
    g.drawImage(c, 0, 0);
    return (window.__lsOcr.skewOf(r) * 180) / Math.PI;
  });
  console.log(`detected skew: page 4 ${s4.toFixed(2)} deg, page 1 ${s1.toFixed(2)}, page 2 (sideways) ${s2.toFixed(2)}, page 4 turned sideways ${s4side.toFixed(2)}`);
  if (Math.abs(s4 + 2) > 0.15 || Math.abs(s1) > 0.15 || Math.abs(s2) > 0.15 || Math.abs(s4side + 2) > 0.15) throw new Error('skew detection');
  // page 4 read first: straightening it reads it again
  await t.eval(async () => (await window.__lsOcr.start([window.__ls.doc.pages[3]])).promise);
  const hist0 = await t.eval(() => window.__ls.history.undoStack.length);
  const n = await t.eval(() => window.__ls.commands['scan.straighten']({ from: 1, to: 4 }));
  await t.idle();
  const after = await skew(3);
  console.log(`straightened ${n} page(s); page 4 now ${after.toFixed(2)} deg`);
  if (n !== 1) throw new Error('only page 4 is skewed (2 and 3 are turned whole, 1 is straight): ' + n);
  if (Math.abs(after) > 0.15) throw new Error('page 4 still skewed');
  if ((await t.eval(() => window.__ls.history.undoStack.length)) !== hist0 + 1) throw new Error('one undo step for the whole range');
  if (await t.eval(() => window.__ls.doc.pages[0].layers.length)) throw new Error('a straight page was changed');
  const re = await t.eval(async () => {
    const j = window.__lsOcr.job;
    if (j) await j.promise;
    const p = window.__ls.doc.pages[3];
    const a = p.ocr.lines.map((l) => (Math.atan2(l.quad[3] - l.quad[1], l.quad[2] - l.quad[0]) * 180) / Math.PI).sort((x, y) => x - y);
    return { lines: p.ocr.lines.length, angle: a[a.length >> 1] };
  });
  console.log('page 4 read again:', JSON.stringify(re));
  if (re.lines < 8 || Math.abs(re.angle) > 0.5) throw new Error('page 4 not read again level');
  const out = `${TMP}p155.pdf`;
  await t.save(out);
  const txt = execFileSync('pdftotext', ['-f', '4', '-l', '4', out, '-']).toString();
  if (!/Harborview/.test(txt)) throw new Error('straightened page not searchable after save');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  if (Math.abs(await skew(3) + 2) > 0.15) throw new Error('undo');

  // Whiten page 1: paper to white, ink stays
  const px = (pts) => t.eval(async (pts) => {
    const { renderComposite } = await import('./js/render.js');
    const p = window.__ls.doc.pages[0];
    const c = await renderComposite(p, 1, { objects: false });
    const g = c.getContext('2d');
    return pts.map(([x, y]) => { const d = g.getImageData(x, y, 1, 1).data; return d[0]; });
  }, pts);
  const paper = [[30, 30], [580, 760], [300, 700]];
  const before = await px(paper);
  const nw = await t.eval(() => window.__ls.commands['scan.whiten']({ from: 1, to: 1 }));
  await t.idle();
  const afterW = await px(paper);
  console.log('paper before', before, 'after', afterW);
  if (nw !== 1 || afterW.some((v) => v < 250) || before.every((v) => v >= 250)) throw new Error('whiten');
  // the heading's ink is still dark: darkest pixel in its box
  const dark = await t.eval(async () => {
    const { renderComposite } = await import('./js/render.js');
    const p = window.__ls.doc.pages[0];
    const c = await renderComposite(p, 2, { objects: false });
    const d = c.getContext('2d').getImageData(144, 150, 300, 40).data;
    let m = 255;
    for (let i = 0; i < d.length; i += 4) m = Math.min(m, d[i]);
    return m;
  });
  console.log('darkest heading pixel after whiten', dark);
  if (dark > 80) throw new Error('whiten washed out the ink');
  if (t.errors().length) throw new Error(t.errors().join('\n'));
};
