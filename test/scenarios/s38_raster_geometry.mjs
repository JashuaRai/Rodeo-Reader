// Where raster content really is: vector text over an image is protected by
// its real glyph extent (Tz, Tc, Tw, rise); a rotated image doesn't cover its
// bounding box's corners; a clipped image covers only its clip (any clip that
// isn't a rectangle: nothing). Such pages aren't scans. Vector marks on a
// scan (border, rule, footer) protect only where their ink is: the page stays
// a scan, edits elsewhere stay at the scan's resolution; highlights and white
// boxes protect nothing. Clipped-away layers don't raise an edit's resolution,
// and a scan made of tiles is a scan. Vector ink nobody can see (clipped
// away, transparent, invisible text modes) protects nothing; an image painted
// over vector ink only hides it where it is opaque.
import { py } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const PDF = `${TMP}ls_s38.pdf`;
export default async ({ launch }) => {
  py(`import json
from pikepdf import Pdf,Name,Dictionary,Stream
p=Pdf.new(); im=Stream(p,bytes([180])*600*600,Type=Name.XObject,Subtype=Name.Image,Width=600,Height=600,ColorSpace=Name.DeviceGray,BitsPerComponent=8)
f=Dictionary(Type=Name.Font,Subtype=Name.Type1,BaseFont=Name.Helvetica)
pages=[
 # 1: a 100 dpi image under stretched (300 Tz), spaced (Tc/Tw) and raised text
 b'q 432 0 0 432 70 200 cm /Im Do Q BT /F 20 Tf 300 Tz 90 560 Td (MMMMMMM) Tj ET BT /F 14 Tf 30 Tc 90 470 Td (WIDE) Tj ET BT /F 14 Tf 60 Tw 90 420 Td (a b c) Tj ET BT /F 14 Tf 40 Ts 90 300 Td (RISEN) Tj ET',
 # 2: a rotated (diamond) image; a vector rule in its bounding box's empty corner
 b'BT /F 14 Tf 72 740 Td (Vector page) Tj ET q 216 216 -216 216 306 180 cm /Im Do Q 0.5 w 100 560 m 160 560 l S',
 # 3: a page-size image clipped to 50x50 pt, vector rules elsewhere
 b'q 0 0 50 50 re W n 612 0 0 792 0 0 cm /Im Do Q 0.15 w 200 400 m 500 400 l S 200 401 m 500 401 l S 200 402 m 500 402 l S',
 # 4: a page-size image under a non-rectangular clip (a triangle)
 b'q 0 0 m 612 0 l 0 792 l h W n 612 0 0 792 0 0 cm /Im Do Q',
 # 5: control: a plain full-page scan stays a scan
 b'q 612 0 0 792 0 0 cm /Im Do Q',
]
for c in pages:
  pg=p.add_blank_page(page_size=(612,792)); pg.Resources=Dictionary(XObject=Dictionary(Im=im),Font=Dictionary(F=f)); pg.Contents=Stream(p,c)
p.save('${PDF}'); print(json.dumps(1))`);
  const t = await launch(PDF);
  const r = await t.eval(async () => {
    const a = window.__ls, R = await import('./js/render.js'), { maskFromRect } = await import('./js/raster.js');
    for (const p of a.doc.pages) await R.rasterInfo(p);
    const lift = async (p, x, y, w, h) => {
      const s = p.workScale;
      a.current = p;
      a.setSelection(p, maskFromRect(Math.round(x * s), Math.round(y * s), Math.round(w * s), Math.round(h * s)));
      const o = await a.liftSelection(true);
      p.objects = [];
      return Math.round((o.canvas.width / o.w) * 72);
    };
    const [p1, p2, p3, p4, p5] = a.doc.pages;
    return {
      // glyph ends (units, y down): 300 Tz MMMMMMM reaches ~x 444; WIDE ~x 270; "a b c" ~x 225; RISEN sits 40 pt up
      stretched: await lift(p1, 330, 214, 100, 22),
      spaced: await lift(p1, 200, 304, 60, 18),
      words: await lift(p1, 150, 354, 70, 18),
      risen: await lift(p1, 92, 436, 40, 14),
      bare: await lift(p1, 300, 500, 80, 40),
      diamond: { scan: p2.scan, corner: R.rasterScaleAt(p2, { x: 100, y: 200, w: 30, h: 30 }), rule: await lift(p2, 95, 226, 70, 12), inside: Math.round(R.rasterScaleAt(p2, { x: 290, y: 380, w: 30, h: 30 }) * 72) },
      clipped: { scan: p3.scan, outside: R.rasterScaleAt(p3, { x: 300, y: 300, w: 40, h: 40 }), inside: Math.round(R.rasterScaleAt(p3, { x: 5, y: 747, w: 40, h: 40 }) * 72) },
      triangle: { scan: p4.scan, any: R.rasterScaleAt(p4, { x: 20, y: 700, w: 40, h: 40 }) },
      control: { scan: p5.scan, ws: Math.round(p5.workScale * 72) },
    };
  });
  console.log(JSON.stringify(r));
  for (const k of ['stretched', 'spaced', 'words', 'risen']) assert(r[k] === 576, `${k} vector text over the image lifted at ${r[k]} dpi, not 576`);
  assert(Math.abs(r.bare - 100) <= 1, 'bare image area not at its 100 dpi: ' + r.bare);
  assert(!r.diamond.scan && r.diamond.corner === null && r.diamond.rule === 576, 'diamond corner treated as raster: ' + JSON.stringify(r.diamond));
  assert(Math.abs(r.diamond.inside - 141) <= 1, 'inside the diamond not raster');
  assert(!r.clipped.scan && r.clipped.outside === null && Math.abs(r.clipped.inside - 55) <= 1, 'clipped image covers more than its clip: ' + JSON.stringify(r.clipped));
  assert(!r.triangle.scan && r.triangle.any === null, 'image under a non-rectangular clip counted as covering');
  assert(r.control.scan && r.control.ws === 72, 'plain scan no longer a scan');
  // the clipped page exports like a vector page
  const png = await t.eval(async () => {
    const { exportImage } = await import('./js/exporter.js');
    const b = await exportImage(window.__ls.doc.pages[2]);
    return [(b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19]];
  });
  assert(png[0] === 2550, 'clipped-image page exported at ' + png[0] + ' px wide, not 2550 (300 dpi)');
  await t.close();

  // --- vector marks, clipped layers and tiles on a 150 dpi scan ---
  const MARKS = `${TMP}ls_s38_marks.pdf`;
  py(`import json,numpy as np
from PIL import Image,ImageDraw,ImageFont,ImageFilter
from pikepdf import Pdf,Name,Dictionary,Stream
rng=np.random.default_rng(8); w,h=1275,1650
m=Image.new('L',(w,h),0); d=ImageDraw.Draw(m); f=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf',25)
for y in range(240,1050,60): d.text((150,y),'SAMPLE SCANNED INK FOR COMPARISON',font=f,fill=255)
a=np.asarray(m.filter(ImageFilter.GaussianBlur(.8)))/255
im=np.clip((235+rng.normal(0,4,(h,w)))*(1-a)+(70+rng.normal(0,10,(h,w)))*a,0,255).astype('uint8')
p=Pdf.new(); img=Stream(p,im.tobytes(),Type=Name.XObject,Subtype=Name.Image,Width=w,Height=h,ColorSpace=Name.DeviceGray,BitsPerComponent=8)
hi=Stream(p,bytes([80])*1000*1000,Type=Name.XObject,Subtype=Name.Image,Width=1000,Height=1000,ColorSpace=Name.DeviceGray,BitsPerComponent=8)
tile=Stream(p,bytes([200])*255*330,Type=Name.XObject,Subtype=Name.Image,Width=255,Height=330,ColorSpace=Name.DeviceGray,BitsPerComponent=8)
font=Dictionary(Type=Name.Font,Subtype=Name.Type1,BaseFont=Name.Helvetica)
scan=b'q 612 0 0 792 0 0 cm /Im Do Q '
marks=[b'0.4 w 20 20 572 752 re S',                                  # 1 page border
 b'BT /F 9 Tf 40 20 Td (Page 1 Bates 0001) Tj ET 0.4 w 60 620 m 530 620 l S',  # 2 footer + rule
 b'q /GS gs 1 1 0 rg 60 520 470 165 re f Q q /BM gs 1 0.9 0 rg 60 300 470 100 re f Q 1 g 300 100 100 50 re f',  # 3 highlights, white box
 b'q 100 100 5 5 re W n 120 0 0 120 100 100 cm /Hi Do Q q 0 0 1 1 re W n 100 0 0 100 300 300 cm /Hi Do Q']  # 4 a 600 dpi layer clipped to its 5x5 pt corner, a 720 dpi one clipped away
for mk in marks:
  pg=p.add_blank_page(page_size=(612,792)); pg.Resources=Dictionary(XObject=Dictionary(Im=img,Hi=hi),Font=Dictionary(F=font),ExtGState=Dictionary(GS=Dictionary(ca=.2),BM=Dictionary(BM=Name.Multiply))); pg.Contents=Stream(p,scan+mk)
c=b''.join(b'q 122.4 0 0 158.4 %d %d cm /T Do Q ' % (122.4*i, 158.4*j) for i in range(5) for j in range(5))
pg=p.add_blank_page(page_size=(612,792)); pg.Resources=Dictionary(XObject=Dictionary(T=tile)); pg.Contents=Stream(p,c)  # 5 tiles
p.save('${MARKS}'); print(json.dumps(1))`);
  const u = await launch(MARKS);
  const m = await u.eval(async () => {
    const a = window.__ls, R = await import('./js/render.js'), T = await import('./js/textmodel.js'), E = await import('./js/exporter.js'), { maskFromRect } = await import('./js/raster.js');
    const out = [];
    for (const p of a.doc.pages) {
      await R.rasterInfo(p);
      const s = p.workScale;
      a.current = p;
      a.setSelection(p, maskFromRect(Math.round(75 * s), Math.round(350 * s), Math.round(180 * s), Math.round(25 * s)));
      const o = await a.liftSelection(true);
      p.objects = [];
      const b = await E.exportImage(p).catch((e) => e.message);
      out.push({ nearClip: Math.round(R.rasterScaleAt(p, { x: 115, y: 560, w: 100, h: 100 }) * 72), overHidden: Math.round(R.rasterScaleAt(p, { x: 290, y: 380, w: 130, h: 130 }) * 72), scan: p.scan, scanDpi: Math.round(p.scanScale * 72), lift: Math.round((o.canvas.width / o.w) * 72), png: typeof b === 'string' ? b : (b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19],
        onBorder: R.rasterScaleAt(p, { x: 15, y: 300, w: 10, h: 10 }), onRule: R.rasterScaleAt(p, { x: 100, y: 168, w: 40, h: 8 }), underHighlight: Math.round(R.rasterScaleAt(p, { x: 80, y: 120, w: 100, h: 30 }) * 72), onWhite: Math.round(R.rasterScaleAt(p, { x: 310, y: 650, w: 30, h: 30 }) * 72) });
    }
    // retyping a scan line inside the border: scan resolution, grain
    const p = a.doc.pages[0], ln = (await T.getTextModel(a, p, { ocr: true })).lines.find((l) => l.top > 120 && l.top < 190);
    const ed = await T.buildTextEdit(p, [ln]);
    out.retype = { dpi: Math.round(ed.obj.rasterScale * 72), texture: !!ed.obj.texture };
    return { pages: out, retype: out.retype };
  });
  console.log('marks', JSON.stringify(m));
  const [border, footer, highlight, clipped, tiles] = m.pages;
  for (const [k, pg] of Object.entries({ border, footer, highlight, clipped })) {
    assert(pg.scan && pg.scanDpi === 150 && pg.png === 1275, `${k}: page no longer a 150 dpi scan / exported at ${pg.png} px`);
    assert(pg.lift === 150, `${k}: lift away from the marks at ${pg.lift} dpi, not 150`);
  }
  assert(border.onBorder === null && footer.onRule === null, 'stroked marks not protected where their ink is');
  assert(highlight.underHighlight === 150 && highlight.onWhite === 150, 'a highlight or white box turned scan content vector');
  assert(m.retype.dpi === 150 && m.retype.texture, 'retyped text inside a page border not at the scan resolution with grain');
  assert(clipped.nearClip === 150 && clipped.overHidden === 150, `clipped-away layers raise an edit's resolution: ${clipped.nearClip} / ${clipped.overHidden} dpi`);
  assert(tiles.scan && tiles.scanDpi === 150 && tiles.png === 1275, 'tiled scan not a 150 dpi scan: ' + JSON.stringify(tiles));
  await u.close();

  // --- invisible vector ink, and images painted over visible ink ---
  const INV = `${TMP}ls_s38_invisible.pdf`;
  py(`import json
from pikepdf import Pdf,Name,Dictionary,Stream
src=Pdf.open('${MARKS}'); p=Pdf.new(); im=p.copy_foreign(src.pages[0].Resources.XObject.Im)
cover=Stream(p,bytes([245])*100*100,Type=Name.XObject,Subtype=Name.Image,Width=100,Height=100,ColorSpace=Name.DeviceGray,BitsPerComponent=8)
masked=Stream(p,bytes([245])*100*100,Type=Name.XObject,Subtype=Name.Image,Width=100,Height=100,ColorSpace=Name.DeviceGray,BitsPerComponent=8,SMask=Stream(p,bytes([0])*100*100,Type=Name.XObject,Subtype=Name.Image,Width=100,Height=100,ColorSpace=Name.DeviceGray,BitsPerComponent=8))
font=Dictionary(Type=Name.Font,Subtype=Name.Type1,BaseFont=Name.Helvetica)
scan=b'q 612 0 0 792 0 0 cm /Im Do Q '
text=b'BT /F 24 Tf 70 600 Td (VECTOR FORM LABEL) Tj ET '
marks=[b'q 0 0 10 10 re W n 0 g 30 60 550 650 re f Q',      # 0 fill clipped away
 b'q 0 0 10 10 re W n '+text+b'Q',                           # 1 text clipped away
 b'q /Zero gs '+text+b'Q',                                   # 2 transparent text
 b'3 Tr '+text+b'7 Tr '+text+b'0 Tr q /Faint gs 0 g 30 60 550 650 re f Q',  # 3 invisible/clip-only text, 5% fill
 b'q 0 0 m 10 0 l 0 10 l h W n 0 g 30 60 550 650 re f Q',    # 4 fill outside a triangle clip
 text+b'q /Zero gs 612 0 0 792 0 0 cm /C Do Q',              # 5 text under a 0% image
 text+b'q /Tenth gs 612 0 0 792 0 0 cm /C Do Q',             # 6 text under a 10% image
 text+b'q 612 0 0 792 0 0 cm /S Do Q',                       # 7 text under an image whose soft mask is 0
 text+b'q 612 0 0 792 0 0 cm /C Do Q']                       # 8 control: text under an opaque image
for mk in marks:
  pg=p.add_blank_page(page_size=(612,792)); pg.Resources=Dictionary(XObject=Dictionary(Im=im,C=cover,S=masked),Font=Dictionary(F=font),ExtGState=Dictionary(Zero=Dictionary(ca=0),Tenth=Dictionary(ca=0.1),Faint=Dictionary(ca=0.05))); pg.Contents=Stream(p,scan+mk)
p.save('${INV}'); print(json.dumps(1))`);
  const v = await launch(INV);
  const inv = await v.eval(async () => {
    const a = window.__ls, R = await import('./js/render.js'), T = await import('./js/textmodel.js'), E = await import('./js/exporter.js'), { maskFromRect } = await import('./js/raster.js');
    const out = [];
    for (const p of a.doc.pages) {
      await R.rasterInfo(p);
      const s = p.workScale;
      a.current = p;
      a.setSelection(p, maskFromRect(Math.round(70 * s), Math.round(170 * s), Math.round(250 * s), Math.round(28 * s))); // over the label
      const o = await a.liftSelection(true);
      p.objects = [];
      const b = await E.exportImage(p);
      const look = await T.scanLook(p, { x: 75, y: 190 }, { ...(await import('./js/fonts.js')).familyStyle('Arial'), size: 12, color: '#000000' });
      out.push({ lift: Math.round((o.canvas.width / o.w) * 72), png: (b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19], newText: Math.round((look.rasterScale || 0) * 72), soft: look.softness || 0 });
    }
    return out;
  });
  console.log('invisible ink', JSON.stringify(inv));
  inv.slice(0, 5).forEach((r, i) => assert(r.lift === 150 && r.png === 1275 && r.newText === 150 && r.soft > 0, `invisible vector ink on page ${i} still protects: ${JSON.stringify(r)}`));
  inv.slice(5, 8).forEach((r, i) => assert(r.lift === 576 && r.newText === 0, `visible vector text under a ${['0%', '10%', 'soft-masked'][i]} image lost its protection: ${JSON.stringify(r)}`));
  assert(inv[8].lift === 150, 'text under an opaque image still protected');
  await v.close();

  // --- soft masks and transparent layers act by what they show ---
  const SM = `${TMP}ls_s38_smask.pdf`;
  py(`import json
from pikepdf import Pdf,Name,Dictionary,Stream,Array
src=Pdf.open('${MARKS}'); p=Pdf.new(); im=p.copy_foreign(src.pages[0].Resources.XObject.Im)
clear=Stream(p,bytes([0])*2550*3300,Type=Name.XObject,Subtype=Name.Image,Width=2550,Height=3300,ColorSpace=Name.DeviceGray,BitsPerComponent=8)
hi=Stream(p,bytes([245])*2550*3300,Type=Name.XObject,Subtype=Name.Image,Width=2550,Height=3300,ColorSpace=Name.DeviceGray,BitsPerComponent=8,SMask=clear)
font=Dictionary(Type=Name.Font,Subtype=Name.Type1,BaseFont=Name.Helvetica)
def gs(level,bbox=(0,0,612,792),matrix=None,bc=None,content=None):
  form=Stream(p,content if content is not None else b'%d g 0 0 612 792 re f' % level,Type=Name.XObject,Subtype=Name.Form,BBox=Array(list(bbox)),Resources=Dictionary(),Group=Dictionary(S=Name.Transparency,CS=Name.DeviceGray))
  if matrix: form.Matrix=Array(matrix)
  sm=Dictionary(S=Name.Luminosity,G=form)
  if bc is not None: sm.BC=Array([bc])
  return Dictionary(SMask=sm)
scan=b'q 612 0 0 792 0 0 cm /Im Do Q '
text=b'BT /F 24 Tf 70 600 Td (VECTOR FORM LABEL) Tj ET '
pages=[b'q /White gs 612 0 0 792 0 0 cm /Im Do Q',  # 0 scan under an all-white luminosity mask
 b'q /Black gs 612 0 0 792 0 0 cm /Im Do Q',       # 1 scan under an all-black one: nothing shows
 scan+b'q 612 0 0 792 0 0 cm /Hi Do Q',            # 2 a 300 dpi layer with alpha 0 over the 150 dpi scan
 b'q 612 0 0 792 0 0 cm /Hi Do Q',                 # 3 only that invisible layer
 scan+b'q /White gs '+text+b'Q',                   # 4 vector text under a white mask: visible
 scan+b'q /Black gs '+text+b'Q',                   # 5 under a black one: not
 b'q /Scaled gs 612 0 0 792 0 0 cm /Im Do Q',      # 6 scan under a white mask drawn at half size and scaled 2x by its form matrix
 b'q /WhiteBC gs 612 0 0 792 0 0 cm /Im Do Q',     # 7 scan under an empty mask with a white backdrop
 scan+b'q /Left gs 612 0 0 792 0 0 cm /Hi2 Do Q']  # 8 a visible 300 dpi layer masked to the left half (the mask's bbox)
for c in pages:
  pg=p.add_blank_page(page_size=(612,792)); pg.Resources=Dictionary(XObject=Dictionary(Im=im,Hi=hi,Hi2=Stream(p,bytes([160])*2550*3300,Type=Name.XObject,Subtype=Name.Image,Width=2550,Height=3300,ColorSpace=Name.DeviceGray,BitsPerComponent=8)),Font=Dictionary(F=font),ExtGState=Dictionary(White=gs(1),Black=gs(0),Scaled=gs(1,(0,0,306,396),[2,0,0,2,0,0],content=b'1 g 0 0 306 396 re f'),WhiteBC=gs(1,bc=1,content=b''),Left=gs(1,(0,0,306,792)))); pg.Contents=Stream(p,c)
p.save('${SM}'); print(json.dumps(1))`);
  const w = await launch(SM);
  const sm = await w.eval(async () => {
    const a = window.__ls, R = await import('./js/render.js'), { maskFromRect } = await import('./js/raster.js');
    const out = [];
    for (const p of a.doc.pages) {
      await R.rasterInfo(p);
      const s = p.workScale;
      a.current = p;
      a.setSelection(p, maskFromRect(Math.round(70 * s), Math.round(170 * s), Math.round(250 * s), Math.round(28 * s)));
      const o = await a.liftSelection(true);
      p.objects = [];
      out.push({ scan: p.scan, scanDpi: Math.round((p.scanScale || 0) * 72), lift: Math.round((o.canvas.width / o.w) * 72), local: Math.round((R.rasterScaleAt(p, { x: 70, y: 170, w: 250, h: 28 }) || 0) * 72),
        left: Math.round((R.rasterScaleAt(p, { x: 80, y: 400, w: 80, h: 40 }) || 0) * 72), right: Math.round((R.rasterScaleAt(p, { x: 400, y: 400, w: 80, h: 40 }) || 0) * 72) });
    }
    return out;
  });
  console.log('soft masks', JSON.stringify(sm));
  assert(sm[0].scan && sm[0].scanDpi === 150 && sm[0].lift === 150, 'a scan under an all-white soft mask is no longer a scan: ' + JSON.stringify(sm[0]));
  assert(!sm[1].scan, 'a scan under an all-black soft mask (invisible) still counts');
  assert(sm[2].scanDpi === 150 && sm[2].lift === 150 && sm[2].local === 150, 'a transparent 300 dpi layer raised the scan resolution: ' + JSON.stringify(sm[2]));
  assert(!sm[3].scan && sm[3].local === 0, 'an invisible image counts as raster');
  assert(sm[4].lift === 576 && sm[4].local === 0, 'vector text under a white soft mask lost its protection');
  assert(sm[5].lift === 150 && sm[5].local === 150, 'vector text under a black soft mask (invisible) still protects');
  assert(sm[6].scan && sm[6].scanDpi === 150, 'a scan under a scaled (form matrix) white soft mask is no longer a scan: ' + JSON.stringify(sm[6]));
  assert(sm[7].scan && sm[7].scanDpi === 150, 'a scan under a soft mask with a white backdrop is no longer a scan');
  assert(sm[8].left === 300 && sm[8].right === 150, `a layer masked to the left half sets the right half's resolution: ${sm[8].left} / ${sm[8].right}`);

  await w.close();

  // --- group and soft-mask form matrices apply once: shrunk, enlarged,
  // translated and nested forms put the scan (and vector text) where pdf.js
  // paints them ---
  const GM = `${TMP}ls_s38_groups.pdf`;
  py(`import json
from pikepdf import Pdf,Name,Dictionary,Stream,Array
src=Pdf.open('${MARKS}'); p=Pdf.new(); im=p.copy_foreign(src.pages[0].Resources.XObject.Im)
hi=Stream(p,bytes([160])*2550*3300,Type=Name.XObject,Subtype=Name.Image,Width=2550,Height=3300,ColorSpace=Name.DeviceGray,BitsPerComponent=8)
font=Dictionary(Type=Name.Font,Subtype=Name.Type1,BaseFont=Name.Helvetica)
def form(content,bbox,matrix,xo=None):
  f=Stream(p,content,Type=Name.XObject,Subtype=Name.Form,BBox=Array(list(bbox)),Matrix=Array(list(matrix)),Resources=Dictionary(XObject=Dictionary(**(xo or {'Im':im})),Font=Dictionary(F=font)),Group=Dictionary(S=Name.Transparency,I=True))
  return f
def mask(content,bbox,matrix):
  m=Stream(p,content,Type=Name.XObject,Subtype=Name.Form,BBox=Array(list(bbox)),Matrix=Array(list(matrix)),Resources=Dictionary(),Group=Dictionary(S=Name.Transparency,CS=Name.DeviceGray))
  return Dictionary(SMask=Dictionary(S=Name.Luminosity,G=m))
half=form(b'1224 0 0 1584 0 0 cm /Im Do',(0,0,1224,1584),(0.5,0,0,0.5,0,0))
double=form(b'306 0 0 396 0 0 cm /Im Do',(0,0,306,396),(2,0,0,2,0,0))
moved=form(b'612 0 0 792 -80 0 cm /Im Do',(-80,0,532,792),(1,0,0,1,80,0))
inner=form(b'612 0 0 792 0 0 cm /Im Do',(0,0,612,792),(2,0,0,2,0,0))
outer=form(b'/Inner Do',(0,0,1224,1584),(0.5,0,0,0.5,0,0),{'Inner':inner})
label=form(b'BT /F 24 Tf 70 600 Td (VECTOR LABEL) Tj ET',(0,0,612,792),(1,0,0,1,200,0))
big=form(b'BT /F 12 Tf 35 300 Td (VECTOR LABEL) Tj ET',(0,0,306,396),(2,0,0,2,0,0))
scan=b'q 612 0 0 792 0 0 cm /Im Do Q '
pages=[(b'/Half Do',{}),                                   # 0 scan in a 0.5x group (drawn at 2x)
 (b'/Double Do',{}),                                       # 1 scan in a 2x group (drawn at 0.5x)
 (b'/Moved Do',{}),                                        # 2 scan in a group translated 80 pt (drawn shifted back)
 (b'/Outer Do',{}),                                        # 3 nested: 0.5x group around a 2x group
 (b'q /MHalf gs 612 0 0 792 0 0 cm /Im Do Q',{}),          # 4 scan under a white mask drawn at 2x in a 0.5x form
 (scan+b'q /MRight gs 612 0 0 792 0 0 cm /Hi Do Q',{}),    # 5 300 dpi layer under a mask translated to the right half
 (scan+b'/Label Do',{}),                                   # 6 vector text in a group translated 200 pt
 (scan+b'/Big Do',{})]                                     # 7 vector text in a 2x group
for c,_ in pages:
  pg=p.add_blank_page(page_size=(612,792)); pg.Resources=Dictionary(XObject=Dictionary(Im=im,Hi=hi,Half=half,Double=double,Moved=moved,Outer=outer,Label=label,Big=big),ExtGState=Dictionary(MHalf=mask(b'1 g 0 0 1224 1584 re f',(0,0,1224,1584),(0.5,0,0,0.5,0,0)),MRight=mask(b'1 g 0 0 306 792 re f',(0,0,306,792),(1,0,0,1,306,0)))); pg.Contents=Stream(p,c)
p.save('${GM}'); print(json.dumps(1))`);
  const g = await launch(GM);
  const gm = await g.eval(async () => {
    const a = window.__ls, R = await import('./js/render.js'), { maskFromRect } = await import('./js/raster.js');
    const dpi = (p, r) => Math.round((R.rasterScaleAt(p, r) || 0) * 72);
    const out = [];
    for (const p of a.doc.pages) {
      await R.rasterInfo(p);
      const s = p.workScale;
      a.current = p;
      a.setSelection(p, maskFromRect(Math.round(10 * s), Math.round(400 * s), Math.round(30 * s), Math.round(30 * s))); // the left strip
      const o = await a.liftSelection(true);
      p.objects = [];
      out.push({ scan: p.scan, scanDpi: Math.round((p.scanScale || 0) * 72), lift: Math.round((o.canvas.width / o.w) * 72), strip: dpi(p, { x: 10, y: 400, w: 30, h: 30 }),
        left: dpi(p, { x: 80, y: 400, w: 80, h: 40 }), right: dpi(p, { x: 400, y: 400, w: 80, h: 40 }),
        at270: dpi(p, { x: 275, y: 175, w: 40, h: 15 }), at70: dpi(p, { x: 75, y: 175, w: 40, h: 15 }), at470: dpi(p, { x: 475, y: 175, w: 40, h: 15 }), at35: dpi(p, { x: 40, y: 480, w: 40, h: 10 }) });
    }
    return out;
  });
  console.log('group matrices', JSON.stringify(gm));
  gm.slice(0, 5).forEach((r, i) => assert(r.scan && r.scanDpi === 150 && r.lift === 150 && r.strip === 150 && r.right === 150, `page ${i}: a scan placed by a group/mask matrix read wrong: ${JSON.stringify(r)}`));
  assert(gm[5].left === 150 && gm[5].right === 300, `a mask translated to the right half applies at ${gm[5].left} / ${gm[5].right}`);
  assert(gm[6].at270 === 0 && gm[6].at70 === 150 && gm[6].at470 === 150, `translated vector text protected at the wrong place: ${JSON.stringify(gm[6])}`);
  assert(gm[7].at70 === 0 && gm[7].at35 === 150, `scaled vector text protected at the wrong place: ${JSON.stringify(gm[7])}`);
  await g.close();

  // --- tiling patterns are painted by their content: a scan wrapped in a
  // pattern is still the scan; a vector pattern is vector ink where it paints ---
  const PT = `${TMP}ls_s38_patterns.pdf`;
  py(`import json
from pikepdf import Pdf,Name,Dictionary,Stream,Array
src=Pdf.open('${MARKS}'); p=Pdf.new(); im=p.copy_foreign(src.pages[0].Resources.XObject.Im)
font=Dictionary(Type=Name.Font,Subtype=Name.Type1,BaseFont=Name.Helvetica)
wrap=Stream(p,b'q 612 0 0 792 0 0 cm /Im Do Q',Type=Name.Pattern,PatternType=1,PaintType=1,TilingType=1,BBox=Array([0,0,612,792]),XStep=612,YStep=792,Resources=Dictionary(XObject=Dictionary(Im=im)))
hatch=Stream(p,b'0 g 0.5 w 0 0 m 10 10 l S',Type=Name.Pattern,PatternType=1,PaintType=1,TilingType=1,BBox=Array([0,0,10,10]),XStep=10,YStep=10,Resources=Dictionary())
white=Stream(p,b'1 g 0 0 612 792 re f',Type=Name.Pattern,PatternType=1,PaintType=1,TilingType=1,BBox=Array([0,0,612,792]),XStep=612,YStep=792,Resources=Dictionary())
dots=Stream(p,b'1 g 0 0 51 66 re f',Type=Name.Pattern,PatternType=1,PaintType=1,TilingType=1,BBox=Array([0,0,51,66]),XStep=51,YStep=66,Resources=Dictionary())
uncol=Stream(p,b'1 w 0 0 m 10 10 l S',Type=Name.Pattern,PatternType=1,PaintType=2,TilingType=1,BBox=Array([0,0,10,10]),XStep=10,YStep=10,Resources=Dictionary())  # 400 tiles over the box
blk=Stream(p,b'0 g 0 0 612 792 re f',Type=Name.Pattern,PatternType=1,PaintType=1,TilingType=1,BBox=Array([0,0,612,792]),XStep=612,YStep=792,Resources=Dictionary())
def pmask(name):
  form=Stream(p,b'/Pattern cs /'+name+b' scn 0 0 612 792 re f',Type=Name.XObject,Subtype=Name.Form,BBox=Array([0,0,612,792]),Resources=Dictionary(Pattern=Dictionary(W=white,D=dots)),Group=Dictionary(S=Name.Transparency,CS=Name.DeviceGray))
  return Dictionary(SMask=Dictionary(S=Name.Luminosity,G=form))
shade=Dictionary(Type=Name.Pattern,PatternType=2,Shading=Dictionary(ShadingType=2,ColorSpace=Name.DeviceGray,Coords=Array([0,0,200,0]),Function=Dictionary(FunctionType=2,Domain=Array([0,1]),C0=Array([0]),C1=Array([0.5]),N=1)))
scan=b'q 612 0 0 792 0 0 cm /Im Do Q '
text=b'BT /F 24 Tf 70 600 Td (VECTOR LABEL) Tj ET '
pages=[scan,                                                            # A direct scan
 b'/Pattern cs /Wrap scn 0 0 612 792 re f',                             # B the same scan through a page-sized tiling pattern
 text+b'/Pattern cs /Hatch scn 300 300 200 200 re f',                   # C vector page with a decorative hatch box
 scan+b'/Pattern cs /Hatch scn 300 300 200 200 re f',                   # D hatch box over a scan
 scan+b'/Pattern cs /Shade scn 300 300 200 200 re f',                   # E shading-pattern box over a scan
 b'q /MW gs 612 0 0 792 0 0 cm /Im Do Q',                               # F scan under a soft mask filled with a white page-sized tile
 b'q /MD gs 612 0 0 792 0 0 cm /Im Do Q',                               # G ... with 192 small white tiles
 b'/Pattern CS /Wrap SCN 612 w 306 0 m 306 792 l S',                    # H the scan painted by a page-wide stroke
 scan+b'/PC cs 1 /Un scn 300 300 200 200 re f',                         # I a white uncolored hatch over a box of the scan
 scan+b'/PC cs 0 /Un scn 300 300 200 200 re f',                         # J a black one
 scan+b'/Pattern CS /Blk SCN 30 w [40 40] 0 d 100 400 m 500 400 l S',  # K a dashed black pattern stroke: the gaps are scan
 scan+b'/Pattern CS /Blk SCN 20 w 1 M 100 300 m 300 330 l 100 360 l S', # L miter limit 1: no miter tip past the corner
 scan+b'q /CA0 gs /Pattern CS /Blk SCN 30 w 100 400 m 500 400 l S Q',   # M the same stroke at CA 0
 scan+b'q /CA2 gs /Pattern CS /Blk SCN 30 w 100 400 m 500 400 l S Q',   # N ... at CA 0.2
 scan+b'/Pattern CS /Blk SCN 30 w 100 400 m 500 400 l S',               # O control: opaque
 scan+b'0 G 30 w [40 40] 0 d 100 400 m 500 400 l S',                    # P plain strokes take the same state: dashed
 scan+b'0 G 20 w 1 M 100 300 m 300 330 l 100 360 l S',                  # Q ... miter limit 1
 scan+b'q /CA0 gs 0 G 30 w 100 400 m 500 400 l S Q',                     # R ... CA 0
 scan+b'q 1 0 0 1 0.75 0 cm 0 G 0.5 w [0.5 1.5] 0 d 100 400 m 500 400 l S Q', # S a dotted rule: dashes under a cell, astride cells
 scan+b'q 1 0 0 0.005 0 399.5 cm 0 G 0 w 100 100 m 500 100 l S Q',     # T a hairline squeezed flat by its transform
 # one opacity rule for every mark, as painted: ink where more than a quarter shows
 scan+b'q /CA5 gs 0 G 30 w 100 400 m 500 400 l S Q',                     # U a 50% rule: ink
 scan+b'q /CA5 gs /Pattern CS /Blk SCN 30 w 100 400 m 500 400 l S Q',   # V ... as a pattern stroke: ink
 scan+b'q /CA2 gs 0 G 30 w 100 400 m 500 400 l S Q',                     # W a 20% rule: not ink (as N)
 scan+b'q /CA2 gs 0 G 30 w 100 400 m 500 400 l S 100 400 m 500 400 l S Q', # X two 20% rules on top of each other: ink
 scan+b'q /M20 gs 0 G 30 w 100 400 m 500 400 l S Q',                     # Y a rule under a 20% soft mask: not ink
 scan+b'q /M20 gs 0 G 30 w 100 400 m 500 400 l S 100 400 m 500 400 l S Q', # Z ... twice: ink
 scan+b'q /F5 gs 0 g 100 385 400 30 re f Q']                             # AA a 50% fill: ink
for c in pages:
  pg=p.add_blank_page(page_size=(612,792)); pg.Resources=Dictionary(XObject=Dictionary(Im=im),Font=Dictionary(F=font),Pattern=Dictionary(Wrap=wrap,Hatch=hatch,Shade=shade,Un=uncol,Blk=blk),ColorSpace=Dictionary(PC=Array([Name.Pattern,Name.DeviceGray])),ExtGState=Dictionary(MW=pmask(b'W'),MD=pmask(b'D'),CA0=Dictionary(CA=0),CA2=Dictionary(CA=0.2),CA5=Dictionary(CA=0.5),F5=Dictionary(ca=0.5),M20=Dictionary(SMask=Dictionary(S=Name.Luminosity,G=Stream(p,b'.2 g 0 0 612 792 re f',Type=Name.XObject,Subtype=Name.Form,BBox=Array([0,0,612,792]),Resources=Dictionary(),Group=Dictionary(S=Name.Transparency,CS=Name.DeviceGray)))))); pg.Contents=Stream(p,c)
p.save('${PT}'); print(json.dumps(1))`);
  const q = await launch(PT);
  const pt = await q.eval(async () => {
    const a = window.__ls, R = await import('./js/render.js'), T = await import('./js/textmodel.js'), { maskFromRect } = await import('./js/raster.js');
    const dpi = (p, r) => Math.round((R.rasterScaleAt(p, r) || 0) * 72);
    const out = [];
    for (const [k, p] of a.doc.pages.entries()) {
      await R.rasterInfo(p);
      const s = p.workScale;
      a.current = p;
      a.setSelection(p, maskFromRect(Math.round(80 * s), Math.round(150 * s), Math.round(200 * s), Math.round(30 * s)));
      const o = await a.liftSelection(true);
      p.objects = [];
      const r = { scan: p.scan, scanDpi: Math.round((p.scanScale || 0) * 72), lift: Math.round((o.canvas.width / o.w) * 72), box: dpi(p, { x: 350, y: 340, w: 60, h: 60 }), outside: dpi(p, { x: 80, y: 600, w: 60, h: 40 }) };
      if (k < 2 || k === 7) {
        const m = await T.getTextModel(a, p, { ocr: true }), ln = m.lines.find((l) => l.text.length > 15);
        r.retype = Math.round(R.objectScale((await T.buildTextEdit(p, [ln])).obj, p) * 72);
        r.newText = Math.round(((await T.scanLook(p, { x: 80, y: 650 }, { ...(await import('./js/fonts.js')).familyStyle('Arial'), size: 12, color: '#000000' })).rasterScale || 0) * 72);
      }
      // the stroke band at y 392 (units): a dash (x 105-135), a gap (x 150-170); the would-be miter tip (x 320-340, y 457-467)
      Object.assign(r, { dash: dpi(p, { x: 105, y: 385, w: 30, h: 14 }), gap: dpi(p, { x: 150, y: 385, w: 20, h: 14 }), tip: dpi(p, { x: 320, y: 457, w: 20, h: 10 }) });
      r.boxText = Math.round(((await T.scanLook(p, { x: 350, y: 400 }, { ...(await import('./js/fonts.js')).familyStyle('Arial'), size: 12, color: '#000000' })).rasterScale || 0) * 72);
      out.push(r);
    }
    return out;
  });
  console.log('patterns', JSON.stringify(pt));
  const [direct, wrapped, vecPage, hatched, shaded, maskWhite, maskTiles, stroked, whiteHatch, blackHatch, dashed, mitered, clear, faint, opaque, plainDash, plainMiter, plainClear, dotted, squeezed, ...op] = pt;
  assert(JSON.stringify(op.map((r) => r.dash)) === JSON.stringify([0, 0, 150, 0, 150, 0, 0]), 'marks are not ink by how much of them shows (50% rule, 50% pattern stroke, 20% rule, two 20% rules, 20% soft mask once / twice, 50% fill): ' + JSON.stringify(op.map((r) => r.dash)));
  assert(dotted.dash === 0 && squeezed.dash === 0, 'a dotted rule (dashes smaller than a cell) / a hairline under a flattening transform is not ink: ' + JSON.stringify([dotted, squeezed]));
  assert(plainDash.dash === 0 && plainDash.gap === 150 && plainMiter.tip === 150 && plainClear.dash === 150, 'plain strokes ignore dash / miter limit / CA: ' + JSON.stringify([plainDash, plainMiter, plainClear]));
  assert(dashed.dash === 0 && dashed.gap === 150, 'a dashed pattern stroke protects its gaps (or not its dashes): ' + JSON.stringify(dashed));
  assert(mitered.tip === 150, 'a pattern stroke with miter limit 1 protects a miter tip it does not paint: ' + JSON.stringify(mitered));
  assert(clear.dash === 150 && clear.gap === 150 && faint.dash === 150, `a transparent pattern stroke (CA 0 / 0.2) counts as ink: ${clear.dash} / ${faint.dash}`);
  assert(opaque.dash === 0 && opaque.gap === 0, 'an opaque pattern stroke does not protect its band');
  for (const [k, r] of Object.entries({ maskWhite, maskTiles })) assert(r.scan && r.scanDpi === 150 && r.lift === 150 && r.box === 150, `${k}: a scan under a white-pattern soft mask is read differently: ${JSON.stringify(r)}`);
  assert(stroked.scan && ['scanDpi', 'lift', 'retype', 'newText'].every((k) => stroked[k] === direct[k]), 'a scan painted by a stroke pattern edits differently from the direct scan: ' + JSON.stringify(stroked));
  assert(whiteHatch.box === 150 && whiteHatch.boxText === 150, 'a white uncolored pattern counts as vector ink: ' + JSON.stringify(whiteHatch));
  assert(blackHatch.box === 0 && blackHatch.boxText === 0 && blackHatch.outside === 150, 'a black uncolored pattern does not protect its box: ' + JSON.stringify(blackHatch));
  assert(wrapped.scan && ['scanDpi', 'lift', 'retype', 'newText'].every((k) => wrapped[k] === direct[k] && direct[k] === 150), `a scan through a tiling pattern edits differently from the direct scan: ${JSON.stringify(wrapped)} vs ${JSON.stringify(direct)}`);
  assert(!vecPage.scan && vecPage.lift === 576 && vecPage.box === 0, 'a vector page with a decorative pattern is not vector: ' + JSON.stringify(vecPage));
  assert(hatched.scan && hatched.box === 0 && hatched.outside === 150, 'a hatch pattern over a scan does not protect (only) its box: ' + JSON.stringify(hatched));
  assert(shaded.scan && shaded.box === 0 && shaded.outside === 150, 'a shading pattern over a scan is not vector paint there: ' + JSON.stringify(shaded));
  await q.close();

  // closing a tab destroys its document (its decoded images close), and an
  // analysis of a page of a destroyed document settles instead of hanging
  const z = await launch(SM);
  const closed = await z.eval(async () => {
    const a = window.__ls, R = await import('./js/render.js'), pp = a.doc.pages[0].pdfPage, { OPS } = await import('./js/pdfengine.js');
    const ol = await pp.getOperatorList({ intent: 'any' });
    const id = ol.argsArray[ol.fnArray.indexOf(OPS.paintImageXObject)][0];
    const img = await new Promise((r) => (String(id).startsWith('g_') ? pp.commonObjs : pp.objs).get(id, r));
    const late = { source: { type: 'pdf' }, pdfPage: a.doc.pages[2].pdfPage, width: 612, height: 792, workScale: 4, ptPerUnit: 1 };
    const timeout = (ms) => new Promise((r) => setTimeout(() => r('pending'), ms));
    const close = await Promise.race([a.run('closeTab').then(() => 'closed'), timeout(10000)]);
    const settled = await Promise.race([R.rasterInfo(late).then(() => 'settled', () => 'settled'), timeout(5000)]);
    const f = img.bitmap;
    return { close, settled, frame: f ? String(f.format ?? f.width) : 'none', frameClosed: !f || f.format === null || f.codedWidth === 0 || f.width === 0 };
  });
  console.log('tab close', JSON.stringify(closed));
  assert(closed.close === 'closed', 'closing the tab did not finish');
  assert(closed.settled === 'settled', 'analysis of a destroyed document stays pending');
  assert(closed.frameClosed, 'decoded images stay open after the tab closed: ' + closed.frame);
  console.log('s38 ok');
};
