// Save never restructures a page's content: streams keep their boundaries
// (Poppler reads a boundary as white space, pdf.js joins streams back to
// back: both keep reading the page as before), an edit is made inside the
// stream that holds it, and replacements go by token span. Cases: a stream
// that is just `q` before one starting `1 0 0 1 100 0 cm`; a form invoked as
// `/ABC % comment` + newline + `Do`; an erased word whose operator is split
// between two streams (not rewritten: reported with its count); a Flate
// inline image whose compressed bytes hold " EI zzzzz Q Q Q Q " (a hook's
// output stays where the hook put it); a form invoked as `q /Fm` in one
// stream and `Do Q` in the next (not rewritten: reported). And content that
// leaves the graphics state changed (more Q than q then a translation; an
// open marked-content section, BX and text object; unmatched q under a
// scale): a hook's text still lands where the hook asks.
import { PDFDocument, StandardFonts, PDFName } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { deflateSync } from 'node:zlib';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, py, addPatches } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const pageText = (pdf, n) => execFileSync('pdftotext', ['-f', String(n), '-l', String(n), '-raw', pdf, '-'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString();

export default async ({ launch, OUT }) => {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const res = (extra = {}) => d.context.obj({ Font: { F1: font.ref }, ...extra });
  const page = (parts, xo) => {
    const p = d.addPage([612, 792]);
    p.node.set(PDFName.of('Resources'), res(xo ? { XObject: xo } : {}));
    p.node.set(PDFName.of('Contents'), d.context.obj(parts.map((c) => d.context.register(d.context.stream(c)))));
  };
  // 1. `q` alone, then a stream starting with a number
  page(['q', '1 0 0 1 100 0 cm BT /F1 20 Tf 0 600 Td (KEEPTEXT) Tj ET BT /F1 20 Tf 0 500 Td (ERASETHIS) Tj ET Q']);
  // 2. a form invoked with a comment between its name and Do
  const form = d.context.register(d.context.flateStream('0 g 70 100 160 30 re f BT 3 Tr /F1 20 Tf 72 105 Td (FORMWORD) Tj ET', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 612, 792], Resources: res() }));
  page(['q /ABC % comment\nDo Q BT /F1 20 Tf 72 600 Td (KEEPTWO) Tj ET'], { ABC: form });
  // 3. an erased word whose Tj is split between two streams
  page(['BT /F1 20 Tf 72 600 Td (SPLITWORD) T', 'j ET BT /F1 20 Tf 72 500 Td (KEEPTHREE) Tj ET']);
  // 4. a Flate inline image holding an EI look-alike and Q bytes, with q left open
  const img = deflateSync(Buffer.from(' EI zzzzz Q Q Q Q ' + 'x'.repeat(14)), { level: 0 });
  page(['q 1 0 0 1 100 0 cm q 32 0 0 1 0 0 cm BI /W 32 /H 1 /BPC 8 /CS /G /F /Fl ID ' + img.toString('latin1') + ' EI Q BT /F1 20 Tf 20 600 Td (ORIGINAL) Tj ET']);
  // 5. a form invocation split between two streams
  const split = d.context.register(d.context.flateStream('BT /F1 24 Tf 40 600 Td (SPLITFORM) Tj ET', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 612, 792], Resources: res() }));
  page(['q /Fm\n', 'Do Q\n'], { Fm: split });
  // 6-8. imbalances a hook must not inherit
  page(['q 1 0 0 1 100 0 cm BT /F1 20 Tf 20 600 Td (ORIGSIX) Tj ET Q Q Q 1 0 0 1 50 50 cm']);
  page(['/Span << /ActualText (x) >> BDC BX BT /F1 20 Tf 20 600 Td (ORIGSEVEN) Tj']);
  page(['q q 2 0 0 2 0 0 cm BT /F1 20 Tf 20 300 Td (ORIGEIGHT) Tj ET']);
  const src = TMP + 'p152_streams.pdf';
  writeFileSync(src, await d.save());

  const t = await launch(src);
  await addPatches(t, 0, [{ x: 92, y: 792 - 500 - 22, w: 180, h: 32 }]);
  await addPatches(t, 1, [{ x: 62, y: 792 - 130 - 8, w: 180, h: 46 }]);
  await addPatches(t, 2, [{ x: 66, y: 792 - 600 - 22, w: 160, h: 32 }]);
  await addPatches(t, 4, [{ x: 34, y: 792 - 600 - 24, w: 160, h: 36 }]);
  await t.eval(async () => {
    const { registerPageExportHook } = await import('./js/exporter.js');
    const { StandardFonts } = await import('./vendor/pdf-lib.mjs');
    window.__unhook = registerPageExportHook(async ({ out, pg, page, doc, fontCache }) => {
      if (![3, 5, 6, 7].includes(doc.pages.indexOf(page))) return;
      let f = fontCache.get('t:helv');
      if (!f) fontCache.set('t:helv', (f = await out.embedFont(StandardFonts.Helvetica)));
      const name = String(pg.node.newFontDictionary('Hk', f.ref));
      pg.node.addContentStream(out.context.register(out.context.flateStream(`BT ${name} 20 Tf 8 700 Td <${f.encodeText('Hook').toString().slice(1, -1)}> Tj ET`)));
    });
  });
  const out = OUT + 'p152_streams.pdf';
  const warnings = await t.eval((p) => window.__ls.writeDoc(p), out);
  await t.eval(() => window.__unhook());
  console.log('warnings', JSON.stringify(warnings));
  qpdfCheck(out);
  const [t1, t2, t3] = [1, 2, 3].map((n) => pageText(out, n));
  console.log(JSON.stringify([t1, t2, t3]));
  // 1. Poppler still reads the page; the bare `q` stream is still its own, byte for byte
  assert(t1.includes('KEEPTEXT') && !t1.includes('ERASETHIS'), 'page 1 text (Poppler): ' + JSON.stringify(t1));
  const kept = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);cs=p.pages[0].obj.Contents
