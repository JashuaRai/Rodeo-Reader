// Baked annotation appearances keep the annotation's optional content: a stamp
// in a layer that is off (directly or through a membership dictionary) stays
// hidden next to an edit. Widgets on a page shown twice stay visible on both
// copies (interactive on the first).
import { qpdfCheck, cleanNames, gsRender, pixels, appRender, diffShare, addPatches, repeatPage, py } from '../pdfcheck.mjs';
const white = (p) => p.every((v) => v > 245);
const red = (p) => p[0] > 200 && p[1] < 60 && p[2] < 60;
export default async ({ launch }) => {
  let t = await launch('test/fixtures/struct_ocannot.pdf');
  // erase the left corner of each stamp (units: y = 500 - pdfY)
  await addPatches(t, 0, [{ x: 30, y: 55, w: 40, h: 50 }, { x: 30, y: 155, w: 40, h: 50 }, { x: 30, y: 255, w: 40, h: 50 }]);
  let out = '/tmp/ls_s57a.pdf';
  await t.save(out);
  qpdfCheck(out);
  cleanNames(out);
  const saved = gsRender(out, 1, 72, '/tmp/ls_s57a.png');
  const [offStamp, ocmdStamp, onStamp] = pixels(saved, [[150, 80], [150, 180], [150, 280]]);
  if (!white(offStamp)) throw new Error(`stamp in an /OFF layer shows after Save: ${offStamp}`);
  if (!white(ocmdStamp)) throw new Error(`stamp hidden by an OCMD shows after Save: ${ocmdStamp}`);
  if (!red(onStamp)) throw new Error(`stamp in an /ON layer lost: ${onStamp}`);
  const [share] = diffShare(await appRender(t, 0, 1, '/tmp/ls_s57a_app.png'), saved);
  if (share > 0.005) throw new Error(`app and saved file differ on ${(share * 100).toFixed(2)}% of pixels`);
  await t.close();

  t = await launch('test/fixtures/struct_forms.pdf');
  await repeatPage(t, 1);
  out = '/tmp/ls_s57b.pdf';
  await t.save(out);
  qpdfCheck(out);
  cleanNames(out);
  const [same] = diffShare(gsRender(out, 2, 144, '/tmp/ls_s57b2.png'), gsRender(out, 3, 144, '/tmp/ls_s57b3.png'), 32);
  if (same > 0.0002) throw new Error(`second copy of the page renders differently (${(same * 100).toFixed(3)}%): field lost?`);
  const r = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);pages=[pg.obj for pg in p.pages]
w=[[str(a.get('/T','')) or str(a.get('/Parent',{}).get('/T','')) for a in pg.get('/Annots',[]) if a.get('/Subtype')=='/Widget'] for pg in pages]
f=[f for f in p.Root.AcroForm.Fields if str(f.T)=='page2'][0]
print(json.dumps(dict(widgets=w,P=[pages.index(k.P) if '/P' in k else -1 for k in (f.Kids if '/Kids' in f else [f])])))`, out);
  console.log(JSON.stringify(r));
  if (!r.widgets[1].includes('page2') || r.widgets[2].length) throw new Error('field should stay interactive on the first copy only: ' + JSON.stringify(r.widgets));
  if (JSON.stringify(r.P) !== '[1]') throw new Error('page2 widget /P: ' + r.P);
  console.log('ok annotation layers + repeated page widgets');
};
