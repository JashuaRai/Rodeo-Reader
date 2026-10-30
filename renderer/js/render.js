// Compositing: base page + patches + objects. Display, export and pixel tools
// all go through these functions so what you see is what you save.
import { renderRegion, baseViewport, OPS, Util } from './pdfengine.js';
import { makeCanvas, ctxOf } from './raster.js';
import { cssFont, measure, fontMetrics } from './fonts.js';

// ---------- source resolution ----------
// Edits on raster content (scans, photos) come out at the source's own
// resolution, so they don't look sharper than the page around them; vector
// content gets the high-resolution policy (450 dpi text, up to 576 dpi pieces).
export const TEXT_DPI = 450;
const IMAGE_MAX_DPI = 600;
const area = (r) => Math.max(0, r.w) * Math.max(0, r.h);
const inter = (a, b) => area({ w: Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h: Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) });

// Where the page paints images (units) and at how many px/unit, plus boxes of
// visible text drawn over them. A page one image covers with no visible text
// on it is a scan: its `scanScale` is the finest of its big images (a scan's
// background, or the sharper text layer of a mixed-raster scan), and it
// becomes the page's work scale.
export function rasterInfo(page) {
  return (page._raster ||= (async () => {
    if (page.source.type === 'pdf' && !page.images) Object.assign(page, await pdfRaster(page.pdfPage));
    const A = page.width * page.height;
    page.scan = page.source.type === 'image' || (page.source.type === 'pdf' && !page.vectorText.length && page.images.some((im) => inter(im, { x: 0, y: 0, w: page.width, h: page.height }) >= 0.9 * A));
    page.scanScale = page.scan ? Math.max(...page.images.filter((im) => area(im) >= 0.05 * A).map((im) => im.scale)) : null;
    if (page.scan && page.source.type === 'pdf') page.workScale = Math.max(1, Math.min(page.scanScale, 4200 / Math.max(page.width, page.height)));
    return page;
  })());
}

async function pdfRaster(pp) {
  // its own intent, so it never disturbs the display render's operator list
  const { fnArray, argsArray } = await pp.getOperatorList({ intent: 'any' });
  const vp = baseViewport(pp).transform;
  const images = [], vectorText = [];
  const box = (m, x0, y0, x1, y1) => {
    const t = Util.transform(vp, m);
    const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]]);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), t };
  };
  const image = (w, h, m) => {
    if (!(w > 1 && h > 1)) return;
    const b = box(m, 0, 0, 1, 1);
    const ax = Math.hypot(b.t[0], b.t[1]), ay = Math.hypot(b.t[2], b.t[3]);
    if (ax > 0 && ay > 0) images.push({ x: b.x, y: b.y, w: b.w, h: b.h, scale: Math.min(w / ax, h / ay) });
  };
  let ctm = [1, 0, 0, 1, 0, 0], tm = [1, 0, 0, 1, 0, 0], tx = 0, ty = 0, lx = 0, ly = 0, fs = 0, lead = 0, tr = 0, annot = 0;
  const stack = [];
  for (let i = 0; i < fnArray.length; i++) {
    const f = fnArray[i], a = argsArray[i];
    if (f === OPS.beginAnnotation) annot++, stack.push([ctm, tr]);
    else if (f === OPS.endAnnotation) annot--, ([ctm, tr] = stack.pop() || [ctm, tr]);
    else if (f === OPS.save) stack.push([ctm, tr]);
    else if (f === OPS.restore) [ctm, tr] = stack.pop() || [ctm, tr];
    else if (f === OPS.transform) ctm = Util.transform(ctm, a);
    else if (f === OPS.paintFormXObjectBegin) {
      stack.push([ctm, tr]);
      if (Array.isArray(a[0])) ctm = Util.transform(ctm, a[0]);
    } else if (f === OPS.paintFormXObjectEnd) [ctm, tr] = stack.pop() || [ctm, tr];
    else if (annot) continue;
    else if (f === OPS.paintImageXObject) image(a[1], a[2], ctm);
    else if (f === OPS.paintInlineImageXObject || f === OPS.paintImageMaskXObject) image(a[0]?.width, a[0]?.height, ctm);
    // text: just enough state to know where visible glyphs are
    else if (f === OPS.beginText) (tm = [1, 0, 0, 1, 0, 0]), (tx = ty = lx = ly = 0);
    else if (f === OPS.setTextMatrix) (tm = Array.isArray(a[0]) ? a[0] : a), (tx = ty = lx = ly = 0);
    else if (f === OPS.moveText || f === OPS.setLeadingMoveText) {
      if (f === OPS.setLeadingMoveText) lead = -a[1];
      tx = lx += a[0];
      ty = ly += a[1];
    } else if (f === OPS.nextLine) (tx = lx), (ty = ly -= lead);
    else if (f === OPS.setLeading) lead = a[0];
    else if (f === OPS.setFont) fs = Math.abs(a[1]) || fs;
    else if (f === OPS.setTextRenderingMode) tr = a[0];
    else if (f === OPS.showText && Array.isArray(a[0])) {
      let adv = 0;
      for (const g of a[0]) adv += typeof g === 'number' ? -g / 1000 : (g?.width || 0) / 1000;
      if (tr !== 3 && tr !== 7 && fs) vectorText.push(box(Util.transform(ctm, tm), tx, ty - 0.25 * fs, tx + adv * fs, ty + 0.9 * fs));
      tx += adv * fs;
    }
  }
  return { images, vectorText };
}

