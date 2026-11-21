// Round 3: what removes text (docs/ARCHITECTURE.md), and the flattened text layer.
// - an object baked into pixels by the remove brush keeps the word it covered gone
// - flattened Redo keeps the page's visible text; carried words sit where their glyphs are
// - inline image data that looks like operators can't move the layer; Redo replaces a layer
//   beside inline images only when every one is read to its exact end
// - Stop during Redo's check adds nothing
// - Redo replaces an OCRmyPDF-style layer (invisible text alone in a form drawn once on
//   one page) and keeps anything less certain
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { py } from '../pdfcheck.mjs';
const root = new URL('../..', import.meta.url).pathname;
const words = (pdf, page) => [...execFileSync('pdftotext', ['-bbox', '-f', String(page), '-l', String(page), pdf, '-']).toString()
  .matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</g)].map((m) => ({ x: +m[1], y: +m[2], w: m[3] - m[1], h: m[4] - m[2], text: m[5] }));
const near = (a, b, d = 6) => Math.abs(a.x + a.w / 2 - (b.x + b.w / 2)) < d && Math.abs(a.y + a.h / 2 - (b.y + b.h / 2)) < d;
const SUITE = root + 'test/fixtures/ocr_suite.pdf';

// pages built on suite page 1's scan (pikepdf). `pages`: python list of (extra content, xobjects)
const build = (name, code) => {
  const f = `${TMP}${name}.pdf`;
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
    return p
def form(body):
    return out.make_stream(body, Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Form, BBox=[0,0,612,792], Resources=pikepdf.Dictionary(Font=pikepdf.Dictionary(F1=F)))
${code}
out.save(sys.argv[2]); print(json.dumps(1))`, SUITE, f);
  return f;
};
const OLD = (y) => `BT 3 Tr /F1 10 Tf 1 0 0 1 300 ${y} Tm (OLDA) Tj 1 0 0 1 360 ${y} Tm (OLDB) Tj ET`;

export default async ({ launch }) => {
  // 1. the remove brush over an image placed on a word bakes the image into pixels:
  //    from then on the word is gone (its original ink doesn't show)
  let t = await launch('test/fixtures/ocr_suite.pdf');
  const brushed = await t.eval(async () => {
    const ls = window.__ls, p = ls.doc.pages[0];
    await window.__lsOcr.start([p]).promise;
    const w = p.ocr.lines.flatMap((l) => l.words).find((x) => x.text === 'safely') || p.ocr.lines[6].words[1];
    const { makeCanvas } = await import('./js/raster.js');
    const c = makeCanvas(80, 50), g = c.getContext('2d');
    g.fillStyle = '#204080'; g.fillRect(0, 0, 80, 50);
    await ls.features.addImageObject(c, w.w + 12, w.h + 12, { page: p, x: w.x - 6, y: w.y - 6 });
    await new Promise((r) => setTimeout(r, 300));
    const under = p.ocr.lines.some((l) => l.words.some((x) => x.text === w.text && Math.abs(x.x - w.x) < 1));
    return { w: { text: w.text, x: w.x, y: w.y, w: w.w, h: w.h }, under };
  });
  console.log(`"${brushed.w.text}" under a placed image: still in page.ocr ${brushed.under}`);
  if (!brushed.under) throw new Error('a placed image removed the word from page.ocr');
  await t.eval(() => { window.__ls.setTool('heal'); window.__ls.features.renderPanel(); });
  await t.eval(() => { const s = document.querySelector('[data-brush-size], input[type=range]'); if (s) { s.value = 4; s.dispatchEvent(new Event('input')); } });
  const W = brushed.w;
  await t.drag(0, [[W.x + 3, W.y + W.h / 2], [W.x + W.w - 3, W.y + W.h / 2]]);
  await t.idle(400);
  const after = await t.eval((w) => {
    const p = window.__ls.doc.pages[0];
    return { layers: p.layers.length, objects: p.objects.length, inOcr: p.ocr.lines.some((l) => l.words.some((x) => x.text === w.text && Math.abs(x.x - w.x) < 1)) };
  }, W);
  console.log('after a remove-brush stroke across it:', JSON.stringify(after));
  if (after.objects) throw new Error('the brush did not bake the image (test setup)');
  if (after.inOcr) throw new Error('the word came back once its cover became pixels');
  for (const [f, flat] of [[`${TMP}p162_brush.pdf`, false], [`${TMP}p162_brush_flat.pdf`, true]]) {
    await t.save(f, flat);
    if (words(f, 1).some((x) => x.text === W.text && near(x, W))) throw new Error(`${flat ? 'flattened' : 'saved'}: the covered word is in the text`);
  }
  await t.close();

  // 2. flattened Redo keeps a visible vector letterhead; 3. carried words sit where their
  //    glyphs are (one 24 pt show with narrow and wide glyphs)
  const f2 = build('p162_vector', `
page(b'BT /F1 18 Tf 1 0 0 1 72 35 Tm (VECTORLETTERHEAD) Tj ET')
page(b'BT /F1 24 Tf 1 0 0 1 60 35 Tm (iiiiiiiiiiiiii WIDEWORD EXTREMELY) Tj ET')`);
  const orig = [1, 2].map((p) => words(f2, p));
  t = await launch(f2);
  await t.eval(async () => (await window.__lsOcr.start([window.__ls.doc.pages[0]], { redo: true })).promise);
  await t.eval(async () => (await window.__lsOcr.start([window.__ls.doc.pages[1]])).promise);
  const flat2 = `${TMP}p162_vector_flat.pdf`;
  await t.save(flat2, true);
  const lh = words(flat2, 1).find((w) => w.text === 'VECTORLETTERHEAD');
  console.log('flattened Redo page: letterhead', lh ? 'kept' : 'missing');
  if (!lh || !near(lh, orig[0].find((w) => w.text === 'VECTORLETTERHEAD'), 3)) throw new Error('flattened Redo lost or moved the letterhead');
  for (const name of ['WIDEWORD', 'EXTREMELY']) {
    const a = orig[1].find((w) => w.text === name), b = words(flat2, 2).find((w) => w.text === name);
    console.log(`${name}: x ${a?.x} -> ${b?.x}`);
    if (!b || Math.abs(b.x - a.x) > 2 || Math.abs(b.x + b.w - (a.x + a.w)) > 2) throw new Error(`${name} carried to the wrong place`);
  }
  await t.close();

  // 4. inline images whose data looks like operators; 6. OCRmyPDF-style layers
  const BI = (data) => `q 120 0 0 25 327 615 cm BI /W 40 /H 2 /BPC 8 /CS /G ID ${data} EI Q`;
  const fill = (s) => (s + 'x'.repeat(80)).slice(0, 80);
  const f4 = build('p162_inline', `
# 1: fake q's inside image data, then excess Q and a translation after it
page(('${BI(fill(' EI q q q nope words yes '))}' + '\\nQ Q Q Q 1 0 0 1 90 0 cm').encode())
# 2: a fake text show inside image data, with an old invisible layer
page(('${OLD(40)} ${BI(fill(' EI (X) Tj abcdefghij '))}').encode())
# 3: OCRmyPDF style: the old layer alone in a form drawn once, on this page only
fo=form(b'${OLD(40)}')
page(b'q /OCR Do Q', {'/OCR': fo})
# 4: the same form shape, but drawn on two pages (4 and 5)
fs=form(b'${OLD(40)}')
page(b'q /OCR Do Q', {'/OCR': fs}); page(b'q /OCR Do Q', {'/OCR': fs})
# 6: a form that also paints, 7: a form drawn twice on its page
page(b'q /OCR Do Q', {'/OCR': form(b'${OLD(40)} 0 0 10 10 re f')})
page(b'q /OCR Do Q 1 0 0 1 0 -10 cm /OCR Do', {'/OCR': form(b'${OLD(40)}')})
# 8: an old invisible layer and a CCITT inline image (no end of its own: unreadable)
page(('${OLD(40)} q 120 0 0 25 327 615 cm BI /W 40 /H 2 /BPC 1 /F /CCF ID ' + 'z' * 30 + ' EI Q').encode())
# 9: an old invisible layer and a plain inline image both readers delimit alike
page(('${OLD(40)} ${BI(fill(''))}').encode())`);
  t = await launch(f4);
  const j4 = await t.eval(async () => {
    const j = window.__lsOcr.start(window.__ls.doc.pages, { redo: true });
    await j.promise;
    return { ocred: j.ocred, kept: j.kept, words: window.__ls.doc.pages.map((p) => p.ocr.lines.flatMap((l) => l.words).slice(0, 30)) };
  });
  console.log('inline/forms redo:', j4.ocred, 'read; kept:', JSON.stringify(j4.kept));
  const out4 = `${TMP}p162_inline_saved.pdf`;
  await t.save(out4);
  const s = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((p) => words(out4, p));
  let worst = 0;
  for (const w of j4.words[0]) {
    const hit = s[0].find((x) => x.text === w.text && near(x, w, 8));
    if (!hit) throw new Error(`inline page 1: "${w.text}" not where OCR read it`);
    worst = Math.max(worst, Math.abs(hit.x - w.x));
  }
  console.log(`inline page 1: ${j4.words[0].length} words in place, worst x error ${worst.toFixed(2)} pt`);
  // page 9: its inline image is read to its exact end (uncompressed: W x H bytes), so its
  // old layer is replaced, the image's bytes untouched. Page 2's data holds " EI (X) Tj":
  // pdf.js ends the image there and reads a show the exporter doesn't, so the counts
  // disagree and the page keeps its layer (unsure). Page 8's CCITT data has no end of its
  // own: kept, counted for its inline image. Both contents as they were
  const intact = py(`import sys,json,re,pikepdf
def content(f,i):
    p=pikepdf.open(f); c=p.pages[i].Contents
    return b''.join(x.read_bytes() for x in c) if isinstance(c, pikepdf.Array) else c.read_bytes()
img=re.search(rb'BI .*? EI', content(sys.argv[1],8), re.S).group(0)
print(json.dumps([img in content(sys.argv[2],8), content(sys.argv[1],7) in content(sys.argv[2],7), content(sys.argv[1],1) in content(sys.argv[2],1)]))`, f4, out4);
  if (!intact[0]) throw new Error('inline page 9: its image data changed');
  if (s[8].some((w) => /^OLD/.test(w.text))) throw new Error('inline page 9: an exactly read inline image should not keep the old layer');
  if (!intact[2] || !s[1].some((w) => w.text === 'OLDA')) throw new Error('inline page 2: the readers disagree: the old layer and content should be kept');
  if (!intact[1] || !s[7].some((w) => w.text === 'OLDA')) throw new Error('page 8: unreadable inline data: the old layer and content should be kept');
  if (j4.kept?.inline !== 1) throw new Error(`page 8 should be counted as kept for its inline image: ${JSON.stringify(j4.kept)}`);
  // page 3 (OCRmyPDF style) replaced; 4, 5 (shared form), 6 (paints), 7 (drawn twice) kept
  if (s[2].some((w) => /^OLD/.test(w.text))) throw new Error('page 3: an OCRmyPDF-style layer was not replaced');
  for (const i of [3, 4, 5, 6]) if (!s[i].some((w) => w.text === 'OLDA')) throw new Error(`page ${i + 1}: the old layer should have been kept`);
  // every page that kept its layer is counted
  const keptN = Object.values(j4.kept || {}).reduce((a, b) => a + b, 0);
  if (keptN !== 6) throw new Error(`want 6 pages reported as keeping their layer, got ${keptN}: ${JSON.stringify(j4.kept)}`);

  // 5. Stop while Redo's check waits: nothing is added, counted or marked Edited
  const st = await t.eval(async () => {
    const ls = window.__ls, p = ls.doc.pages[2];
    p._ocr = undefined;
    const real = p.pdfPage.getOperatorList.bind(p.pdfPage);
    let release;
    const held = new Promise((r) => (release = r));
    p.pdfPage.getOperatorList = async (...a) => { await held; return real(...a); };
    const side = ls.doc.sideChanges ?? 0;
    const j = window.__lsOcr.start([p], { redo: true });
    for (let k = 0; k < 400 && !(j.visionMs > 0); k++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 100));
    ls.commands['ocr.stop']();
    release();
    await j.promise;
    delete p.pdfPage.getOperatorList;
    return { ocr: !!p.ocr, ocred: j.ocred, side: (ls.doc.sideChanges ?? 0) - side };
  });
  console.log('stop during the Redo check:', JSON.stringify(st));
  if (st.ocr || st.ocred || st.side) throw new Error('a stopped job still added results');
  await t.close();

  // 7. a replaced layer may have covered more than the images (text drawn as outlines):
  //    the new result keeps every line read on such a page
  const opentype = (await import('opentype.js')).default;
  const ttf = (await import('node:fs')).readFileSync('/System/Library/Fonts/Supplemental/Arial.ttf');
  const font = opentype.parse(ttf.buffer.slice(ttf.byteOffset, ttf.byteOffset + ttf.byteLength));
  const outline = (txt, x, y, size) => font.getPath(txt, x, 792 - y, size).commands.map((c) => {
    const Y = (v) => (792 - v).toFixed(2), X = (v) => v.toFixed(2);
    if (c.type === 'M') return `${X(c.x)} ${Y(c.y)} m`;
    if (c.type === 'L') return `${X(c.x)} ${Y(c.y)} l`;
    if (c.type === 'C') return `${X(c.x1)} ${Y(c.y1)} ${X(c.x2)} ${Y(c.y2)} ${X(c.x)} ${Y(c.y)} c`;
    if (c.type === 'Q') return `${X(c.x1)} ${Y(c.y1)} ${X(c.x)} ${Y(c.y)} ${X(c.x)} ${Y(c.y)} c`;
    return 'h';
  }).join(' ') + ' f';
  const paths = ['OUTLINED PARAGRAPH SAYS', 'SEARCH FOR THESE WORDS'].map((w, k) => outline(w, 60, 200 - k * 40, 22)).join('\n');
  const f7 = build('p162_outlines', `
s0c=C0
p=page(b'')
# the scan shrunk into the top half; outlined text in the bottom half; an old layer for both
p.Contents=out.make_stream(b'q 0.5 0 0 0.5 0 396 cm '+s0c+b' Q\\n0 g ${paths.replace(/\n/g, '\\n')}\\nBT 3 Tr /F1 10 Tf 1 0 0 1 60 700 Tm (OLDA) Tj 1 0 0 1 120 700 Tm (OLDB) Tj ET BT 3 Tr /F1 22 Tf 1 0 0 1 60 200 Tm (OUTLINED PARAGRAPH SAYS) Tj ET')`);
  t = await launch(f7);
  const j7 = await t.eval(async () => { const j = window.__lsOcr.start(window.__ls.doc.pages, { redo: true }); await j.promise; return { kept: j.kept, text: window.__ls.doc.pages[0].ocr.lines.map((l) => l.text).join(' | ') }; });
  const out7 = `${TMP}p162_outlines_saved.pdf`;
  await t.save(out7);
  const txt7 = execFileSync('pdftotext', [out7, '-']).toString();
  const has7 = (re) => re.test(txt7.replace(/\s+/g, ' '));
  console.log('outlined text page: kept', JSON.stringify(j7.kept), '| saved: both outlined lines', has7(/OUTLINED PARAGRAPH SAYS/) && has7(/SEARCH FOR THESE WORDS/), '| old words', /OLDA/.test(txt7));
  if (/OLDA/.test(txt7) || !has7(/OUTLINED PARAGRAPH SAYS/) || !has7(/SEARCH FOR THESE WORDS/)) throw new Error('the replaced layer lost the text outside the images');
  // (pdf.js warns about the fake operators it reads in the inline image data: expected here)
  const errs = t.errors().filter((e) => !/Warning: (Unknown command|Skipping command|Unable to decode inline image)/.test(e));
  if (errs.length) throw new Error(errs.join('\n'));
};
