// Saving: vector PDF with edits overlaid, flattened PDF, or images.
import { PDFDocument, degrees } from '../vendor/pdf-lib.mjs';
import { renderComposite, rasterizeObject } from './render.js';
import { baseViewport } from './pdfengine.js';
import { makeCanvas } from './raster.js';

export async function canvasBytes(c, type = 'image/png', quality = 0.92) {
  const blob = await new Promise((r) => c.toBlob(r, type, quality));
  return new Uint8Array(await blob.arrayBuffer());
}

// EXIF orientation of a JPEG (1 = upright).
export function jpegOrientation(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 1;
  let i = 2;
  while (i + 4 < b.length && b[i] === 0xff) {
    const marker = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
    if (marker === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) {
      const t = i + 10, le = b[t] === 0x49;
      const u16 = (o) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
      const u32 = (o) => (le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 2 ** 24 : b[o] * 2 ** 24 + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]));
      const ifd = t + u32(t + 4);
      const n = u16(ifd);
      for (let k = 0; k < n; k++) {
        const e = ifd + 2 + k * 12;
        if (u16(e) === 0x0112) return u16(e + 8) || 1;
      }
      return 1;
    }
    if (marker === 0xda) break;
    i += 2 + len;
  }
  return 1;
}

const TEXT_DPI = 450;
const IMAGE_MAX_DPI = 600;

function objectScale(o, page) {
  const dpiScale = (dpi) => (dpi / 72) * page.ptPerUnit;
  if (o.kind === 'text') return dpiScale(TEXT_DPI);
  const native = o.canvas.width / Math.max(1e-6, o.w);
  return Math.max(dpiScale(150), Math.min(native, dpiScale(IMAGE_MAX_DPI)));
}

function rotateCanvas(src, deg) {
  if (!deg) return src;
  const swap = deg % 180 !== 0;
  const c = makeCanvas(swap ? src.height : src.width, swap ? src.width : src.height);
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

async function flatPage(out, page, dpi) {
  const scale = (dpi / 72) * page.ptPerUnit;
  const c = await renderComposite(page, Math.min(scale, 5000 / Math.max(page.width, page.height)));
  const img = await out.embedJpg(await canvasBytes(c, 'image/jpeg', 0.92));
  const pg = out.addPage([page.width * page.ptPerUnit, page.height * page.ptPerUnit]);
  pg.drawImage(img, { x: 0, y: 0, width: pg.getWidth(), height: pg.getHeight() });
  pg.setRotation(degrees(page.userRotation));
}

export async function exportPdf(doc, { flatten = false, dpi = 220, onProgress } = {}) {
  const out = await PDFDocument.create();
  const srcDocs = new Map();
  const loadSrc = async (key) => {
    if (!srcDocs.has(key)) {
      const s = doc.sources.find((x) => x.key === key);
      srcDocs.set(
        key,
        PDFDocument.load(s.bytes, { ignoreEncryption: true, updateMetadata: false })
          .then((d) => (d.isEncrypted ? null : d))
          .catch(() => null),
      );
    }
    return srcDocs.get(key);
  };
  for (let i = 0; i < doc.pages.length; i++) {
    const page = doc.pages[i];
    onProgress?.(i, doc.pages.length);
    if (flatten) {
      await flatPage(out, page, dpi);
      continue;
    }
    let pg, toPdf, rot0 = 0, k = 1;
    if (page.source.type === 'pdf') {
      const src = await loadSrc(page.source.key);
      if (!src) {
        // encrypted or unparseable for pdf-lib: keep the look by flattening this page
        await flatPage(out, page, 300);
        continue;
      }
      const [cp] = await out.copyPages(src, [page.index]);
      pg = out.addPage(cp);
      const vp = baseViewport(page.pdfPage);
      toPdf = (x, y) => vp.convertToPdfPoint(x, y);
      rot0 = page.pdfPage.rotate || 0;
    } else {
      k = page.ptPerUnit;
      pg = out.addPage([page.width * k, page.height * k]);
      toPdf = (x, y) => [x * k, (page.height - y) * k];
      if (page.source.type === 'image') {
        const { bytes, mime } = page.source;
        let img;
        // original bytes keep full quality, unless EXIF says the pixels are rotated
        if (mime === 'image/jpeg' && jpegOrientation(bytes) === 1) img = await out.embedJpg(bytes.slice());
        else if (mime === 'image/png') img = await out.embedPng(bytes.slice());
        else if (mime === 'image/jpeg') img = await out.embedJpg(await canvasBytes(page.source.canvas, 'image/jpeg', 0.95));
        else img = await out.embedPng(await canvasBytes(page.source.canvas));
        pg.drawImage(img, { x: 0, y: 0, width: page.width * k, height: page.height * k });
      }
    }
    const overlays = [
      ...page.layers.map((l) => ({ rect: l, canvas: l.canvas })),
      ...page.objects.map((o) => rasterizeObject(o, objectScale(o, page))),
    ];
    for (const ov of overlays) {
      const emb = await out.embedPng(await canvasBytes(ov.canvas));
      // size from transformed corners too, so /UserUnit and rotation scale right
      const r = ov.rect;
      const [px, py] = toPdf(r.x, r.y + r.h);
      const [qx, qy] = toPdf(r.x + r.w, r.y + r.h);
      const [tx, ty] = toPdf(r.x, r.y);
      pg.drawImage(emb, { x: px, y: py, width: Math.hypot(qx - px, qy - py), height: Math.hypot(tx - px, ty - py), rotate: degrees(rot0) });
    }
    pg.setRotation(degrees((rot0 + page.userRotation) % 360));
  }
  return out.save();
}

// One page as PNG/JPEG. Image pages export at native resolution.
export async function exportImage(page, type = 'image/png', dpi = 300) {
  const scale = page.source.type === 'image' ? 1 : Math.min(dpi / 72, 8000 / Math.max(page.width, page.height));
  const c = rotateCanvas(await renderComposite(page, scale), page.userRotation);
  if (type === 'image/jpeg') {
    const flat = makeCanvas(c.width, c.height);
    const ctx = flat.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(c, 0, 0);
    return canvasBytes(flat, type, 0.93);
  }
  return canvasBytes(c, type);
}
