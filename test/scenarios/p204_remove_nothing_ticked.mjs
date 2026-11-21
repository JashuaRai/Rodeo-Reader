// Remove Page Numbers pre-checks nothing: on every page-number fixture, the
// dialog opens with no series and no item ticked, Remove stays disabled, and
// pressing it changes nothing in the saved file. Ticking one series removes
// exactly that series' removable items (a "Page 1 of 1" item added late by
// "Look harder" stays unticked until ticked by hand) and keeps the rest.
import { pdftext } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const FIXTURES = ['pn_vector', 'pn_records', 'pn_shared', 'pn_nested', 'pn_scan_ocr', 'pn2_records', 'pn2_mar', 'pn2_labratio', 'pn2_packet', 'pn2_middle', 'pn2_nonbmp', 'pn2_repeat', 'pn2_mismatch', 'pn2_linkap', 'pn3_consent', 'pn3_see', 'pn3_toc', 'pn3_roomcode', 'pn3_citation', 'pn3_tablecell', 'pn3_widget', 'pn3_late', 'pn3_ocrmark', 'pn3_tilt'];
const norm = (s) => s.replace(/\s+/g, ' ').trim();
const openReview = async (t) => {
  await t.eval(() => window.__ls.run('hf.removeNumbers'));
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 60000 });
  await t.eval(() => window.__ls.pnReview.done());
};

export default async ({ launch, OUT }) => {
  for (const name of FIXTURES) {
    const t = await launch(`test/fixtures/${name}.pdf`);
    await openReview(t);
    const st = await t.eval(() => ({ selected: window.__ls.pnReview.selected().length, chosen: window.__ls.pnReview.chosen.size, ticked: [...document.querySelectorAll('#modal-root .pn-dialog input[type=checkbox]')].filter((b) => b.checked).length, disabled: document.querySelector('#modal-root .modal-actions .btn.primary').disabled, series: window.__ls.pnReview.series.length, count: document.querySelector('#modal-root .pn-count').textContent }));
    assert(st.selected === 0 && st.chosen === 0 && st.ticked === 0 && st.disabled, `${name}: something is pre-checked: ${JSON.stringify(st)}`);
    await t.eval(() => document.querySelector('#modal-root .modal-actions .btn.primary').click()); // disabled: nothing
    await t.win.waitForTimeout(150);
    if (await t.eval(() => !!document.querySelector('#modal-root .pn-dialog'))) await t.eval(() => document.querySelector('#modal-root .modal-actions .btn').click());
    await t.idle();
    assert(await t.eval(() => window.__ls.doc.pages.every((p) => !p.layers.length)), `${name}: a patch was made`);
    const out = OUT + `p204_${name}.pdf`;
    await t.save(out);
    assert(norm(pdftext(out)) === norm(pdftext(`test/fixtures/${name}.pdf`)), `${name}: the saved text changed`);
    assert(!t.errors().length, `${name}: console errors: ${t.errors().join('\n')}`);
    console.log(name, `${st.series} series offered, none ticked`);
    await t.close();
  }

  // one ticked series: exactly its removable items go; the late "Page 1 of 1" stays unticked
  const t = await launch('test/fixtures/pn3_late.pdf');
  await openReview(t);
  // tick first and let its checks finish; then "Look harder" brings a new item into that series
  await t.eval(() => {
    const row = [...document.querySelectorAll('#modal-root [data-serie]')].find((r) => /“Page 1 of 3”/.test(r.textContent));
    const cb = row.querySelector('[data-series]');
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
  });
  await t.eval(() => window.__ls.pnReview.done());
  const before = await t.eval(() => window.__ls.pnReview.selected().map((c) => c.text));
  assert(before.join('|') === 'Page 1 of 3|Page 2 of 3|Page 3 of 3', 'late, before Look harder: ' + before);
  await t.eval(() => document.querySelector('#modal-root .pn-dialog .btn[title^="Also read"]').click()); // Look harder
  await t.win.waitForFunction(() => window.__ls.pnReview.job.stage === 'ready' && window.__ls.pnReview.job.rastered, null, { timeout: 60000 });
  await t.eval(() => window.__ls.pnReview.done());
  await t.win.waitForTimeout(200);
  const sel = await t.eval(() => ({ texts: window.__ls.pnReview.selected().map((c) => c.text), series: window.__ls.pnReview.series.map((s) => [window.__ls.pnReview.chosen.has(s.key), s.items.map((c) => c.text)]), boxes: [...document.querySelectorAll('#modal-root [data-item]')].map((b) => [b.checked, b.parentElement.textContent]) }));
  console.log('late selection', JSON.stringify(sel));
  assert(sel.texts.join('|') === 'Page 1 of 3|Page 2 of 3|Page 3 of 3', 'late: selected ' + sel.texts);
  // the new item arrived in the ticked series, and unticked
  const ticked = sel.series.find(([on]) => on);
  assert(ticked && ticked[1].includes('Page 1 of 1'), 'the late "Page 1 of 1" did not join the ticked series: ' + JSON.stringify(sel.series));
  const late = sel.boxes.find(([, txt]) => /Page 1 of 1/.test(txt));
  assert(late && !late[0] && /total of 1/.test(late[1]), 'late "Page 1 of 1" item state: ' + JSON.stringify(late));
  await t.win.click('#modal-root .modal-actions .btn.primary');
  await t.idle();
  const r = await t.eval(() => window.__ls.pnLastRemove);
  assert(r.removed === 3 && !r.textStays, 'late: removed ' + JSON.stringify(r));
  const out = OUT + 'p204_late_ticked.pdf';
  await t.save(out);
  const pages = pdftext(out).split('\f');
  assert([1, 2, 3].every((k) => !pages[k].includes(`Page ${k} of 3`)) && pages.slice(0, 4).every((x) => x.includes('Synthetic body record')), 'late: saved text');
  assert(await t.eval(() => !window.__ls.doc.pages[0].layers.length), 'late: page 1 ("Page 1 of 1", never ticked) was touched');
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  console.log('p204 ok');
};
