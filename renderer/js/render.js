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
// inside a convex quad (corners in order, either winding)
const inQuad = (q, x, y) => {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = q[i], [bx, by] = q[(i + 1) % 4];
    const c = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (Math.abs(c) < 1e-9) continue;
    if (sign && Math.sign(c) !== sign) return false;
    sign = Math.sign(c);
  }
  return true;
};
// Does image `im` paint the point? Its own (possibly rotated) quad, inside
// every clip rectangle; under any other clip shape it counts as not painting.
const paints = (im, x, y) => (im.quad ? !im.complex && inQuad(im.quad, x, y) && im.clips.every((c) => inQuad(c, x, y)) : x >= im.x && x <= im.x + im.w && y >= im.y && y <= im.y + im.h);
// sample points spread over a rect
const samples = (r, n) => {
  const pts = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pts.push([r.x + ((i + 0.5) * r.w) / n, r.y + ((j + 0.5) * r.h) / n]);
  return pts;
};
// The images whose visible box (quad bounds cut by the clip bounds) can
// contain a point: a 16x16 grid over the page, so pages with thousands of
// image tiles stay quick.
const G = 16;
function imagesNear(page, x, y) {
  if (!page._grid) {
    page._grid = Array.from({ length: G * G }, () => []);
    const cw = page.width / G, ch = page.height / G;
    for (const im of page.images) {
      const v = im.vis || im;
      if (im.complex || v.w <= 0 || v.h <= 0) continue;
      for (let j = Math.max(0, Math.floor(v.y / ch)); j <= Math.min(G - 1, Math.floor((v.y + v.h) / ch)); j++)
        for (let i = Math.max(0, Math.floor(v.x / cw)); i <= Math.min(G - 1, Math.floor((v.x + v.w) / cw)); i++) page._grid[j * G + i].push(im);
    }
  }
  const i = Math.min(G - 1, Math.max(0, Math.floor((x / page.width) * G))), j = Math.min(G - 1, Math.max(0, Math.floor((y / page.height) * G)));
  return page._grid[j * G + i];
}
const paintedBy = (page, x, y) => imagesNear(page, x, y).filter((im) => paints(im, x, y));

// Where the page paints images (units) and at how many px/unit, and where
// vector ink is painted over them (a coarse mask, 1 cell per unit: glyphs,
// stroke bands, opaque fills). A page images cover is a scan, whatever vector
// marks it has; its `scanScale` (the finest resolution that paints at least
// 5% of it: a scan's background, the sharper text layer of a mixed-raster
// scan, or tiles of one resolution) becomes its work scale and export
// resolution, unless vector ink covers more than a tenth of it (a vector form
// over a background image).
export function rasterInfo(page) {
  return (page._raster ||= (async () => {
    if (page.source.type === 'pdf' && !page.images) Object.assign(page, await pdfRaster(page.pdfPage));
    const pts = samples({ x: 0, y: 0, w: page.width, h: page.height }, 24);
    const byScale = new Map();
    let covered = 0;
    for (const [x, y] of pts) {
      const ims = paintedBy(page, x, y);
      if (ims.length) covered++;
      // images within 1% of one resolution are one layer (a tiled scan)
      const seen = new Set();
      for (const im of ims) {
        const k = Math.round(Math.log(im.scale) * 100);
        if (seen.has(k)) continue;
        seen.add(k);
        const g = byScale.get(k) || { n: 0, scale: 0 };
        byScale.set(k, { n: g.n + 1, scale: Math.max(g.scale, im.scale) });
      }
    }
    const fine = [...byScale.values()].filter((g) => g.n >= 0.05 * pts.length).map((g) => g.scale);
    page.scan = page.source.type === 'image' || (page.source.type === 'pdf' && covered >= 0.9 * pts.length && fine.length > 0);
    const heavy = (page.vectorInk?.share || 0) > 0.1;
    page.scanScale = page.scan && !heavy ? Math.max(...fine) : null;
    if (page.scanScale && page.source.type === 'pdf') page.workScale = Math.max(1, Math.min(page.scanScale, 4200 / Math.max(page.width, page.height)));
    return page;
  })());
}

