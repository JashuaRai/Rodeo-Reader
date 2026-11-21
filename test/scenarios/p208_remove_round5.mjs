// Remove Page Numbers, review round 5.
// Scans: a number is removed only when it stands alone. A detached black or
// muted-blue mark beside it, a black rule touching a digit, a pale rule under
// it: refused, and each saved page renders (Poppler) exactly as before. A
// number with nothing near it: removed, nothing of it left (app and Poppler).
// Text: a lowercase hidden copy elsewhere in the strip keeps the number in
// the file (reported so); a tiny turned "X" over a scanned number found by
// "Look harder" stays in the file; a number six forms deep or in an operator
// split across two streams, or on a page with inline image data Save can't
// read, is reported as still present, as Save leaves it.
import { execFileSync } from 'node:child_process';
import { py } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const raw = (f) => execFileSync('pdftotext', ['-raw', f, '-']).toString().split('\f').slice(0, 3).map((x) => x.replace(/\s+/g, ' ').trim());
// pixels of page p differing between two PDFs (Poppler, 144 dpi), and dark pixels in a unit rect of the second
const differing = (a, b, p) => py(`import io,subprocess,sys,json;from PIL import Image;import numpy as np
r=lambda f:np.asarray(Image.open(io.BytesIO(subprocess.check_output(['pdftoppm','-r','144','-f',sys.argv[3],'-l',sys.argv[3],'-png',f]))).convert('RGB')).astype(int)
A,B=r(sys.argv[1]),r(sys.argv[2]);print(json.dumps(int((np.abs(A-B).max(axis=2)>0).sum())))`, a, b, String(p));
const darkIn = (f, p, [x, y, w, h]) => py(`import io,subprocess,sys,json;from PIL import Image;import numpy as np
im=np.asarray(Image.open(io.BytesIO(subprocess.check_output(['pdftoppm','-r','144','-f',sys.argv[2],'-l',sys.argv[2],'-png',sys.argv[1]]))).convert('L'))
x,y,w,h=[int(float(v)*2) for v in sys.argv[3:7]];print(json.dumps(int((im[y:y+h,x:x+w]<140).sum())))`, f, String(p), String(x), String(y), String(w), String(h));

async function tickRemove(launch, OUT, name, { harder = false } = {}) {
  const t = await launch(`test/fixtures/${name}.pdf`);
  await t.eval(() => window.__ls.run('hf.removeNumbers'));
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 60000 });
  await t.eval(() => window.__ls.pnReview.done());
  if (harder) {
    await t.eval(() => document.querySelector('#modal-root .pn-dialog .btn[title^="Also read"]').click());
    await t.win.waitForFunction(() => window.__ls.pnReview.job.rastered && window.__ls.pnReview.job.stage === 'ready', null, { timeout: 120000 });
  }
  await t.eval(() => {
    const row = [...document.querySelectorAll('#modal-root [data-serie]')].find((r) => /“Page 1 of 3”/.test(r.textContent));
    const cb = row.querySelector('[data-series]');
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
  });
  await t.eval(() => window.__ls.pnReview.done());
  const items = await t.eval(() => window.__ls.pnReview.series.flatMap((s) => s.items.map((c) => ({ page: window.__ls.doc.pages.indexOf(c.pg) + 1, text: c.text, src: c.src, exact: c.exact, why: c.why, box: [c.x, c.y, c.w, c.h] }))));
  const enabled = await t.eval(() => !document.querySelector('#modal-root .modal-actions .btn.primary').disabled);
  if (enabled) await t.win.click('#modal-root .modal-actions .btn.primary');
  else await t.eval(() => document.querySelector('#modal-root .modal-actions .btn').click());
  await t.idle();
  const r = enabled ? await t.eval(() => window.__ls.pnLastRemove) : { removed: 0, textStays: 0 };
  const toast = await t.eval(() => document.getElementById('toast').textContent);
  const out = OUT + `p208_${name}.pdf`;
  await t.save(out);
  // (pdf.js warns about pn5_inline's damaged image data, as it should)
  const errs = t.errors().filter((e) => !(name === 'pn5_inline' && /^\[warning\] Warning: getOperatorList/.test(e)));
  await t.close();
  assert(!errs.length, `${name}: console errors: ${errs.join('\n')}`);
  console.log(name, JSON.stringify(r), JSON.stringify(items.map((c) => [c.page, c.src, c.exact, c.why])));
  return { items, r, toast, out };
}

