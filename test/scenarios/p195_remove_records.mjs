// Remove Page Numbers next to record fields in the margins: sequential room
// numbers, IDs (zero-padded, on half the pages), years, phone extensions,
// "1 of 1" form fields, dates, dosages, a table row and line numbers. Only
// the real "Page N of 10" is checked by default; anything that chains is a
// "maybe" showing its matched text; after Remove every record field is
// still in the saved file's text.
import { pdftext } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
// tick every series listed under "Looks like page numbering"
const tickLikely = async (t) => {
  await t.eval(() => {
    let on = false;
    for (const e of document.querySelectorAll('#modal-root .pn-group, #modal-root [data-serie]')) {
      if (e.matches('.pn-group')) on = e.textContent === 'Looks like page numbering';
      else if (on) {
        const cb = e.querySelector('[data-series]');
        cb.checked = true;
        cb.dispatchEvent(new Event('change'));
      }
    }
  });
  await t.eval(() => window.__ls.pnReview.done());
};

export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/pn_records.pdf');
  await t.app.evaluate(({ Menu, BrowserWindow }) => {
    const m = Menu.getApplicationMenu().items.find((x) => x.label === 'Document');
    m.submenu.items.find((i) => i.label === 'Remove Page Numbers…').click(undefined, BrowserWindow.getAllWindows()[0]);
  });
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 60000 });
  await t.eval(() => window.__ls.pnReview.done());
  const rv = await t.eval(() => {
    const r = window.__ls.pnReview;
    return {
      series: r.series.map((s) => ({ slot: s.slot, sure: s.sure, checked: r.chosen.has(s.key), texts: s.items.map((c) => c.text) })),
      selected: r.selected().map((c) => c.text),
      rows: [...document.querySelectorAll('#modal-root [data-serie]')].map((e) => e.textContent),
      count: document.querySelector('#modal-root .pn-count').textContent,
    };
  });
  console.log(rv.series.map((s) => `${s.slot} ${s.sure ? 'SURE' : 'maybe'} ${s.checked ? '[x]' : '[ ]'} ${s.texts.slice(0, 3).join(', ')}`).join('\n'));
  const sure = rv.series.filter((s) => s.sure);
  assert(sure.length === 1 && sure[0].texts.join('|') === Array.from({ length: 10 }, (_, i) => `Page ${i + 1} of 10`).join('|'), 'only "Page N of 10" may look like page numbering: ' + JSON.stringify(sure));
  assert(rv.selected.length === 0 && rv.series.every((s) => !s.checked), 'pre-checked: ' + rv.selected);
  const record = /^(Room \d+|ID \d+|20\d\d|Ext\. \d+|1 of 1|\d+\/\d+\/2026|\d+ mg|Units|\d+)$/;
  for (const s of rv.series.filter((s) => !s.sure)) assert(s.texts.every((x) => record.test(x)), 'odd maybe: ' + s.texts);
  // the maybes the user sees, with their matched text
  for (const re of [/p\. 1 “Room 101”, p\. 2 “Room 102”, p\. 3 “Room 103”/, /“ID 000201”, p\. 2 “ID 000202”/, /“2017”, p\. 2 “2018”, p\. 3 “2019”/, /“Ext\. 201”, p\. 2 “Ext\. 202”/, /“1 of 1”, p\. 2 “1 of 1”/]) assert(rv.rows.some((r) => re.test(r)), `no row matching ${re}: ${rv.rows.join(' / ')}`);
  assert(/Nothing is ticked/.test(rv.count), rv.count);
  await tickLikely(t);
  const sel = await t.eval(() => window.__ls.pnReview.selected().map((c) => c.text));
  assert(sel.length === 10 && sel.every((x) => /^Page \d+ of 10$/.test(x)), 'ticked: ' + sel);
  // a run of "1 of 1" at the spot of real "N of M" numbering is a maybe of its
  // own; the stepped documents stay sure
  const split = await t.eval(() => {
    const C = (i, value, of) => ({ fam: 'page n of m', kind: 'page', value, of, i, row: 'b', col: 'c', edge: 30, cx: 0.5, text: `Page ${value} of ${of}` });
    const cands = [C(0, 1, 3), C(1, 2, 3), C(2, 3, 3), C(9, 1, 1), C(10, 1, 1), C(11, 1, 1)];
    return window.__ls.features.pagenumbers.findSeries(cands, 12).map((s) => [s.sure, s.items.length]);
  });
  assert(JSON.stringify(split) === '[[true,3],[false,3]]', '1 of 1 run split: ' + JSON.stringify(split));
  await t.win.click('#modal-root .modal-actions .btn.primary');
  await t.idle();
  const r = await t.eval(() => window.__ls.pnLastRemove);
  assert(r.removed === 10 && !r.refused && !r.textStays, 'removed: ' + JSON.stringify(r));

  const out = OUT + 'p195.pdf';
  await t.save(out);
  const pages = pdftext(out).split('\f');
  for (let p = 1; p <= 10; p++) {
    const x = pages[p - 1];
    const need = [`Room ${100 + p}`, `${2016 + p}`, '1 of 1', `11/${String(p).padStart(2, '0')}/2026`, `Ext. ${200 + p}`, `${5 * p} mg`, 'Units', `${12 + p}`, `${15 + p}`, `${18 + p}`, 'Line 1 of the record', 'Line 40 of the record'];
    if (p <= 5) need.push(`ID ${String(200 + p).padStart(6, '0')}`);
    for (const s of need) assert(x.includes(s), `page ${p} lost "${s}"`);
    assert(/^\s*1\s+Line 1 /m.test(x) && /^\s*40\s+Line 40 /m.test(x), `page ${p} lost its line numbers`);
    assert(!x.includes(`Page ${p} of 10`), `page ${p} still has its page number`);
  }
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  console.log('p195 ok');
};
