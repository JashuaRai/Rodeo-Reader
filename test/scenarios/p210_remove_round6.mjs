// Remove Page Numbers, review round 6.
// - A copy of the footer turned 5 degrees in the same strip counts as a copy:
//   what is reported is what the saved text holds.
// - Scans: the fill is judged against the paper at a tight band. A rule 8
//   levels off the paper through the number, and a gray mark touching its
//   digit: refused, every saved page as it was (Poppler).
// - The break matrix (pn6_break): rules through, under and beside the number
//   and marks touching each side of the digit or between two glyphs, 5 to 40
//   levels off the paper; a clean page, cream paper, a shadow. Wherever a
//   number was removed, the saved page equals the original outside the
//   number's footprint (what the patch may change) and at every pixel of the
//   marks; the clean and cream pages are removed, nothing of them left.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { py } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const raw = (f) => execFileSync('pdftotext', ['-raw', f, '-']).toString().split('\f').slice(0, 3).map((x) => x.replace(/\s+/g, ' ').trim());
const differing = (a, b, p) => py(`import io,subprocess,sys,json;from PIL import Image;import numpy as np
r=lambda f:np.asarray(Image.open(io.BytesIO(subprocess.check_output(['pdftoppm','-r','144','-f',sys.argv[3],'-l',sys.argv[3],'-png',f]))).convert('RGB')).astype(int)
A,B=r(sys.argv[1]),r(sys.argv[2]);print(json.dumps(int((np.abs(A-B).max(axis=2)>0).sum())))`, a, b, String(p));

async function tickRemove(launch, OUT, name, re) {
  const t = await launch(`test/fixtures/${name}.pdf`);
  await t.eval(() => window.__ls.run('hf.removeNumbers'));
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 60000 });
  await t.eval(() => window.__ls.pnReview.done());
  await t.eval((src) => {
    const row = [...document.querySelectorAll('#modal-root [data-serie]')].find((r) => new RegExp(src).test(r.textContent));
    const cb = row.querySelector('[data-series]');
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
  }, re.source);
  await t.eval(() => window.__ls.pnReview.done());
  const items = await t.eval(() => window.__ls.pnReview.series.flatMap((s) => s.items.map((c) => ({ page: window.__ls.doc.pages.indexOf(c.pg) + 1, exact: c.exact, why: c.why }))));
  const enabled = await t.eval(() => !document.querySelector('#modal-root .modal-actions .btn.primary').disabled);
  if (enabled) await t.win.click('#modal-root .modal-actions .btn.primary');
  else await t.eval(() => document.querySelector('#modal-root .modal-actions .btn').click());
  await t.idle();
  const r = enabled ? await t.eval(() => window.__ls.pnLastRemove) : null;
  const toast = await t.eval(() => document.getElementById('toast').textContent);
  const out = OUT + `p210_${name}.pdf`;
  await t.save(out);
  assert(!t.errors().length, `${name}: console errors: ${t.errors().join('\n')}`);
  await t.close();
  console.log(name, JSON.stringify(r), JSON.stringify(items));
  return { items, r, toast, out };
}

