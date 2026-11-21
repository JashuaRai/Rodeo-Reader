// "Does this word still show" through the export branch's one glyph rule (editedArea, scanInk, inkGone):
// a solid cover the colour of the ink hides it (flattened, and once baked, everywhere);
// erasing a speck inside a faint word (28 levels off the paper: scanInk sees ink from 25) leaves the word; a Text-tool replacement doesn't
// come back in the flattened text; text the file itself hides isn't carried; a half
// erased word of the file's own layer keeps its surviving glyphs; a 40% highlight over a
// word leaves it in page.ocr and in both saved files; thin letters on 2 pt stripes every
// 4 pt erased ink only (the stripes painted back) are gone.
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { py, addPatches } from '../pdfcheck.mjs';
const text = (pdf, page) => execFileSync('pdftotext', ['-f', String(page), '-l', String(page), pdf, '-'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().replace(/\s+/g, ' ');

export default async ({ launch }) => {
  const f = `${TMP}p164.pdf`;
  // page 1: a scan (200 dpi) with words in black, gray, on tinted paper, and a very faint
  // word with a black speck inside its O; page 2: vector text, one caption painted over
  // in white by the file itself; page 3: a scan word under an old invisible layer
  const geo = py(`import sys,json,io,pikepdf
from PIL import Image, ImageDraw, ImageFont
k=200/72
def scan(draw):
    im=Image.new('RGB', (round(612*k), round(792*k)), (250,250,250)); d=ImageDraw.Draw(im)
    f=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Bold.ttf', round(30*k))
    boxes={}
    for name, x, y, ink, paper in draw:
        if paper: d.rectangle([0, (y-10)*k, 612*k, (y+40)*k], fill=paper)
        d.text((x*k, y*k), name, font=f, fill=ink)
        l,t,r,b=d.textbbox((x*k, y*k), name, font=f); boxes[name]=[l/k, t/k, (r-l)/k, (b-t)/k]
    return im, d, boxes
im, d, boxes = scan([('BLACKWORD', 60, 80, (0,0,0), None), ('GRAYWORD', 60, 200, (150,150,150), None), ('TINTWORD', 60, 320, (70,60,40), (230,215,180)), ('FAINTWORD', 60, 440, (222,222,222), None), ('HILITEWORD', 60, 560, (0,0,0), None)])
# a black speck inside the O of FAINTWORD
fx=boxes['FAINTWORD']
d.ellipse([(fx[0]+0.585*fx[2])*k, (fx[1]+0.42*fx[3])*k, (fx[0]+0.605*fx[2])*k, (fx[1]+0.58*fx[3])*k], fill=(0,0,0))
im3, d3, boxes3 = scan([('TARGETWORD', 60, 80, (0,0,0), None)])
# page 4: a gray row with lighter 2 pt stripes every 4 pt, thin black letters on it
im4=Image.new('RGB', (round(612*k), round(792*k)), (250,250,250)); d4=ImageDraw.Draw(im4)
# (as p153_glyph_rule's row: 20 pt letters, the row from 3 pt above their size to 4 pt
# below the baseline, so the paper bands around the line reach past it)
d4.rectangle([56*k, 77*k, 230*k, 104*k], fill=(179,179,179))
for x in range(56, 230, 4): d4.rectangle([x*k, 77*k, (x+2)*k - 1, 104*k], fill=(232,232,232))
f4=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf', round(20*k))
d4.text((60*k, 100*k), 'ILLICIT', font=f4, fill=(0,0,0), anchor='ls')
l,t4,r,b=d4.textbbox((60*k, 100*k), 'ILLICIT', font=f4, anchor='ls'); boxes4={'ILLICIT': [l/k, t4/k, (r-l)/k, (b-t4)/k]}
out=pikepdf.new()
F=pikepdf.Dictionary(Type=pikepdf.Name.Font,Subtype=pikepdf.Name.Type1,BaseFont=pikepdf.Name.Helvetica)
def page(img, extra=b''):
    out.add_blank_page(page_size=(612,792)); p=out.pages[-1]
    xo=pikepdf.Dictionary()
    c=b''
    if img is not None:
        b=io.BytesIO(); img.save(b, 'JPEG', quality=90)
        xo.Im=out.make_stream(b.getvalue(), Type=pikepdf.Name.XObject, Subtype=pikepdf.Name.Image, Width=img.width, Height=img.height, ColorSpace=pikepdf.Name.DeviceRGB, BitsPerComponent=8, Filter=pikepdf.Name.DCTDecode)
        c=b'q 612 0 0 792 0 0 cm /Im Do Q\\n'
    p.Contents=out.make_stream(c+extra); p.Resources=pikepdf.Dictionary(XObject=xo, Font=pikepdf.Dictionary(F1=F))
page(im)
page(None, b'BT /F1 24 Tf 1 0 0 1 72 700 Tm (HIDDENCAPTION) Tj ET q 1 1 1 rg 60 690 300 40 re f Q BT /F1 24 Tf 1 0 0 1 72 600 Tm (VISIBLECAPTION) Tj ET')
t=boxes3['TARGETWORD']
# the old layer: one show, its glyphs spread over the scan word's width
page(im3, b'BT 3 Tr /F1 30 Tf %.2f Tz 1 0 0 1 %.2f %.2f Tm (TARGETWORD) Tj ET' % (100*t[2]/ (30*0.001*sum([722,611,722,778,667,611,944,778,722,722])), t[0], 792-t[1]-t[3]*0.82))
page(im4)
out.save(sys.argv[1])
print(json.dumps({'p1': boxes, 'p3': boxes3, 'p4': boxes4}))`, f);
  let t = await launch(f);
  await t.eval(async () => (await window.__lsOcr.start([window.__ls.doc.pages[0]])).promise);
  const read = await t.eval(() => window.__ls.doc.pages[0].ocr.lines.map((l) => l.text));
  console.log('page 1 read:', read.join(' | '));
  const has = (w) => t.eval((w) => window.__ls.doc.pages[0].ocr.lines.some((l) => l.words.some((x) => x.text === w)), w);
  for (const w of ['BLACKWORD', 'GRAYWORD', 'TINTWORD', 'HILITEWORD']) if (!(await has(w))) throw new Error(`OCR did not read ${w} (test setup)`);
  // FAINTWORD may be too faint for OCR: then it's given as a recognized word where it is
  if (!(await has('FAINTWORD'))) await t.eval((b) => {
    const p = window.__ls.doc.pages[0], ocr = p.ocr;
    const w = { text: 'FAINTWORD', x: b[0], y: b[1], w: b[2], h: b[3] };
    p.ocr = { lines: [...ocr.lines, { text: 'FAINTWORD', x: b[0], y: b[1], w: b[2], h: b[3], quad: [b[0], b[1], b[0] + b[2], b[1], b[0] + b[2], b[1] + b[3], b[0], b[1] + b[3]], words: [w] }], source: 'vision', scale: ocr.scale };
  }, geo.p1.FAINTWORD);
  // covers the colour of each word's ink: an image object over it
  const cover = (name, rgb) => t.eval(async ([b, rgb]) => {
    const { makeCanvas } = await import('./js/raster.js');
    const c = makeCanvas(60, 20), g = c.getContext('2d');
    g.fillStyle = `rgb(${rgb})`; g.fillRect(0, 0, 60, 20);
    await window.__ls.features.addImageObject(c, b[2] + 8, b[3] + 8, { page: window.__ls.doc.pages[0], x: b[0] - 4, y: b[1] - 4 });
  }, [geo.p1[name], rgb]);
  await cover('BLACKWORD', '36,36,36');
  await cover('GRAYWORD', '150,150,150');
  await cover('TINTWORD', '70,60,40');
  await t.idle(300);
  for (const w of ['BLACKWORD', 'GRAYWORD', 'TINTWORD']) if (!(await has(w))) throw new Error(`a placed object removed ${w} from page.ocr`);
  // the speck inside the O of the faint word: lasso and erase it
  const fx = geo.p1.FAINTWORD;
  await t.tool('lasso');
  await t.lassoRect(0, fx[0] + 0.575 * fx[2], fx[1] + 0.38 * fx[3], 0.04 * fx[2], 0.24 * fx[3]);
  await t.key('Backspace');
  await t.idle(500);
  console.log('after erasing the speck: FAINTWORD in page.ocr', await has('FAINTWORD'));
  if (!(await has('FAINTWORD'))) throw new Error('erasing a speck inside a word removed the word');
  // a 40% highlight (a pixel layer under half opaque) over a word is no erase
  const hb = geo.p1.HILITEWORD;
  await addPatches(t, 0, [{ x: hb[0] - 4, y: hb[1] - 4, w: hb[2] + 8, h: hb[3] + 8 }], 'rgba(255,255,0,0.4)');
  await t.idle(500);
  console.log('after a 40% highlight: HILITEWORD in page.ocr', await has('HILITEWORD'));
  if (!(await has('HILITEWORD'))) throw new Error('a 40% highlight removed the word from page.ocr');
  const s1 = `${TMP}p164_saved.pdf`, f1 = `${TMP}p164_flat.pdf`;
  await t.save(s1);
  await t.save(f1, true);
  const ts = text(s1, 1), tf = text(f1, 1);
  console.log('normal Save:', ['BLACKWORD', 'GRAYWORD', 'TINTWORD', 'FAINTWORD', 'HILITEWORD'].map((w) => `${w} ${ts.includes(w)}`).join(', '));
  console.log('flattened  :', ['BLACKWORD', 'GRAYWORD', 'TINTWORD', 'FAINTWORD', 'HILITEWORD'].map((w) => `${w} ${tf.includes(w)}`).join(', '));
  for (const w of ['BLACKWORD', 'GRAYWORD', 'TINTWORD', 'FAINTWORD', 'HILITEWORD']) if (!ts.includes(w)) throw new Error(`normal Save lost ${w} (objects don't remove text)`);
  for (const w of ['BLACKWORD', 'GRAYWORD', 'TINTWORD']) if (tf.includes(w)) throw new Error(`flattened: ${w} under a cover of its own colour is in the text`);
  if (!tf.includes('FAINTWORD')) throw new Error('flattened: FAINTWORD lost to a speck erase');
  if (!tf.includes('HILITEWORD')) throw new Error('flattened: HILITEWORD lost to a 40% highlight');
  // bake BLACKWORD's cover into pixels with the remove brush: from then on it's gone everywhere
  const b = geo.p1.BLACKWORD;
  await t.tool('heal');
  await t.drag(0, [[b[0] + 6, b[1] + b[3] / 2], [b[0] + b[2] - 6, b[1] + b[3] / 2]]);
  await t.idle(500);
  const baked = await t.eval(() => window.__ls.doc.pages[0].objects.length);
  console.log('after the brush: objects left', baked, '| BLACKWORD in page.ocr', await has('BLACKWORD'));
  if (await has('BLACKWORD')) throw new Error('the word came back once its cover was baked into pixels');
  const s2 = `${TMP}p164_baked.pdf`;
  await t.save(s2);
  if (text(s2, 1).includes('BLACKWORD')) throw new Error('normal Save keeps a word whose cover was baked');

  // page 2: the file's own hidden caption isn't carried into a flattened file
  if (text(f1, 2).includes('HIDDENCAPTION') || !text(f1, 2).includes('VISIBLECAPTION')) throw new Error('flattened page 2: ' + text(f1, 2));

  // page 3: half of the old layer's word erased: its surviving glyphs stay, in normal
  // Save (the exporter) and in the flattened carry-over alike
  const tb = geo.p3.TARGETWORD;
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[2], false));
  await t.idle(300);
  await t.tool('lasso');
  await t.lassoRect(2, tb[0] - 2, tb[1] - 4, tb[2] * 0.45, tb[3] + 8);
  await t.key('Backspace');
  const s3 = `${TMP}p164_half.pdf`, f3 = `${TMP}p164_half_flat.pdf`;
  await t.save(s3);
  await t.save(f3, true);
  console.log('half-erased old-layer word: normal Save', JSON.stringify(text(s3, 3).trim()), '| flattened', JSON.stringify(text(f3, 3).trim()));
  if (text(f3, 3).includes('TARGETWORD') || !/WORD/.test(text(f3, 3))) throw new Error('flattened: the surviving glyphs are not what was carried');

  // page 4: thin letters on striped paper, erased ink only (each dark pixel, and the
  // pixels touching it, painted with the stripe colour of its own column, read above the
  // word): the word is gone, from page.ocr and both saved files
  const ib = geo.p4.ILLICIT;
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[3], false));
  await t.eval(async () => (await window.__lsOcr.start([window.__ls.doc.pages[3]])).promise);
  const has4 = () => t.eval(() => !!window.__ls.doc.pages[3].ocr?.lines.some((l) => l.words.some((x) => x.text === 'ILLICIT')));
  if (!(await has4())) await t.eval((b) => {
    const p = window.__ls.doc.pages[3], ocr = p.ocr;
    const w = { text: 'ILLICIT', x: b[0], y: b[1], w: b[2], h: b[3] };
    p.ocr = { lines: [...(ocr?.lines || []), { text: 'ILLICIT', x: b[0], y: b[1], w: b[2], h: b[3], quad: [b[0], b[1], b[0] + b[2], b[1], b[0] + b[2], b[1] + b[3], b[0], b[1] + b[3]], words: [w] }], source: 'vision', scale: ocr?.scale || 1 };
  }, ib);
  console.log('page 4 recognized:', JSON.stringify(await t.eval(() => window.__ls.doc.pages[3].ocr?.lines.flatMap((l) => l.words.map((w) => [w.text, +w.x.toFixed(1), +w.y.toFixed(1), +w.w.toFixed(1), +w.h.toFixed(1)])))), '| letters', JSON.stringify(ib.map((v) => +v.toFixed(1))), '| striped row y 77-104');
  await t.eval(async (r) => {
    const { workRegion } = await import('./js/render.js');
    const p = window.__ls.doc.pages[3], s = p.workScale;
    const box = { x: Math.round((r[0] - 3) * s), y: Math.round((r[1] - 3) * s), w: Math.round((r[2] + 6) * s), h: Math.round((r[3] + 6) * s) };
    const above = Math.round((r[1] - 2) * s) - box.y; // a row of stripes just above the letters (inside the gray row)
    const src = (await workRegion(p, { ...box, y: box.y + above, h: box.h - above })).getContext('2d').getImageData(0, 0, box.w, box.h - above).data;
    const all = (await workRegion(p, box)).getContext('2d').getImageData(0, 0, box.w, box.h).data;
    const c = document.createElement('canvas');
    c.width = box.w;
    c.height = box.h;
    const g = c.getContext('2d'), im = g.createImageData(box.w, box.h);
    const dark = (X, Y) => X >= 0 && X < box.w && Y >= 0 && Y < box.h && all[(Y * box.w + X) * 4] < 120;
    for (let Y = 0; Y < box.h; Y++) for (let X = 0; X < box.w; X++) {
      let on = false;
      for (let dy = -1; dy <= 1 && !on; dy++) for (let dx = -1; dx <= 1; dx++) if (dark(X + dx, Y + dy)) on = true;
      if (!on) continue;
      const k = X * 4; // (row 0 of src: the stripes above, same column)
      im.data.set([src[k], src[k + 1], src[k + 2], 255], (Y * box.w + X) * 4);
    }
    g.putImageData(im, 0, 0);
    p.layers = [...p.layers, { kind: 'patch', id: Math.random(), x: box.x / s, y: box.y / s, w: box.w / s, h: box.h / s, canvas: c }];
  }, ib);
  await t.idle(500);
  const s4 = `${TMP}p164_stripes.pdf`, f4s = `${TMP}p164_stripes_flat.pdf`;
  await t.save(s4);
  await t.save(f4s, true);
  console.log('ILLICIT erased ink-only on stripes: in page.ocr', await has4(), '| normal Save', text(s4, 4).includes('ILLICIT'), '| flattened', text(f4s, 4).includes('ILLICIT'));
  if (await has4()) throw new Error('an ink-only erase on striped paper left the word in page.ocr');
  if (text(s4, 4).includes('ILLICIT') || text(f4s, 4).includes('ILLICIT')) throw new Error('an ink-only erase on striped paper left the word in a saved file');
  if (t.errors().length) throw new Error(t.errors().join('\n'));
  await t.close();

  // a Text-tool replacement of a recognized word doesn't come back in the flattened text
  t = await launch('test/fixtures/scanned.pdf');
  await t.eval(async () => (await window.__lsOcr.start([window.__ls.doc.pages[0]])).promise);
  await t.eval(() => window.__ls.run('zoom100'));
  await t.idle(500);
  await t.eval(() => { const c = window.__ls.toClient(0, 60, 150); document.getElementById('viewport').scrollBy(c.x - 300, c.y - 200); });
  await t.idle(500);
  await t.tool('text');
  await t.click(0, 120, 185);
  await t.selectText('Eleanor');
  await t.type('Replaced');
  await t.key('Escape');
  await t.idle(500);
  const f4 = `${TMP}p164_text_flat.pdf`;
  await t.save(f4, true);
  const t4 = text(f4, 1);
  console.log('flattened after a Text-tool replacement: Eleanor', t4.includes('Eleanor'), '| Replaced', t4.includes('Replaced'));
  if (t4.includes('Eleanor')) throw new Error('the replaced word came back in the flattened text');
  if (t.errors().length) throw new Error(t.errors().join('\n'));
};
