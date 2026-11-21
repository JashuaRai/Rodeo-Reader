// Save, round 2: Redo replaces the file's old layer only on pages where every text
// show is invisible and in the page's own content (removed with a real tokenizer,
// nothing else touched); other pages keep it and the user is told. The layer runs
// from the page's initial graphics state whatever the content leaves behind (excess
// Q). Words under an object placed on top stay in a normal Save and go in a flattened
// one. A flattened Redo page carries the new result and the page's visible text.
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { py } from '../pdfcheck.mjs';
const root = new URL('../..', import.meta.url).pathname;
const words = (pdf, page) => [...execFileSync('pdftotext', ['-bbox', '-f', String(page), '-l', String(page), pdf, '-']).toString()
  .matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</g)].map((m) => ({ x: +m[1], y: +m[2], w: m[3] - m[1], h: m[4] - m[2], text: m[5] }));
const near = (a, b, d = 6) => Math.abs(a.x + a.w / 2 - (b.x + b.w / 2)) < d && Math.abs(a.y + a.h / 2 - (b.y + b.h / 2)) < d;

// pages: suite page 1's scan with extra content after it (synthetic, pikepdf)
function fixture() {
  const f = `${TMP}p161.pdf`;
  py(`import sys,json,pikepdf
src=pikepdf.open(sys.argv[1]); out=pikepdf.new()
F=pikepdf.Dictionary(Type=pikepdf.Name.Font,Subtype=pikepdf.Name.Type1,BaseFont=pikepdf.Name.Helvetica)
s0=src.pages[0]
C0=b''.join(x.read_bytes() for x in s0.Contents) if isinstance(s0.Contents, pikepdf.Array) else s0.Contents.read_bytes()
def page(extra, forms=None):
    # each page: the scan content plus its extra, and Resources of its own
    out.pages.append(src.pages[0]); p=out.pages[-1]
    p.Contents=out.make_stream(C0+b'\\n'+extra)
    xo=pikepdf.Dictionary({k: v for k, v in p.Resources.XObject.items()})
    if forms: xo.update(forms)
    p.Resources=pikepdf.Dictionary(XObject=xo, Font=pikepdf.Dictionary(F1=F))
# 1: an old invisible layer of stale words only (Redo replaces it); 2: old invisible
# words, then 0 % comment / Tr and a visible word (keeps); 3: an invisible show then a
# visible word on the same line (keeps; the visible word must not move)
# (old words lie over the scan's print, as an old OCR layer does: a flattened file carries
# an invisible word only where the picture shows ink under it)
stale=b'BT 3 Tr /F1 10 Tf 1 0 0 1 72 702 Tm (STALEONE) Tj 1 0 0 1 180 702 Tm (STALETWO) Tj ET'
page(stale)
page(stale+b'\\nBT /F1 12 Tf 0 % a comment\\nTr 1 0 0 1 72 20 Tm (VISIBLEWORD) Tj ET')
page(b'BT /F1 12 Tf 3 Tr 1 0 0 1 80 20 Tm (HIDDENRUN) Tj 0 Tr (MOVEME) Tj ET')
# 4: stale invisible lines two forms deep (keeps)
inner=out.make_stream(b'BT 3 Tr /F1 10 Tf 1 0 0 1 72 702 Tm (DEEPONE) Tj 1 0 0 1 180 702 Tm (DEEPTWO) Tj 60 Tz 1 0 0 1 72 674 Tm (DEEPTHREE) Tj ET', Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Form, BBox=[0,0,612,792], Resources=pikepdf.Dictionary(Font=pikepdf.Dictionary(F1=F)))
outer=out.make_stream(b'/In Do', Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Form, BBox=[0,0,612,792], Resources=pikepdf.Dictionary(XObject=pikepdf.Dictionary(In=inner)))
page(b'/Out Do', {'/Out': outer})
# 5: the content leaves three excess Q and a 100 pt translation behind
page(b'Q Q Q 1 0 0 1 100 0 cm')
out.save(sys.argv[2]); print(json.dumps(1))`, root + 'test/fixtures/ocr_suite.pdf', f);
  return f;
}

