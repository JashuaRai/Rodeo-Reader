// A page whose content splits an operator across two streams (as some files
// do and pdf.js reads): adding unrelated text keeps the page's own content
// byte for byte, and an erase elsewhere on the page rewrites it read as pdf.js
// reads it (streams back to back), so the split text survives either way.
import { PDFDocument, StandardFonts, PDFName } from 'pdf-lib';
import { writeFileSync, readFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, py, addPatches } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
// the saved file's text as pdf.js reads it (poppler and pdfminer read each
// stream on its own, so they lose the split word in the source already)
const pdfjsText = (t, file) => t.eval(async (b64) => {
  const { openPdf } = await import('./js/pdfengine.js');
  const pdf = await openPdf(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
  const s = (await (await pdf.getPage(1)).getTextContent()).items.map((i) => i.str).join(' ');
  await pdf.loadingTask?.destroy?.();
  return s;
}, readFileSync(file).toString('base64'));

export default async ({ launch, OUT }) => {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([612, 792]);
  p.node.set(PDFName.of('Resources'), d.context.obj({ Font: { F1: font.ref } }));
  const parts = ['BT /F1 24 Tf 72 700 Td (Splitword) T', 'j ET BT /F1 24 Tf 72 600 Td (Erasethis) Tj ET'];
  p.node.set(PDFName.of('Contents'), d.context.obj(parts.map((c) => d.context.register(d.context.stream(c)))));
  const src = TMP + 'p144_split.pdf';
  writeFileSync(src, await d.save());

  const t = await launch(src);
  // pdf.js reads it: both words are on the page
  const seen = await t.eval(async () => (await window.__ls.doc.pages[0].pdfPage.getTextContent()).items.map((i) => i.str).join(' '));
  assert(/Splitword/.test(seen) && /Erasethis/.test(seen), 'pdf.js does not read the fixture: ' + seen);
  await t.eval(async () => {
    const { familyStyle } = await import('./js/fonts.js');
    const { newTextObject } = await import('./js/textmodel.js');
    const { withBox } = await import('./js/render.js');
    const st = { ...familyStyle('Helvetica'), size: 14, color: '#000000' };
    const pg = window.__ls.doc.pages[0];
    pg.objects = [withBox({ ...newTextObject(72, 300, st), lines: [{ dx: 0, runs: [{ text: 'Unrelated addition', style: st }] }] })];
  });
  const a = OUT + 'p144_added.pdf';
  await t.save(a);
  qpdfCheck(a);
  const ta = await pdfjsText(t, a);
  assert(/Splitword/.test(ta) && /Erasethis/.test(ta) && /Unrelated addition/.test(ta), 'text after adding: ' + JSON.stringify(ta));
  // the page's own streams are still there, byte for byte
  const kept = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);cs=p.pages[0].obj.Contents
cs=list(cs) if isinstance(cs,pikepdf.Array) else [cs]
print(json.dumps([c.read_bytes().decode('latin1') for c in cs]))`, a);
  assert(parts.every((s) => kept.includes(s)), 'the page content was rewritten: ' + JSON.stringify(kept));

  // an erase elsewhere: the content is rewritten, the split Tj still one operator
  await addPatches(t, 0, [{ x: 66, y: 792 - 600 - 22, w: 140, h: 32 }]);
  const b = OUT + 'p144_erased.pdf';
  await t.save(b);
  qpdfCheck(b);
  const tb = await pdfjsText(t, b);
  console.log(JSON.stringify(tb));
  assert(/Splitword/.test(tb), 'the split text vanished after the rewrite: ' + JSON.stringify(tb));
  assert(!/Erasethis/.test(tb), 'the erased word survived');
  assert(!t.errors().length, t.errors().join('\n'));
};
