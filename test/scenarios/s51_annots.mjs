// Annotations under an edit are baked into the page beneath the edit (so a
// stamp can't show over an erased area), others stay interactive; forms keep
// their /AcroForm and widgets point at their own page.
import { qpdfCheck, cleanNames, gsRender, pixels, appRender, diffShare, addPatches, py } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';
const blue = (p) => p[2] > 200 && p[0] < 60 && p[1] < 60;
const white = (p) => p.every((v) => v > 245);
export default async ({ launch }) => {
  const t = await launch('test/fixtures/struct_forms.pdf');
  // units = PDF points from the top: y = 500 - pdfY
  await addPatches(t, 0, [
    { x: 30, y: 55, w: 90, h: 50 }, // left half of the blue stamp + "ORIGINAL"
    { x: 30, y: 205, w: 200, h: 50 }, // the 'erase' text field
    { x: 240, y: 155, w: 100, h: 50 }, // the screen-only red square
  ]);
  const out = `${TMP}ls_s51.pdf`;
  await t.save(out);
  qpdfCheck(out);
  cleanNames(out);
  const saved = gsRender(out, 1, 72, `${TMP}ls_s51_gs.png`);
  const [under, right, corner, past, square] = pixels(saved, [[60, 80], [160, 80], [197, 62], [206, 80], [290, 180]]);
  if (!white(under)) throw new Error(`stamp shows over the erased area: ${under}`);
  if (!blue(right) || !blue(corner)) throw new Error(`stamp outside the erase lost or misplaced: ${right} ${corner}`);
  if (blue(past)) throw new Error(`stamp drawn past its /Rect: ${past}`);
  if (!white(square)) throw new Error(`screen-only annotation shows over the erased area: ${square}`);
  const app = await appRender(t, 0, 2, `${TMP}ls_s51_app.png`);
  const [share] = diffShare(app, gsRender(out, 1, 144, `${TMP}ls_s51_gs2.png`));
  if (share > 0.005) throw new Error(`app and saved file differ on ${(share * 100).toFixed(2)}% of pixels`);
  const r = py(`import sys,json,pikepdf
pdf=pikepdf.open(sys.argv[1]);root=pdf.Root
pages=[p.obj for p in pdf.pages]
annots=[[str(a.get('/Subtype')) for a in p.get('/Annots',[])] for p in pages]
bad=[]
for i,p in enumerate(pages):
  for a in p.get('/Annots',[]):
    if a.get('/Subtype')=='/Widget' and a.get('/P') is not None and a.P.objgen!=p.objgen: bad.append(i)
af=root.get('/AcroForm')
names=[str(f.T) for f in af.Fields] if af is not None else None
oc=root.get('/OCProperties')
scr=[str(g.Name) for g in oc.OCGs if '/Usage' in g] if oc is not None else []
print(json.dumps(dict(annots=annots,bad=bad,names=names,da=af is not None and '/DA' in af,dr=af is not None and '/DR' in af,screen=scr,asev=oc is not None and '/AS' in oc.D)))`, out);
  console.log(JSON.stringify(r));
  if (JSON.stringify(r.annots[0].sort()) !== JSON.stringify(['/Link', '/Widget'])) throw new Error('page 1 should keep only the link and the untouched field: ' + r.annots[0]);
  if (!r.names || r.names.join() !== 'keep,page2') throw new Error('AcroForm fields: ' + r.names);
  if (!r.da || !r.dr) throw new Error('AcroForm lost /DA or /DR');
  if (r.bad.length) throw new Error('widget /P points at another page on page(s) ' + r.bad);
  if (!r.screen.length || !r.asev) throw new Error('screen-only annotation not kept out of print');
  console.log('ok annotations + forms');
};