export default async ({ launch, OUT }) => {
  // the turned copy
  {
    const { r, toast, out } = await tickRemove(launch, OUT, 'pn6_rotcopy', /“Page 1 of 3”/);
    const kept = raw(out).filter((x, i) => new RegExp(`page ${i + 1} of 3`, 'i').test(x)).length;
    assert(r.removed === 3 - kept && r.textStays === kept && (!kept || /still present as text/.test(toast)), `rotcopy: reported ${JSON.stringify(r)}, ${kept} pages still hold the number as text`);
  }
  // faint things on or through the number: refused, every saved pixel as before
  for (const name of ['pn6_faintconn', 'pn6_faintmark']) {
    const { items, out } = await tickRemove(launch, OUT, name, /“Page 1 of 3”/);
    assert(items.length === 3 && items.every((c) => !c.exact && /other marks are next to the number/.test(c.why)), `${name}: not refused: ${JSON.stringify(items)}`);
    for (let p = 1; p <= 3; p++) {
      const n = differing(`test/fixtures/${name}.pdf`, out, p);
      assert(n === 0, `${name} p${p}: ${n} pixels changed`);
    }
  }
  // the break matrix
  const t = await launch('test/fixtures/pn6_break.pdf', { timeout: 300000 });
  const found = await t.eval(async () => {
    const { series } = await window.__ls.features.pagenumbers.scan();
    window.__items = series.flatMap((s) => s.items);
    // each removable item's footprint, run-length coded rows at the plan's scale
    return window.__items.map((c) => {
      const out = { page: window.__ls.doc.pages.indexOf(c.pg) + 1, text: c.text, exact: !!c.exact, why: c.why, box: [c.x, c.y, c.w, c.h] };
      const pl = c.plan;
      if (c.exact && pl?.kind === 'raster') {
        const runs = [];
        for (let y = 0; y < pl.px.h; y++) for (let x = 0; x < pl.px.w; x++) if (pl.foot[y * pl.px.w + x] > 4) runs.push(pl.px.x + x, pl.px.y + y);
        Object.assign(out, { s: pl.s, foot: runs });
      }
      return out;
    });
  });
  const r = await t.eval(() => window.__ls.features.pagenumbers.remove(window.__items.filter((c) => c.exact && c.plan)));
  await t.idle();
  const out = OUT + 'p210_break.pdf';
  await t.save(out);
  assert(!t.errors().length, 'break: console errors: ' + t.errors().join('\n'));
  await t.close();
  const pages = new Map();
  for (const c of found) if (/of 35/.test(c.text)) pages.set(c.page, c);
  console.log('break: found', pages.size, 'removed', r.removed, 'refused', [...pages.values()].filter((c) => !c.exact).map((c) => c.page).join(','));
  for (const c of pages.values()) assert(!c.exact || c.s === 3, `break p${c.page}: plan scale ${c.s}`);
  // (pages, footprints at 216 dpi, as pixel pairs)
  const spec = OUT + 'p210_break.json';
  writeFileSync(spec, JSON.stringify([...pages.values()].map((c) => [c.page, c.exact, c.foot || [], c.box])));
  const bad = py(`import io,subprocess,sys,json;from PIL import Image;import numpy as np
r=lambda f,p:np.asarray(Image.open(io.BytesIO(subprocess.check_output(['pdftoppm','-r','216','-f',str(p),'-l',str(p),'-png',f]))).convert('RGB')).astype(int)
bad=[]
for page,exact,foot,box in json.load(open(sys.argv[3])):
  A,B,M=r(sys.argv[1],page),r(sys.argv[2],page),r(sys.argv[4],page)
  diff=np.abs(A-B).max(axis=2)>0
  if not exact:
    if diff.sum(): bad.append([page,'refused but changed',int(diff.sum())])
    continue
  F=np.zeros(diff.shape,bool)
  xs,ys=np.array(foot[0::2]),np.array(foot[1::2])
  F[ys,xs]=True
  outside=int((diff&~F).sum()); marks=M.min(axis=2)<255; onmark=int((diff&marks).sum())
  x,y,w,h=[int(v*3) for v in box]; left=int((B[y-6:y+h+6,x-6:x+w+6].min(axis=2)<128).sum())
  if outside or onmark or left: bad.append([page,'outside footprint',outside,'on the marks',onmark,'dark left',left])
print(json.dumps(bad))`, 'test/fixtures/pn6_break.pdf', out, spec, 'test/fixtures/pn6_break_marks.pdf');
  console.log('break: problems', JSON.stringify(bad));
  assert(pages.size === 35, 'break: not every page found: ' + [...pages.keys()].sort((a, b) => a - b).join(','));
  assert(pages.get(33).exact && pages.get(34).exact, 'break: the clean and cream pages must be removed: ' + JSON.stringify([pages.get(33).why, pages.get(34).why]));
  assert(!bad.length, 'break: ' + JSON.stringify(bad));
  console.log('p210 ok');
};
