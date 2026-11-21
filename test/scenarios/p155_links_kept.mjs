// A link annotation without an appearance stream, or with one that paints
// nothing, so an edit over its rectangle never bakes or removes it: a typed
// footer stamp over a footer link, an erase over it, an erase next to it, a
// stamp over a link whose appearance is empty. After Save the link is
// in /Annots with the same rectangle and action, and the page renders as the
// source outside the edits (pdf.js and Ghostscript). A form field widget
// under an erase is still baked into the page.
import { PDFDocument, StandardFonts, PDFName, PDFString } from 'pdf-lib';
import { writeFileSync, readFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, py, addPatches, gsRender, diffShare, appRender } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch, OUT }) => {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const form = d.getForm();
  for (let i = 0; i < 4; i++) {
    const p = d.addPage([612, 792]);
    p.drawText(`Page ${i + 1} of 3`, { x: 280, y: 30, size: 10, font });
    p.drawText('Body text that stays.', { x: 72, y: 700, size: 14, font });
    const link = d.context.register(d.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [270, 24, 350, 44], Border: [0, 0, 0], A: { S: 'URI', URI: PDFString.of(`https://example.com/p${i + 1}`) } }));
    // (page 4: an appearance stream that paints nothing)
    if (i === 3) d.context.lookup(link).set(PDFName.of('AP'), d.context.obj({ N: d.context.register(d.context.stream('q Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 80, 20] })) }));
    p.node.set(PDFName.of('Annots'), d.context.obj([link]));
    if (i === 2) form.createTextField('note').addToPage(p, { x: 72, y: 400, width: 200, height: 24 });
  }
  form.getTextField('note').setText('FIELDVALUE');
  const src = TMP + 'p155_links.pdf';
  writeFileSync(src, await d.save());

  const t = await launch(src);
  // 1. a typed stamp over the link; 2. an erase over it; 3. an erase next to
  // it, and one over the widget
  await t.eval(async () => {
    const { familyStyle } = await import('./js/fonts.js');
    const { newTextObject } = await import('./js/textmodel.js');
    const { withBox } = await import('./js/render.js');
    const style = { ...familyStyle('Helvetica'), size: 9, color: '#000000' };
    for (const p of [window.__ls.doc.pages[0], window.__ls.doc.pages[3]]) p.objects = [...p.objects, withBox({ ...newTextObject(262, 748, style), lines: [{ dx: 0, runs: [{ text: 'Bates 000123 CONFIDENTIAL', style }] }] })];
  });
  await addPatches(t, 1, [{ x: 268, y: 792 - 46, w: 86, h: 24 }]);
  await addPatches(t, 2, [{ x: 360, y: 792 - 46, w: 60, h: 24 }, { x: 66, y: 792 - 430, w: 212, h: 36 }]);
  await t.idle();
  const out = OUT + 'p155_links.pdf';
  await t.save(out);
  qpdfCheck(out);
  const annots = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1])
print(json.dumps([[ [str(a.Subtype), [round(float(v)) for v in a.Rect], str(a.A.URI) if '/A' in a else None] for a in (pg.get('/Annots') or [])] for pg in p.pages]))`, out);
  console.log(JSON.stringify(annots));
  for (let i = 0; i < 4; i++) {
    const link = annots[i].find((a) => a[0] === '/Link');
    assert(link && JSON.stringify(link[1]) === '[270,24,350,44]' && link[2] === `https://example.com/p${i + 1}`, `page ${i + 1}: the link is gone or changed: ` + JSON.stringify(annots[i]));
  }
  assert(!annots[2].some((a) => a[0] === '/Widget'), 'the widget under the erase was not baked');
  // the pages look like the source outside the edits, in Ghostscript and pdf.js
  const edits = [[[255, 736, 160, 34]], [[262, 740, 98, 32]], [[355, 740, 70, 32], [60, 356, 224, 48]], [[255, 736, 160, 34]]]; // (top-left page units)
  for (let i = 0; i < 4; i++) {
    const ig = edits[i].map(([x, y, w, h]) => [x * 2, y * 2, w * 2, h * 2]);
    const [g] = diffShare(gsRender(src, i + 1, 144, `${TMP}p155_a${i}.png`), gsRender(out, i + 1, 144, `${TMP}p155_b${i}.png`), 40, ig);
    assert(g < 0.0005, `page ${i + 1}: Ghostscript render changed outside the edits (${(g * 100).toFixed(3)}%)`);
  }
  const t2 = await launch(out);
  const t3 = await launch(src);
  for (const i of [0, 1, 3]) {
    const ig = edits[i].map(([x, y, w, h]) => [x * 2, y * 2, w * 2, h * 2]);
    const [p] = diffShare(await appRender(t3, i, 2, `${TMP}p155_c${i}.png`), await appRender(t2, i, 2, `${TMP}p155_d${i}.png`), 40, ig);
    assert(p < 0.0005, `page ${i + 1}: pdf.js render changed outside the edits (${(p * 100).toFixed(3)}%)`);
  }
  assert(!t.errors().length, t.errors().join('\n'));
};
