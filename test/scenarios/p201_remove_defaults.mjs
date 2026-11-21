// Remove Page Numbers on the review-round-2 packets, with nothing pre-checked
// and the user ticking what is listed as "Looks like page numbering": only
// "Page N" / "Page N of M" chains are listed there, so MRNs,
// Bates-style stamps, table values, dilution fractions and a "1 of 1" form
// field are all still in the saved text; a page-number phrase inside a longer
// footer goes and its neighbours stay; a character outside the BMP earlier in
// the line doesn't shift what is removed.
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

// open, run the dialog through the menu, accept the defaults, save
async function accept(launch, OUT, name) {
  const t = await launch(`test/fixtures/${name}.pdf`);
  await t.app.evaluate(({ Menu, BrowserWindow }) => {
    const m = Menu.getApplicationMenu().items.find((x) => x.label === 'Document');
    m.submenu.items.find((i) => i.label === 'Remove Page Numbers…').click(undefined, BrowserWindow.getAllWindows()[0]);
  });
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 120000 });
  await t.eval(() => window.__ls.pnReview.done());
  assert((await t.eval(() => window.__ls.pnReview.selected().length)) === 0, `${name}: something was pre-checked`);
  // the user ticks what is listed as looking like page numbering
  await tickLikely(t);
  const info = await t.eval(() => ({ count: document.querySelector('#modal-root .pn-count').textContent, selected: window.__ls.pnReview.selected().map((c) => c.text) }));
  const enabled = await t.eval(() => !document.querySelector('#modal-root .modal-actions .btn.primary').disabled);
  if (enabled) await t.win.click('#modal-root .modal-actions .btn.primary');
  else await t.eval(() => document.querySelector('#modal-root .modal-actions .btn').click());
  await t.idle();
  const out = OUT + `p201_${name}.pdf`;
  await t.save(out);
  const errs = t.errors();
  await t.close();
  assert(!errs.length, `${name}: console errors: ${errs.join('\n')}`);
  console.log(name, info.selected.length, 'pre-selected:', info.selected.slice(0, 4).join(' | '));
  return { info, pages: pdftext(out).split('\f') };
}

export default async ({ launch, OUT }) => {
  let r = await accept(launch, OUT, 'pn2_records');
  assert(r.info.selected.length === 9 && r.info.selected.every((x) => /^Page \d of 9$/.test(x)), 'records: pre-selected ' + r.info.selected);
  for (let p = 1; p <= 9; p++) {
    const x = r.pages[p - 1];
    for (const s of [`MRN 00${12340 + p}`, `BATES${String(100 + p).padStart(6, '0')}`, `Room ${100 + p}`, `Bed ${100 + p}`, `Unit ${100 + p}`, `Account ${100 + p}`, 'Printed 11/20/2026 14:32', 'MRN 0012345', 'Phone (555) 010-0100']) assert(x.includes(s), `records p${p} lost "${s}"`);
    assert(!x.includes(`Page ${p} of 9`), `records p${p} kept its page number`);
  }

  r = await accept(launch, OUT, 'pn2_mar');
  assert(r.info.selected.length === 0, 'mar: pre-selected ' + r.info.selected);
  for (let p = 1; p <= 6; p++) assert((r.pages[p - 1].match(new RegExp(`\\b${100 + p}\\b`, 'g')) || []).length === 2, `mar p${p} lost a table value`);

  r = await accept(launch, OUT, 'pn2_labratio');
  assert(r.info.selected.length === 0, 'lab-ratio: pre-selected ' + r.info.selected);
  for (let p = 1; p <= 6; p++) assert(r.pages[p - 1].includes(`${p}/8`) && r.pages[p - 1].includes('Dilution'), `lab-ratio p${p} lost its dilution`);

  r = await accept(launch, OUT, 'pn2_packet');
  assert(r.info.selected.length === 9 && r.info.selected.every((x) => /^Page [123] of 3$/.test(x)), 'packet: pre-selected ' + r.info.selected);
  for (let p = 1; p <= 9; p++) {
    const x = r.pages[p - 1];
    assert(!/Page [123] of 3/.test(x) && x.includes(`CASE${String(p).padStart(6, '0')}`) && x.includes('Preserve signature'), `packet p${p}`);
    if (p === 4) assert(x.includes('1 of 1'), 'packet p4 lost its "1 of 1" form field');
    if (p >= 5) assert(x.includes(`${(p - 5) % 3 + 1} of 3`), `packet p${p} lost its top "N of 3"`);
  }

  r = await accept(launch, OUT, 'pn2_middle');
  assert(r.info.selected.join('|') === 'Page 1 of 3|Page 2 of 3|Page 3 of 3', 'middle: pre-selected ' + r.info.selected);
  for (let p = 1; p <= 3; p++) {
    const x = r.pages[p - 1];
    assert(!x.includes(`Page ${p} of 3`) && x.includes('Printed 11/20/2026 14:32') && x.includes('MRN 0012345'), `middle p${p}: ${x.slice(0, 120)}`);
  }

  r = await accept(launch, OUT, 'pn2_nonbmp');
  for (let p = 1; p <= 3; p++) {
    const x = r.pages[p - 1].replace(/\s+/g, ' ');
    assert(x.includes('DOSE 5MG') && !/Page|of 3/.test(x) && !/5MG\s+P\b/.test(x), `nonbmp p${p}: ${x.slice(0, 80)}`);
  }
  console.log('p201 ok');
};