print(json.dumps([c.read_bytes().decode('latin1') for c in cs]))`, out);
  assert(kept.includes('q'), 'the bare q stream was merged: ' + JSON.stringify(kept));
  // 2. the form behind the commented invocation lost its erased word
  assert(t2.includes('KEEPTWO') && !t2.includes('FORMWORD'), 'page 2 text: ' + JSON.stringify(t2));
  // 3. the split operator is left alone, and said (read through pdf.js:
  // Poppler can't read this page in the source either)
  const pj3 = await t.eval(async (b64) => {
    const { openPdf } = await import('./js/pdfengine.js');
    const pdf = await openPdf(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    return (await (await pdf.getPage(3)).getTextContent()).items.map((i) => i.str).join(' ');
  }, (await import('node:fs')).readFileSync(out).toString('base64'));
  assert(pj3.includes('KEEPTHREE') && pj3.includes('SPLITWORD'), 'page 3 (pdf.js): ' + pj3);
  assert(warnings.some((w) => /9 erased characters/.test(w)), 'no warning for the split erased word: ' + JSON.stringify(warnings));
  // 5. the split form invocation is left alone (its form keeps its text), and said
  const t5 = pageText(out, 5);
  assert(t5.includes('SPLITFORM'), 'page 5: the split form invocation was rewritten: ' + JSON.stringify(t5));
  assert(warnings.filter((w) => /9 erased characters/.test(w)).length === 2, 'no warning for the split form invocation: ' + JSON.stringify(warnings));
  // 4. the hook's text is where the hook put it (pdf.js and Poppler)
  // (Poppler's word boxes: pdfminer misreads this inline image in the source already)
  const poppler = (file) => Object.fromEntries([...execFileSync('pdftotext', ['-f', '4', '-l', '4', '-bbox', file, '-']).toString().matchAll(/xMin="([\d.]+)"[^>]*>([^<]+)</g)].map((m) => [m[2], Math.round(+m[1])]));
  const x4 = poppler(out), x4src = poppler(src);
  const pj = await t.eval(async (b64) => {
    const { openPdf } = await import('./js/pdfengine.js');
    const pdf = await openPdf(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    const items = (await (await pdf.getPage(4)).getTextContent()).items.filter((i) => i.str);
    return Object.fromEntries(items.map((i) => [i.str, Math.round(i.transform[4])]));
  }, (await import('node:fs')).readFileSync(out).toString('base64'));
  console.log('page 4', JSON.stringify(x4), JSON.stringify(pj));
  assert(x4.Hook === 8 && pj.Hook === 8, 'the hook text moved: ' + JSON.stringify([x4, pj]));
  assert(x4.ORIGINAL === x4src.ORIGINAL && pj.ORIGINAL === 120, 'the original text moved: ' + JSON.stringify([x4, x4src, pj]));
  // 6-8. the hook's text at x=8, baseline 700, whatever the content left open
  const at = await t.eval(async (b64) => {
    const { openPdf } = await import('./js/pdfengine.js');
    const pdf = await openPdf(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    const out = [];
    for (const n of [6, 7, 8]) {
      const h = (await (await pdf.getPage(n)).getTextContent()).items.find((i) => i.str === 'Hook');
      out.push(h ? [Math.round(h.transform[4]), Math.round(h.transform[5]), Math.round(h.transform[0])] : null);
    }
    return out;
  }, (await import('node:fs')).readFileSync(out).toString('base64'));
  const pop = [6, 7, 8].map((n) => {
    const m = execFileSync('pdftotext', ['-f', String(n), '-l', String(n), '-bbox', out, '-'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().match(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)">Hook</);
    return m ? [Math.round(+m[1]), Math.round(792 - +m[3])] : null;
  });
  console.log('hooks on unbalanced pages', JSON.stringify({ pdfjs: at, poppler: pop }));
  for (let k = 0; k < 3; k++) {
    assert(JSON.stringify(at[k]) === '[8,700,20]', `page ${k + 6}: the hook's text (pdf.js) at ` + JSON.stringify(at[k]));
    assert(pop[k] && pop[k][0] === 8 && Math.abs(pop[k][1] - 696) <= 3, `page ${k + 6}: the hook's text (Poppler) at ` + JSON.stringify(pop[k]));
  }
};