export default async ({ launch, OUT }) => {
  // not alone: refused, every saved pixel as before
  for (const name of ['pn5_blackstamp', 'pn5_bluestamp', 'pn5_darkocr', 'pn5_faintrule']) {
    const { items, out } = await tickRemove(launch, OUT, name);
    // (the rule through pn5_darkocr's page 1 makes the recognizer misread "of":
    // refused as not matching, which is as safe)
    const ok = (c) => !c.exact && (/other marks are next to the number/.test(c.why) || (name === 'pn5_darkocr' && /printed text here doesn't match/.test(c.why)));
    assert(items.length === 3 && items.every(ok) && items.some((c) => /other marks/.test(c.why)), `${name}: not refused: ${JSON.stringify(items)}`);
    for (let p = 1; p <= 3; p++) {
      const n = differing(`test/fixtures/${name}.pdf`, out, p);
      assert(n === 0, `${name} p${p}: ${n} pixels changed`);
    }
  }
  // the pixel rule on its own: a reader that misses the stamp ("1." read as
  // "1", each character placed) still gets the number refused
  for (const name of ['pn5_blackstamp', 'pn5_bluestamp']) {
    const t = await launch(`test/fixtures/${name}.pdf`);
    const r = await t.eval(async () => {
      const f = window.__ls.features, real = f.host;
      const box = (cs) => { const x = Math.min(...cs.map((c) => c.x)), y = Math.min(...cs.map((c) => c.y)); return { x, y, w: Math.max(...cs.map((c) => c.x + c.w)) - x, h: Math.max(...cs.map((c) => c.y + c.h)) - y }; };
      f.host = { ...real, ocr: async (png) => {
        const o = await real.ocr(png);
        for (const l of o?.lines || []) {
          for (const w of l.words || []) if (/^\d\.$/.test(w.text)) (w.text = w.text[0]), (w.chars = w.chars.slice(0, 1)), Object.assign(w, box(w.chars));
          l.text = l.text.replace(/(\d)\. /, '$1 ');
        }
        return o;
      } };
      const { series } = await f.pagenumbers.scan();
      return series.flatMap((s) => s.items.map((c) => ({ exact: c.exact, why: c.why, placed: c.chars?.map((x) => x.text).join('') })));
    });
    assert(r.length === 3 && r.every((c) => c.placed && !c.exact && /other marks are next to the number/.test(c.why)), `${name}, blind reader: ${JSON.stringify(r)}`);
    await t.close();
  }
  // alone: removed, nothing of it left
  {
    const { items, r, out } = await tickRemove(launch, OUT, 'pn5_clean');
    assert(items.every((c) => c.exact) && r.removed === 3, 'clean: ' + JSON.stringify(r));
    for (const c of items) assert(darkIn(out, c.page, [c.box[0] - 4, c.box[1] - 4, c.box[2] + 8, c.box[3] + 8]) === 0, `clean p${c.page}: Poppler still draws the number`);
  }
  // a lowercase hidden copy elsewhere in the strip
  {
    const { r, toast, out } = await tickRemove(launch, OUT, 'pn5_partly');
    const kept = raw(out).filter((x, i) => x.includes(`page ${i + 1} of 3`)).length;
    assert(r.removed === 0 && r.textStays === 3 && kept === 3 && /still present as text/.test(toast), 'partly: ' + JSON.stringify(r) + ' kept ' + kept);
  }
  // a turned "X" over the scanned P, found with Look harder
  {
    const { r, out } = await tickRemove(launch, OUT, 'pn5_lookharder', { harder: true });
    const xs = raw(out).filter((x) => /\bX\b/.test(x)).length;
    assert(xs === 3, `lookharder: the X went from ${3 - xs} pages (${JSON.stringify(r)})`);
  }
  // six forms deep; an operator split across two streams
  // (and a page whose inline image data Save can't read: its text left as it was)
  for (const name of ['pn5_deepform', 'pn5_split', 'pn5_inline']) {
    const { r, toast, out } = await tickRemove(launch, OUT, name);
    const kept = raw(out).filter((x, i) => x.includes(`Page ${i + 1} of 3`)).length;
    assert(r.removed === 3 - kept && r.textStays === kept && kept === 3 && /still present as text/.test(toast), `${name}: reported ${JSON.stringify(r)}, ${kept} still in the text`);
  }
  console.log('p208 ok');
};
