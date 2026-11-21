// Remove Page Numbers, review round 4:
// - other ink next to a scanned number (a dark red mark between its
//   digit and "of"; an underline just under it): refused, every pixel kept;
// - an OCR text layer 120 pt away from the printed number it reads: the
//   print can be erased, but the number stays in the file's text, so it is
//   reported as still present, never as removed;
// - a pale rule through the number (OCR layer 2 pt off the print): other
//   ink, refused; the rule and each saved page exactly as they were;
// - ticking, unticking and re-ticking a checked series, then ticking another:
//   the other one's checks still run, and Remove reflects the ticked items.
import { pdftext, py } from '../pdfcheck.mjs';
// pixels of page p differing between two PDFs (Poppler, 144 dpi)
const differing = (a, b, p) => py(`import io,subprocess,sys,json;from PIL import Image;import numpy as np
r=lambda f:np.asarray(Image.open(io.BytesIO(subprocess.check_output(['pdftoppm','-r','144','-f',sys.argv[3],'-l',sys.argv[3],'-png',f]))).convert('RGB')).astype(int)
A,B=r(sys.argv[1]),r(sys.argv[2]);print(json.dumps(int((np.abs(A-B).max(axis=2)>0).sum())))`, a, b, String(p));
const assert = (c, m) => { if (!c) throw new Error(m); };
const dark = (t, i, r) => t.eval(async ([i, r]) => {
  const { areaRegion } = await import('./js/render.js');
  const c = await areaRegion(window.__ls.doc.pages[i], r, 3);
  const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  // dark pixels, or for a coloured mark its coloured ones
  // (or for a pale gray rule, its pale gray ones)
  for (let k = 0; k < d.length; k += 4) if (r.red ? d[k] - Math.max(d[k + 1], d[k + 2]) > 50 : r.pale ? d[k] > 170 && d[k] < 235 : d[k] + d[k + 1] + d[k + 2] < 400) n++;
  return n;
}, [i, r]);
const open = async (t, harder = false) => {
  await t.eval(() => window.__ls.run('hf.removeNumbers'));
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 60000 });
  await t.eval(() => window.__ls.pnReview.done());
  if (harder) {
    await t.eval(() => document.querySelector('#modal-root .pn-dialog .btn[title^="Also read"]').click());
    await t.win.waitForFunction(() => window.__ls.pnReview.job.rastered && window.__ls.pnReview.job.stage === 'ready', null, { timeout: 120000 });
  }
};
const tick = async (t, src, on = true) => {
  await t.eval(([src, on]) => {
    const row = [...document.querySelectorAll('#modal-root [data-serie]')].find((r) => new RegExp(src).test(r.textContent));
    const cb = row.querySelector('[data-series]');
    cb.checked = on;
    cb.dispatchEvent(new Event('change'));
  }, [src, on]);
  await t.eval(() => window.__ls.pnReview.done());
};
const items = (t) => t.eval(() => window.__ls.pnReview.series.flatMap((s) => s.items.map((c) => ({ page: window.__ls.doc.pages.indexOf(c.pg) + 1, text: c.text, src: c.src, exact: c.exact, why: c.why, stays: !!c.plan?.textStays }))));

