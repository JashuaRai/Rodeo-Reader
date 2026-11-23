// Text on scans matches what's there. On a mixed-raster scan (150 dpi gray
// background + 300 dpi 1-bit text layer) retyped text is 1-bit at 300 dpi with
// the layer's ink weight, no gray edges. New text typed on a scan gets the
// scan's look too: 1-bit like the retyped text near it, or on a grainy gray
// scan its blur, grain and ink tone.
import { py } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const MRC = `${TMP}ls_s39_mrc.pdf`, GRAY = `${TMP}ls_s39_gray.png`, DARK = `${TMP}ls_s39_dark.png`;
export default async ({ launch }) => {
  py(`import json,numpy as np
from PIL import Image,ImageDraw,ImageFont,ImageFilter
from pikepdf import Pdf,Name,Dictionary,Stream,Array
rng=np.random.default_rng(5)
bg=np.clip(228+rng.normal(0,6,(1650,1275)),0,255).astype(np.uint8)
m=Image.new('1',(2550,900),1); d=ImageDraw.Draw(m)
f=ImageFont.truetype('/System/Library/Fonts/Supplemental/Courier New.ttf',50)
for i,s in enumerate(['RECORDS REQUESTED FOR THE CLAIM BELOW','PLEASE SEND THE DOCUMENTS LISTED HERE','THE REVIEW MUST BE DONE WITHIN THIRTY DAYS','CONTACT THE OFFICE WITH ANY QUESTIONS']):
  d.text((150,80+i*110),s,font=f,fill=0)
p=Pdf.new()
bgi=Stream(p,bg.tobytes(),Type=Name.XObject,Subtype=Name.Image,Width=1275,Height=1650,ColorSpace=Name.DeviceGray,BitsPerComponent=8)
mk=Stream(p,m.tobytes(),Type=Name.XObject,Subtype=Name.Image,Width=2550,Height=900,ImageMask=True,BitsPerComponent=1)
pg=p.add_blank_page(page_size=(612,792)); pg.Resources=Dictionary(XObject=Dictionary(B=bgi,M=mk))
pg.Contents=Stream(p,b'q 612 0 0 792 0 0 cm /B Do Q q 0.12 g 612 0 0 216 0 500 cm /M Do Q')
p.save('${MRC}')
# grainy gray 150 dpi scan (as in s35)
k=4; W,H=1275,1650
fa=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf',12*600//72)
mm=Image.new('L',(W*k,H*k),0); dd=ImageDraw.Draw(mm)
for i,s in enumerate(['The quick brown fox jumps over the lazy dog','Reading glasses were found in the top drawer','Morning walk around the garden took twenty minutes']): dd.text((150*k,(200+i*40)*k),s,font=fa,fill=255)
a=np.asarray(mm.resize((W,H),Image.BOX).filter(ImageFilter.GaussianBlur(0.9)),float)/255
out=np.clip((236+rng.normal(0,5,(H,W)))*(1-a)+(70+rng.normal(0,14,(H,W)))*a,0,255).astype(np.uint8)
Image.fromarray(out).convert('RGB').save('${GRAY}',dpi=(150,150))
# 300 dpi scan: dark bold text between light dotted (halftone) table rules
W,H=2550,3300
fb=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Bold.ttf',12*300//72)
mm=Image.new('L',(W*2,H*2),0); dd=ImageDraw.Draw(mm)
for i,s in enumerate(['Resident was able to recall the season','Location of own room was recalled','Staff names and faces were recalled']): dd.text((300*2,(600+i*120)*2),s,font=fb,fill=255)
a=np.asarray(mm.resize((W,H),Image.BOX).filter(ImageFilter.GaussianBlur(1.0)),float)/255
out=(240+rng.normal(0,5,(H,W)))*(1-a)+(55+rng.normal(0,12,(H,W)))*a
for i in range(4):
  y=570+i*120; out[y:y+3,250:2300:4]=190
out=np.clip(out,0,255).astype(np.uint8)
Image.fromarray(out).convert('RGB').save('${DARK}',dpi=(300,300))
print(json.dumps(1))`);
  // --- 1-bit text layer ---
  const t = await launch(MRC);
  const r = await t.eval(async () => {
    const a = window.__ls, p = a.doc.pages[0];
    const { getTextModel, buildTextEdit } = await import('./js/textmodel.js');
    const { withBox, rasterizeObject, renderComposite } = await import('./js/render.js');
    const m = await getTextModel(a, p, { ocr: true });
    const lines = m.lines.slice().sort((x, y) => x.top - y.top);
    const { obj, patches } = await buildTextEdit(p, [lines[1]]);
    obj.lines[0].runs[0].text = obj.lines[0].runs[0].text.replace('LISTED', 'CITED');
    const o = withBox(obj);
    p.objects = [o];
    p.layers = patches;
    const ras = rasterizeObject(o, o.rasterScale).canvas;
    const al = ras.getContext('2d').getImageData(0, 0, ras.width, ras.height).data;
    let partial = 0, inked = 0;
    for (let i = 3; i < al.length; i += 4) if (al[i] > 0 && al[i] < 255) partial++; else if (al[i]) inked++;
    // at 25% opacity the same glyph pixels, a quarter as opaque
    const faint = rasterizeObject({ ...o, opacity: 0.25 }, o.rasterScale).canvas;
    const fa = faint.getContext('2d').getImageData(0, 0, faint.width, faint.height).data;
    let fInk = 0, fAlpha = 0;
    for (let i = 3; i < fa.length; i += 4) if (fa[i]) (fInk++, (fAlpha = Math.max(fAlpha, fa[i])));
    // ink thickness (ink px per inked column) on the page at 300 dpi, retyped vs untouched line
    const s = p.workScale, c = await renderComposite(p, s), g = c.getContext('2d');
    const weight = (b) => {
      const x = Math.round(b.x * s), y = Math.round(b.y * s), w = Math.round(b.w * s), h = Math.round(b.h * s);
      const d = g.getImageData(x, y, w, h).data;
      let n = 0, cols = 0;
      for (let xx = 0; xx < w; xx++) {
        let col = 0;
        for (let yy = 0; yy < h; yy++) if (d[(yy * w + xx) * 4] < 128) col++;
        n += col;
        if (col) cols++;
      }
      return n / Math.max(1, cols);
    };
    const ref = lines[2];
    return {
      dpi: o.rasterScale * 72, bilevel: o.bilevel, soft: o.softness, texture: o.texture, partial, inked, fInk, fAlpha,
      edited: weight({ x: o.x, y: o.y, w: o.w, h: o.h }), ref: weight({ x: ref.x - 2, y: ref.top - 3, w: ref.w + 4, h: ref.bottom - ref.top + 6 }),
    };
  });
  console.log('1-bit layer', JSON.stringify(r));
  assert(Math.abs(r.dpi - 300) < 1, 'retyped text not at the text layer resolution: ' + r.dpi);
  assert(r.bilevel > 0 && !r.soft && !r.texture, 'retyped text on a 1-bit layer is not 1-bit');
  assert(r.partial === 0 && r.inked > 100, `retyped text has ${r.partial} gray edge pixels on a 1-bit layer`);
  assert(r.fInk === r.inked && Math.abs(r.fAlpha - 64) <= 1, `1-bit text at 25% opacity: ${r.fInk} of ${r.inked} px, alpha ${r.fAlpha}`);
  assert(r.edited / r.ref > 0.8 && r.edited / r.ref < 1.25, `ink weight ${r.edited.toFixed(2)} vs the layer's ${r.ref.toFixed(2)}`);
  // new text typed next to it takes the same look
  await t.tool('addtext'); // (w5-i: new boxes come from Add Text)
  await t.click(0, 300, 270);
  await t.type('NEW WORDS');
  await t.key('Escape');
  const nt = await t.eval(() => { const o = window.__ls.doc.pages[0].objects.find((x) => x.lines.some((l) => l.runs.some((r) => r.text.includes('NEW')))); return o && { dpi: o.rasterScale * 72, bilevel: o.bilevel }; });
  console.log('new text on the 1-bit layer', JSON.stringify(nt));
  assert(nt && Math.abs(nt.dpi - 300) < 1 && nt.bilevel > 0, 'new text on a 1-bit layer is not 1-bit');
  await t.close();
  // --- grainy gray scan: new text gets its blur, grain and ink tone ---
  const u = await launch(GRAY);
  await u.tool('addtext');
  await u.click(0, 300, 600);
  await u.type('Typed note');
  await u.key('Escape');
  const g = await u.eval(() => {
    const o = window.__ls.doc.pages[0].objects[0];
    if (!o) return null;
    const n = parseInt(o.lines[0].runs[0].style.color.slice(1), 16);
    return { dpi: (o.rasterScale * 72) / window.__ls.doc.pages[0].ptPerUnit, soft: o.softness, texture: o.texture, luma: 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) };
  });
  console.log('new text on a grainy scan', JSON.stringify(g));
  assert(g && Math.abs(g.dpi - 150) < 1, 'new text not at the scan resolution');
  assert(g.soft > 0.3 && g.soft < 2, 'new text not softened like the scan (~1 px): ' + g.soft);
  assert(g.texture?.sigma > 5, 'new text has no ink grain');
  assert(g.luma > 50 && g.luma < 135, 'new text not in the scan ink tone (gray, like retyped text there): ' + g.luma);
  await u.close();
  // --- dark bold text between light dotted rules: new text takes the text's
  // ink tone (stroke cores), not the rules', and the retyped text's blur ---
  const v = await launch(DARK);
  const dk = await v.eval(async () => {
    const a = window.__ls, p = a.doc.pages[0], T = await import('./js/textmodel.js'), R = await import('./js/render.js');
    const m = await T.getTextModel(a, p, { ocr: true });
    const ln = m.lines.slice().sort((x, y) => x.top - y.top)[0];
    const { obj } = await T.buildTextEdit(p, [ln]);
    const look = await T.scanLook(p, { x: 1500, y: ln.bottom + 240 }, { ...(await import('./js/fonts.js')).familyStyle('Arial'), size: 50, color: '#000000' });
    const n = parseInt(look.color.slice(1), 16);
    return { retypeSoft: obj.softness, soft: look.softness, luma: 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255), units: 1 / p.ptPerUnit };
  });
  console.log('new text on a dark scan with dotted rules', JSON.stringify(dk));
  assert(dk.luma < 100, 'new text paler than the scan ink (stroke cores ~55-75): ' + dk.luma);
  assert(dk.soft > 0.5 * dk.retypeSoft && dk.soft < 1.6 * dk.retypeSoft, `new text blur ${dk.soft.toFixed(2)} vs retyped ${dk.retypeSoft.toFixed(2)}`);
  console.log('s39 ok');
};
