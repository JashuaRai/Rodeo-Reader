// Save writes an invisible OCR text layer: word boxes after a round trip through
// pdf.js (and poppler) sit on the OCR boxes, accents survive, pages that had a
// text layer get no second one, and words the user erased aren't saved.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, pdftext, py } from '../pdfcheck.mjs';

// the saved file's text items as boxes in the app's page units (via pdf.js in the app)
const savedWords = (t, path) => t.eval(async (path) => {
  const { openPdf } = await import('./js/pdfengine.js');
  const bytes = new Uint8Array(await window.host.loadFile(path).then((f) => f.bytes));
  const pdf = await openPdf(bytes);
  const out = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const pp = await pdf.getPage(i);
    const vp = pp.getViewport({ scale: 1 });
    const items = [];
    for (const it of (await pp.getTextContent()).items) {
      if (!it.str.trim()) continue;
      const [a, b, c, d, e, f] = it.transform;
      const la = Math.hypot(a, b), lc = Math.hypot(c, d);
      const pt = (s, u) => vp.convertToViewportPoint(e + (a / la) * s * it.width + (c / lc) * u * lc, f + (b / la) * s * it.width + (d / lc) * u * lc);
      const q = [pt(0, -0.2), pt(1, -0.2), pt(1, 0.8), pt(0, 0.8)];
      const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
      items.push({ text: it.str, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
    }
    out.push(items);
  }
  return out;
}, path);

// box edges: along the reading direction from the OCR box, across it from the line
const edges = (box, l) => {
  const up = Math.abs(l.quad[3] - l.quad[1]) > Math.abs(l.quad[2] - l.quad[0]);
  return up ? [box.y, box.y + box.h, box.x, box.x + box.w] : [box.x, box.x + box.w, box.y, box.y + box.h];
};
const lineBox = (l) => {
  const xs = [0, 2, 4, 6].map((i) => l.quad[i]), ys = [1, 3, 5, 7].map((i) => l.quad[i]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};
// worst edge error of `got` against the OCR word/line box `want` on line l: along the
// line from the word itself, across it from the line (the layer uses the line's height)
function err(got, want, l) {
  // (a tilted line's box is much taller than its words: then the word's own box)
  const tilt = Math.abs(Math.sin(Math.atan2(l.quad[3] - l.quad[1], l.quad[2] - l.quad[0]) * 2)) > 0.01;
  const g = edges(got, l), w = edges(want, l), lb = edges(lineBox(l), l);
  // (a word of a skewed line is saved level: across the line only its middle can match)
  const across = tilt ? Math.abs((g[2] + g[3]) / 2 - (w[2] + w[3]) / 2) : Math.max(Math.abs(g[2] - lb[2]), Math.abs(g[3] - lb[3]));
  return Math.max(Math.abs(g[0] - w[0]), Math.abs(g[1] - w[1]), across);
}
// pdftotext -bbox words (poppler; page units of the page as shown, top-left)
const popplerWords = (pdf, page) => [...execFileSync('pdftotext', ['-bbox', '-f', String(page), '-l', String(page), pdf, '-']).toString()
  .matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</g)]
  .map((m) => ({ x: +m[1], y: +m[2], w: m[3] - m[1], h: m[4] - m[2], text: m[5].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&') }));
// PDFKit's selection of each word (test/pdfkit_words.swift, built once per checkout)
const PDFKIT = `${TMP}pdfkit_words`;
const pdfkitWords = (pdf, page) => {
  if (!existsSync(PDFKIT)) execFileSync('swiftc', ['-O', new URL('../pdfkit_words.swift', import.meta.url).pathname, '-o', PDFKIT]);
  return JSON.parse(execFileSync(PDFKIT, [pdf, String(page)]).toString());
};
const near = (a, b, d) => Math.abs(a.x + a.w / 2 - (b.x + b.w / 2)) < d && Math.abs(a.y + a.h / 2 - (b.y + b.h / 2)) < d;

export default async ({ launch }) => {
  let t = await launch('test/fixtures/ocr_suite.pdf');
  await t.eval(async () => (await window.__lsOcr.start(window.__ls.doc.pages)).promise);
  const ocr = await t.eval(() => window.__ls.doc.pages.map((p) => p.ocr && { lines: p.ocr.lines }));
  const out = `${TMP}p151_suite.pdf`;
  const t0 = Date.now();
  await t.save(out);
  console.log('save ms', Date.now() - t0);
  qpdfCheck(out);
  const saved = await savedWords(t, out);
  // pdf.js joins a line's words into one item: lines
  let worst = 0, n = 0;
  for (let i = 0; i < 9; i++) {
    for (const l of ocr[i].lines) {
      // (a tilted line can come back as one item per word)
      const lb = lineBox(l), inside = (x) => { const cx = x.x + x.w / 2, cy = x.y + x.h / 2; return cx > lb.x - 2 && cx < lb.x + lb.w + 2 && cy > lb.y - 2 && cy < lb.y + lb.h + 2; };
      const its = saved[i].filter(inside);
      const x0 = Math.min(...its.map((x) => x.x)), y0 = Math.min(...its.map((x) => x.y));
      const it = { x: x0, y: y0, w: Math.max(...its.map((x) => x.x + x.w)) - x0, h: Math.max(...its.map((x) => x.y + x.h)) - y0 };
      const got = its.map((x) => x.text).join('').replace(/\s+/g, ''), want = l.text.replace(/\s+/g, '');
      if (!got.includes(want)) throw new Error(`page ${i + 1}: line "${l.text}" saved as "${got}" (pdf.js)`);
      // pdf.js joined it with a neighbour on the same baseline, or it's a skewed line whose
      // level words pdf.js joins at the first word's height: poppler checks their words
      if (got !== want || Math.abs(l.quad[3] - l.quad[1]) > 0.01 * Math.abs(l.quad[2] - l.quad[0])) continue;
      const e = err(it, lineBox(l), l);
      worst = Math.max(worst, e);
      n++;
      if (e > 2) throw new Error(`page ${i + 1}: "${l.text}" saved ${JSON.stringify(it)} vs OCR ${JSON.stringify(lineBox(l))}`);
    }
  }
  console.log(`pdf.js: ${n} lines, worst edge error ${worst.toFixed(2)} pt`);
  if (saved[9].map((x) => x.text).join(' ') !== 'This page is vector text only and needs no OCR.') throw new Error('vector page text changed: ' + JSON.stringify(saved[9]));
  // poppler and PDFKit (Preview), word by word
  for (const [name, read] of [['poppler', popplerWords], ['PDFKit', pdfkitWords]]) {
    let worst = 0, n = 0;
    for (let i = 0; i < 9; i++) {
      const pw = read(out, i + 1);
      for (const l of ocr[i].lines) for (const w of l.words) {
        const dist = (p) => Math.hypot(p.x + p.w / 2 - (w.x + w.w / 2), p.y + p.h / 2 - (w.y + w.h / 2));
        const hit = pw.filter((p) => p.text === w.text && near(p, w, 8)).sort((p, q) => dist(p) - dist(q))[0];
        if (!hit) throw new Error(`${name}: "${w.text}" missing on page ${i + 1}`);
        const e = err(hit, w, l);
        worst = Math.max(worst, e);
        n++;
        if (e > 2) throw new Error(`${name} page ${i + 1}: "${w.text}" ${JSON.stringify(hit)} vs OCR ${JSON.stringify(w)}`);
      }
    }
    console.log(`${name}: ${n} words, worst edge error ${worst.toFixed(2)} pt`);
  }
  const txt = pdftext(out);
  for (const name of ['Zoë Müller', 'Ångström']) if (!txt.normalize('NFC').includes(name)) throw new Error(`"${name}" lost in the saved text`);
  const font = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);f=p.pages[0].Resources.Font
k=[k for k in f.keys() if k.startswith('/LsOcr')][0]; t=f[k]; d=t.DescendantFonts[0]
print(json.dumps([str(t.Subtype), str(t.Encoding), '/ToUnicode' in t, str(d.Subtype), '/FontFile2' in d.FontDescriptor]))`, out);
  console.log('OCR font', font.join(' '));
  if (font.join() !== '/Type0,/Identity-H,true,/CIDFontType2,true') throw new Error('OCR font not an embedded Type0 with ToUnicode');

  // erase a paragraph region on page 1 (lasso + Delete): its words don't get saved, undo brings them back
  const before = await t.eval(() => window.__ls.doc.pages[0].ocr.lines.length);
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[0], false));
  await t.idle();
  await t.tool('lasso');
  const L = ocr[0].lines[3];
  await t.lassoRect(0, L.x - 4, L.y - 3, L.w + 8, L.h + 6);
  await t.key('Backspace');
  const gone = L.words.map((w) => w.text);
  const after = await t.eval(() => window.__ls.doc.pages[0].ocr.lines.map((l) => l.text));
  console.log('lines', before, '->', after.length);
  if (after.length !== before - 1 || after.includes(L.text)) throw new Error('erased line still in page.ocr');
  const out2 = `${TMP}p151_erased.pdf`;
  await t.save(out2);
  const p1 = popplerWords(out2, 1).filter((x) => Math.abs(x.y + x.h / 2 - (L.y + L.h / 2)) < L.h / 2);
  if (p1.length) throw new Error('erased words saved: ' + p1.map((x) => x.text).join(' '));
  if (popplerWords(out2, 1).length < popplerWords(out, 1).length - L.words.length - 2) throw new Error('more than the erased words went');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  const back = await t.eval(() => window.__ls.doc.pages[0].ocr.lines.length);
  if (back !== before) throw new Error('undo did not bring the words back');
  console.log('erased words', gone.length, 'dropped on save, back after undo');
  if (t.errors().length) throw new Error(t.errors().join('\n'));
  await t.close();

  // a file that already has a text layer (tesseract): skipped; with Redo the new layer
  // replaces the old one on save (each word once, as many words as OCR read)
  t = await launch('test/fixtures/scanned_ocr.pdf');
  const skip = await t.eval(async () => { const j = window.__lsOcr.start(window.__ls.doc.pages); await j.promise; return j.skipped; });
  if (skip.text !== 2) throw new Error('pages with a text layer not skipped: ' + JSON.stringify(skip));
  const redo = await t.eval(async () => { const j = window.__lsOcr.start(window.__ls.doc.pages, { redo: true }); await j.promise; return { n: j.ocred, words: window.__ls.doc.pages.map((p) => p.ocr.lines.reduce((k, l) => k + l.words.length, 0)) }; });
  if (redo.n !== 2) throw new Error('redo did not read the pages');
  const out3 = `${TMP}p151_hadtext.pdf`;
  await t.save(out3);
  for (const pg of [1, 2]) {
    const before = popplerWords('test/fixtures/scanned_ocr.pdf', pg), after = popplerWords(out3, pg);
    const fonts = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);pg=p.pages[int(sys.argv[2])]
print(json.dumps(sorted(str(k) for k in pg.Resources.Font.keys())))`, out3, String(pg - 1));
    console.log(`page ${pg}: old layer ${before.length} words, saved ${after.length}, OCR ${redo.words[pg - 1]}, fonts ${fonts.join(' ')}`);
    if (Math.abs(after.length - redo.words[pg - 1]) > 0.05 * redo.words[pg - 1]) throw new Error('saved words are not the new layer alone');
  }
  const count = (f) => (execFileSync('pdftotext', ['-f', '1', '-l', '1', f, '-']).toString().match(/Whitfield/g) || []).length;
  if (count(out3) !== count('test/fixtures/scanned_ocr.pdf')) throw new Error('old and new layer both saved');
  if (t.errors().length) throw new Error(t.errors().join('\n'));
};
