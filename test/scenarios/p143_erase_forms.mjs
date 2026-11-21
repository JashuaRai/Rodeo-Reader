// Erasing text that lives in form XObjects: one use of a form painted twice
// on a page (the other use, and another page using the same form, keep their
// text untouched), a form nested one level inside another, three levels deep,
// and five levels deep, past what Save rewrites (four), where it must say so
// (a warning with the count).
import { PDFDocument, StandardFonts, PDFName } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, py, addPatches } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const pageText = (pdf, n) => execFileSync('pdftotext', ['-f', String(n), '-l', String(n), '-raw', pdf, '-']).toString();
const count = (s, w) => s.split(w).length - 1;

export default async ({ launch, OUT }) => {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const res = (extra = {}) => d.context.obj({ Font: { F1: font.ref }, ...extra });
  // visible ink (a black bar) with OCR text over it, inside a form
  const inkForm = (word) => d.context.register(d.context.flateStream(`0 g 70 100 140 30 re f BT 3 Tr /F1 20 Tf 72 105 Td (${word}) Tj ET`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 612, 792], Resources: res() }));
  const F = inkForm('FormWord');
  const wrap = (inner, name) => d.context.register(d.context.flateStream(`q /${name} Do Q`, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 612, 792], Resources: res({ XObject: { [name]: inner } }) }));
  const page = (content, xo) => {
    const p = d.addPage([612, 792]);
    p.node.set(PDFName.of('Resources'), res({ XObject: xo }));
    p.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(content)));
  };
  page('q 1 0 0 1 0 400 cm /F Do Q q /F Do Q', { F }); // 1: twice; the upper one gets erased
  page('q /F Do Q', { F }); // 2: the same form, not edited
  const H = inkForm('NestedWord');
  page('q 1 0 0 1 0 300 cm /G Do Q', { G: wrap(H, 'H') }); // 3: G paints H
  const M = inkForm('DeepWord');
  page('q /K Do Q', { K: wrap(wrap(M, 'M'), 'L') }); // 4: K paints L paints M
  const E = inkForm('FarWord');
  page('q /A Do Q', { A: wrap(wrap(wrap(wrap(E, 'E'), 'D'), 'C'), 'B') }); // 5: A > B > C > D > E
  const src = TMP + 'p143_forms.pdf';
  writeFileSync(src, await d.save());

  const t = await launch(src);
  const bar = (dy) => ({ x: 62, y: 792 - 130 - dy - 8, w: 160, h: 46 });
  await addPatches(t, 0, [bar(400)]);
  await addPatches(t, 2, [bar(300)]);
  await addPatches(t, 3, [bar(0)]);
  await addPatches(t, 4, [bar(0)]);
  const out = OUT + 'p143_forms.pdf';
  const warnings = await t.eval((p) => window.__ls.writeDoc(p), out);
  console.log('warnings', JSON.stringify(warnings));
  qpdfCheck(out);
  const t1 = pageText(out, 1), t2 = pageText(out, 2), t3 = pageText(out, 3), t4 = pageText(out, 4), t5 = pageText(out, 5);
  console.log(JSON.stringify([t1, t2, t3, t4, t5]));
  assert(count(t1, 'FormWord') === 1, 'page 1: the erased use of the form still has its text, or the other lost it: ' + JSON.stringify(t1));
  assert(count(t2, 'FormWord') === 1, 'page 2 (same form, not edited) lost its text');
  assert(!t3.includes('NestedWord'), 'page 3: text in the nested form survived the erase');
  assert(!t4.includes('DeepWord'), 'page 4: text three forms deep survived the erase');
  // five levels deep: not rewritten, but said, with the count
  assert(warnings.some((w) => /7 erased characters/.test(w)), 'no warning for the deeply nested erased text: ' + JSON.stringify(warnings));
  // page 2 still paints the original form object, untouched
  const same = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1])
f2=p.pages[1].Resources.XObject.F
print(json.dumps(b'FormWord' in f2.read_bytes()))`, out);
  assert(same, "page 2's form lost its text");
  assert(!t.errors().length, t.errors().join('\n'));
};
