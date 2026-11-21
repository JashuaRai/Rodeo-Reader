// Remove Page Numbers refuses or reports what it can't do exactly:
// - a stale invisible OCR layer ("Page N of 3") over printed "DOSE 5MG": the
//   pixels don't read as that number, so nothing is offered, the dose stays;
// - a page number in a form painted twice (footer and body): Save rewrites a
//   copy for the edited use, so the footer number goes from the text and the
//   body copy stays, and the count says so;
// - a page number whose patch would touch a link: refused, the link stays.
import { execFileSync } from 'node:child_process';
import { pdftext, py } from '../pdfcheck.mjs';
// each page's words with their boxes (Poppler), rounded to 0.01 pt
const words = (f) => execFileSync('pdftotext', ['-bbox', f, '-']).toString().split('<page ').slice(1).map((pg) =>
  [...pg.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)].map((m) => [m[5], ...m.slice(1, 5).map((v) => (+v).toFixed(2))].join(' ')));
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

async function review(launch, name) {
  const t = await launch(`test/fixtures/${name}.pdf`);
  await t.app.evaluate(({ Menu, BrowserWindow }) => {
    const m = Menu.getApplicationMenu().items.find((x) => x.label === 'Document');
    m.submenu.items.find((i) => i.label === 'Remove Page Numbers…').click(undefined, BrowserWindow.getAllWindows()[0]);
  });
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 120000 });
  await t.eval(() => window.__ls.pnReview.done());
  await tickLikely(t);
  const info = await t.eval(() => ({ count: document.querySelector('#modal-root .pn-count').textContent, selected: window.__ls.pnReview.selected().length, items: window.__ls.pnReview.series.flatMap((s) => s.items.map((c) => ({ text: c.text, exact: c.exact, why: c.why }))) }));
  console.log(name, JSON.stringify(info).slice(0, 300));
  return { t, info };
}
const finish = async (t, OUT, name) => {
  const enabled = await t.eval(() => !document.querySelector('#modal-root .modal-actions .btn.primary').disabled);
  if (enabled) await t.win.click('#modal-root .modal-actions .btn.primary');
  else await t.eval(() => document.querySelector('#modal-root .modal-actions .btn').click());
  await t.idle();
  const out = OUT + `p202_${name}.pdf`;
  await t.save(out);
  return out;
};

export default async ({ launch, OUT }) => {
  // stale OCR text over a printed dose
  let { t, info } = await review(launch, 'pn2_mismatch');
  assert(info.selected === 0 && info.items.length === 3 && info.items.every((c) => !c.exact && /printed text here doesn't match/.test(c.why)), 'mismatch: ' + JSON.stringify(info));
  let out = await finish(t, OUT, 'mismatch');
  assert(await t.eval(() => window.__ls.doc.pages.every((p) => !p.layers.length)), 'mismatch: something was erased');
  assert(JSON.stringify(words(out)) === JSON.stringify(words('test/fixtures/pn2_mismatch.pdf')), 'mismatch: the text or its place changed');
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  await t.close();

  // a form painted twice (footer and body)
  ({ t, info } = await review(launch, 'pn2_repeat'));
  assert(info.selected === 3, 'repeat: selected ' + info.selected);
  out = await finish(t, OUT, 'repeat');
  const r = await t.eval(() => window.__ls.pnLastRemove);
  const toast = await t.eval(() => document.getElementById('toast').textContent);
  assert(r.removed === 3 && r.textStays === 0 && /Removed 3 page numbers/.test(toast), 'repeat: ' + JSON.stringify(r) + ' ' + toast);
  const pages = pdftext(out).split('\f');
  for (let p = 1; p <= 3; p++) assert((pages[p - 1].match(new RegExp(`Page ${p} of 3`, 'g')) || []).length === 1, `repeat p${p}: the footer number should be gone and the body copy kept`);
  // every other word where it was: the page's words less the footer copy's
  // (the lowest of the two)
  const wasW = words('test/fixtures/pn2_repeat.pdf'), nowW = words(out);
  for (let p = 0; p < 3; p++) {
    const yOf = (w) => +w.split(' ')[2], footer = Math.max(...wasW[p].filter((w) => /^(Page|of|\d)\b/.test(w)).map(yOf));
    const want = wasW[p].filter((w) => !(/^(Page|of|\d) /.test(w) && Math.abs(yOf(w) - footer) < 1));
    assert(JSON.stringify(nowW[p]) === JSON.stringify(want), `repeat p${p + 1} words:\n${wasW[p].join(' | ')}\n${nowW[p].join(' | ')}`);
  }
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  await t.close();

  // a link under the number
  ({ t, info } = await review(launch, 'pn2_linkap'));
  assert(info.selected === 0 && info.items.length === 3 && info.items.every((c) => !c.exact && /overlaps a link or form field/.test(c.why)), 'link: ' + JSON.stringify(info));
  out = await finish(t, OUT, 'linkap');
  const links = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);print(json.dumps([len(pg.get('/Annots',[])) for pg in p.pages]))`, out);
  assert(links.join() === '1,1,1', 'links lost: ' + links);
  assert(pdftext(out).split('\f').slice(0, 3).every((x, i) => x.includes(`Page ${i + 1} of 3`)), 'link: the number went although refused');
  assert(JSON.stringify(words(out)) === JSON.stringify(words('test/fixtures/pn2_linkap.pdf')), 'link: the text or its place changed');
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  console.log('p202 ok');
};
