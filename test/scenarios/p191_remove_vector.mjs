// Remove Page Numbers on vector pages: two numbering systems (roman front
// matter then "Page N of 12" with a skipped number, and a Bates number on
// every page), constant header text, an unordered number in a table cell in
// the bottom margin and numbers in body text that must stay. Highlights,
// restricting by series and page range, one undo step, saved text.
import { pdftext } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/pn_vector.pdf');
  const series = await t.eval(async () => (await window.__ls.features.pagenumbers.detect()).map((s) => ({ label: s.label, pages: s.items.map((c) => c.page + 1), texts: s.items.map((c) => c.text) })));
  console.log(series.map((s) => `${s.label} [${s.pages.join(',')}]`).join('\n'));
  assert(series.length === 4, 'want 4 series, got ' + series.length);
  const by = (re) => series.find((s) => re.test(s.label));
  const roman = by(/i” … “iii/), pageN = by(/Page 1 of 12/), bates = by(/ABC000101/), header = by(/Page: 1 of 14/);
  assert(roman?.pages.join() === '1,2,3', 'roman: ' + JSON.stringify(roman));
  assert(pageN?.pages.join() === '4,5,6,7,8,9,10,11,12,13,14' && pageN.texts[5] === 'Page 7 of 12', 'page n of m: ' + JSON.stringify(pageN));
  assert(bates?.pages.length === 14 && /Bottom right/.test(bates.label), 'bates: ' + JSON.stringify(bates));
  assert(header?.pages.length === 14 && /Top left/.test(header.label), 'number inside the name header: ' + JSON.stringify(header));
  for (const s of series) assert(!s.texts.some((x) => /Confidential|Printed|Count|appendix|^(7|3|19|2|15|1|12|42)$/.test(x)), 'non-numbering found: ' + s.texts);

  // the dialog through the menu: count, highlights, unchecking a series, a page range
  await t.app.evaluate(({ Menu, BrowserWindow }) => {
    const m = Menu.getApplicationMenu().items.find((x) => x.label === 'Document');
    m.submenu.items.find((i) => i.label === 'Remove Page Numbers…').click(undefined, BrowserWindow.getAllWindows()[0]);
  });
  await t.win.waitForSelector('#modal-root .pn-dialog [data-count]', { timeout: 60000 });
  const count0 = await t.eval(() => document.querySelector('#modal-root [data-count]').textContent);
  assert(/Found 42 page numbers on 14 pages/.test(count0), count0);
  const romanBox = await t.eval(() => [...document.querySelectorAll('#modal-root [data-series]')].findIndex((b) => /“i”/.test(b.parentElement.textContent)));
  await t.eval((i) => {
    const b = document.querySelectorAll('#modal-root [data-series]')[i];
    b.checked = false;
    b.dispatchEvent(new Event('input', { bubbles: true }));
  }, romanBox);
  const count1 = await t.eval(() => document.querySelector('#modal-root [data-count]').textContent);
  assert(/Found 39 page numbers on 14 pages/.test(count1), count1);
  // highlights are drawn on the current page (the first page with a find)
  await t.win.click('#modal-root [data-step="1"]');
  await t.win.waitForTimeout(400);
  const hl = await t.eval(() => {
    const a = window.__ls, p = a.current, v = a.views.get(p), s = v.overlay.width / p.width;
    // one readback (two trip Chrome's willReadFrequently warning)
    const y0 = Math.round((p.height - 100) * s), W = v.overlay.width;
    const d = v.overlay.getContext('2d').getImageData(0, y0, W, v.overlay.height - y0).data;
    const at = (x, y) => { const i = ((Math.round(y * s) - y0) * W + Math.round(x * s)) * 4; return [...d.slice(i, i + 4)]; };
    return { page: a.doc.pages.indexOf(p), bates: at(p.width - 60, p.height - 26), cell: at(203, p.height - 84) };
  });
  console.log('highlight', hl);
  assert(hl.bates[3] > 50 && hl.bates[0] > 200 && hl.bates[2] < 120 && hl.cell[3] === 0, 'highlights: ' + JSON.stringify(hl));
  await t.win.screenshot({ path: OUT + 'p191_review.png' });
  // pages 1-13 only
  await t.eval(() => {
    const el = document.querySelector('#modal-root [data-k="to"]');
    el.value = '13';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const count2 = await t.eval(() => document.querySelector('#modal-root [data-count]').textContent);
  assert(/Found 36 page numbers on 13 pages/.test(count2), count2);
  await t.win.click('#modal-root .modal-actions .btn.primary');
  await t.idle();
  const res = await t.eval(() => ({ r: window.__ls.pnLastRemove, ms: window.__ls.pnRemoveMs, detect: window.__ls.pnDetectMs, layers: window.__ls.doc.pages.map((p) => p.layers.length) }));
  console.log('removed', res);
  assert(res.r.removed === 36 && res.r.skipped === 0, 'removed: ' + JSON.stringify(res.r));
  assert(res.layers.slice(0, 3).every((n) => n === 2) && res.layers.slice(3, 13).every((n) => n === 3) && res.layers[13] === 0, 'patches per page: ' + res.layers);

  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[3], false));
  await t.idle();
  await t.shotRect('p191_header', 3, 40, 30, 220, 34);
  // the saved file: those numbers are gone from the text, everything else stays
  const out = OUT + 'p191.pdf';
  await t.save(out);
  const pages = pdftext(out).split('\f');
  for (let i = 0; i < 13; i++) {
    const p = pages[i];
    assert(!/ABC0001/.test(p) && !/Page \d+ of 12/.test(p) && !/Page: \d+ of 14/.test(p), `page ${i + 1} still has numbers:\n${p.slice(-200)}`);
    assert(/Doe, Jane \(123\) -/.test(p), `page ${i + 1} lost the name in front of its number`);
    assert(/Confidential/.test(p) && /Printed 11\/20\/2026/.test(p) && /Room 12/.test(p) && /\b42\b/.test(p), `page ${i + 1} lost other text`);
  }
  assert(/\bii\b/.test(pages[1]) && /Count\s+3/.test(pages[1]), 'unchecked roman numeral or the table cell was removed');
  assert(/Page 9 of the appendix/.test(pages[9]), 'body text with a number was removed');
  assert(/Page 12 of 12/.test(pages[13]) && /ABC000114/.test(pages[13]), 'page 14 is outside the range');

  // found again: only what is left
  const again = await t.eval(async () => (await window.__ls.features.pagenumbers.detect()).map((s) => s.items.length));
  assert(again.join() === '3', 'after removal: ' + again); // the roman numerals (page 14 alone is no series)

  // one undo step
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  const after = await t.eval(() => window.__ls.doc.pages.map((p) => p.layers.length));
  assert(after.every((n) => n === 0), 'undo: ' + after);
  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p191 ok');
};
