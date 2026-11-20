// Baked annotation appearances keep the annotation's optional content: a stamp
// in a layer that is off (directly or through a membership dictionary) stays
// hidden next to an edit. Widgets on a page shown twice stay visible on both
// copies (interactive on the first), also when they have no appearance stream:
// check boxes and radio buttons keep their state; a widget that can't be
// painted becomes a second widget of its field; generating one widget's
// appearance never changes another widget's.
import { qpdfCheck, cleanNames, gsRender, pixels, appRender, diffShare, addPatches, repeatPage, py } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';
const white = (p) => p.every((v) => v > 245);
const red = (p) => p[0] > 200 && p[1] < 60 && p[2] < 60;
export default async ({ launch }) => {
  let t = await launch('test/fixtures/struct_ocannot.pdf');
  // erase the left corner of each stamp (units: y = 500 - pdfY)
  await addPatches(t, 0, [{ x: 30, y: 55, w: 40, h: 50 }, { x: 30, y: 155, w: 40, h: 50 }, { x: 30, y: 255, w: 40, h: 50 }]);
  let out = `${TMP}ls_s57a.pdf`;
  await t.save(out);
  qpdfCheck(out);
  cleanNames(out);
  const saved = gsRender(out, 1, 72, `${TMP}ls_s57a.png`);
  const [offStamp, ocmdStamp, onStamp] = pixels(saved, [[150, 80], [150, 180], [150, 280]]);
  if (!white(offStamp)) throw new Error(`stamp in an /OFF layer shows after Save: ${offStamp}`);
  if (!white(ocmdStamp)) throw new Error(`stamp hidden by an OCMD shows after Save: ${ocmdStamp}`);
  if (!red(onStamp)) throw new Error(`stamp in an /ON layer lost: ${onStamp}`);
  const [share] = diffShare(await appRender(t, 0, 1, `${TMP}ls_s57a_app.png`), saved);
  if (share > 0.005) throw new Error(`app and saved file differ on ${(share * 100).toFixed(2)}% of pixels`);
  await t.close();

  t = await launch('test/fixtures/struct_forms.pdf');
  await repeatPage(t, 1);
  out = `${TMP}ls_s57b.pdf`;
  await t.save(out);
  qpdfCheck(out);
  cleanNames(out);
  const [same] = diffShare(gsRender(out, 2, 144, `${TMP}ls_s57b2.png`), gsRender(out, 3, 144, `${TMP}ls_s57b3.png`), 32);
  if (same > 0.0002) throw new Error(`second copy of the page renders differently (${(same * 100).toFixed(3)}%): field lost?`);
  const r = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);pages=[pg.obj for pg in p.pages]
w=[[str(a.get('/T','')) or str(a.get('/Parent',{}).get('/T','')) for a in pg.get('/Annots',[]) if a.get('/Subtype')=='/Widget'] for pg in pages]
f=[f for f in p.Root.AcroForm.Fields if str(f.T)=='page2'][0]
print(json.dumps(dict(widgets=w,P=[pages.index(k.P) if '/P' in k else -1 for k in (f.Kids if '/Kids' in f else [f])])))`, out);
  console.log(JSON.stringify(r));
  if (!r.widgets[1].includes('page2') || r.widgets[2].length) throw new Error('field should stay interactive on the first copy only: ' + JSON.stringify(r.widgets));
  if (JSON.stringify(r.P) !== '[1]') throw new Error('page2 widget /P: ' + r.P);
  await t.close();

  // no /AP, /NeedAppearances: the copy gets a generated appearance
  t = await launch('test/fixtures/struct_noap.pdf');
  await repeatPage(t, 0);
  out = `${TMP}ls_s57c.pdf`;
  await t.save(out);
  qpdfCheck(out);
  cleanNames(out);
  const dup = gsRender(out, 2, 144, `${TMP}ls_s57c2.png`);
  const ink = py(`import sys,json,numpy as np;from PIL import Image
a=np.asarray(Image.open(sys.argv[1]).convert('L'))[int(160*2):int(200*2),int(50*2):int(300*2)]
print(json.dumps(int((a<128).sum())))`, dup);
  const [vsFirst] = diffShare(gsRender(out, 1, 144, `${TMP}ls_s57c1.png`), dup, 32);
  const [vsApp] = diffShare(await appRender(t, 1, 2, `${TMP}ls_s57c_app.png`), dup);
  console.log('no-AP copy: dark px', ink, 'vs first copy', vsFirst, 'vs app', vsApp);
  if (ink < 500) throw new Error('field without an appearance vanished from the repeated page');
  if (vsFirst > 0.0002) throw new Error(`copies render differently: ${(vsFirst * 100).toFixed(3)}%`);
  // pdf.js draws its own appearance for /NeedAppearances fields (text padding differs a little)
  if (vsApp > 0.02) throw new Error(`app and saved copy differ on ${(vsApp * 100).toFixed(2)}% of pixels`);
  await t.close();

  // buttons without /AP: the mark survives on both copies and under an edit
  const marks = (png) => py(`import sys,json,numpy as np;from PIL import Image