export default async ({ launch }) => {
  const f = fixture();
  let t = await launch(f);
  const job = await t.eval(async () => {
    const j = window.__lsOcr.start(window.__ls.doc.pages, { redo: true });
    await j.promise;
    return { ocred: j.ocred, kept: j.kept, failed: j.failed.length, words: window.__ls.doc.pages.map((p) => p.ocr.lines.flatMap((l) => l.words)) };
  });
  console.log('redo:', job.ocred, 'read; kept old layer:', JSON.stringify(job.kept));
  if (job.ocred !== 5 || job.failed) throw new Error('redo run');
  if (!job.kept || job.kept.visible !== 2 || job.kept.forms !== 1) throw new Error('want pages 2, 3 (visible text) and 4 (text in forms) reported as keeping their layer');
  const out = `${TMP}p161_saved.pdf`;
  await t.save(out);
  const pw = [1, 2, 3, 4, 5].map((p) => words(out, p));
  const has = (i, s) => pw[i].some((w) => w.text === s);
  // 1: replaced
  if (has(0, 'STALEONE') || has(0, 'STALETWO')) throw new Error('page 1: old layer not replaced');
  // 2: kept, visible word kept, no new word on top of an old one
  if (!has(1, 'STALEONE') || !has(1, 'VISIBLEWORD')) throw new Error('page 2: the page was edited');
  // 3: the visible word stays where it was
  // (poppler joins the invisible run and the visible word into one word)
  const orig3 = words(f, 3).find((w) => w.text.includes('MOVEME')), now3 = pw[2].find((w) => w.text.includes('MOVEME'));
  console.log('page 3 visible word', orig3?.text, 'x', orig3?.x, '->', now3?.text, now3?.x);
  if (!orig3 || !now3 || now3.text !== orig3.text || Math.abs(now3.x - orig3.x) > 0.5) throw new Error('page 3: visible text moved');
  // 4: kept (forms), and OCR adds nothing on top of the old words
  if (!has(3, 'DEEPONE')) throw new Error('page 4: text inside forms was edited');
  for (const [i, ws] of pw.entries()) {
    const dup = ws.filter((a, k) => ws.some((b, m) => m < k && b.text === a.text && near(a, b, 3)));
    if (dup.length) throw new Error(`page ${i + 1}: words saved twice: ${dup.map((d) => d.text).join(' ')}`);
  }
  // 5: the OCR layer is where OCR read it despite the stream's leftovers
  let worst = 0;
  for (const w of job.words[4]) {
    const hit = pw[4].find((x) => x.text === w.text && near(x, w, 8));
    if (!hit) throw new Error(`page 5: "${w.text}" not where OCR read it`);
    worst = Math.max(worst, Math.abs(hit.x - w.x));
  }
  console.log(`page 5 (excess Q + translation): ${job.words[4].length} words in place, worst x error ${worst.toFixed(2)} pt`);
  if (t.errors().length) throw new Error(t.errors().join('\n'));

  // flattened Redo
  const flat = `${TMP}p161_flat.pdf`;
  await t.save(flat, true);
  // (page 1's old layer was replaced: none of it; pages 2 and 4 kept theirs, so their
  // flattened text has every source word that shows, the old layer's included)
  if (words(flat, 1).some((w) => /^STALE/.test(w.text))) throw new Error('flattened page 1: the replaced layer carried over');
  if (!words(flat, 2).some((w) => w.text === 'STALEONE') || !words(flat, 4).some((w) => w.text === 'DEEPONE')) throw new Error('flattened: a kept old layer was not carried');
  // ...but the page's visible text, still visible, comes over (Redo replaces the old
  // invisible layer, not the page's real text)
  if (!words(flat, 2).some((w) => w.text === 'VISIBLEWORD') || !words(flat, 3).some((w) => /MOVEME/.test(w.text))) throw new Error('flattened Redo lost the visible text');
  // an opaque image object placed over a line (docs/ARCHITECTURE.md "What removes text"):
  // things placed on top don't remove text in page.ocr or a normal Save; a flattened
  // file bakes them in, so there the covered words are gone
  const covered = await t.eval(async () => {
    const p = window.__ls.doc.pages[0], ln = p.ocr.lines[5];
    const { makeCanvas } = await import('./js/raster.js');
    const c = makeCanvas(200, 40), g = c.getContext('2d');
    g.fillStyle = '#204080'; g.fillRect(0, 0, 200, 40);
    await window.__ls.features.addImageObject(c, ln.w + 6, ln.h + 6, { page: p, x: ln.x - 3, y: ln.y - 3 });
    await new Promise((r) => setTimeout(r, 400));
    return { words: ln.words.map((w) => ({ text: w.text, x: w.x, y: w.y, w: w.w, h: w.h })), view: p.ocr.lines.flatMap((l) => l.words).filter((w) => ln.words.includes(w)).length };
  });
  await t.idle();
  console.log('image placed over a line of', covered.words.length, 'words; still in page.ocr:', covered.view);
  if (covered.view !== covered.words.length) throw new Error('an object placed on top removed words from page.ocr');
  for (const [file, flatten] of [[`${TMP}p161_obj.pdf`, false], [`${TMP}p161_obj_flat.pdf`, true]]) {
    await t.save(file, flatten);
    const ws = words(file, 1);
    const left = covered.words.filter((w) => ws.some((x) => x.text === w.text && near(x, w)));
    console.log(`${flatten ? 'flattened' : 'saved'}: ${left.length} of ${covered.words.length} covered words in the text`);
    if (flatten && left.length) throw new Error(`flattened: words under the image survive: ${left.map((w) => w.text).join(' ')}`);
    if (!flatten && left.length !== covered.words.length) throw new Error('normal Save dropped words under an object');
  }
  if (t.errors().length) throw new Error(t.errors().join('\n'));
};