// px/unit of the raster content under `r`, or null where it is vector (or
// visible text is drawn there). Several images (a scan's background plus
// sharper text layers) give the finest of them.
export function rasterScaleAt(page, r) {
  const ims = page.images;
  if (!ims?.length || page.vectorText?.some((b) => inter(b, r) > 0)) return null;
  const A = Math.max(1e-6, area(r));
  if (!ims.some((im) => inter(im, r) >= 0.9 * A)) return null;
  return Math.max(...ims.filter((im) => inter(im, r) >= Math.min(0.02 * A, 0.5 * area(im))).map((im) => im.scale));
}

// Resolution an object is saved (and baked) at: images keep their own pixels
// (never enlarged; at most the raster source's resolution under them, or 600
// dpi), text at its raster source's resolution or 450 dpi.
export function objectScale(o, page) {
  const dpiScale = (dpi) => (dpi / 72) * page.ptPerUnit;
  if (o.kind === 'text') return o.rasterScale || dpiScale(TEXT_DPI);
  const native = o.canvas.width / Math.max(1e-6, o.w);
  return Math.min(native, dpiScale(IMAGE_MAX_DPI), rasterScaleAt(page, objectBounds(o)) || Infinity);
}

// The object as a bitmap at objectScale: an unrotated opaque image at its
// native resolution is its own canvas, pixel for pixel.
export function objectRaster(o, page) {
  const s = objectScale(o, page);
  if (o.kind === 'image' && !o.rot && (o.opacity ?? 1) === 1 && Math.abs(s * o.w - o.canvas.width) < 0.5) return { canvas: o.canvas, rect: { x: o.x, y: o.y, w: o.w, h: o.h } };
  return rasterizeObject(o, s);
}

// A layer made at work scale, resampled to the raster source's resolution under it.
export function atSourceScale(page, l) {
  const s = rasterScaleAt(page, l), k = s && s / (l.canvas.width / l.w);
  if (!k || k > 0.95) return l;
  const c = makeCanvas(Math.max(1, Math.round(l.canvas.width * k)), Math.max(1, Math.round(l.canvas.height * k)));
  const ctx = ctxOf(c);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(l.canvas, 0, 0, c.width, c.height);
  return { ...l, canvas: c };
}

// ---------- text layout ----------
const countSpaces = (s) => (s.match(/ /g) || []).length;
export function runWidth(r) {
  return measure(r.text, r.style) + (r.style.spacing || 0) * [...r.text].length + (r.style.wordSpacing || 0) * countSpaces(r.text);
}

export function primaryStyle(o) {
  for (const ln of o.lines) for (const r of ln.runs) if (r.text) return r.style;
  return o.style;
}

// Line boxes are computed the way CSS does it (the editor is a contenteditable):
// every inline box gets half-leading around its own font metrics and the line
// box spans all of them, starting with the strut of the editor's root style.
export function layoutText(o) {
  const L = o.lineHeight;
  const strut = fontMetrics(primaryStyle(o));
  const extent = (m) => [-(L + m.ascent - m.descent) / 2, (L - m.ascent + m.descent) / 2];
  let y = o.y;
  let firstOff = null;
  const lines = o.lines.map((ln) => {
    let w = 0;
    let [top, bottom] = extent(strut);
    const runs = ln.runs.map((r) => {
      const rw = runWidth(r);
      const out = { ...r, x: w, w: rw };
      w += rw;
      if (r.text) {
        const [t, b] = extent(fontMetrics(r.style));
        top = Math.min(top, t);
        bottom = Math.max(bottom, b);
      }
      return out;
    });
    const line = { dx: ln.dx || 0, width: w, runs, baseline: y - top };
    if (firstOff === null) firstOff = -top;
    y += bottom - top;
    return line;
  });
  const contentW = Math.max(2, ...lines.map((l) => l.dx + l.width));
  const x = o.align === 'right' ? o.ax - contentW : o.align === 'center' ? o.ax - contentW / 2 : o.ax;
  for (const l of lines) {
    l.x = o.align === 'right' ? x + contentW - l.width : o.align === 'center' ? x + (contentW - l.width) / 2 : x + l.dx;
  }
  return { x, y: o.y, w: contentW, h: Math.max(L, y - o.y), lines, baseOff: firstOff ?? (L + strut.ascent - strut.descent) / 2 };
}

