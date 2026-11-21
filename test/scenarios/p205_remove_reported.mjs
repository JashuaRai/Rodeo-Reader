// What Remove reports is what the saved file holds.
// - A stale OCR layer 12 pt left of the printed "Page N of 3", over a
//   separate black mark next to the print: the number doesn't stand alone,
//   so it is refused; mark, print and saved text unchanged.
// - A footer turned 9 degrees, found only by "Look harder" (pixel OCR): it is
//   mapped to the PDF glyphs under it and removed from the text too, or
//   reported as still present.
import { execFileSync } from 'node:child_process';
import { pdftext } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const dark = (t, i, r) => t.eval(async ([i, r]) => {
  const { areaRegion } = await import('./js/render.js');
  const c = await areaRegion(window.__ls.doc.pages[i], r, 3);
  const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let k = 0; k < d.length; k += 4) if (d[k] < 110) n++;
  return n;
}, [i, r]);
async function tickAndRemove(t, re, harder = false) {
  await t.eval(() => window.__ls.run('hf.removeNumbers'));
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 60000 });
  await t.eval(() => window.__ls.pnReview.done());
  if (harder) {
    await t.eval(() => document.querySelector('#modal-root .pn-dialog .btn[title^="Also read"]').click());
    await t.win.waitForFunction(() => window.__ls.pnReview.job.rastered && window.__ls.pnReview.job.stage === 'ready', null, { timeout: 120000 });
  }
  await t.eval((src) => {
    const row = [...document.querySelectorAll('#modal-root [data-serie]')].find((r) => new RegExp(src).test(r.textContent));
    const cb = row.querySelector('[data-series]');
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
  }, re.source);
  await t.eval(() => window.__ls.pnReview.done());
  const items = await t.eval(() => window.__ls.pnReview.series.flatMap((s) => s.items.map((c) => ({ page: window.__ls.doc.pages.indexOf(c.pg) + 1, text: c.text, src: c.src, exact: c.exact, why: c.why, stays: !!c.plan?.textStays }))));
  console.log(JSON.stringify(items));
  const enabled = await t.eval(() => !document.querySelector('#modal-root .modal-actions .btn.primary').disabled);
  if (enabled) await t.win.click('#modal-root .modal-actions .btn.primary');
  else await t.eval(() => document.querySelector('#modal-root .modal-actions .btn').click());
  await t.idle();
  return { items, r: enabled ? await t.eval(() => window.__ls.pnLastRemove) : null };
}

export default async ({ launch, OUT }) => {
  // the stale OCR layer beside a mark: the mark lies within the printed
  // number's zone, so the number doesn't stand alone and is refused; the
  // mark, the print and the saved text stay exactly as they were
  let t = await launch('test/fixtures/pn3_ocrmark.pdf');
  const mark = { x: 215.5, y: 747, w: 5, h: 5 }, print = { x: 226, y: 740, w: 75, h: 18 };
  const before = await Promise.all([0, 1, 2].map((i) => dark(t, i, mark)));
  const printBefore = await dark(t, 0, print);
  let { items, r } = await tickAndRemove(t, /Page 1 of 3/);
  const after = await Promise.all([0, 1, 2].map((i) => dark(t, i, mark)));
  console.log('mark dark px', before, '->', after, 'print', printBefore, '->', await dark(t, 0, print), r);
  assert(items.length === 3 && items.every((c) => !c.exact && /other marks are next to the number|printed text here doesn't match/.test(c.why)) && r === null, 'ocrmark: not refused: ' + JSON.stringify(items));
  assert(before.every((n) => n > 40) && after.join() === before.join(), 'the separate mark lost ink: ' + before + ' -> ' + after);
  assert(printBefore > 200 && (await dark(t, 0, print)) === printBefore, 'the printed number changed');
  let out = OUT + 'p205_ocrmark.pdf';
  await t.save(out);
  assert(pdftext(out) === pdftext('test/fixtures/pn3_ocrmark.pdf'), 'ocrmark: the saved text changed');
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  await t.close();

  // a footer turned 9 degrees
  t = await launch('test/fixtures/pn3_tilt.pdf');
  ({ items, r } = await tickAndRemove(t, /Page: 1 of 6/, true));
  const tilted = items.find((c) => c.page === 4);
  assert(tilted && tilted.exact, 'the turned footer was not found and checked: ' + JSON.stringify(tilted));
  out = OUT + 'p205_tilt.pdf';
  await t.save(out);
  // each saved page is either exactly its body text (the number wholly gone:
  // not one glyph of it left) or exactly the original (reported as kept)
  const raw = (f) => execFileSync('pdftotext', ['-raw', f, '-']).toString().split('\f').map((x) => x.replace(/\s+/g, ''));
  const saved = raw(out), orig = raw('test/fixtures/pn3_tilt.pdf');
  const body = orig.map((x, i) => x.replace(`Page:${i + 1}of6`, ''));
  let gone = 0;
  for (let i = 0; i < 6; i++) {
    assert(saved[i] === body[i] || saved[i] === orig[i], `page ${i + 1}: neither its body text nor the original: ${saved[i]}`);
    if (saved[i] === body[i]) gone++;
  }
  console.log('tilt', r, 'wholly gone from the text', gone);
  assert(r.removed === gone && r.removed + r.textStays === 6, `reported ${JSON.stringify(r)} but ${gone} wholly gone from the saved text`);
  assert(saved.slice(0, 6).every((x) => x.includes('DOSE5MG') && x.includes('Syntheticbodyrecord')), 'neighbouring text lost');
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  console.log('p205 ok');
};
