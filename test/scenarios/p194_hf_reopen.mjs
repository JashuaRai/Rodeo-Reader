// Header & Footer stamps after save and reopen: they are page text now, with
// no marker in the file (finding stamps again waits for the text writer to
// tag their content). Header & Footer offers no set; Remove Page Numbers
// finds the "Page N of 14" stamps as a sure series, the user-rotated page's
// too, and removes them with everything else left in place.
import { execFileSync } from 'node:child_process';
import { pdftext, py } from '../pdfcheck.mjs';
// each page's text in content order, spaces collapsed
const raw = (f) => execFileSync('pdftotext', ['-raw', f, '-']).toString().split('\f').slice(0, -1).map((x) => x.replace(/\s+/g, ' ').trim());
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
const info = (f) => py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);print(json.dumps(sorted(str(k) for k in p.docinfo.keys())))`, f);

export default async ({ launch, OUT }) => {
  let t = await launch('test/fixtures/pn_vector.pdf');
  // page 2 turned by the user before stamping
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[1], false));
  await t.eval(() => window.__ls.run('rotatePage'));
  await t.idle();
  await t.eval(() => window.__ls.features.pagenumbers.applySet({ slots: { bc: 'Page {page} of {total}' }, margins: { top: 0.5, bottom: 1, left: 0.75, right: 0.75 } }));
  await t.idle();
  const a = OUT + 'p194_a.pdf', flat = OUT + 'p194_flat.pdf';
  await t.save(a);
  await t.save(flat, true);
  await t.close();
  for (const f of [a, flat]) assert(!info(f).some((k) => /Lasso/i.test(k)), 'a private marker was written: ' + info(f));

  t = await launch(a);
  await t.idle();
  await t.eval(() => window.__ls.run('hf.dialog'));
  await t.win.waitForSelector('#modal-root .pn-dialog');
  const btns = await t.eval(() => [...document.querySelectorAll('#modal-root .modal-actions .btn')].map((b) => b.textContent).join());
  assert(btns === 'Cancel,Apply', 'a set was offered after reopening: ' + btns);
  await t.eval(() => document.querySelector('#modal-root .modal-actions .btn').click());
  await t.idle();
  await t.eval(() => window.__ls.run('hf.removeNumbers'));
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 60000 });
  await t.eval(() => window.__ls.pnReview.done());
  assert((await t.eval(() => window.__ls.pnReview.selected().length)) === 0, 'something was pre-checked');
  await tickLikely(t);
  const sel = await t.eval(() => window.__ls.pnReview.selected().map((c) => c.text));
  const selAt = await t.eval(() => window.__ls.pnReview.selected().map((c) => [window.__ls.doc.pages.indexOf(c.pg), c.text]));
  const stamps = sel.filter((x) => / of 14$/.test(x) && !/:/.test(x));
  console.log('selected', sel.length, stamps.length);
  assert(stamps.length === 14 && stamps.every((x, i) => x === `Page ${i + 1} of 14`), 'stamps not all found: ' + stamps);
  await t.win.click('#modal-root .modal-actions .btn.primary');
  await t.idle();
  const r = await t.eval(() => window.__ls.pnLastRemove);
  assert(r.removed === sel.length && !r.refused && !r.textStays, 'removed: ' + JSON.stringify(r));
  const b = OUT + 'p194_b.pdf';
  await t.save(b);
  const txt = pdftext(b);
  assert(!/Page \d+ of 14\b/.test(txt.replace(/Page: \d+ of 14/g, '')) && /Doe, Jane/.test(txt) && /Room 12/.test(txt) && /Confidential/.test(txt), 'stamps still in the text, or other text lost');
  // page by page, the text is exactly what it was without the numbers
  // removed (the stamp and every other ticked number on that page)
  const was = raw(a), now = raw(b);
  assert(was.length === 14 && now.length === 14, 'pages: ' + now.length);
  for (let i = 0; i < 14; i++) {
    const want = selAt.filter(([p]) => p === i).reduce((x, [, text]) => x.replace(text, ' '), was[i]).replace(/\s+/g, ' ').trim();
    assert(was[i].includes(`Page ${i + 1} of 14`) && now[i] === want, `p194 page ${i + 1} text:\n${was[i]}\n${now[i]}`);
  }
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  console.log('p194 ok');
};
