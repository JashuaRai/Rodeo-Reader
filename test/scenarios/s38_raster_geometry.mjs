// Where raster content really is: vector text over an image is protected by
// its real glyph extent (Tz, Tc, Tw, rise); a rotated image doesn't cover its
// bounding box's corners; a clipped image covers only its clip (any clip that
// isn't a rectangle: nothing). Such pages aren't scans.
import { py } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const PDF = '/tmp/ls_s38.pdf';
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
  console.log('s38 ok');
};
