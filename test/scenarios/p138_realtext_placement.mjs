// Real text or picture is decided by where a text object is when the file is
// saved: vector text moved over a photo on a vector page, or onto a page that
// is a scan, is saved as a picture (with its invisible text layer); the same
// object on blank paper is real text. The other way, text with a scan's look
// (grain, blur, the scan's resolution) moved onto vector paper keeps that look
// as the screen shows it: a picture.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { TMP } from '../tmp.mjs';
import { qpdfCheck, pdftext } from '../pdfcheck.mjs';
import { pageInfo } from '../realtext.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

async function build(path) {
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  const noise = (w, h, seed) => {
    const px = new Uint8Array(w * h * 3);
    let v = seed;
    for (let i = 0; i < px.length; i++) { v = (v * 1664525 + 1013904223) >>> 0; px[i] = 120 + (v >>> 25); }
    return d.context.register(d.context.stream(deflateSync(px), { Type: 'XObject', Subtype: 'Image', Width: w, Height: h, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode' }));
  };
  // page 1: vector text, a photo in the lower right
  const p1 = d.addPage([612, 792]);
  p1.drawText('A vector page with a photo', { x: 72, y: 720, size: 14, font });
  p1.node.setXObject(d.context.obj('Ph'), noise(260, 300, 7));
  p1.node.addContentStream(d.context.register(d.context.flateStream('q 260 0 0 300 300 100 cm /Ph Do Q')));
  // page 2: a full-page image (a scan)
  const p2 = d.addPage([612, 792]);
  p2.node.setXObject(d.context.obj('Sc'), noise(306, 396, 11));
  p2.node.addContentStream(d.context.register(d.context.flateStream('q 612 0 0 792 0 0 cm /Sc Do Q')));
  writeFileSync(path, await d.save());
}

export default async ({ launch, OUT }) => {
  const src = TMP + 'p138_placement.pdf';
  await build(src);
  const t = await launch(src);
  await t.eval(async () => {
    const { familyStyle } = await import('./js/fonts.js');
    const { newTextObject } = await import('./js/textmodel.js');
    const { withBox } = await import('./js/render.js');
    const style = { ...familyStyle('Helvetica'), size: 14, color: '#000000' };
    const mk = (x, y, text) => withBox({ ...newTextObject(x, y, style), lines: [{ dx: 0, runs: [{ text, style }] }] });
    const [a, b] = window.__ls.doc.pages;
    // (as if dragged there: no scan look of their own)
    // (and scan-look text, as retyped on a scan, moved onto the blank paper)
    a.objects = [mk(72, 200, 'On blank paper'), mk(330, 500, 'Over the photo'), { ...mk(72, 300, 'Scan look on paper'), rasterScale: 200 / 72, texture: { sigma: 6, lift: 12 } }];
    b.objects = [mk(72, 300, 'On the scan page')];
  });
  await t.idle();
  const out = OUT + 'p138_placement.pdf';
  await t.save(out);
  qpdfCheck(out);
  const p1 = pageInfo(out, 1), p2 = pageInfo(out, 2);
  const real = (info) => Object.values(info.fonts).filter((f) => f.subtype === '/Type0' && /OpenType/.test(f.file || '')).length;
  console.log('page 1', p1.images, 'images', real(p1), 'real fonts; page 2', p2.images, 'images', real(p2), 'real fonts');
  assert(real(p1) === 1, 'the blank-paper object is not real text');
  assert(p1.images === 3, 'expected the photo, the text over it and the scan-look text as pictures, got ' + p1.images + ' images');
  assert(real(p2) === 0 && p2.images === 2, `scan page: ${real(p2)} real fonts, ${p2.images} images`);
  const txt = pdftext(out);
  for (const s of ['On blank paper', 'Over the photo', 'On the scan page', 'Scan look on paper']) assert(txt.includes(s), 'not searchable: ' + s);
  assert(!t.errors().length, t.errors().join('\n'));
};
