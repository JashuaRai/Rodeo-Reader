// A flattened page keeps the page's own text searchable where it still
// shows: an invisible layer with every visible word of the source (letterhead
// text over a scan included), each from its first glyph's baseline start to
// its last glyph's end, through every matrix (a 45° line and a turned form
// keep their words where they were; character and word spacing and
// horizontal scaling don't stretch a word's end); a caption the source
// already hides under its own white fill isn't carried, an exact overprint
// is carried once, the same word at two places twice. Hooks get those words
// (with quads in the page's PDF space) as sourceText on flattened pages. OCR
// text whose scan ink the source's own fill hides isn't carried (on the page
// or in a form), OCR text on visible ink is; text in a clipping mode is
// carried, and a word whose descenders alone still show; a word drawn by two
// operators that meet is one word. Small marks (periods, commas, colons, an
// apostrophe, a hyphen, the dots of i and j) at 6, 8 and 10 pt are carried
// with their words, printed and on a scan, unless erased; so is 97.5% gray
// print. A page whose new OCR replaces its old layer (page.ocrReplacesLayer)
// carries its printed words and none of the old invisible ones. pdftotext
// reads the words of the turned form whole, and the 45° line's letters in
// order (its word boxes for text at an angle are its own limit: the source
// splits the same way).
import { PDFDocument, StandardFonts, PDFName } from 'pdf-lib';
import { writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, gsRender, py } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
// each word's baseline ends on page n (pdfminer's characters: the first one's
// origin, the last one's end), in content order: [text, sx, sy, ex, ey];
// words end at a space, or at a gap over `gap` em (the source's are spaces;
// the flattened layer has none, its letters touch)
const words = (pdf, n, gap) => py(`import sys,json
from pdfminer.high_level import extract_pages
from pdfminer.layout import LTChar,LTContainer
from pdfminer.utils import apply_matrix_pt
def chars(o):
  if isinstance(o,LTChar): yield o
  elif isinstance(o,LTContainer):
    for c in o: yield from chars(c)
page=list(extract_pages(sys.argv[1],page_numbers=[int(sys.argv[2])-1]))[0]
out=[];w=None
for c in chars(page):
  s=apply_matrix_pt(c.matrix,(0,0)); e=apply_matrix_pt(c.matrix,(c.adv,0))
  if c.get_text().isspace() or (w and ((s[0]-w[3])**2+(s[1]-w[4])**2)**0.5>float(sys.argv[3])*c.size):
    if w: out.append(w)
    w=None
    if c.get_text().isspace(): continue
  if w: w[0]+=c.get_text(); w[3],w[4]=e
  else: w=[c.get_text(),s[0],s[1],e[0],e[1]]
if w: out.append(w)
print(json.dumps([[x[0]]+[round(v,2) for v in x[1:]] for x in out]))`, pdf, String(n), String(gap));

