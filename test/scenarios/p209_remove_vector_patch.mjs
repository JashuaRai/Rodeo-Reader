// A vector number's patch covers only its glyphs' own ink: the page's artwork
// around them is never repainted. A rule just under the number (its "g"
// reaching the rule) keeps its thickness, and the turned footer of pn3_tilt
// (page 4) keeps its "DOSE 5MG": each saved page, drawn by Poppler, matches a
// reference drawn without the number (within a few pixels where the glyphs'
// own ink touched the rule: 630 differed when the patch repainted around them).
import { py } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
// page p of two PDFs at 216 dpi: pixels that differ, and dark pixels of each in a crop (px)
const compare = (a, b, p, crop) => py(`import io,subprocess,sys,json;from PIL import Image;import numpy as np
r=lambda f:np.asarray(Image.open(io.BytesIO(subprocess.check_output(['pdftoppm','-r','216','-f',sys.argv[3],'-l',sys.argv[3],'-png',f]))).convert('L')).astype(int)
A,B=r(sys.argv[1]),r(sys.argv[2]);x0,x1,y0,y1=[int(v) for v in sys.argv[4:8]]
print(json.dumps([int((A!=B).sum()),int((A[y0:y1,x0:x1]<128).sum()),int((B[y0:y1,x0:x1]<128).sum())]))`, a, b, String(p), ...crop.map(String));

async function remove(launch, OUT, name, harder) {
  const t = await launch(`test/fixtures/${name}.pdf`);
  await t.eval(() => window.__ls.run('hf.removeNumbers'));
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 60000 });
  await t.eval(() => window.__ls.pnReview.done());
  if (harder) {
    await t.eval(() => document.querySelector('#modal-root .pn-dialog .btn[title^="Also read"]').click());
    await t.win.waitForFunction(() => window.__ls.pnReview.job.rastered && window.__ls.pnReview.job.stage === 'ready', null, { timeout: 120000 });
  }
  await t.eval(() => {
    const row = [...document.querySelectorAll('#modal-root [data-serie]')].find((r) => /“Page:? 1 of \d”/.test(r.textContent));
    const cb = row.querySelector('[data-series]');
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
  });
  await t.eval(() => window.__ls.pnReview.done());
  await t.win.click('#modal-root .modal-actions .btn.primary');
  await t.idle();
  const r = await t.eval(() => window.__ls.pnLastRemove);
  const out = OUT + `p209_${name}.pdf`;
  await t.save(out);
  assert(!t.errors().length, `${name}: console errors: ${t.errors().join('\n')}`);
  await t.close();
  return { r, out };
}

export default async ({ launch, OUT }) => {
  {
    const { r, out } = await remove(launch, OUT, 'pn5_tight');
    assert(r.removed === 3, 'tight: ' + JSON.stringify(r));
    for (let p = 1; p <= 3; p++) {
      // the rule (y 44.6 pt, 0.8 pt thick, x 216-396 pt), at 216 dpi
      const [diff, want, got] = compare('test/fixtures/pn5_tight_ref.pdf', out, p, [648, 1188, 2236, 2248]);
      console.log('tight', p, diff, want, got);
      assert(Math.abs(got - want) <= 30 && diff <= 60, `tight p${p}: the rule changed (${want} -> ${got} dark pixels; ${diff} pixels differ from the reference)`);
    }
  }
  {
    const { r, out } = await remove(launch, OUT, 'pn3_tilt', true);
    assert(r.removed === 6, 'tilt: ' + JSON.stringify(r));
    for (let p = 1; p <= 6; p++) {
      const [diff] = compare('test/fixtures/pn5_tilt_ref.pdf', out, p, [0, 1, 0, 1]);
      assert(diff === 0, `tilt p${p}: ${diff} pixels differ from the page drawn without its number`);
    }
  }
  console.log('p209 ok');
};
