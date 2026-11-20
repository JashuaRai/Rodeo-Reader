// A vector page with one 100 dpi photo on it: edits inside the photo come out
// at 100 dpi, edits on the vector content keep the high-resolution policy, and
// a lifted piece's resolution changes smoothly with its size (no 2x jump).
import { py } from '../pdfcheck.mjs';
import { newImages } from '../dpi.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const PDF = `${TMP}ls_s36_mixed.pdf`;
export default async ({ launch }) => {
  py(`import json,numpy as np,pikepdf
from pikepdf import Pdf,Name,Dictionary,Stream
rng=np.random.default_rng(3); w,h=417,278
a=np.clip(200+rng.normal(0,18,(h,w)),0,255); a[100:110,40:380]=40; a[180:186,60:300]=60
pdf=Pdf.new(); img=Stream(pdf,a.astype(np.uint8).tobytes(),Type=Name.XObject,Subtype=Name.Image,Width=w,Height=h,ColorSpace=Name.DeviceGray,BitsPerComponent=8)
font=Dictionary(Type=Name.Font,Subtype=Name.Type1,BaseFont=Name.Helvetica)
c=b'BT /F1 14 Tf 72 700 Td (A line of real vector text above the photo) Tj ET q 300 0 0 200 100 300 cm /Im1 Do Q'
pg=pdf.add_blank_page(page_size=(612,792)); pg.Resources=Dictionary(XObject=Dictionary(Im1=img),Font=Dictionary(F1=font)); pg.Contents=Stream(pdf,c)
pdf.save('${PDF}'); print(json.dumps(1))`);
  const t = await launch(PDF);
  const info = await t.eval(() => { const p = window.__ls.doc.pages[0]; return { ws: p.workScale, scan: p.scan, images: p.images, text: p.vectorText?.length }; });
  console.log('page', JSON.stringify(info));
  await t.save(`${TMP}ls_s36_base.pdf`);
  const reset = () => t.eval(() => { const p = window.__ls.doc.pages[0]; p.layers = []; p.objects = []; });
  const lift = (r, copy = false) => t.eval(async ([r, copy]) => {
    const a = window.__ls, p = a.doc.pages[0], ws = p.workScale;
    const { maskFromRect } = await import('./js/raster.js');
    a.setSelection(p, maskFromRect(Math.round(r[0] * ws), Math.round(r[1] * ws), Math.round(r[2] * ws), Math.round(r[3] * ws)));
    const o = await a.liftSelection(copy);
    return (o.canvas.width / o.w) * 72;
  }, [r, copy]);
  // inside the photo (units: x 100-400, y 292-492)
  const inPhoto = await lift([150, 380, 150, 30]);
  await t.save(`${TMP}ls_s36_photo_lasso.pdf`);
  const photoLasso = newImages(`${TMP}ls_s36_photo_lasso.pdf`, `${TMP}ls_s36_base.pdf`).map((i) => Math.round(i.dpi));
  await reset();
  await t.eval(async () => {
    const a = window.__ls, p = a.doc.pages[0], ws = p.workScale;
    const { maskFromRect } = await import('./js/raster.js');
    a.setSelection(p, maskFromRect(200 * ws, 420 * ws, 60 * ws, 20 * ws));
    await a.eraseSelection();
  });
  await t.save(`${TMP}ls_s36_photo_erase.pdf`);
  const photoErase = newImages(`${TMP}ls_s36_photo_erase.pdf`, `${TMP}ls_s36_base.pdf`).map((i) => Math.round(i.dpi));
  await reset();
  // on the vector text
  const onText = await lift([70, 76, 200, 22], true);
  await reset();
  // vector area, sizes either side of the old 3 MP / 2x switch (750k work px)
  const small = await lift([20, 500, 215, 215], true);
  const big = await lift([20, 500, 219, 219], true);
  await reset();
  const res = { inPhoto, photoLasso, photoErase, onText, small, big };
  console.log(JSON.stringify(res));
  assert(Math.abs(inPhoto - 100) < 1.5, 'piece inside the photo not at its 100 dpi');
  assert(photoLasso.length === 2 && photoLasso.every((d) => Math.abs(d - 100) <= 1), 'lift inside the photo not saved at 100 dpi');
  assert(photoErase.length === 1 && Math.abs(photoErase[0] - 100) <= 1, 'erase inside the photo not saved at 100 dpi');
  assert(Math.abs(onText - 576) < 1, 'piece of vector text not at 576 dpi');
  assert(small / big < 1.05, `piece resolution jumps with size: ${small.toFixed(0)} vs ${big.toFixed(0)} dpi`);
  assert(big >= 288, 'big piece below work resolution');
  assert(info.ws === 4 && !info.scan, 'a vector page with a photo is not a scan');
  assert(info.images.length === 1 && Math.abs((info.images[0].scale * 72) - 100.08) < 0.5, 'photo resolution not found');
  assert(info.text >= 1, 'vector text not found');
  console.log('s36 ok');
};
