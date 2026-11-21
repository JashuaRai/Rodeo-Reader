// A text edit's patch is only dropped when nothing at all is under it in any
// viewer state: over a watermark in a layer that is off by default, or under
// an annotation, it is kept (turning the layer on must not show the old area).
import { PDFDocument, StandardFonts, PDFName, PDFString } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, py } from '../pdfcheck.mjs';
import { pageInfo } from '../realtext.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

async function build(path) {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const ocg = d.context.register(d.context.obj({ Type: 'OCG', Name: PDFString.of('Watermark') }));
  d.catalog.set(PDFName.of('OCProperties'), d.context.obj({ OCGs: [ocg], D: { OFF: [ocg], Order: [ocg] } }));
  const line = 'BT /F1 14 Tf 72 620 Td (Edit this line please) Tj ET';
  const p1 = d.addPage([612, 792]);
  p1.node.set(PDFName.of('Resources'), d.context.obj({ Font: { F1: font.ref }, Properties: { MC0: ocg } }));
  p1.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(`/OC /MC0 BDC 0.2 0.4 0.9 rg 60 600 320 50 re f EMC\n0 g ${line}`)));
  const p2 = d.addPage([612, 792]);
  p2.node.set(PDFName.of('Resources'), d.context.obj({ Font: { F1: font.ref } }));
  p2.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(`0 g ${line}`)));
  const link = d.context.register(d.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [60, 605, 400, 645], Border: [0, 0, 0], A: { S: 'URI', URI: PDFString.of('https://example.com/') } }));
  p2.node.set(PDFName.of('Annots'), d.context.obj([link]));
  writeFileSync(path, await d.save());
}

export default async ({ launch, OUT }) => {
  const src = TMP + 'p139_patch.pdf';
  await build(src);
  const t = await launch(src);
  for (const i of [0, 1]) {
    await t.eval((i) => window.__ls.features.scrollToPage(window.__ls.doc.pages[i], false), i);
    await t.idle(300);
    await t.tool('text');
    await t.click(i, 100, 167);
    assert(await t.selectText('please'), 'no "please" on page ' + (i + 1) + ': ' + JSON.stringify(await t.editorText()));
    await t.type('ok');
    await t.key('Escape');
  }
  const out = OUT + 'p139_patch.pdf';
  await t.save(out);
  qpdfCheck(out);
  const p1 = pageInfo(out, 1), p2 = pageInfo(out, 2);
  console.log('images', p1.images, p2.images, JSON.stringify([p1.text, p2.text]));
  assert(p1.images === 1, 'patch over the hidden watermark was dropped');
  assert(p2.images === 1, 'patch under the annotation was dropped');
  for (const p of [p1, p2]) assert(/Edit this line ok/.test(p.text) && !/please/.test(p.text), 'edited text: ' + p.text);
  // with the layer turned on, the old line's area still shows the patch:
  // no watermark blue where the removed words were
  const blue = py(`import sys,json,pikepdf,subprocess
p=pikepdf.open(sys.argv[1]);oc=p.Root.OCProperties
oc.D.ON=oc.D.OFF;del oc.D['/OFF']
p.save(sys.argv[2])
subprocess.run(['gs','-q','-sDEVICE=png16m','-r72','-dFirstPage=1','-dLastPage=1','-o',sys.argv[3],sys.argv[2]],check=True)
from PIL import Image
im=Image.open(sys.argv[3]).convert('RGB')
# inside the patch (the old line's box: baseline 620, 14 pt); the watermark band is y 600-650 (PDF), x 60-380
n=0
for x in range(75,190,2):
  for y in range(792-631,792-618,2):
    r,g,b=im.getpixel((x,y))
    if b>180 and r<120: n+=1
print(json.dumps(n))`, out, TMP + 'p139_on.pdf', OUT + 'p139_on.png');
  console.log('watermark pixels showing in the patched area', blue);
  assert(blue === 0, 'turning the layer on shows the watermark where the patch was: ' + blue);
  assert(!t.errors().length, t.errors().join('\n'));
};