export default async ({ launch, OUT }) => {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const res = (extra = {}) => d.context.obj({ Font: { F: font.ref }, ...extra });
  const page = (content, extra) => {
    const p = d.addPage([612, 792]);
    p.node.set(PDFName.of('Resources'), res(extra));
    p.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(content)));
  };
  // 1. a scan with a vector letterhead over it
  writeFileSync(TMP + 'p157_scan.pdf', await (async () => {
    const r = await PDFDocument.create(), f = await r.embedFont(StandardFonts.Helvetica), q = r.addPage([612, 792]);
    q.drawText('SCANNED BODY TEXT', { x: 72, y: 600, size: 16, font: f });
    return r.save();
  })());
  const scan = await d.embedPng(readFileSync(gsRender(TMP + 'p157_scan.pdf', 1, 100, TMP + 'p157_scan.png')));
  page('q 612 0 0 792 0 0 cm /S Do Q BT /F 18 Tf 72 745 Td (VECTORLETTERHEAD) Tj ET', { XObject: { S: scan.ref } });
  // 2. a 45° line, and a word in a form with a turned matrix
  const form = d.context.register(d.context.flateStream('BT /F 18 Tf 100 300 Td (FORM MATRIX WORD) Tj ET', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 612, 792], Matrix: [0.8, 0.2, -0.2, 0.8, 40, 30], Resources: res() }));
  page('BT /F 20 Tf 0.7071 0.7071 -0.7071 0.7071 180 400 Tm (ROTATED WORDS TWO) Tj ET /Fm Do', { XObject: { Fm: form } });
  // 3. horizontal scaling, character and word spacing
  page('BT /F 18 Tf 65 Tz 6 Tc 6 Tw 72 600 Td (SPACED LINE HERE) Tj ET');
  // 4. a caption under the source's own white fill; an exact overprint; a word at two places
  page('BT /F 18 Tf 72 700 Td (HIDDENCAPTION) Tj ET 1 g 60 690 250 30 re f 0 g BT /F 18 Tf 72 600 Td (DUPLICATE WORD) Tj ET BT /F 18 Tf 72 600 Td (DUPLICATE WORD) Tj ET BT /F 18 Tf 72 500 Td (TWICEWORD) Tj ET BT /F 18 Tf 300 500 Td (TWICEWORD) Tj ET');
  // 5, 6. a scan with an OCR layer, one word of it under the source's own white fill (page, form)
  writeFileSync(TMP + 'p157_ocrscan.pdf', await (async () => {
    const r = await PDFDocument.create(), f = await r.embedFont(StandardFonts.Helvetica), q = r.addPage([612, 792]);
    q.drawText('OCRHIDDEN', { x: 20, y: 200, size: 24, font: f });
    q.drawText('OCRSHOWN', { x: 20, y: 300, size: 24, font: f });
    return r.save();
  })());
  const ocrScan = await d.embedPng(readFileSync(gsRender(TMP + 'p157_ocrscan.pdf', 1, 100, TMP + 'p157_ocrscan.png')));
  const ocrPage = 'q 612 0 0 792 0 0 cm /S Do Q BT 3 Tr /F 24 Tf 20 200 Td (OCRHIDDEN) Tj ET BT 3 Tr /F 24 Tf 20 300 Td (OCRSHOWN) Tj ET 1 g 10 190 220 34 re f 0 g BT 0 Tr /F 18 Tf 300 600 Td (PRINTEDWORD) Tj ET';
  page(ocrPage, { XObject: { S: ocrScan.ref } });
  const ocrForm = d.context.register(d.context.flateStream(ocrPage, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 612, 792], Resources: res({ XObject: { S: ocrScan.ref } }) }));
  page('/O Do', { XObject: { O: ocrForm } });
  // 7. text in a clipping mode; 8. a word whose top half the source covers; 9. a word in two operators
  page('BT 4 Tr /F 36 Tf 20 140 Td (CLIPPING) Tj ET');
  page('BT /F 50 Tf 20 140 Td (gyp) Tj ET 1 g 0 140 300 80 re f');
  page('BT /F 24 Tf 20 400 Td (DOC) Tj (UMENT) Tj ET');
  // 10, 11. small marks at 6, 8 and 10 pt, printed and on a scan with an OCR
  // copy: untouched lines (y 700, 640, 580) and lines to be erased (y 500,
  // 440, 380); 97.5% gray print
  const MARKS = "Ref. 1: 6.25% (office copy), it's jij-ish.";
  const marks = [6, 8, 10].map((sz, k) => `BT /F ${sz} Tf 40 ${700 - k * 60} Td (${MARKS}) Tj ET BT /F ${sz} Tf 40 ${500 - k * 60} Td (${MARKS}) Tj ET`).join(' ');
  page(marks + ' 0.975 g BT /F 36 Tf 40 200 Td (FAINTWORD) Tj ET');
  writeFileSync(TMP + 'p157_marks.pdf', await (async () => {
    const r = await PDFDocument.create(), f = await r.embedFont(StandardFonts.Helvetica), q = r.addPage([612, 792]);
    q.node.set(PDFName.of('Resources'), r.context.obj({ Font: { F: f.ref } }));
    q.node.set(PDFName.of('Contents'), r.context.register(r.context.flateStream(marks)));
    return r.save();
  })());
  const marksScan = await d.embedPng(readFileSync(gsRender(TMP + 'p157_marks.pdf', 1, 300, TMP + 'p157_marks.png')));
  page('q 612 0 0 792 0 0 cm /S Do Q 3 Tr ' + marks, { XObject: { S: marksScan.ref } });
  // 12. justified lines: 20 Tw word spacing, words placed by Td far apart,
  // words split across operators and BT blocks on one line, and two lines
  page('BT /F 12 Tf 20 Tw 72 700 Td (Wide justified words.) Tj 0 Tw ET BT /F 12 Tf 72 650 Td (Spread) Tj 90 0 Td (out) Tj 90 0 Td (here.) Tj ET BT /F 12 Tf 72 600 Td (Two) Tj ET BT /F 12 Tf 160 600 Td (blocks) Tj ET BT /F 12 Tf 72 560 Td (Line one) Tj 0 -14 Td (line two) Tj ET');
  const src = TMP + 'p157_source.pdf';
  writeFileSync(src, await d.save());

  const t = await launch(src);
  await t.eval(async () => {
    const { registerPageExportHook } = await import('./js/exporter.js');
    window.seen = [];
    window.__unhook = registerPageExportHook(({ sourceText, sourceTextKept }) => window.seen.push({ kept: sourceTextKept, words: sourceText?.map((w) => [w.text, w.quad[0].map(Math.round)]) ?? null }));
  });
  // erase the second set of mark lines on pages 10 and 11
  const { addPatches } = await import('../pdfcheck.mjs');
  for (const i of [9, 10]) await addPatches(t, i, [{ x: 30, y: 792 - 510, w: 300, h: 150 }]);
  const out = OUT + 'p157_flat.pdf';
  await t.save(out, true);
  qpdfCheck(out);
  const seen = await t.eval(() => window.seen);
  const pj = await t.eval(async (b64) => {
    const { openPdf } = await import('./js/pdfengine.js');
    const pdf = await openPdf(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    const o = [];
    for (let n = 1; n <= pdf.numPages; n++) o.push((await (await pdf.getPage(n)).getTextContent()).items.map((i) => i.str).filter((x) => x.trim()));
    return o;
  }, readFileSync(out).toString('base64'));
  await t.eval(() => window.__unhook());
  console.log(JSON.stringify(pj));
  // 1. the letterhead over the scan is searchable
  assert(pj[0].includes('VECTORLETTERHEAD'), 'page 1: the letterhead over the scan was not carried: ' + JSON.stringify(pj[0]));
  // 2, 3. every word from where to where the source has it (within 1 pt)
  for (const n of [2, 3]) {
    const a = words(src, n, 3), b = words(out, n, 0.15);
    console.log('page', n, JSON.stringify(a), JSON.stringify(b));
    assert(a.length === b.length, `page ${n}: words ${JSON.stringify(a.map((x) => x[0]))} became ${JSON.stringify(b.map((x) => x[0]))}`);
    for (const w of a) {
      const m = b.find((x) => x[0] === w[0] && x.slice(1).every((v, k) => Math.abs(v - w[k + 1]) <= 1));
      assert(m, `page ${n}: "${w[0]}" moved: source ${JSON.stringify(w)}, flattened ${JSON.stringify(b.filter((x) => x[0] === w[0]))}`);
    }
  }
  // 4. the hidden caption isn't carried, the overprint once, the two places twice
  const p4 = pj[3].join(' ');
  assert(!p4.includes('HIDDENCAPTION'), 'page 4: a caption the source hides was carried');
  assert((p4.match(/DUPLICATE/g) || []).length === 1, 'page 4: the exact overprint: ' + p4);
  assert((p4.match(/TWICEWORD/g) || []).length === 2, 'page 4: a word at two places: ' + p4);
  // 5, 6. OCR under the source's own fill isn't carried, OCR on visible ink is
  for (const n of [5, 6]) {
    const t5 = pj[n - 1].join(' ');
    assert(!t5.includes('OCRHIDDEN') && t5.includes('OCRSHOWN'), `page ${n}: OCR under a source fill / on ink: ` + t5);
  }
  // 7, 8. clipping-mode text, and a word whose descenders alone show, are carried
  assert(pj[6].join(' ').includes('CLIPPING'), 'page 7: clipping-mode text not carried: ' + JSON.stringify(pj[6]));
  assert(/g.*y.*p|gyp/.test(pj[7].join('')), 'page 8: the word whose descenders show: ' + JSON.stringify(pj[7]));
  // 10, 11. every mark of the untouched lines, none of the erased ones; the faint word
  const lines = await t.eval(async (b64) => {
    const { openPdf } = await import('./js/pdfengine.js');
    const pdf = await openPdf(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    const o = [];
    for (const n of [10, 11]) {
      const items = (await (await pdf.getPage(n)).getTextContent()).items.filter((i) => i.str.trim());
      const by = new Map();
      for (const i of items) by.set(Math.round(i.transform[5]), [...(by.get(Math.round(i.transform[5])) || []), i.str]);
      o.push(Object.fromEntries([...by].map(([y, v]) => [y, v.join(' ').replace(/\s+/g, ' ').trim()])));
    }
    return o;
  }, readFileSync(out).toString('base64'));
  console.log('marks', JSON.stringify(lines));
  const want = MARKS;
  for (const [n, L] of [[10, lines[0]], [11, lines[1]]]) {
    for (const y of [700, 640, 580]) assert(L[y] === want, `page ${n}: the ${[6, 8, 10][(700 - y) / 60]} pt line came out as ${JSON.stringify(L[y])}`);
    for (const y of [500, 440, 380]) assert(!L[y], `page ${n}: the erased line at ${y} is still there: ${JSON.stringify(L[y])}`);
  }
  assert(lines[0][200] === 'FAINTWORD', 'page 10: 97.5% gray print not carried: ' + JSON.stringify(lines[0][200]));
  // 12. a space written between the words of a line, however wide the gap;
  // none between two lines (pdfminer's characters, no spaces inferred)
  const just = py(`import sys,json
from pdfminer.high_level import extract_pages
from pdfminer.layout import LTChar,LTContainer
def chars(o):
  if isinstance(o,LTChar): yield o
  elif isinstance(o,LTContainer):
    for c in o: yield from chars(c)
by={}
for c in chars(list(extract_pages(sys.argv[1],page_numbers=[11]))[0]): by.setdefault(str(round(c.matrix[5])),[]).append((c.matrix[4],c.get_text()))
print(json.dumps({y:''.join(t for _,t in sorted(v)) for y,v in by.items()}))`, out);
  console.log('justified', JSON.stringify(just));
  for (const [y, text] of [[700, 'Wide justified words.'], [650, 'Spread out here.'], [600, 'Two blocks'], [560, 'Line one'], [546, 'line two']]) assert(just[y] === text, `page 12: the line at ${y} reads ${JSON.stringify(just[y])}, not ${JSON.stringify(text)}`);
  // the 45° line and the turned form in pdftotext
  const raw2 = execFileSync('pdftotext', ['-f', '2', '-l', '2', '-raw', out, '-']).toString();
  assert(raw2.includes('FORM MATRIX WORD') && raw2.replace(/\s/g, '').includes('ROTATEDWORDSTWO'), 'page 2 in pdftotext: ' + JSON.stringify(raw2));
  // a page whose new OCR replaces its old invisible layer: printed words only
  // (an own property: in the app, c-ocr defines page.ocrReplacesLayer as a read-only getter
  // on Page.prototype, from Recognize Text's results; integ)
  await t.eval(() => { Object.defineProperty(window.__ls.doc.pages[4], 'ocrReplacesLayer', { value: true, writable: true, enumerable: true, configurable: true }); });
  const out2 = OUT + 'p157_flat_redo.pdf';
  await t.save(out2, true);
  const p5 = execFileSync('pdftotext', ['-f', '5', '-l', '5', '-raw', out2, '-']).toString();
  assert(p5.includes('PRINTEDWORD') && !p5.includes('OCRSHOWN'), 'page 5 with its OCR layer replaced: ' + JSON.stringify(p5));
  const p6 = execFileSync('pdftotext', ['-f', '6', '-l', '6', '-raw', out2, '-']).toString();
  assert(p6.includes('OCRSHOWN'), 'page 6 (its layer not replaced) lost its OCR words: ' + JSON.stringify(p6));
  // hooks get the words of each flattened page
  console.log('hook', JSON.stringify(seen));
  assert(seen.length === 12 && seen.every((s) => s.kept === false && Array.isArray(s.words)), 'hook calls: ' + JSON.stringify(seen));
  assert(JSON.stringify(seen[8].words.map((w) => w[0])) === '["DOCUMENT"]', 'page 9: a word in two operators: ' + JSON.stringify(seen[8].words));
  assert(seen[0].words.some((w) => w[0] === 'VECTORLETTERHEAD' && Math.abs(w[1][0] - 72) < 1 && Math.abs(w[1][1] - 745) < 1), 'sourceText of page 1: ' + JSON.stringify(seen[0].words));
  assert(!t.errors().length, t.errors().join('\n'));
};