async function pdfRaster(pp) {
  // its own intent, so it never disturbs the display render's operator list
  const { fnArray, argsArray } = await pp.getOperatorList({ intent: 'any' });
  const vp = baseViewport(pp).transform;
  const images = [], vectorText = [];
  const quad = (m, x0, y0, x1, y1) => {
    const t = Util.transform(vp, m);
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]]);
  };
  const bounds = (q) => {
    const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  };
  const cut = (a, b) => {
    const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
    return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y };
  };
  const fontOf = (name) => {
    try {
      return pp.commonObjs.has(name) ? pp.commonObjs.get(name) : null;
    } catch {
      return null;
    }
  };
  // vector ink mask, 1 cell per unit
  const view = baseViewport(pp);
  const mask = makeCanvas(Math.max(1, Math.ceil(view.width)), Math.max(1, Math.ceil(view.height))), mx = mask.getContext('2d', { willReadFrequently: true });
  mx.fillStyle = mx.strokeStyle = '#000';
  let inked = false;
  // draw on the mask with transform `t` inside the active clip (every clip
  // path, rectangle or not, rasterized exactly)
  const onMask = (t, draw, out = false) => {
    mx.save();
    for (const c of st.clipPaths) {
      mx.setTransform(...c.t);
      mx.clip(c.path, c.rule);
    }
    if (out) mx.globalCompositeOperation = 'destination-out';
    mx.setTransform(t[0], t[1], t[2], t[3], t[4], t[5]);
    draw(Math.sqrt(Math.abs(t[0] * t[3] - t[1] * t[2])) || 1);
    mx.restore();
  };
  // decoded images (their alpha says where they hide what's under them);
  // pdf.js may hand them over a moment after the operator list
  const imageData = new Map();
  await Promise.all(fnArray.map((f, i) => {
    if (f !== OPS.paintImageXObject) return null;
    const id = argsArray[i][0], objs = String(id).startsWith('g_') ? pp.commonObjs : pp.objs;
    return Promise.race([new Promise((r) => objs.get(id, r)), new Promise((r) => setTimeout(r, 2000))]).then((o) => imageData.set(id, o || null), () => {});
  }));
  const imageObject = (id) => imageData.get(id) || null;
  const pathOf = (d) => {
    const p = new Path2D();
    for (let i = 0; d && i < d.length; ) {
      const op = d[i++];
      if (op === 0) p.moveTo(d[i++], d[i++]);
      else if (op === 1) p.lineTo(d[i++], d[i++]);
      else if (op === 2) p.bezierCurveTo(d[i++], d[i++], d[i++], d[i++], d[i++], d[i++]);
      else if (op === 3) p.quadraticCurveTo(d[i++], d[i++], d[i++], d[i++]);
      else if (op === 4) p.closePath();
      else break;
    }
    return p;
  };
  const light = (hex) => {
    const n = parseInt(String(hex).slice(1, 7), 16);
    return Number.isFinite(n) && 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) >= 230;
  };
  // graphics state: ctm, rectangular clips (quads in units), a clip of any
  // other shape, text state, what vector paint looks like
  let st = { ctm: [1, 0, 0, 1, 0, 0], clips: [], clipPaths: [], smask: false, complex: false, tr: 0, fs: 0, fm: 0.001, tc: 0, tw: 0, th: 1, rise: 0, lead: 0, lw: 1, ca: 1, CA: 1, bm: 'source-over', fill: '#000000', stroke: '#000000' };
  let tm = [1, 0, 0, 1, 0, 0], tx = 0, ty = 0, lx = 0, ly = 0, annot = 0, pendingClip = false;
  const stack = [];
  const normal = () => st.bm === 'source-over' || st.bm === 'normal' || !st.bm;
  const image = (w, h, stencil, data) => {
    // fully transparent or soft-masked images: no telling what they paint
    if (!(w > 1 && h > 1) || st.ca < 0.1 || st.smask) return;
    const t = Util.transform(vp, st.ctm);
    const ax = Math.hypot(t[0], t[1]), ay = Math.hypot(t[2], t[3]);
    const q = quad(st.ctm, 0, 0, 1, 1);
    if (!(ax > 0 && ay > 0)) return;
    const box = bounds(q);
    const im = { ...box, quad: q, clips: st.clips, complex: st.complex, scale: Math.min(w / ax, h / ay), vis: st.clips.reduce((v, c) => cut(v, bounds(c)), box) };
    if (stencil) im.bilevel = true;
    images.push(im);
    // an image hides the vector ink under it as much as it is opaque there:
    // its own alpha (soft mask) times the fill opacity, inside its clip
    if (inked && !stencil && normal()) {
      const src = data?.bitmap || (data?.data && data.kind === 3 ? makeCanvas(data.width, data.height) : null);
      if (src && !data.bitmap) src.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data.data.buffer, data.data.byteOffset, data.width * data.height * 4), data.width, data.height), 0, 0);
      onMask(t, () => {
        mx.globalAlpha = Math.min(1, st.ca);
        if (src) {
          mx.transform(1 / src.width, 0, 0, -1 / src.height, 0, 1);
          mx.drawImage(src, 0, 0);
        } else mx.fillRect(0, 0, 1, 1);
      }, true);
    }
  };
  const clipTo = (q) => (st = { ...st, clips: [...st.clips, q] });
  const clipPath = (path, rule = 'nonzero') => {
    const t = Util.transform(vp, st.ctm);
    st = { ...st, clipPaths: [...st.clipPaths, { path, t, rule }] };
  };
  // a rectangle path (moveTo + 3 lineTo, optional close) -> its corners
  const rectOf = (d) => {
    if (!d || d.length < 12 || d[0] !== 0 || d[3] !== 1 || d[6] !== 1 || d[9] !== 1 || (d.length > 12 && !(d.length === 13 && d[12] === 4))) return null;
    const p = [[d[1], d[2]], [d[4], d[5]], [d[7], d[8]], [d[10], d[11]]];
    const xs = new Set(p.map((v) => v[0])), ys = new Set(p.map((v) => v[1]));
    return xs.size <= 2 && ys.size <= 2 ? p : null;
  };
  const FILLS = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const STROKES = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  for (let i = 0; i < fnArray.length; i++) {
    const f = fnArray[i], a = argsArray[i];
    if (f === OPS.beginAnnotation) annot++, stack.push(st);
    else if (f === OPS.endAnnotation) annot--, (st = stack.pop() || st);
    else if (f === OPS.save) stack.push(st);
    else if (f === OPS.restore) st = stack.pop() || st;
    else if (f === OPS.transform) st = { ...st, ctm: Util.transform(st.ctm, a) };
    else if (f === OPS.paintFormXObjectBegin) {
      stack.push(st);
      if (Array.isArray(a[0])) st = { ...st, ctm: Util.transform(st.ctm, a[0]) };
      if (a[1]?.length === 4) {
        clipTo(quad(st.ctm, a[1][0], a[1][1], a[1][2], a[1][3]));
        const r = new Path2D();
        r.rect(a[1][0], a[1][1], a[1][2] - a[1][0], a[1][3] - a[1][1]);
        clipPath(r);
      }
    } else if (f === OPS.paintFormXObjectEnd) st = stack.pop() || st;
    else if (annot) continue;
    else if (f === OPS.setLineWidth) st = { ...st, lw: a[0] };
    else if (f === OPS.setFillRGBColor) st = { ...st, fill: a[0] };
    else if (f === OPS.setStrokeRGBColor) st = { ...st, stroke: a[0] };
    else if (f === OPS.setFillColorN || f === OPS.setFillTransparent) st = { ...st, fill: f === OPS.setFillTransparent ? '#ffffff' : '#000000' };
    else if (f === OPS.setStrokeColorN || f === OPS.setStrokeTransparent) st = { ...st, stroke: f === OPS.setStrokeTransparent ? '#ffffff' : '#000000' };
    else if (f === OPS.setGState) {
      const g = {};
      for (const [k, v] of a[0] || []) {
        if (k === 'LW') g.lw = v;
        else if (k === 'ca') g.ca = v;
        else if (k === 'CA') g.CA = v;
        else if (k === 'BM') g.bm = v;
        else if (k === 'SMask') g.smask = !!v;
        else if (k === 'Font' && Array.isArray(v)) (g.fs = v[1]), (g.fm = fontOf(v[0])?.fontMatrix?.[0] || 0.001);
      }
      st = { ...st, ...g };
    } else if (f === OPS.clip || f === OPS.eoClip) pendingClip = f === OPS.eoClip ? 'evenodd' : 'nonzero';
    else if (f === OPS.constructPath) {
      const [op, data, mm] = a;
      const path = data?.[0] instanceof Path2D ? data[0] : pathOf(data?.[0]);
      if (pendingClip) {
        // images: rectangle clips exactly, any other shape = not covered;
        // vector ink: every clip, exactly
        const r = rectOf(data?.[0]);
        if (r) clipTo(r.map(([x, y]) => quad(st.ctm, x, y, x, y)[0]));
        else st = { ...st, complex: true };
        clipPath(path, pendingClip);
        pendingClip = false;
      }
      // vector ink: a stroke's band, an opaque fill's area, where the clip
      // shows them; not highlights (translucent or blended), white or
      // paper-colored fills, or anything under a soft mask
      const fill = FILLS.has(op) && st.ca >= 0.9 && normal() && !st.smask && !light(st.fill);
      const stroke = STROKES.has(op) && st.CA >= 0.9 && normal() && !st.smask && !light(st.stroke);
      if ((fill || stroke) && mm) {
        onMask(Util.transform(vp, st.ctm), (s) => {
          if (fill) mx.fill(path, op === OPS.eoFill || op === OPS.eoFillStroke || op === OPS.closeEOFillStroke ? 'evenodd' : 'nonzero');
          if (stroke) {
            mx.lineWidth = Math.max(0, st.lw) + 2 / s;
            mx.stroke(path);
          }
        });
        inked = true;
      }
    } else if (f === OPS.paintImageXObject) image(a[1], a[2], false, imageObject(a[0]));
    else if (f === OPS.paintInlineImageXObject) image(a[0]?.width, a[0]?.height, false, a[0]);
    else if (f === OPS.paintImageMaskXObject) image(a[0]?.width, a[0]?.height, true);
    // text: where visible glyphs are, from their advances (Tz, Tc, Tw, rise)
    else if (f === OPS.beginText) (tm = [1, 0, 0, 1, 0, 0]), (tx = ty = lx = ly = 0);
    else if (f === OPS.setTextMatrix) (tm = Array.isArray(a[0]) ? a[0] : a), (tx = ty = lx = ly = 0);
    else if (f === OPS.moveText || f === OPS.setLeadingMoveText) {
      if (f === OPS.setLeadingMoveText) st = { ...st, lead: -a[1] };
      tx = lx += a[0];
      ty = ly += a[1];
    } else if (f === OPS.nextLine) (tx = lx), (ty = ly -= st.lead);
    else if (f === OPS.setLeading) st = { ...st, lead: a[0] };
    else if (f === OPS.setFont) st = { ...st, fs: a[1], fm: fontOf(a[0])?.fontMatrix?.[0] || 0.001 };
    else if (f === OPS.setCharSpacing) st = { ...st, tc: a[0] };
    else if (f === OPS.setWordSpacing) st = { ...st, tw: a[0] };
    else if (f === OPS.setHScale) st = { ...st, th: a[0] / 100 };
    else if (f === OPS.setTextRise) st = { ...st, rise: a[0] };
    else if (f === OPS.setTextRenderingMode) st = { ...st, tr: a[0] };
    else if (f === OPS.showText && Array.isArray(a[0])) {
      let adv = 0;
      for (const g of a[0]) adv += typeof g === 'number' ? (-g * st.fs) / 1000 : (g?.width || 0) * st.fs * st.fm + st.tc + (g?.isSpace ? st.tw : 0);
      const x1 = tx + adv * st.th, s = Math.abs(st.fs);
      // painted glyphs only: not invisible or clip-only modes (3, 7), not
      // (nearly) transparent, white, blended or soft-masked, and inside the clip
      const filled = [0, 2, 4, 6].includes(st.tr) && st.ca >= 0.1 && !light(st.fill), stroked = [1, 2, 5, 6].includes(st.tr) && st.CA >= 0.1 && !light(st.stroke);
      if ((filled || stroked) && normal() && !st.smask && s) {
        const q = quad(Util.transform(st.ctm, tm), Math.min(tx, x1), ty + st.rise - 0.3 * s, Math.max(tx, x1), ty + st.rise + s);
        vectorText.push(bounds(q));
        onMask([1, 0, 0, 1, 0, 0], () => {
          mx.beginPath();
          q.forEach(([x, y], k) => (k ? mx.lineTo(x, y) : mx.moveTo(x, y)));
          mx.fill();
        });
        inked = true;
      }
      tx = x1;
    }
  }
  let vectorInk = null;
  if (inked) {
    const d = mx.getImageData(0, 0, mask.width, mask.height).data, cells = new Uint8Array(mask.width * mask.height);
    let n = 0;
    // ink that more than a quarter of shows through what's painted over it
    for (let i = 0; i < cells.length; i++) if (d[i * 4 + 3] > 64) (cells[i] = 1), n++;
    if (n) vectorInk = { w: mask.width, h: mask.height, cells, share: n / cells.length };
  }
  return { images, vectorText, vectorInk };
}