// Keep x/y/w/h on text objects in sync with their layout (for hit tests & handles).
export function withBox(o) {
  if (o.kind !== 'text') return o;
  const l = layoutText(o);
  return { ...o, x: l.x, w: l.w, h: l.h };
}

// ---------- drawing objects ----------
// Draw in unit coordinates; caller sets up ctx transform (units -> pixels = scale).
// Text from a raster source is drawn from its bitmap at the source's resolution
// (with the scan's grain), so the screen shows what Save writes.
export function drawObject(ctx, o, scale, raw = false) {
  if (o.kind === 'text' && o.rasterScale && !raw) {
    const { canvas, rect } = textRaster(o);
    ctx.save();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, rect.x, rect.y, rect.w, rect.h);
    return ctx.restore();
  }
  ctx.save();
  if (o.rot) {
    const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
    ctx.translate(cx, cy);
    ctx.rotate((o.rot * Math.PI) / 180);
    ctx.translate(-cx, -cy);
  }
  ctx.globalAlpha = o.opacity ?? 1;
  if (o.kind === 'image') {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(o.canvas, o.x, o.y, o.w, o.h);
  } else if (o.kind === 'text') {
    const lay = layoutText(o);
    if (o.softness > 0) ctx.filter = `blur(${o.softness * scale}px)`;
    for (const ln of lay.lines) {
      for (const r of ln.runs) {
        if (!r.text) continue;
        ctx.font = cssFont(r.style, r.style.size);
        ctx.letterSpacing = `${r.style.spacing || 0}px`;
        ctx.wordSpacing = `${r.style.wordSpacing || 0}px`;
        ctx.fillStyle = r.style.color || '#000';
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(r.text, ln.x + r.x, ln.baseline);
        if (r.style.stroke > 0) {
          ctx.lineWidth = r.style.stroke;
          ctx.strokeStyle = r.style.color || '#000';
          ctx.lineJoin = 'miter';
          ctx.miterLimit = 10;
          ctx.strokeText(r.text, ln.x + r.x, ln.baseline);
        }
        if (r.style.underline) ctx.fillRect(ln.x + r.x, ln.baseline + r.style.size * 0.12, r.w, Math.max(0.5, r.style.size * 0.06));
      }
    }
  }
  ctx.restore();
}

// Render one object to its own canvas covering its rotated bounding box.
export function objectBounds(o) {
  if (!o.rot) return { x: o.x, y: o.y, w: o.w, h: o.h };
  const a = (o.rot * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  const w = o.w * c + o.h * s, h = o.w * s + o.h * c;
  return { x: o.x + o.w / 2 - w / 2, y: o.y + o.h / 2 - h / 2, w, h };
}

// Everything an object may paint (text blur and descenders reach past its box).
const paintPad = (o, pad = 0) => (o.kind === 'text' ? Math.max(pad, (o.softness || 0) * 3 + o.lineHeight * 0.3) : pad);
export function paintBounds(o) {
  const b = objectBounds(o), p = paintPad(o);
  return { x: b.x - p, y: b.y - p, w: b.w + 2 * p, h: b.h + 2 * p };
}

export function rasterizeObject(o, scale, pad = 0, raw = false) {
  if (o.kind === 'text' && o.rasterScale && !raw) {
    const r = textRaster(o);
    if (Math.abs(scale - o.rasterScale) < 1e-6) return r;
    const c = makeCanvas(Math.max(1, Math.round(r.rect.w * scale)), Math.max(1, Math.round(r.rect.h * scale)));
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(r.canvas, 0, 0, c.width, c.height);
    return { canvas: c, rect: r.rect };
  }
  const b = objectBounds(o);
  const p = paintPad(o, pad);
  // whole pixels at `scale`, so the bitmap lines up with the page's pixel grid
  // and isn't resampled again when shown
  const x0 = Math.floor((b.x - p) * scale), y0 = Math.floor((b.y - p) * scale);
  const x1 = Math.max(x0 + 1, Math.ceil((b.x + b.w + p) * scale)), y1 = Math.max(y0 + 1, Math.ceil((b.y + b.h + p) * scale));
  const r = { x: x0 / scale, y: y0 / scale, w: (x1 - x0) / scale, h: (y1 - y0) / scale };
  const c = makeCanvas(x1 - x0, y1 - y0);
  const ctx = c.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, -x0, -y0);
  drawObject(ctx, o, scale, raw);
  if (o.texture) addGrain(ctx, c.width, c.height, x0, y0, o.texture);
  return { canvas: c, rect: r };
}