a=np.asarray(Image.open(sys.argv[1]).convert('L'))
print(json.dumps([int((a[128:192,x0+8:x0+72]<128).sum()) for x0 in (100,280,420)]))`, png);
  t = await launch('test/fixtures/struct_buttons.pdf');
  const before = marks(await appRender(t, 0, 2, `${TMP}ls_s57d_app.png`));
  await repeatPage(t, 0);
  out = `${TMP}ls_s57d.pdf`;
  await t.save(out);
  qpdfCheck(out);
  cleanNames(out);
  const m1 = marks(gsRender(out, 1, 144, `${TMP}ls_s57d1.png`)), m2 = marks(gsRender(out, 2, 144, `${TMP}ls_s57d2.png`));
  const sig = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);pages=[pg.obj for pg in p.pages]
def name(a):
  while '/T' not in a and '/Parent' in a: a=a.Parent
  return str(a.get('/T',''))
print(json.dumps([[name(a) for a in pg.get('/Annots',[]) if a.get('/Subtype')=='/Widget'] for pg in pages]))`, out);
  console.log('button marks app', before, 'saved', m1, m2, 'widgets', JSON.stringify(sig));
  // (pdf.js draws no radio button without /AP; viewers with /NeedAppearances do)
  if (before[0] < 50) throw new Error('fixture: app shows no check mark');
  if (m1[0] < 50 || m2[0] < 50) throw new Error(`check box mark lost on Save: ${m1[0]} / ${m2[0]}`);
  if (m1[1] < 500 || m2[1] < 500) throw new Error(`selected radio button lost on Save: ${m1[1]} / ${m2[1]}`);
  if (m1[2] > 500 || m2[2] > 500) throw new Error('unselected radio button drawn as selected'); // its off ring is fine
  if (!sig[1].includes('sig')) throw new Error('signature widget dropped from the repeated page: ' + JSON.stringify(sig));
  await t.close();
  t = await launch('test/fixtures/struct_buttons.pdf');
  await addPatches(t, 0, [{ x: 48, y: 58, w: 8, h: 8 }]); // corner of the check box
  out = `${TMP}ls_s57e.pdf`;
  await t.save(out);
  const m3 = marks(gsRender(out, 1, 144, `${TMP}ls_s57e.png`));
  if (m3[0] < 50) throw new Error('check box mark lost when baked under an edit: ' + m3[0]);
  await t.close();

  // a radio button under an edit: the whole group is baked, none left half-working
  t = await launch('test/fixtures/struct_buttons.pdf');
  await addPatches(t, 0, [{ x: 138, y: 58, w: 8, h: 8 }]); // corner of option A
  out = `${TMP}ls_s57g.pdf`;
  await t.save(out);
  qpdfCheck(out);
  const rg = py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]);af=p.Root.AcroForm
print(json.dumps(dict(fields=[str(f.T) for f in af.Fields],widgets=sum(1 for a in p.pages[0].obj.get('/Annots',[]) if a.get('/Subtype')=='/Widget'))))`, out);
  const m4 = marks(gsRender(out, 1, 144, `${TMP}ls_s57g.png`));
  console.log('radio bake', JSON.stringify(rg), m4);
  if (rg.fields.includes('choice') || rg.widgets !== 2) throw new Error('radio group split by an edit: ' + JSON.stringify(rg));
  if (m4[1] < 500 || m4[2] > 500) throw new Error('baked radio group shows the wrong selection: ' + m4);
  await t.close();

  // page 1 has its own appearance; generating page 2's must not replace it
  t = await launch('test/fixtures/struct_mixedap.pdf');
  const app0 = await appRender(t, 0, 2, `${TMP}ls_s57f_app0.png`);
  await repeatPage(t, 1);
  out = `${TMP}ls_s57f.pdf`;
  await t.save(out);
  qpdfCheck(out);
  await t.close();
  // viewers redraw /NeedAppearances fields from /DA: the reopened file must look the same too
  t = await launch(out);
  const [redrawn] = diffShare(app0, await appRender(t, 0, 2, `${TMP}ls_s57f_app1.png`), 20);
  if (redrawn > 0.0002) throw new Error(`untouched page 1 redraws differently after Save: ${(redrawn * 100).toFixed(3)}%`);
  const [changed] = diffShare(gsRender(new URL('../fixtures/struct_mixedap.pdf', import.meta.url).pathname, 1, 144, `${TMP}ls_s57f_a.png`), gsRender(out, 1, 144, `${TMP}ls_s57f_b.png`), 20);
  if (changed > 0.0002) throw new Error(`untouched page 1 changed: ${(changed * 100).toFixed(3)}%`);
  console.log('ok annotation layers + repeated page widgets');
};