export default async ({ launch, OUT }) => {
  // other ink inside the number's box
  for (const [name, spot] of [['pn4_hiddenstamp', { x: 262.5, y: 752.5, w: 3.5, h: 3, red: true }], ['pn4_scannear', { x: 216, y: 754.5, w: 86, h: 2 }]]) {
    const t = await launch(`test/fixtures/${name}.pdf`);
    const before = await Promise.all([0, 1, 2].map((i) => dark(t, i, spot)));
    await open(t);
    await tick(t, '“Page 1 of 3”');
    const its = await items(t);
    console.log(name, before, JSON.stringify(its));
    assert(before.every((n) => n > 4) && its.length === 3 && its.every((c) => !c.exact && /other marks are next to the number/.test(c.why)), `${name}: not refused: ${JSON.stringify(its)}`);
    assert(await t.eval(() => document.querySelector('#modal-root .modal-actions .btn.primary').disabled), `${name}: Remove enabled`);
    await t.eval(() => document.querySelector('#modal-root .modal-actions .btn').click());
    await t.idle();
    const after = await Promise.all([0, 1, 2].map((i) => dark(t, i, spot)));
    assert(after.join() === before.join(), `${name}: ink changed ${before} -> ${after}`);
    // and each saved page, drawn by Poppler, exactly as it was
    const saved = OUT + `p207_${name}.pdf`;
    await t.save(saved);
    for (let p = 1; p <= 3; p++) {
      const n = differing(`test/fixtures/${name}.pdf`, saved, p);
      assert(n === 0, `${name} p${p}: ${n} pixels changed in the saved page`);
    }
    assert(!t.errors().length, `${name}: console errors: ${t.errors().join('\n')}`);
    await t.close();
  }

  // the OCR layer 120 pt away from the print
  let t = await launch('test/fixtures/pn4_shifted.pdf');
  await open(t, true);
  await tick(t, '“Page 1 of 3”');
  console.log('shifted', JSON.stringify(await items(t)));
  await t.win.click('#modal-root .modal-actions .btn.primary');
  await t.idle();
  const r = await t.eval(() => window.__ls.pnLastRemove);
  const toast = await t.eval(() => document.getElementById('toast').textContent);
  const out = OUT + 'p207_shifted.pdf';
  await t.save(out);
  const kept = pdftext(out).split('\f').slice(0, 3).filter((x, i) => x.includes(`Page ${i + 1} of 3`)).length;
  console.log('shifted', r, toast, 'still in the text:', kept);
  assert(r.removed === 0 && r.textStays === 3 && kept === 3 && /still present as text/.test(toast), 'shifted layer: ' + JSON.stringify(r) + ' ' + toast);
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  await t.close();

  // a pale rule through the number (and an OCR layer 2 pt off the print):
  // other ink, so refused; the rule keeps every pixel, and each refused page
  // saves exactly as it was (Poppler, full page)
  t = await launch('test/fixtures/pn4_pale.pdf');
  const rule = { x: 219, y: 745.6, w: 82, h: 2, pale: true };
  const ruleBefore = await Promise.all([0, 1, 2].map((i) => dark(t, i, rule)));
  await open(t);
  await tick(t, '“Page 1 of 3”');
  const its = await items(t);
  console.log('pale', ruleBefore, JSON.stringify(its));
  assert(ruleBefore.every((n) => n > 50) && its.length === 3 && its.every((c) => !c.exact && /other marks are next to the number|printed text here doesn't match/.test(c.why)), 'pale: not refused: ' + JSON.stringify(its));
  await t.eval(() => document.querySelector('#modal-root .modal-actions .btn').click());
  await t.idle();
  const ruleAfter = await Promise.all([0, 1, 2].map((i) => dark(t, i, rule)));
  assert(ruleAfter.join() === ruleBefore.join(), `pale: rule pixels ${ruleBefore} -> ${ruleAfter}`);
  const outp = OUT + 'p207_pale.pdf';
  await t.save(outp);
  for (let p = 1; p <= 3; p++) {
    const n = differing('test/fixtures/pn4_pale.pdf', outp, p);
    assert(n === 0, `pale p${p}: ${n} pixels changed in the saved page`);
  }
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  await t.close();

  // tick, untick, re-tick a checked series, untick, then tick another
  t = await launch('test/fixtures/pn_vector.pdf');
  await open(t);
  await tick(t, '“Page: 1 of 14”');
  await tick(t, '“Page: 1 of 14”', false);
  await tick(t, '“Page: 1 of 14”');
  await tick(t, '“Page: 1 of 14”', false);
  await tick(t, '“Page 1 of 12”');
  const st = await t.eval(() => ({ count: document.querySelector('#modal-root .pn-count').textContent, disabled: document.querySelector('#modal-root .modal-actions .btn.primary').disabled, selected: window.__ls.pnReview.selected().length, queued: window.__ls.pnReview.job.queued() }));
  console.log('re-tick', st);
  assert(!st.disabled && st.selected === 11 && st.queued === 0 && /Will remove 11 numbers/.test(st.count) && !/Checking/.test(st.count), 'checks stalled: ' + JSON.stringify(st));
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  console.log('p207 ok');
};
