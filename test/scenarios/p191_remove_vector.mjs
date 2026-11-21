// Remove Page Numbers on vector pages: nothing starts ticked. "Page N of 12"
// with a skipped number and "Page: N of 14" inside one text op with a name
// are listed first ("Looks like page numbering"), the roman front matter and
// the Bates stamp under "Other repeating numbers"; here the two page-number
// series and the Bates stamp are ticked, one click each, the roman one not. Constant header text, an unordered table cell and numbers in
// body text stay. Series checkboxes, a page range, a click on a highlight to
// leave one number, one undo step, the saved text.
import { pdftext } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/pn_vector.pdf');
  const found = await t.eval(async () => (await window.__ls.features.pagenumbers.scan()).series.map((s) => ({ slot: s.slot, sure: s.sure, pages: s.items.map((c) => window.__ls.doc.pages.indexOf(c.pg) + 1), texts: s.items.map((c) => c.text), exact: s.items.every((c) => c.exact) })));
  console.log(found.map((s) => `${s.slot} ${s.sure ? 'sure' : 'maybe'} ${s.texts[0]}…${s.texts.at(-1)} [${s.pages.join(',')}]`).join('\n'));
  assert(found.length === 4 && found.every((s) => s.exact), 'want 4 exact series: ' + JSON.stringify(found.map((s) => [s.slot, s.sure, s.exact])));
  assert(found.filter((s) => s.sure).map((s) => s.texts[0]).sort().join('|') === 'Page 1 of 12|Page: 1 of 14', 'sure: only the page-word series: ' + JSON.stringify(found.map((s) => [s.texts[0], s.sure])));
  const by = (re) => found.find((s) => re.test(s.texts[0]));
  assert(by(/^i$/)?.pages.join() === '1,2,3', 'roman');
  assert(by(/^Page 1 of 12$/)?.pages.join() === '4,5,6,7,8,9,10,11,12,13,14' && by(/^Page 1 of 12$/).texts[5] === 'Page 7 of 12', 'page n of m with a skip');
  assert(by(/^ABC000101$/)?.pages.length === 14, 'bates');
  assert(by(/^Page: 1 of 14$/)?.pages.length === 14 && by(/^Page: 1 of 14$/).slot === 'Top left', 'number inside the name header');
  for (const s of found) assert(!s.texts.some((x) => /Confidential|Printed|Count|appendix|Doe|^(7|3|19|2|15|1|12|42)$/.test(x)), 'non-numbering found: ' + s.texts);

  // the dialog through the menu
  await t.app.evaluate(({ Menu, BrowserWindow }) => {
    const m = Menu.getApplicationMenu().items.find((x) => x.label === 'Document');
    m.submenu.items.find((i) => i.label === 'Remove Page Numbers…').click(undefined, BrowserWindow.getAllWindows()[0]);
  });
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 60000 });
  await t.eval(() => window.__ls.pnReview.done());
  const count = () => t.eval(() => document.querySelector('#modal-root .pn-count').textContent);
  const tick = async (src) => {
    await t.eval((src) => {
      const row = [...document.querySelectorAll('#modal-root [data-serie]')].find((r) => new RegExp(src).test(r.textContent));
      const cb = row.querySelector('[data-series]');
      cb.checked = true;
      cb.dispatchEvent(new Event('change'));
    }, src);
    await t.eval(() => window.__ls.pnReview.done());
  };
  assert(/Nothing is ticked/.test(await count()), await count());
  const groups = await t.eval(() => [...document.querySelectorAll('#modal-root .pn-group, #modal-root [data-serie]')].map((e) => (e.matches('.pn-group') ? '# ' + e.textContent : e.textContent.slice(0, 40))));
  assert(groups[0] === '# Looks like page numbering' && groups.indexOf('# Other repeating numbers') === 3, 'groups: ' + groups.join(' / '));
  await tick('“Page 1 of 12”');
  await tick('“Page: 1 of 14”');
  assert(/Will remove 25 numbers on 14 pages/.test(await count()), await count());
  // the maybe rows say what they are: pattern, place, pages, samples
  const rows = await t.eval(() => [...document.querySelectorAll('#modal-root [data-serie]')].map((r) => r.textContent));
  assert(rows.some((r) => /Bottom right: ABC \+ 6 digits/.test(r) && /14 pages \(p\. 1–14\): p\. 1 “ABC000101”, p\. 2 “ABC000102”/.test(r)), 'Bates row: ' + rows.join(' / '));
  assert(rows.some((r) => /Bottom center: roman/.test(r)), 'roman row');
  await tick('ABC000101');
  await t.win.waitForTimeout(100);
  assert(/Will remove 39 numbers on 14 pages/.test(await count()), await count());
  // pages 1-13 only
  await t.eval(() => {
    const el = document.querySelector('#modal-root [data-k="to"]');
    el.value = '13';
    el.dispatchEvent(new Event('input'));
  });
  assert(/Will remove 36 numbers on 13 pages/.test(await count()), await count());
  // highlights on page 2, then a click on its Bates highlight leaves that one
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[1], false));
  await t.win.waitForTimeout(400);
  const px = await t.eval(() => {
    const a = window.__ls, p = a.doc.pages[1], v = a.views.get(p), s = v.overlay.width / p.width;
    const y0 = Math.round((p.height - 100) * s), W = v.overlay.width;
    const d = v.overlay.getContext('2d').getImageData(0, y0, W, v.overlay.height - y0).data;
    const at = (x, y) => { const i = ((Math.round(y * s) - y0) * W + Math.round(x * s)) * 4; return [...d.slice(i, i + 4)]; };
    return { bates: at(p.width - 60, p.height - 26), cell: at(203, p.height - 84) };
  });
  assert(px.bates[3] > 50 && px.bates[0] > 200 && px.cell[3] === 0, 'highlights: ' + JSON.stringify(px));
  await t.win.screenshot({ path: OUT + 'p191_review.png' });
  const c = await t.pt(1, 612 - 70, 792 - 26);
  await t.win.mouse.click(c.x, c.y);
  await t.win.waitForTimeout(200);
  assert(/Will remove 35 numbers on 13 pages/.test(await count()), 'click on a highlight: ' + (await count()));
  assert(await t.eval(() => !!document.querySelector('#modal-root .pn-dialog')), 'a click on the page closed the dialog');
  await t.win.click('#modal-root .modal-actions .btn.primary');
  await t.idle();
  const res = await t.eval(() => ({ r: window.__ls.pnLastRemove, layers: window.__ls.doc.pages.map((p) => p.layers.length) }));
  console.log('removed', res);
  assert(res.r.removed === 35 && !res.r.textStays && !res.r.refused && !res.r.changed, 'removed: ' + JSON.stringify(res.r));

  const out = OUT + 'p191.pdf';
  await t.save(out);
  const pages = pdftext(out).split('\f');
  for (let i = 0; i < 13; i++) {
    const p = pages[i];
    assert(!/Page \d+ of 12/.test(p) && !/Page: \d+ of 14/.test(p), `page ${i + 1} still has numbers:\n${p.slice(-200)}`);
    assert(i === 1 ? /ABC000102/.test(p) : !/ABC0001/.test(p), `page ${i + 1} Bates`);
    assert(/Confidential/.test(p) && /Printed 11\/20\/2026/.test(p) && /Room 12/.test(p) && /\b42\b/.test(p) && /Doe, Jane \(123\) -/.test(p), `page ${i + 1} lost other text`);
  }
  assert(/\bii\b/.test(pages[1]) && /Count\s+3/.test(pages[1]), 'unchecked roman numeral or the table cell was removed');
  assert(/Page 9 of the appendix/.test(pages[9]), 'body text with a number was removed');
  assert(/Page 12 of 12/.test(pages[13]) && /ABC000114/.test(pages[13]), 'page 14 is outside the range');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert((await t.eval(() => window.__ls.doc.pages.every((p) => !p.layers.length))), 'one undo step');
  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p191 ok');
};