// Is vector ink painted anywhere in `r`?
function inkIn(page, r) {
  const v = page.vectorInk;
  if (!v) return false;
  const x0 = Math.max(0, Math.floor(r.x)), x1 = Math.min(v.w, Math.ceil(r.x + r.w)), y0 = Math.max(0, Math.floor(r.y)), y1 = Math.min(v.h, Math.ceil(r.y + r.h));
  for (let y = y0; y < y1; y++) for (let x = x0, i = y * v.w + x0; x < x1; x++, i++) if (v.cells[i]) return true;
  return false;
}

// px/unit of the raster content under `r`, or null where it is vector (vector
// ink painted there, or images don't paint 90% of it). Several images (a
// scan's background plus sharper text layers) give the finest of those that
// visibly paint in it.
export function rasterAt(page, r) {
  if (!page.images?.length || inkIn(page, r)) return null;
  const pts = samples(r, 9);
  const under = new Set();
  let covered = 0;
  for (const [x, y] of pts) {
    const ims = paintedBy(page, x, y);
    if (ims.length) covered++;
    for (const im of ims) under.add(im);
  }
  if (covered < 0.9 * pts.length) return null;
  // small images the samples can miss: probe their visible part inside r
  for (const im of page.images) {
    if (under.has(im) || im.complex) continue;
    const v = im.vis || im, x = Math.max(v.x, r.x), y = Math.max(v.y, r.y), w = Math.min(v.x + v.w, r.x + r.w) - x, h = Math.min(v.y + v.h, r.y + r.h) - y;
    if (w > 0 && h > 0 && samples({ x, y, w, h }, 4).some(([px, py]) => paints(im, px, py))) under.add(im);
  }
  const best = [...under].reduce((m, im) => (im.scale > m.scale ? im : m));
  return { scale: best.scale, bilevel: !!best.bilevel };
}
export const rasterScaleAt = (page, r) => rasterAt(page, r)?.scale ?? null;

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
  // 1-bit text: threshold the glyph coverage first, then apply the opacity
  drawObject(ctx, o.bilevel ? { ...o, opacity: 1 } : o, scale, raw);
  if (o.bilevel) toBilevel(ctx, c.width, c.height, o.bilevel, o.opacity ?? 1);
  else if (o.texture) addGrain(ctx, c.width, c.height, x0, y0, o.texture);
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

// Text replacing a 1-bit layer is 1-bit too: ink where coverage reaches `cut`.
function toBilevel(ctx, w, h, cut, opacity) {
  const im = ctx.getImageData(0, 0, w, h), d = im.data;
  for (let i = 3; i < d.length; i += 4) d[i] = d[i] >= cut * 255 ? 255 * opacity : 0;
  ctx.putImageData(im, 0, 0);
}

// The raster-source text bitmap, cached until the object changes.
const textRasters = new WeakMap();
function textRaster(o) {
  const key = JSON.stringify([o.x, o.y, o.ax, o.rot, o.opacity, o.softness, o.rasterScale, o.texture, o.bilevel, o.lineHeight, o.align, o.lines]);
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
