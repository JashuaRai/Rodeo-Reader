// An image with an embedded ICC profile saves with that profile, so viewers
// show the colors the app shows (Adobe RGB 120,180,100 is about 80,181,94 sRGB).
import { qpdfCheck, gsRender, pixels, py } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';
export default async ({ launch }) => {
  const t = await launch('test/fixtures/struct_adobergb.png');
  const app = await t.eval(() => Array.from(window.__ls.doc.pages[0].source.canvas.getContext('2d').getImageData(50, 50, 1, 1).data.slice(0, 3)));
  const out = `${TMP}ls_s52.pdf`;
  await t.save(out);
  qpdfCheck(out);
  // the page is 300 px at 150 dpi, so a 150 dpi render has the same pixel grid
  const [saved] = pixels(gsRender(out, 1, 150, `${TMP}ls_s52.png`), [[50, 50]]);
  const cs = py(`import sys,json,pikepdf
pdf=pikepdf.open(sys.argv[1])
im=[v for v in pdf.pages[0].Resources.XObject.values() if v.get('/Subtype')=='/Image'][0]
cs=im.ColorSpace
print(json.dumps([str(cs[0]), int(cs[1].N)] if isinstance(cs, pikepdf.Array) else [str(cs)]))`, out);
  console.log('app', app, 'saved', saved, 'colorspace', cs);
  if (cs[0] !== '/ICCBased' || cs[1] !== 3) throw new Error('image not tagged with its ICC profile: ' + cs);
  if (app.some((v, i) => Math.abs(v - saved[i]) > 4)) throw new Error(`app shows ${app}, saved file shows ${saved}`);
  console.log('ok ICC profile kept');
};
