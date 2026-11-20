// Retyped text on a grainy 150 dpi scan matches it: drawn at 150 dpi, with the
// scan's edge blur, ink grain and ink tone, not as flat sharp type.
import { writeFileSync } from 'node:fs';
import { py } from '../pdfcheck.mjs';
import { placedImages } from '../dpi.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const SCAN = `${TMP}ls_s35_scan.png`;
export default async ({ launch }) => {
  // the scan: text drawn at 600 dpi, box-downsampled to 150, blurred, gray
  // grainy ink on grainy paper
  py(`import json,numpy as np
from PIL import Image,ImageDraw,ImageFont,ImageFilter
rng=np.random.default_rng(7); W,H=1275,1650; k=4
f=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf',12*600//72)
m=Image.new('L',(W*k,H*k),0); d=ImageDraw.Draw(m)
lines=['The quick brown fox jumps over the lazy dog','Reading glasses were found in the top drawer','Morning walk around the garden took twenty minutes','Lunch was served at noon with fresh orange juice','Evening reading of the newspaper before supper']
for i,s in enumerate(lines): d.text((150*k//1,(200+i*40)*k),s,font=f,fill=255)
a=np.asarray(m.resize((W,H),Image.BOX).filter(ImageFilter.GaussianBlur(0.9)),float)/255
paper=236+rng.normal(0,5,(H,W)); ink=70+rng.normal(0,14,(H,W))
out=np.clip(paper*(1-a)+ink*a,0,255).astype(np.uint8)
Image.fromarray(out).convert('RGB').save('${SCAN}',dpi=(150,150))
print(json.dumps(1))`);
  const t = await launch(SCAN);
  const r = await t.eval(async () => {
    const a = window.__ls, p = a.doc.pages[0];
    const { getTextModel, buildTextEdit } = await import('./js/textmodel.js');
    const { withBox, renderComposite } = await import('./js/render.js');
    const m = await getTextModel(a, p, { ocr: true });
    const lines = m.lines.slice().sort((x, y) => x.top - y.top);
    const ln = lines[1], ref = lines[2];
    const { obj, patches } = await buildTextEdit(p, [ln]);
    obj.lines[0].runs[0].text = obj.lines[0].runs[0].text.replace('drawer', 'closet');
    const o = withBox(obj);
    p.objects = [o];
    p.layers = patches;
    const c = await renderComposite(p, 1);
    const box = (b) => ({ x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h) });
    return {
      lines: lines.map((l) => l.text), dpi: (o.rasterScale * 72) / p.ptPerUnit, soft: o.softness, texture: o.texture,
      png: c.toDataURL('image/png'), edited: box({ x: o.x, y: o.y, w: o.w, h: o.h }), ref: box({ x: ref.x, y: ref.top - 4, w: ref.w, h: ref.bottom - ref.top + 8 }),
    };
  });
  console.log('lines', r.lines.length, 'dpi', r.dpi, 'soft', r.soft, 'texture', JSON.stringify(r.texture));
  assert(Math.abs(r.dpi - 150) < 0.5, 'retyped text not drawn at the scan resolution: ' + r.dpi);
  // compare the retyped line with an untouched one, on the page composite
  writeFileSync(`${TMP}ls_s35_comp.png`, Buffer.from(r.png.split(',')[1], 'base64'));
  const stats = py(`import sys,json,numpy as np
from PIL import Image
im=np.asarray(Image.open(sys.argv[1]).convert('L'),float)
def st(b):
  a=im[b['y']:b['y']+b['h'],b['x']:b['x']+b['w']]
  ink=a<150; inside=ink.copy(); inside[1:-1,1:-1]&=ink[:-2,1:-1]&ink[2:,1:-1]&ink[1:-1,:-2]&ink[1:-1,2:]
  inside[[0,-1],:]=False; inside[:,[0,-1]]=False
  g=np.hypot(*np.gradient(a)); c=np.median(a[~ink])-np.median(a[ink])
  return {'grain':float(a[inside].std()),'tone':float(a[ink].mean()),'edge':float(np.percentile(g,99.5)/c),'n':int(inside.sum())}
print(json.dumps({k:st(json.loads(sys.argv[i])) for k,i in (('edited',2),('ref',3))}))`, `${TMP}ls_s35_comp.png`, JSON.stringify(r.edited), JSON.stringify(r.ref));
  console.log(JSON.stringify(stats));
  const { edited: e, ref } = stats;
  assert(e.n > 25 && ref.n > 25, 'no ink found');
  assert(e.grain > 0.6 * ref.grain, `retyped ink is flat: grain ${e.grain.toFixed(1)} vs scan ${ref.grain.toFixed(1)}`);
  assert(e.grain < 1.6 * ref.grain, `retyped ink grainier than the scan: ${e.grain.toFixed(1)} vs ${ref.grain.toFixed(1)}`);
  assert(Math.abs(e.tone - ref.tone) < 25, `ink tone differs: ${e.tone.toFixed(0)} vs ${ref.tone.toFixed(0)}`);
  assert(e.edge / ref.edge < 1.35 && e.edge / ref.edge > 0.7, `edge sharpness differs: ${(e.edge / ref.edge).toFixed(2)}x the scan's`);
  await t.save(`${TMP}ls_s35.pdf`);
  const imgs = placedImages(`${TMP}ls_s35.pdf`).images;
  console.log('saved', JSON.stringify(imgs.map((i) => [i.px, Math.round(i.dpi)])));
  assert(imgs.length === 3 && imgs.every((i) => Math.abs(i.dpi - 150) < 1), 'saved overlays not at 150 dpi');
  // a signature stamped on the scan: scan resolution, softened like the scan (~1 px)
  const sig = await t.eval(async () => {
    const a = window.__ls, p = a.doc.pages[0];
    p.objects = [];
    p.layers = [];
    const { typedSignature } = await import('./js/signature.js');
    const { scanSoftness } = await import('./js/textmodel.js');
    const c = typedSignature('J. Rai', 'Snell Roundhand', '#111111');
    a.activeSig = { id: 'sig35', canvas: c, widthPt: 150, png: c.toDataURL() };
    const w = 150 / p.ptPerUnit, h = (w * c.height) / c.width;
    return { blur: await scanSoftness(p, { x: 300, y: 330 - h / 2, w, h, canvas: c }), w };
  });
  await t.tool('sign');
  await t.click(0, 300 + sig.w / 2, 330);
  const placed = await t.eval(() => { const o = window.__ls.doc.pages[0].objects[0]; return o.canvas.width / o.w; });
  console.log('signature', JSON.stringify(sig), 'px/unit', placed);
  assert(Math.abs(placed - 1) < 0.02, 'signature not at the scan resolution');
  assert(sig.blur > 0.5 && sig.blur < 1.6, 'signature not softened like the scan: ' + sig.blur);
  console.log('s35 ok');
};