// Scan grain on retyped ink: the scan's ink is lighter (lift) and noisier
// (sigma, in 0-255 levels) than one flat color. Deterministic per page pixel.
function addGrain(ctx, w, h, x0, y0, { sigma = 0, lift = 0 }) {
  if (sigma < 0.5 && !lift) return;
  const im = ctx.getImageData(0, 0, w, h), d = im.data;
  const hash = (x, y, k) => {
    let v = Math.imul(x, 374761393) + Math.imul(y, 668265263) + k;
    v = Math.imul(v ^ (v >>> 13), 1274126177);
    return (((v ^ (v >>> 16)) >>> 0) + 0.5) / 4294967296;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (!d[i + 3]) continue;
    const X = x0 + x, Y = y0 + y;
    const n = lift + sigma * Math.sqrt(-2 * Math.log(hash(X, Y, 1))) * Math.cos(6.2832 * hash(Y, X, 7));
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  ctx.putImageData(im, 0, 0);
}

// The raster-source text bitmap, cached until the object changes.
const textRasters = new WeakMap();
function textRaster(o) {
  const key = JSON.stringify([o.x, o.y, o.ax, o.rot, o.opacity, o.softness, o.rasterScale, o.texture, o.lineHeight, o.align, o.lines]);
  let r = textRasters.get(o);
  if (r?.key !== key) textRasters.set(o, (r = { key, ...rasterizeObject(o, o.rasterScale, 0, true) }));
  return r;
}

// ---------- page composites ----------
const pristineLRU = [];
const MAX_PRISTINE = 10;

// Untouched page pixels at `scale` (cached).
export function renderPristine(page, scale) {
  page._pristine ||= new Map();
  const key = scale.toFixed(4);
  let p = page._pristine.get(key);
  if (!p) {
    p = (async () => {
      if (page.source.type === 'pdf') return renderRegion(page.pdfPage, { scale });
      const c = makeCanvas(page.width * scale, page.height * scale);
      const ctx = ctxOf(c);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      if (page.source.type === 'image') {
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(page.source.canvas, 0, 0, c.width, c.height);
      }
      return c;
    })();
    page._pristine.set(key, p);
    pristineLRU.push([page, key]);
    while (pristineLRU.length > MAX_PRISTINE) {
      const [pg, k] = pristineLRU.shift();
      pg._pristine?.delete(k);
    }
  }
  return p;
}

export function drawLayers(ctx, page, scale, layers = page.layers) {
  ctx.imageSmoothingQuality = 'high';
  for (const l of layers) ctx.drawImage(l.canvas, l.x * scale, l.y * scale, l.w * scale, l.h * scale);
}

export function drawObjects(ctx, page, scale, { except } = {}) {
  ctx.save();
  ctx.scale(scale, scale);
  for (const o of page.objects) if (o.id !== except) drawObject(ctx, o, scale);
  ctx.restore();
}

// Base + patches (+ objects) at `scale`.
export async function renderComposite(page, scale, { objects = true } = {}) {
  const base = await renderPristine(page, scale);
  const c = makeCanvas(base.width, base.height);
  const ctx = ctxOf(c);
  ctx.drawImage(base, 0, 0);
  drawLayers(ctx, page, scale);
  if (objects) drawObjects(ctx, page, scale);
  return c;
}

// A unit rectangle of the page composite at any scale (renders only that area).
export async function areaRegion(page, r, scale, { objects = false } = {}) {
  let c;
  if (page.source.type === 'pdf') c = await renderRegion(page.pdfPage, { scale, rect: r });
  else {
    c = makeCanvas(r.w * scale, r.h * scale);
    const ctx = ctxOf(c);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    if (page.source.type === 'image') {
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(page.source.canvas, -r.x * scale, -r.y * scale, page.width * scale, page.height * scale);
    }
  }
  const ctx = ctxOf(c);
  ctx.save();
  ctx.translate(-r.x * scale, -r.y * scale);
  drawLayers(ctx, page, scale);
  if (objects) drawObjects(ctx, page, scale);
  ctx.restore();
  return c;
}

// A region (work pixels) of the page composite at the page's work scale.
export async function workRegion(page, r, { objects = false } = {}) {
  const s = page.workScale;
  const base = await renderPristine(page, s);
  const c = makeCanvas(r.w, r.h);
  const ctx = ctxOf(c);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, r.w, r.h);
  ctx.drawImage(base, -r.x, -r.y);
  ctx.save();
  ctx.translate(-r.x, -r.y);
  drawLayers(ctx, page, s);
  if (objects) drawObjects(ctx, page, s);
  ctx.restore();
  return c;
}
