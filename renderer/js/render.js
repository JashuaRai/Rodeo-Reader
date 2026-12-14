// Compositing: base page + patches + objects. Display, export and pixel tools
// all go through these functions so what you see is what you save.
import { renderRegion, baseViewport, OPS, Util, withPage } from './pdfengine.js';
import { OutputScale, PixelsPerInch } from '../vendor/pdf.mjs';
import { makeCanvas, ctxOf, crossMin } from './raster.js';
import { cssFont } from './fonts.js';
import { keptOf, layerCanvas } from './scanwords.js';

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
// How opaque image `im` paints at a point (units): its fill opacity, times
// its own alpha (a small map in image space), times the soft mask of the
// graphics state it was painted in (a map over the page, 1 cell per unit).
function alphaAt(im, x, y) {
  let a = im.ca ?? 1;
  if (im.amap) {
    const [u, v] = [im.inv[0] * x + im.inv[2] * y + im.inv[4], im.inv[1] * x + im.inv[3] * y + im.inv[5]];
    const px = Math.min(im.amap.w - 1, Math.max(0, Math.floor(u * im.amap.w))), py = Math.min(im.amap.h - 1, Math.max(0, Math.floor((1 - v) * im.amap.h)));
    a *= im.amap.a[py * im.amap.w + px] / 255;
  }
  if (im.smask) {
    const m = im.smask, cx = Math.min(m.w - 1, Math.max(0, Math.floor(x))), cy = Math.min(m.h - 1, Math.max(0, Math.floor(y)));
    a *= m.a[cy * m.w + cx] / 255;
  }
  return a;
}
// A stroke's full state on a canvas: width (+ `extra`), cap, join, miter
// limit, dash array and phase.
function applyStroke(ctx, k, extra = 0) {
  ctx.lineWidth = Math.max(k.lw ?? 1, 1e-3) + extra;
  ctx.lineCap = k.cap || 'butt';
  ctx.lineJoin = k.join || 'miter';
  ctx.miterLimit = k.ml ?? 10;
  ctx.setLineDash(k.dash || []);
  ctx.lineDashOffset = k.phase || 0;
}
// Path clips (a pattern's fill or stroke shape) are tested exactly.
let hit = null;
function inPathClip(c, x, y) {
  hit ||= makeCanvas(1, 1).getContext('2d');
  hit.setTransform(...c.t);
  if (!c.sk) return hit.isPointInPath(c.path, x, y, c.rule);
  applyStroke(hit, c.sk);
  return hit.isPointInStroke(c.path, x, y);
}
// Check the image's quad, active clips and opacity at the point.
const paints = (im, x, y) => (im.quad ? inQuad(im.quad, x, y) && im.clips.every((c) => inQuad(c, x, y)) && (im.pathClips || []).every((c) => inPathClip(c, x, y)) : x >= im.x && x <= im.x + im.w && y >= im.y && y <= im.y + im.h) && alphaAt(im, x, y) >= 0.1;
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

export const canHoldText = (im, pt) => im.w * pt >= 100 && im.h * pt >= 20 && im.scale / pt >= 100 / 72;

export function textImageAt(page, { x, y }) {
  const pt = page.ptPerUnit || 1;
  return page.images?.some((im) => canHoldText(im, pt) && paints(im, x, y));
}

// Where the page paints images (units) and at how many px/unit, and where
// vector ink is painted over them (a coarse mask, 1 cell per unit: glyphs,
// stroke bands, opaque fills). A page images cover is a scan, whatever vector
// marks it has; its `scanScale` (the finest resolution that paints at least
// 5% of it: a scan's background, the sharper text layer of a mixed-raster
// scan, or tiles of one resolution) becomes its work scale and export
// resolution, unless vector ink covers more than a tenth of it (a vector form
// over a background image).
// tests: `info` set to a promise holds every analysis until it settles
export const testGates = { info: null, work: null }; // tests: hold an analysis / a work render (work: a function returning a promise)
export const analysis = { done: null }; // app.js: told as an analysis ends, before anything reads the page's new work scale
export function rasterInfo(page) {
  return (page._raster ||= (async () => {
    if (testGates.info) await testGates.info;
    if (page.source.type === 'pdf' && !page.images) Object.assign(page, await withPage(page.pdfPage, () => pdfRaster(page.pdfPage)));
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
    if (!page.scan) page.ocrWords = null;
    const heavy = (page.vectorInk?.share || 0) > 0.1;
    page.scanScale = page.scan && !heavy ? Math.max(...fine) : null;
    if (page.scanScale && page.source.type === 'pdf') page.workScale = Math.max(1, Math.min(page.scanScale, 4200 / Math.max(page.width, page.height)));
    page._infoDone = true; // (app.js: safe to free its pdf.js objects now)
    analysis.done?.(page);
    return page;
  })());
}

// a macrotask turn without setTimeout's 4 ms clamp
const yieldTask = () => new Promise((r) => {
  const ch = new MessageChannel();
  ch.port1.onmessage = () => r();
  ch.port2.postMessage(0);
});
async function pdfRaster(pp) {
  // A page or document destroyed meanwhile (tab closed) may never answer:
  // then the analysis settles as "nothing here" instead of staying pending.
  let poll = 0;
  const gone = new Promise((r) => (poll = setInterval(() => (pp.destroyed || pp._transport?.loadingTask?.destroyed) && r(null), 250)));
  try {
    return await pdfRasterOf(pp, gone);
  } finally {
    clearInterval(poll);
  }
}
async function pdfRasterOf(pp, gone) {
  // its own intent, so it never disturbs the display render's operator list
  // (isEditing: no pixels for opaque images, scripts/vendor.mjs; the page's paint has decoded them)
  const ol = await Promise.race([pp.getOperatorList({ intent: 'any', isEditing: true }), gone]);
  if (!ol) return { images: [], vectorText: [], vectorInk: null };
  const { fnArray, argsArray } = ol;
  const vp = baseViewport(pp).transform;
  const images = [], vectorText = [], ocrWords = [];
  let hasOtherText = false;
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
  // Clips: paths clip the canvas; a stroke clip (a pattern stroked) can't, so
  // what's drawn under it is drawn apart and kept where the stroke paints.
  const strokeClips = () => st.clipPaths.filter((c) => c.sk);
  const drawClipped = (ctx, t, draw) => {
    ctx.save();
    for (const c of st.clipPaths) if (!c.sk) (ctx.setTransform(...c.t), ctx.clip(c.path, c.rule));
    ctx.setTransform(t[0], t[1], t[2], t[3], t[4], t[5]);
    draw(ctx, Math.sqrt(Math.abs(t[0] * t[3] - t[1] * t[2])) || 1);
    ctx.restore();
  };
  const keepStrokes = (ctx) => {
    for (const c of strokeClips()) {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-in';
      ctx.setTransform(...c.t);
      applyStroke(ctx, c.sk);
      ctx.strokeStyle = '#000';
      ctx.stroke(c.path);
      ctx.restore();
    }
  };
  const clipped = (ctx, t, draw) => {
    if (!strokeClips().length) return drawClipped(ctx, t, draw);
    const tmp = makeCanvas(mask.width, mask.height).getContext('2d');
    drawClipped(tmp, t, draw);
    keepStrokes(tmp);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(tmp.canvas, 0, 0);
    ctx.restore();
    tmp.canvas.width = tmp.canvas.height = 0;
  };
  const onMask = (t, draw, out = false) => {
    flushStrokes();
    // under a soft mask or a stroke clip: drawn apart, attenuated, then merged
    const apart = st.smask || strokeClips().length;
    const tmp = apart ? makeCanvas(mask.width, mask.height) : null, ctx = tmp ? tmp.getContext('2d') : mx;
    drawClipped(ctx, t, (c, s) => {
      c.fillStyle = c.strokeStyle = '#000';
      if (out && !tmp) c.globalCompositeOperation = 'destination-out';
      draw(c, s);
    });
    if (!tmp) return;
    keepStrokes(ctx);
    if (st.smask) {
      ctx.globalCompositeOperation = 'destination-in';
      ctx.drawImage(st.smask.canvas, 0, 0);
    }
    mx.save();
    if (out) mx.globalCompositeOperation = 'destination-out';
    mx.drawImage(tmp, 0, 0);
    mx.restore();
    tmp.width = tmp.height = 0;
  };
  // Strokes: every cell a stroke touches is ink, however little of it (the
  // 0.5 pt dashes of a dotted rule cover a quarter of a cell or less, while
  // its gaps stay clear): drawn on a scratch canvas, made opaque wherever
  // drawn, then put through the soft mask and merged at the stroke's
  // opacity. Hairlines are at least one cell across, whichever way the
  // transform squeezes them. Opaque strokes in a row with no soft mask are
  // drawn together and merged at once, before anything else goes on the
  // mask; any other stroke is merged on its own, so overlapping faint ones
  // add up the way the page paints them.
  let scratch = null, pending = null;
  const flushStrokes = (smask = null, alpha = 1) => {
    if (!pending) return;
    const { x0, y0 } = pending, w = pending.x1 - x0, h = pending.y1 - y0, sc = scratch.getContext('2d');
    pending = null;
    sc.save();
    sc.setTransform(1, 0, 0, 1, 0, 0);
    // alpha doubled 6 times: anything drawn (alpha >= 4) is opaque
    sc.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 6; k++) sc.drawImage(scratch, x0, y0, w, h, x0, y0, w, h);
    if (smask) (sc.globalCompositeOperation = 'destination-in'), sc.drawImage(smask.canvas, x0, y0, w, h, x0, y0, w, h);
    sc.restore();
    mx.save();
    mx.globalAlpha = alpha;
    mx.drawImage(scratch, x0, y0, w, h, x0, y0, w, h);
    mx.restore();
    sc.clearRect(0, 0, mask.width, mask.height);
  };
  const strokeOnMask = (t, path, mm) => {
    const s = Math.sqrt(Math.abs(t[0] * t[3] - t[1] * t[2])) || 1;
    const a = t[0] * t[0] + t[1] * t[1], b = t[0] * t[2] + t[1] * t[3], d = t[2] * t[2] + t[3] * t[3], root = Math.hypot((a - d) / 2, b);
    const smin = Math.sqrt(Math.max(0, (a + d) / 2 - root)), smax = Math.sqrt((a + d) / 2 + root);
    const lw = Math.max(Math.max(st.lw, 0) + 2 / s, 1 / Math.max(smin, s * 1e-3));
    // the device box it can reach (miter tips, square caps)
    const ext = (lw / 2) * smax * Math.max(1.5, st.join === 'miter' || !st.join ? st.ml ?? 10 : 1) + 2;
    const pts = [[mm[0], mm[1]], [mm[2], mm[1]], [mm[0], mm[3]], [mm[2], mm[3]]].map(([x, y]) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]]);
    const x0 = Math.max(0, Math.floor(Math.min(...pts.map((q) => q[0])) - ext)), x1 = Math.min(mask.width, Math.ceil(Math.max(...pts.map((q) => q[0])) + ext));
    const y0 = Math.max(0, Math.floor(Math.min(...pts.map((q) => q[1])) - ext)), y1 = Math.min(mask.height, Math.ceil(Math.max(...pts.map((q) => q[1])) + ext));
    if (x1 <= x0 || y1 <= y0) return;
    // (a stroke clip is applied to everything on the scratch, too)
    const alpha = Math.min(1, st.CA), alone = alpha < 1 || !!st.smask || strokeClips().length > 0;
    if (alone) flushStrokes();
    scratch ||= makeCanvas(mask.width, mask.height);
    const sc = scratch.getContext('2d');
    drawClipped(sc, t, (c) => {
      c.strokeStyle = '#000';
      applyStroke(c, st);
      c.lineWidth = lw;
      c.stroke(path);
    });
    if (alone) keepStrokes(sc);
    pending = pending ? { x0: Math.min(pending.x0, x0), y0: Math.min(pending.y0, y0), x1: Math.max(pending.x1, x1), y1: Math.max(pending.y1, y1) } : { x0, y0, x1, y1 };
    if (alone) flushStrokes(st.smask, alpha);
  };
  // decoded images (their alpha says where they hide what's under them).
  // pdf.js sends them after the operator list; objs.get with a callback is
  // what its own renderer waits on, and a failed decode resolves with null.
  // (tiling patterns carry operator lists of their own, with images too)
  const imageData = new Map(), waits = [];
  const want = (fns, args, depth) => fns.forEach((f, i) => {
    const a = args[i];
    if ((f === OPS.setFillColorN || f === OPS.setStrokeColorN) && a?.[0] === 'TilingPattern' && a[2]?.fnArray && depth < 3) want(a[2].fnArray, a[2].argsArray, depth + 1);
    if (f !== OPS.paintImageXObject || imageData.has(a[0])) return;
    const id = a[0], objs = String(id).startsWith('g_') ? pp.commonObjs : pp.objs;
    imageData.set(id, null);
    waits.push(Promise.race([new Promise((r) => objs.get(id, r)), gone]).then((o) => imageData.set(id, o || null), () => {}));
  });
  want(fnArray, argsArray, 0);
  await Promise.all(waits);
  const imageObject = (id) => imageData.get(id) || null;
  // an image's pixels as something drawImage takes, or null if pdf.js gave none
  const drawable = (data) => {
    if (data?.bitmap) return data.bitmap;
    if (!data?.data || !(data.width > 0)) return null;
    const c = makeCanvas(data.width, data.height), n = data.width * data.height, d = new Uint8ClampedArray(n * 4);
    const k = data.kind === 3 ? 4 : data.kind === 2 ? 3 : 0;
    if (k) for (let i = 0; i < n; i++) (d[i * 4] = data.data[i * k]), (d[i * 4 + 1] = data.data[i * k + 1]), (d[i * 4 + 2] = data.data[i * k + 2]), (d[i * 4 + 3] = k === 4 ? data.data[i * 4 + 3] : 255);
    else return null; // 1-bit gray: opaque, handled as such
    c.getContext('2d').putImageData(new ImageData(d, data.width, data.height), 0, 0);
    return c;
  };
  // an image's own alpha, coarse (32x32 at most), or null when it is opaque
  const alphaMap = (src, data) => {
    if (amaps.has(data)) return amaps.get(data);
    const sw = src?.width || data?.width, sh = src?.height || data?.height;
    if (!src || !(sw > 0 && sh > 0)) return null;
    const w = Math.max(1, Math.min(32, Math.round(sw))), h = Math.max(1, Math.min(32, Math.round(sh)));
    const c = makeCanvas(w, h), x = c.getContext('2d', { willReadFrequently: true });
    try {
      x.drawImage(src, 0, 0, w, h);
    } catch {
      return null; // a frame pdf.js already closed: JPEG pixels, opaque
    }
    return alphaOf(x, w, h);
  };
  const alphaOf = (x, w, h) => {
    const d = x.getImageData(0, 0, w, h).data, a = new Uint8Array(w * h);
    let opaque = true;
    for (let i = 0; i < a.length; i++) if ((a[i] = d[i * 4 + 3]) < 250) opaque = false;
    return opaque ? null : { w, h, a };
  };
  // Decoded bitmaps live on the GPU: drawing a full-size scan into a canvas we
  // read back stalls the main thread ~60 ms. Their 32x32 alpha maps are made
  // first, scaled off the main thread (createImageBitmap resize).
  const amaps = new Map();
  await Promise.all([...imageData.values()].map(async (data) => {
    const bm = data?.bitmap, sw = data?.width, sh = data?.height;
    if (!bm || !(sw > 0 && sh > 0)) return;
    const w = Math.max(1, Math.min(32, Math.round(sw))), h = Math.max(1, Math.min(32, Math.round(sh)));
    try {
      const small = await createImageBitmap(bm, { resizeWidth: w, resizeHeight: h, resizeQuality: 'medium' });
      const x = makeCanvas(w, h).getContext('2d', { willReadFrequently: true });
      x.drawImage(small, 0, 0);
      small.close();
      amaps.set(data, alphaOf(x, w, h));
    } catch {
      amaps.set(data, null); // closed frame: JPEG pixels, opaque
    }
  }));
  // soft masks (gs /SMask): their form is rendered into a page grid, as
  // luminosity over the backdrop or as alpha, while `maskMode` is on
  let maskMode = null, lastMask = null;
  const maskOf = (m) => {
    const d = m.ctx.getImageData(0, 0, m.canvas.width, m.canvas.height).data, a = new Uint8Array(m.canvas.width * m.canvas.height);
    for (let i = 0; i < a.length; i++) a[i] = m.luminosity ? Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) : d[i * 4 + 3];
    const c = makeCanvas(m.canvas.width, m.canvas.height), cx = c.getContext('2d'), im = cx.createImageData(c.width, c.height);
    for (let i = 0; i < a.length; i++) im.data[i * 4 + 3] = a[i];
    cx.putImageData(im, 0, 0);
    return { w: c.width, h: c.height, a, canvas: c };
  };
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
  // base: the space patterns are placed in (the page's, or the form's that sets them)
  let st = { ctm: [1, 0, 0, 1, 0, 0], base: [1, 0, 0, 1, 0, 0], pattern: null, clips: [], clipPaths: [], smask: null, complex: false, tr: 0, fs: 0, fm: 0.001, tc: 0, tw: 0, th: 1, rise: 0, lead: 0, lw: 1, ca: 1, CA: 1, bm: 'source-over', fill: '#000000', stroke: '#000000' };
  let tm = [1, 0, 0, 1, 0, 0], tx = 0, ty = 0, lx = 0, ly = 0, annot = 0, pendingClip = false;
  const stack = [];
  const normal = () => st.bm === 'source-over' || st.bm === 'normal' || !st.bm;
  const image = (w, h, stencil, data) => {
    if (!(w > 1 && h > 1)) return;
    const t = Util.transform(vp, st.ctm);
    const ax = Math.hypot(t[0], t[1]), ay = Math.hypot(t[2], t[3]);
    if (!(ax > 0 && ay > 0)) return;
    const src = stencil ? null : drawable(data);
    // an opaque bitmap covers its whole square: fill that instead of reading
    // the GPU pixels back into the mask (same coverage)
    const solid = data?.bitmap && amaps.has(data) && amaps.get(data) === null;
    const paint = (ctx) => {
      ctx.globalAlpha = Math.min(1, st.ca);
      const sw = src?.width || data?.width, sh = src?.height || data?.height;
      if (solid) ctx.fillRect(0, 0, 1, 1);
      else if (src && sw > 0 && sh > 0) {
        ctx.transform(1 / sw, 0, 0, -1 / sh, 0, 1);
        try {
          ctx.drawImage(src, 0, 0, sw, sh);
        } catch {
          ctx.fillRect(0, 0, sw, sh); // closed frame: opaque
        }
      } else ctx.fillRect(0, 0, 1, 1);
    };
    if (maskMode) return clipped(maskMode.ctx, t, (c) => ((c.fillStyle = stencil ? st.fill : '#ffffff'), paint(c)));
    const q = quad(st.ctm, 0, 0, 1, 1), box = bounds(q);
    const det = t[0] * t[3] - t[1] * t[2];
    const inv = [t[3] / det, -t[1] / det, -t[2] / det, t[0] / det, (t[2] * t[5] - t[3] * t[4]) / det, (t[1] * t[4] - t[0] * t[5]) / det];
    const pathClips = st.clipPaths.filter((c) => c.cover);
    // (its pixel grid on the page, when upright or turned by a right angle: px per unit across and down, from its corner)
    const grid = Math.abs(t[1]) + Math.abs(t[2]) < 1e-3 * (ax + ay) ? { sx: w / ax, sy: h / ay, ox: box.x, oy: box.y } : Math.abs(t[0]) + Math.abs(t[3]) < 1e-3 * (ax + ay) ? { sx: h / ay, sy: w / ax, ox: box.x, oy: box.y } : null;
    const im = { ...box, quad: q, inv, clips: st.clips, ...(pathClips.length ? { pathClips } : {}), complex: st.complex, scale: Math.min(w / ax, h / ay), grid, vis: st.clips.reduce((v, c) => cut(v, bounds(c)), box), ca: Math.min(1, st.ca), amap: box.w * box.h >= 1 ? alphaMap(src, data) : null, smask: st.smask };
    if (stencil) im.bilevel = true;
    images.push(im);
    // an image hides the vector ink under it as much as it is opaque there:
    // its own alpha times the fill opacity (times a soft mask), inside its clip
    if (inked && !stencil && normal()) onMask(t, (c) => paint(c), true);
    // a canvas made from raw pixels (drawable) is image-sized: free it now
    if (src && src !== data?.bitmap) src.width = src.height = 0;
  };
  const clipTo = (q) => (st = { ...st, clips: [...st.clips, q] });
  // pdf.js hands matrices and boxes over as plain or typed arrays
  const isList = (v, n) => (Array.isArray(v) || ArrayBuffer.isView(v)) && v.length === n;
  // a form's bbox (in the form's own space, `m` = its CTM) clips what it paints
  const clipBox = (bbox, m = st.ctm) => {
    if (!isList(bbox, 4)) return;
    clipTo(quad(m, bbox[0], bbox[1], bbox[2], bbox[3]));
    const r = new Path2D();
    r.rect(bbox[0], bbox[1], bbox[2] - bbox[0], bbox[3] - bbox[1]);
    clipPath(r, 'nonzero', m);
  };
  const clipPath = (path, rule = 'nonzero', m = st.ctm, extra = {}) => {
    const t = Util.transform(vp, m);
    st = { ...st, clipPaths: [...st.clipPaths, { path, t, rule, ...extra }] };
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
  // A fill or stroke with a tiling pattern paints the pattern's own content
  // in every tile it covers: that content is walked per tile (its images are
  // raster coverage, its vector paint is ink, both inside the filled or
  // stroked shape and the tile's bbox; in a soft mask's form it paints the
  // mask). An uncolored pattern (PaintType 2) paints in the color given with
  // it. Too many tiles, or patterns nested too deep: unknown, neither.
  const paintPattern = (pat, data, path, rule, mm, depth, stroke = false) => {
    const [, color, ops, pm, bb, xs, ys, paintType] = pat;
    if (depth >= 3 || !ops?.fnArray || !isList(bb, 4) || !xs || !ys) return;
    const saved = { st, tm, tx, ty, lx, ly, pendingClip };
    const r = !stroke && rectOf(data?.[0]);
    if (r) (clipTo(r.map(([x, y]) => quad(st.ctm, x, y, x, y)[0])), clipPath(path, rule));
    else clipPath(path, rule, st.ctm, stroke ? { sk: { lw: st.lw, cap: st.cap, join: st.join, ml: st.ml, dash: st.dash, phase: st.phase }, cover: true } : { cover: true });
    // a stroke reaches half its width out, a miter tip up to half the miter limit times that
    const pad = stroke ? (Math.max(st.lw, 0) / 2) * Math.max(2, st.join === 'miter' || !st.join ? st.ml ?? 10 : 2) : 0;
    mm = [mm[0] - pad, mm[1] - pad, mm[2] + pad, mm[3] + pad];
    const M = Util.transform(st.base, isList(pm, 6) ? pm : [1, 0, 0, 1, 0, 0]);
    const inv = (m, [x, y]) => {
      const d = m[0] * m[3] - m[1] * m[2];
      return [(m[3] * (x - m[4]) - m[2] * (y - m[5])) / d, (m[0] * (y - m[5]) - m[1] * (x - m[4])) / d];
    };
    const user = [[mm[0], mm[1]], [mm[2], mm[1]], [mm[0], mm[3]], [mm[2], mm[3]]].map(([x, y]) => [st.ctm[0] * x + st.ctm[2] * y + st.ctm[4], st.ctm[1] * x + st.ctm[3] * y + st.ctm[5]]);
    const pts = user.map((p) => inv(M, p)), sx = Math.abs(xs), sy = Math.abs(ys);
    // tiles [bb + k*step] that overlap the fill
    const i0 = Math.floor((Math.min(...pts.map((p) => p[0])) - bb[2]) / sx) + 1, i1 = Math.ceil((Math.max(...pts.map((p) => p[0])) - bb[0]) / sx) - 1;
    const j0 = Math.floor((Math.min(...pts.map((p) => p[1])) - bb[3]) / sy) + 1, j1 = Math.ceil((Math.max(...pts.map((p) => p[1])) - bb[1]) / sy) - 1;
    if ((i1 - i0 + 1) * (j1 - j0 + 1) <= 400) {
      // the content is painted with the opacity of the paint using the
      // pattern: the stroke's (CA) for a stroke, the fill's (ca) for a fill
      const fillSt = st, alpha = stroke ? st.CA : st.ca;
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const ctm = Util.transform(M, [1, 0, 0, 1, i * sx, j * sy]);
        st = { ...fillSt, ctm, base: ctm, pattern: null, strokePattern: null, ca: alpha, CA: alpha, alphaScale: alpha, ...(paintType === 2 ? { fill: color || '#000000', stroke: color || '#000000', uncolored: true } : { uncolored: false }) };
        clipBox(bb);
        (tm = [1, 0, 0, 1, 0, 0]), (tx = ty = lx = ly = 0), (pendingClip = false);
        run(ops.fnArray, ops.argsArray, depth + 1);
      }
    }
    ({ st, tm, tx, ty, lx, ly, pendingClip } = saved);
  };
  const run = (fnArray, argsArray, depth, from = 0, to = fnArray.length) => {
  for (let i = from; i < to; i++) {
    const f = fnArray[i], a = argsArray[i];
    if (f === OPS.beginAnnotation) annot++, stack.push(st);
    else if (f === OPS.endAnnotation) annot--, (st = stack.pop() || st);
    else if (f === OPS.save) stack.push(st);
    else if (f === OPS.restore) st = stack.pop() || st;
    else if (f === OPS.transform) st = { ...st, ctm: Util.transform(st.ctm, a) };
    else if (f === OPS.paintFormXObjectBegin) {
      stack.push(st);
      // the form's matrix, applied here only (a group repeats it, see beginGroup)
      if (isList(a[0], 6)) st = { ...st, ctm: Util.transform(st.ctm, a[0]) };
      st = { ...st, base: st.ctm };
      clipBox(a[1]);
    } else if (f === OPS.paintFormXObjectEnd) st = stack.pop() || st;
    else if (annot) continue;
    else if (f === OPS.beginGroup) {
      // a transparency group's form: the bbox comes with the group (its
      // paintFormXObjectBegin has none), in the form's space. The group's
      // matrix only places that bbox, as in pdf.js; the form's own
      // paintFormXObjectBegin applies the matrix to what it paints.
      stack.push(st);
      clipBox(a[0]?.bbox, isList(a[0]?.matrix, 6) ? Util.transform(st.ctm, a[0].matrix) : st.ctm);
      if (maskMode) maskMode.depth++;
      else if (a[0]?.smask) {
        const canvas = makeCanvas(mask.width, mask.height), ctx = canvas.getContext('2d', { willReadFrequently: true });
        const luminosity = a[0].smask.subtype !== 'Alpha';
        if (luminosity) (ctx.fillStyle = a[0].smask.backdrop || '#000000'), ctx.fillRect(0, 0, canvas.width, canvas.height);
        maskMode = { canvas, ctx, luminosity, depth: 0 };
      }
    } else if (f === OPS.endGroup) {
      st = stack.pop() || st;
      // outside its bbox the mask stays the backdrop (luminosity) or clear (alpha)
      if (maskMode && maskMode.depth-- === 0) (lastMask = maskOf(maskMode)), (maskMode = null);
    } else if (f === OPS.setLineWidth) st = { ...st, lw: a[0] };
    // (an uncolored pattern's content has the pattern's color, not its own)
    else if (f === OPS.setFillRGBColor) st = st.uncolored ? st : { ...st, fill: a[0], pattern: null };
    else if (f === OPS.setStrokeRGBColor) st = st.uncolored ? st : { ...st, stroke: a[0], strokePattern: null };
    // a tiling pattern is painted by its content; shadings (and the rest) are vector paint
    else if (f === OPS.setFillColorN || f === OPS.setFillTransparent) st = { ...st, fill: f === OPS.setFillTransparent ? '#ffffff' : '#000000', pattern: f === OPS.setFillColorN && a?.[0] === 'TilingPattern' ? a : null };
    else if (f === OPS.setStrokeColorN || f === OPS.setStrokeTransparent) st = { ...st, stroke: f === OPS.setStrokeTransparent ? '#ffffff' : '#000000', strokePattern: f === OPS.setStrokeColorN && a?.[0] === 'TilingPattern' ? a : null };
    else if (f === OPS.setLineCap) st = { ...st, cap: ['butt', 'round', 'square'][a[0]] || 'butt' };
    else if (f === OPS.setLineJoin) st = { ...st, join: ['miter', 'round', 'bevel'][a[0]] || 'miter' };
    else if (f === OPS.setMiterLimit) st = { ...st, ml: a[0] };
    else if (f === OPS.setDash) st = { ...st, dash: Array.from(a[0] || []), phase: a[1] || 0 };
    else if (f === OPS.setGState) {
      const g = {};
      for (const [k, v] of a[0] || []) {
        if (k === 'LW') g.lw = v;
        else if (k === 'LC') g.cap = ['butt', 'round', 'square'][v] || 'butt';
        else if (k === 'LJ') g.join = ['miter', 'round', 'bevel'][v] || 'miter';
        else if (k === 'ML') g.ml = v;
        else if (k === 'D' && Array.isArray(v)) (g.dash = Array.from(v[0] || [])), (g.phase = v[1] || 0);
        // inside a pattern, times the opacity of the paint using it
        else if (k === 'ca') g.ca = v * (st.alphaScale ?? 1);
        else if (k === 'CA') g.CA = v * (st.alphaScale ?? 1);
        else if (k === 'BM') g.bm = v;
        else if (k === 'SMask') g.smask = v ? lastMask : null;
        else if (k === 'Font' && Array.isArray(v)) (g.fs = v[1]), (g.fm = fontOf(v[0])?.fontMatrix?.[0] || 0.001);
      }
      st = { ...st, ...g };
    } else if (f === OPS.clip || f === OPS.eoClip) pendingClip = f === OPS.eoClip ? 'evenodd' : 'nonzero';
    else if (f === OPS.constructPath) {
      const [op, data, mm] = a;
      const path = data?.[0] instanceof Path2D ? data[0] : pathOf(data?.[0]);
      if (pendingClip) {
        // Scan resolution uses rectangle clips. Point hits check any clip shape.
        const r = rectOf(data?.[0]);
        if (r) clipTo(r.map(([x, y]) => quad(st.ctm, x, y, x, y)[0]));
        else st = { ...st, complex: true };
        clipPath(path, pendingClip, st.ctm, { cover: !r });
        pendingClip = false;
      }
      const rule = op === OPS.eoFill || op === OPS.eoFillStroke || op === OPS.closeEOFillStroke ? 'evenodd' : 'nonzero';
      // tiling patterns paint their content (into the soft mask too)
      if (FILLS.has(op) && st.pattern && mm) paintPattern(st.pattern, data, path, rule, mm, depth);
      if (STROKES.has(op) && st.strokePattern && mm) paintPattern(st.strokePattern, data, path, rule, mm, depth, true);
      if (maskMode) {
        // inside a soft mask's form: painted as it is, to evaluate the mask
        clipped(maskMode.ctx, Util.transform(vp, st.ctm), (c) => {
          if (FILLS.has(op) && !st.pattern) (c.globalAlpha = Math.min(1, st.ca)), (c.fillStyle = st.fill), c.fill(path, rule);
          if (STROKES.has(op) && !st.strokePattern) (c.globalAlpha = Math.min(1, st.CA)), (c.strokeStyle = st.stroke), applyStroke(c, st), c.stroke(path);
        });
        continue;
      }
      // vector ink: a stroke's band, a fill's area, where the clip and a soft
      // mask show them, put on the mask at their opacity (ca / CA) the way
      // the page paints them; a cell is ink where more than a quarter of it
      // shows (see below): so a 20% highlight or rule is not, a 50% one or
      // two 20% ones on top of each other are. Not blended marks, or white /
      // paper-colored ones.
      const fill = FILLS.has(op) && !st.pattern && st.ca > 0 && normal() && !light(st.fill);
      const stroke = STROKES.has(op) && !st.strokePattern && st.CA > 0 && normal() && !light(st.stroke);
      if ((fill || stroke) && mm) {
        if (fill) onMask(Util.transform(vp, st.ctm), (c) => ((c.globalAlpha = Math.min(1, st.ca)), c.fill(path, rule)));
        if (stroke) strokeOnMask(Util.transform(vp, st.ctm), path, mm);
        inked = true;
      }
    } else if (f === OPS.paintImageXObject) image(a[1], a[2], false, imageObject(a[0]));
    else if (f === OPS.paintInlineImageXObject) image(a[0]?.width, a[0]?.height, false, a[0]);
    else if (f === OPS.paintImageMaskXObject) image(a[0]?.width, a[0]?.height, true);
    // text: where visible glyphs are, from their advances (Tz, Tc, Tw, rise)
    else if (f === OPS.beginText) (tm = [1, 0, 0, 1, 0, 0]), (tx = ty = lx = ly = 0);
    else if (f === OPS.setTextMatrix) (tm = isList(a[0], 6) ? a[0] : a), (tx = ty = lx = ly = 0);
    else if (f === OPS.moveText || f === OPS.setLeadingMoveText) {
      if (f === OPS.setLeadingMoveText) st = { ...st, lead: -a[1] };
      tx = lx += a[0];
      ty = ly += a[1];
    } else if (f === OPS.nextLine) (tx = lx), (ty = ly -= st.lead);
    else if (f === OPS.setLeading) st = { ...st, lead: a[0] };
    else if (f === OPS.setFont) {
      const font = fontOf(a[0]);
      st = { ...st, font, fs: a[1], fm: font?.fontMatrix?.[0] || 0.001 };
    }
    else if (f === OPS.setCharSpacing) st = { ...st, tc: a[0] };
    else if (f === OPS.setWordSpacing) st = { ...st, tw: a[0] };
    else if (f === OPS.setHScale) st = { ...st, th: a[0] / 100 };
    else if (f === OPS.setTextRise) st = { ...st, rise: a[0] };
    else if (f === OPS.setTextRenderingMode) st = { ...st, tr: a[0] };
    else if (f === OPS.showText && Array.isArray(a[0])) {
      let adv = 0;
      for (const g of a[0]) adv += typeof g === 'number' ? (-g * st.fs) / 1000 : (g?.width || 0) * st.fs * st.fm + st.tc + (g?.isSpace ? st.tw : 0);
      const x1 = tx + adv * st.th, s = Math.abs(st.fs);
      if (!maskMode && depth === 0 && s && a[0].some((g) => g && typeof g === 'object')) {
        if (st.tr !== 3 || /LassoGlyphless/.test(st.font?.name || '')) hasOtherText = true;
        else {
          const text = a[0].map((g) => g?.unicode || '').join('').trim();
          if (text && !st.font?.vertical && x1 > tx) {
            const y = ty + st.rise;
            const [tl, tr, br, bl] = quad(Util.transform(st.ctm, tm), tx, y + s * 0.8, x1, y - s * 0.2);
            ocrWords.push({ text, tl, tr, br, bl });
          }
        }
      }
      // painted glyphs only: not invisible or clip-only modes (3, 7), not
      // (nearly) transparent, white, blended or soft-masked, and inside the clip
      const q = s && quad(Util.transform(st.ctm, tm), Math.min(tx, x1), ty + st.rise - 0.3 * s, Math.max(tx, x1), ty + st.rise + s);
      const glyphs = (c) => {
        c.beginPath();
        q.forEach(([x, y], k) => (k ? c.lineTo(x, y) : c.moveTo(x, y)));
        c.fill();
      };
      if (maskMode) {
        if (q && st.tr !== 3 && st.tr !== 7) clipped(maskMode.ctx, [1, 0, 0, 1, 0, 0], (c) => ((c.globalAlpha = Math.min(1, st.ca)), (c.fillStyle = st.fill), glyphs(c)));
        tx = x1;
        continue;
      }
      // (at their opacity, as fills and strokes are)
      const filled = [0, 2, 4, 6].includes(st.tr) && st.ca > 0 && !light(st.fill), stroked = [1, 2, 5, 6].includes(st.tr) && st.CA > 0 && !light(st.stroke);
      const alpha = Math.min(1, Math.max(filled ? st.ca : 0, stroked ? st.CA : 0));
      if ((filled || stroked) && normal() && q) {
        if (alpha > 0.25) vectorText.push(bounds(q));
        onMask([1, 0, 0, 1, 0, 0], (c) => ((c.globalAlpha = alpha), glyphs(c)));
        inked = true;
      }
      tx = x1;
    }
  }
  };
  // A dense vector page is thousands of operators, 200+ ms of drawing in one
  // go: run them in slices of 100, rasterize each (a 1-pixel read flushes the
  // canvas) and yield to the page every ~8 ms.
  let t0 = performance.now();
  for (let i = 0; i < fnArray.length; i += 100) {
    run(fnArray, argsArray, 0, i, Math.min(fnArray.length, i + 100));
    if (i + 100 >= fnArray.length) break;
    mx.getImageData(0, 0, 1, 1);
    if (performance.now() - t0 > 8) {
      await yieldTask();
      t0 = performance.now();
    }
  }
  let vectorInk = null;
  flushStrokes();
  if (inked) {
    // one bit per cell, each different row once (rows: which of them): every page keeps this,
    // 60 KB as plain bits, a tenth of it like this (the rows through a line of text are alike)
    const { width: w, height: h } = mask, len = w * h, d = mx.getImageData(0, 0, w, h).data, stride = (w + 7) >> 3;
    const rows = new Uint16Array(h), kinds = new Map();
    let n = 0;
    // ink: more than a quarter of it shows, after its own opacity, soft
    // masks and what's painted over it (the one opacity rule for every mark)
    for (let y = 0; y < h; y++) {
      const row = new Uint8Array(stride);
      for (let x = 0, i = y * w * 4 + 3; x < w; x++, i += 4) if (d[i] > 64) (row[x >> 3] |= 1 << (x & 7)), n++;
      const key = String.fromCharCode.apply(null, row);
      let k = kinds.get(key);
      if (!k) kinds.set(key, (k = { at: kinds.size, row }));
      rows[y] = k.at;
    }
    if (n) {
      const cells = new Uint8Array(kinds.size * stride);
      for (const { at, row } of kinds.values()) cells.set(row, at * stride);
      vectorInk = { w, h, stride, rows, cells, share: n / len };
    }
  }
  // free the scratch bitmaps now rather than whenever the garbage collector runs
  for (const c of [mask, scratch]) if (c) c.width = c.height = 0;
  return { images, vectorText, vectorInk, ocrWords, hasOtherText };
}

// Is vector ink painted anywhere in `r`?
function inkIn(page, r) {
  const v = page.vectorInk;
  if (!v) return false;
  const x0 = Math.max(0, Math.floor(r.x)), x1 = Math.min(v.w, Math.ceil(r.x + r.w)), y0 = Math.max(0, Math.floor(r.y)), y1 = Math.min(v.h, Math.ceil(r.y + r.h));
  for (let y = y0; y < y1; y++) for (let x = x0, i = v.rows[y] * v.stride; x < x1; x++) if (v.cells[i + (x >> 3)] & (1 << (x & 7))) return true;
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
  return { scale: best.scale, bilevel: !!best.bilevel, grid: best.grid };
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
  if (o.kind === 'text' && o.gridAligned && o.bilevel) return textRaster(o);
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
// Text objects are laid out and drawn without kerning, and so is the editor
// (CSS font-kerning: none): the editor's DOM kerns across spaces while canvas
// text is shaped word by word, so with kerning the two never agree. A PDF's
// own Tj text isn't kerned either.
const kctx = makeCanvas(4, 4).getContext('2d');
kctx.fontKerning = 'none';
// and without optional ligatures (fi, fl): CSS drops them as soon as a run
// has letter spacing, canvas wouldn't; a PDF's Tj draws one glyph per code
kctx.textRendering = 'optimizeSpeed';
export function textWidth(text, style, size = style.size) {
  kctx.font = cssFont(style, size * 10);
  return kctx.measureText(text).width / 10;
}
// Where an inline box of a font reaches above and below its baseline in a
// line of height L, exactly as the browser lays it out (the editor is a
// contenteditable: it rounds ascent, descent and the half-leading at some
// sizes, and its font tables aren't always the canvas's), so layoutText puts
// baselines where the editor does. Read once per font, size and line height
// from a hidden probe; a font still loading isn't cached.
const extentCache = new Map();
function lineExtent(style, L) {
  const font = cssFont(style, style.size), key = font + '|' + L;
  let e = extentCache.get(key);
  if (e) return e;
  const d = document.createElement('div'), s = document.createElement('span'), b = document.createElement('span');
  d.style.cssText = `position:absolute;left:-9999px;top:0;visibility:hidden;white-space:pre;font:${font};line-height:${L}px;font-kerning:none`;
  s.textContent = 'Hg';
  b.style.cssText = 'display:inline-block;width:0;height:0';
  d.append(s, b);
  document.body.append(d);
  const base = b.getBoundingClientRect().bottom - d.getBoundingClientRect().top;
  d.remove();
  e = [-base, L - base];
  if (document.fonts.check(font)) extentCache.set(key, e);
  return e;
}
const countSpaces = (s) => (s.match(/ /g) || []).length;
export function runWidth(r) {
  return textWidth(r.text, r.style) + (r.style.spacing || 0) * [...r.text].length + (r.style.wordSpacing || 0) * countSpaces(r.text);
}

// A run as a canvas draws it: from its first character that isn't a space (dx along; a canvas gives
// a text's own first space no word spacing, as the editor does)
export function drawnRun(r) {
  const n = r.style.wordSpacing ? r.text.match(/^ */)[0].length : 0;
  return n ? { text: r.text.slice(n), dx: runWidth({ ...r, text: r.text.slice(0, n) }) } : { text: r.text, dx: 0 };
}
// A run's underline: from y under its baseline, t thick (the page's own, as it was read: ulY, ulT, ulColor)
export const underlineOf = (st) => ({ y: st.ulY ?? st.size * 0.12, t: st.ulT ?? Math.max(0.5, st.size * 0.06), color: st.ulColor || st.color || '#000' });
// Where a run's text is drawn: in its place, and for a double strike (style.strike) its copies' offsets
export const copiesOf = (style) => [[0, 0], ...(style.strike || [])];
export function primaryStyle(o) {
  for (const ln of o.lines) for (const r of ln.runs) if (r.text) return r.style;
  return o.style;
}

// Line boxes are computed the way CSS does it (the editor is a contenteditable):
// every inline box gets half-leading around its own font metrics and the line
// box spans all of them, starting with the strut of the editor's root style.
// A line's own line spacing (ln.lh, else the object's) is the distance from the baseline above to
// its own. A line box splits its height around its text, so where two lines' spacings differ the
// lower one is set this much lower (or higher) than its box alone would be.
export function leadGap(style, above, L) {
  if (above === L) return 0;
  const a = lineExtent(style, above), b = lineExtent(style, L);
  return L - a[1] + b[0];
}
export function layoutText(o) {
  const strut = o.style || primaryStyle(o), lhOf = (ln) => ln.lh || o.lineHeight;
  // the strut is the paragraph's default style (the editor's root), not
  // whatever the first run was restyled to
  let y = o.y;
  let firstOff = null;
  const lines = o.lines.map((ln, i) => {
    let w = 0;
    const L = lhOf(ln);
    let [top, bottom] = lineExtent(strut, L);
    if (i) y += leadGap(strut, lhOf(o.lines[i - 1]), L);
    // (a line's own extra space above it: the source's uneven leading, kept by a move or an
    // edit of the page's text, w5-i r1)
    if (i && ln.gap) y += ln.gap;
    const runs = ln.runs.map((r) => {
      const rw = runWidth(r);
      const out = { ...r, x: w, w: rw };
      w += rw;
      if (r.text || ln.runs.length === 1) {
        // a raised run (rise, CSS vertical-align in the editor) moves its box up (a blank line's
        // one empty run too: the editor's line box holds its <br> in that style, r4)
        const [t, b] = lineExtent(r.style, L), rise = r.style.rise || 0;
        top = Math.min(top, t - rise);
        bottom = Math.max(bottom, b - rise);
      }
      return out;
    });
    // a wrapped line's trailing spaces hang past the edge (CSS pre-wrap): they
    // don't count for alignment
    if (ln.soft) for (let i = runs.length - 1; i >= 0; i--) {
      const r = runs[i], t = r.text.replace(/ +$/, '');
      if (t.length < r.text.length) w = r.x + runWidth({ ...r, text: t });
      if (t) break;
    }
    const line = { dx: ln.dx || 0, width: w, runs, baseline: y - top, ...(ln.soft ? { soft: true } : {}) };
    if (firstOff === null) firstOff = -top;
    y += bottom - top;
    return line;
  });
  // a paragraph box (o.wrap) is as wide as its wrap width
  const contentW = Math.max(2, o.wrap || 0, ...lines.map((l) => l.dx + l.width));
  const x = o.align === 'right' ? o.ax - contentW : o.align === 'center' ? o.ax - contentW / 2 : o.ax;
  for (const l of lines) {
    l.x = o.align === 'right' ? x + contentW - l.width : o.align === 'center' ? x + (contentW - l.width) / 2 : x + l.dx;
  }
  return { x, y: o.y, w: contentW, h: Math.max(lhOf(o.lines[0] || {}), y - o.y), lines, baseOff: firstOff ?? -lineExtent(strut, o.lineHeight)[0] };
}

// A typed character is its object, the object's text revision (its whole text) and its
// place in that text (its lines' runs, a line break between lines, none at a wrap): what
// it is whatever its runs, styles, wrapping or place on the page (review r7). The same on
// a page indexed from its objects and in a recognized page's saved form.
const typedTexts = new WeakMap(); // o.lines -> { rev, starts: per line, its runs' offsets }
function typedText(o) {
  let t = typedTexts.get(o.lines);
  if (t) return t;
  let text = '';
  const starts = o.lines.map((ln) => {
    const at = ln.runs.map((r) => ((text += r.text || ''), text.length - (r.text || '').length));
    if (!ln.soft) text += '\n';
    return at;
  });
  let h = 0x811c9dc5; // (FNV-1a)
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  typedTexts.set(o.lines, (t = { rev: (h >>> 0).toString(36), starts }));
  return t;
}
export const typedCharId = (o, li, ri, c) => { const t = typedText(o); return 'o' + o.id + '@' + t.rev + ':' + (t.starts[li][ri] + c); };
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
    const { canvas, rect } = textRaster(o), m = ctx.getTransform();
    ctx.save();
    ctx.imageSmoothingQuality = 'high';
    if (o.bilevel) scanSmoothing(ctx, o, Math.hypot(m.a, m.b), Math.hypot(m.c, m.d));
    if (o.bilevel && !m.b && !m.c && m.a > 0 && m.d > 0 &&
        (o.gridAligned || canvas.width > 2 * rect.w * m.a || canvas.height > 2 * rect.h * m.d)) {
      const { x, y, w, h } = gridPlacement(rect, o.grid, m.a, m.d, m.e, m.f);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      drawScanMask(ctx, canvas, x, y, w, h);
    } else ctx.drawImage(canvas, rect.x, rect.y, rect.w, rect.h);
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
    const lay = layoutText(o), kept = keptOf(o); // (a scan's words the edit left as they were: their pixels are the page's own)
    if (o.softness > 0) ctx.filter = `blur(${o.softness * scale}px)`;
    for (const [li, ln] of lay.lines.entries()) {
      for (const [ri, r0] of ln.runs.entries()) for (const r of kept ? changed(kept, li, ri, r0) : [r0]) {
        if (!r.text) continue;
        ctx.font = cssFont(r.style, r.style.size);
        ctx.fontKerning = 'none';
        ctx.textRendering = 'optimizeSpeed'; // no ligatures (see textWidth)
        ctx.letterSpacing = `${r.style.spacing || 0}px`;
        ctx.wordSpacing = `${r.style.wordSpacing || 0}px`;
        ctx.fillStyle = r.style.color || '#000';
        ctx.textBaseline = 'alphabetic';
        const base = ln.baseline - (r.style.rise || 0);
        const dr = drawnRun(r);
        for (const [cx, cy] of copiesOf(r.style)) {
          const dy = cy + (r.dy || 0);
          const dx = cx + dr.dx;
          if (!r.style.hollow) ctx.fillText(dr.text, ln.x + r.x + dx, base + dy);
          if (!(r.style.stroke > 0)) continue;
          ctx.lineWidth = r.style.stroke;
          ctx.strokeStyle = r.style.strokeColor || r.style.color || '#000';
          ctx.lineJoin = 'miter';
          ctx.miterLimit = 10;
          ctx.strokeText(dr.text, ln.x + r.x + dx, base + dy);
        }
        if (r.style.underline) {
          const u = underlineOf(r.style);
          ctx.fillStyle = u.color;
          ctx.fillRect(ln.x + r.x, base + u.y, r.w, u.t);
        }
      }
    }
  }
  ctx.restore();
}

// A scan's words that an edit moved without changing them: their own ink, as far as they moved
// (scanwords.js `kept.moved`; page units).
function drawMoved(ctx, o) {
  const kept = keptOf(o);
  if (!kept?.moved?.length) return;
  const snap = (v, k) => (k ? Math.round(v * k) / k : v); // (by whole pixels of the scan)
  for (const m of kept.moved) {
    const K = o.scan.lines[m.line]?.[0].ink;
    if (!K) continue;
    const dx = snap(m.dx, o.grid?.sx || o.rasterScale), dy = snap(m.dy, o.grid?.sy || o.rasterScale);
    const c = Math.cos(K.angle), s = Math.sin(K.angle), far = K.w + K.h + 1, mid = [K.x + K.w / 2, K.y + K.h / 2], f0 = mid[0] * c + mid[1] * s, g0 = -mid[0] * s + mid[1] * c;
    const a = Math.max(m.x0, f0 - far), b = Math.min(m.x1, f0 + far);
    ctx.save();
    ctx.globalAlpha = o.opacity ?? 1;
    ctx.translate(dx, dy);
    ctx.beginPath();
    for (const [f, g] of [[a, g0 - far], [b, g0 - far], [b, g0 + far], [a, g0 + far]]) ctx.lineTo(f * c - g * s, f * s + g * c);
    ctx.clip();
    ctx.imageSmoothingEnabled = !o.bilevel;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(K.canvas, K.x, K.y, K.w, K.h);
    ctx.restore();
  }
}

// The stretches of a run that are drawn, where (scanwords.js)
const changed = (kept, li, ri, r) => (kept.pieces[`${li}|${ri}`] || []).filter((p) => !p[2]).map(([i, j, , dx, dy]) => {
  const n = { ...r, text: r.text.slice(i, j), dy };
  return { ...n, x: r.x + (i ? runWidth({ ...r, text: r.text.slice(0, i) }) : 0) + dx, w: runWidth(n) };
});

// Bounds of the painted text, excluding empty line boxes and hanging spaces.
export function textInkBounds(o) {
  const a = ((o.rot || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const ln of layoutText(o).lines) for (const r of ln.runs) {
    const { style: st } = r, text = r.text.trimEnd();
    if (!text.trim() && !st.underline) continue;
    kctx.font = cssFont(st, st.size * 10);
    const m = kctx.measureText(text), base = ln.baseline - (st.rise || 0), x = ln.x + r.x;
    const extra = (st.spacing || 0) * Math.max(0, [...text].length - 1) + (st.wordSpacing || 0) * countSpaces(text);
    const pad = (st.stroke || 0) / 2;
    const t = base - m.actualBoundingBoxAscent / 10 - pad;
    const b = Math.max(base + m.actualBoundingBoxDescent / 10 + pad, st.underline ? base + underlineOf(st).y + underlineOf(st).t : -Infinity);
    const l = x - m.actualBoundingBoxLeft / 10 - pad + Math.min(0, extra), h = Math.max(x + m.actualBoundingBoxRight / 10 + pad + Math.max(0, extra), st.underline ? x + r.w : -Infinity);
    for (const [dx, dy] of copiesOf(st)) for (const px of [l, h]) for (const py of [t, b]) {
      const u = px + dx - cx, v = py + dy - cy, X = cx + c * u - s * v, Y = cy + s * u + c * v;
      left = Math.min(left, X);
      right = Math.max(right, X);
      top = Math.min(top, Y);
      bottom = Math.max(bottom, Y);
    }
  }
  return Number.isFinite(left) ? { x: left, y: top, w: right - left, h: bottom - top } : null;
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
    if (o.bilevel && (o.gridAligned || r.canvas.width > 2 * r.rect.w * scale || r.canvas.height > 2 * r.rect.h * scale)) {
      const b = gridPlacement(r.rect, o.grid, scale, scale);
      const x = Math.floor(b.x + 1e-8), y = Math.floor(b.y + 1e-8);
      const canvas = makeCanvas(Math.max(1, Math.ceil(b.x + b.w - 1e-8) - x), Math.max(1, Math.ceil(b.y + b.h - 1e-8) - y));
      const ctx = ctxOf(canvas);
      scanSmoothing(ctx, o, scale, scale);
      drawScanMask(ctx, r.canvas, b.x - x, b.y - y, b.w, b.h);
      return { canvas, rect: { x: x / scale, y: y / scale, w: canvas.width / scale, h: canvas.height / scale } };
    }
    if (Math.abs(scale - o.rasterScale) < 1e-6) return r;
    const c = makeCanvas(Math.max(1, Math.round(r.rect.w * scale)), Math.max(1, Math.round(r.rect.h * scale)));
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    if (o.bilevel) scanSmoothing(ctx, o, scale, scale);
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
  if (o.bilevel) toBilevel(ctx, c.width, c.height, o, o.grid && cellsOf(o.grid, c.width, c.height, x0, y0, scale));
  else if (o.texture) addGrain(ctx, c.width, c.height, x0, y0, o.texture, o.opacity ?? 1);
  ctx.setTransform(scale, 0, 0, scale, -x0, -y0);
  drawMoved(ctx, o);
  return { canvas: c, rect: r };
}

// Which pixel of a scan's grid each pixel of a w x h bitmap (its corner at x0, y0, `scale` px per
// unit) lies in: { cx, cy (per column, per row), i0, j0, w, h }
function cellsOf(g, w, h, x0, y0, scale) {
  const at = (n, o, k) => Int32Array.from({ length: n }, (_, v) => Math.floor(((v + 0.5) / scale + o - (k ? g.oy : g.ox)) * (k ? g.sy : g.sx) + 1e-6));
  const cx = at(w, x0 / scale, 0), cy = at(h, y0 / scale, 1), i0 = cx[0], j0 = cy[0];
  return { cx: cx.map((v) => v - i0), cy: cy.map((v) => v - j0), i0, j0, w: cx[w - 1] - i0 + 1, h: cy[h - 1] - j0 + 1 };
}
// PDF image masks round the scan's origin to the display pixel. Round the
// same origin for new ink so the two images land on the same cells.
function gridPlacement(rect, g, sx, sy, tx = 0, ty = 0) {
  const x = g ? Math.round(g.ox * sx + tx) + (rect.x - g.ox) * sx : rect.x * sx + tx;
  const y = g ? Math.round(g.oy * sy + ty) + (rect.y - g.oy) * sy : rect.y * sy + ty;
  return { x, y, w: rect.w * sx, h: rect.h * sy };
}

// PDF.js smooths most magnified masks, switching to hard pixels only past
// the display's own pixel ratio times the PDF-to-CSS unit conversion.
function scanSmoothing(ctx, o, sx, sy) {
  const zoom = Math.max(sx / (o.grid?.sx || o.rasterScale), sy / (o.grid?.sy || o.rasterScale));
  ctx.imageSmoothingEnabled = zoom <= Math.fround(OutputScale.pixelRatio * PixelsPerInch.PDF_TO_CSS_UNITS);
  if (zoom > 1) ctx.imageSmoothingQuality = 'low';
}

// The PDF renderer halves a mask's bitmap first when the display is under
// half its resolution. Match that averaging so thin strokes don't look crisp
// beside the scan at smaller zooms.
function drawScanMask(ctx, canvas, x, y, w, h) {
  let source = canvas;
  while ((source.width > 1 && source.width > 2 * w) || (source.height > 1 && source.height > 2 * h)) {
    const half = (n, target) => n > 2 * target ? Math.ceil(n / 2) : n;
    const smaller = makeCanvas(half(source.width, w), half(source.height, h));
    ctxOf(smaller).drawImage(source, 0, 0, smaller.width, smaller.height);
    if (source !== canvas) source.width = source.height = 0;
    source = smaller;
  }
  ctx.imageSmoothingQuality = 'low';
  ctx.drawImage(source, x, y, w, h);
  if (source !== canvas) source.width = source.height = 0;
}

// Sample the glyph in the scan's cells, including its offset from the page grid.
function gridRaster(o) {
  const g = o.grid, b = paintBounds(o);
  const i0 = Math.floor((b.x - g.ox) * g.sx), j0 = Math.floor((b.y - g.oy) * g.sy);
  const w = Math.max(1, Math.ceil((b.x + b.w - g.ox) * g.sx) - i0), h = Math.max(1, Math.ceil((b.y + b.h - g.oy) * g.sy) - j0);
  const rect = { x: g.ox + i0 / g.sx, y: g.oy + j0 / g.sy, w: w / g.sx, h: h / g.sy };
  const canvas = makeCanvas(w, h), ctx = ctxOf(canvas);
  ctx.setTransform(g.sx, 0, 0, g.sy, -rect.x * g.sx, -rect.y * g.sy);
  drawObject(ctx, o, o.rasterScale, true);
  return { canvas, rect, i0, j0, w, h };
}
// How much of each of those pixels an object's glyphs cover (0-1), as drawn before the threshold.
export function scanCoverage(o) {
  const plain = { ...o, kept: null, opacity: 1, bilevel: null, texture: null, softness: 0 };
  if (!o.gridAligned) {
    const { canvas: c, rect: r } = rasterizeObject(plain, o.rasterScale, 0, true);
    const K = cellsOf(o.grid, c.width, c.height, Math.round(r.x * o.rasterScale), Math.round(r.y * o.rasterScale), o.rasterScale);
    return { ...K, cov: cellMeans(ctxOf(c).getImageData(0, 0, c.width, c.height).data, c.width, c.height, K) };
  }
  const { canvas, i0, j0, w, h } = gridRaster(plain);
  const d = ctxOf(canvas).getImageData(0, 0, w, h).data;
  canvas.width = canvas.height = 0;
  return { i0, j0, w, h, cov: Float32Array.from({ length: w * h }, (_, i) => d[i * 4 + 3] / 255) };
}
function cellMeans(d, w, h, K) {
  const sum = new Float32Array(K.w * K.h), n = new Uint16Array(K.w * K.h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = K.cy[y] * K.w + K.cx[x];
    sum[k] += d[(y * w + x) * 4 + 3];
    n[k]++;
  }
  for (let k = 0; k < sum.length; k++) sum[k] = n[k] ? sum[k] / n[k] / 255 : 0;
  return sum;
}
// Is a scan's pixel (i, j of its grid) ink, covered `v`? `rag`: how far the scan's own edges wander
// (noise on the threshold, the same for a pixel every time).
export const inkCell = (v, i, j, cut, rag) => v >= cut + (rag && v > 0.02 && v < 0.98 ? rag * (2 * hash(i, j, 3) - 1) : 0);

const hash = (x, y, k) => {
  let v = Math.imul(x, 374761393) + Math.imul(y, 668265263) + k;
  v = Math.imul(v ^ (v >>> 13), 1274126177);
  return (((v ^ (v >>> 16)) >>> 0) + 0.5) / 4294967296;
};
// Toner pinholes cluster. Mix pixel noise with a shared 2×2 sample, then
// map the sum to a uniform value so the measured tone frequencies stay put.
function wornTone(x, y, tones) {
  const t = hash(x >> 1, y >> 1, 13) + 0.75 * hash(x, y, 1);
  const u = t < 0.75 ? t * t / 1.5 : t <= 1 ? t - 0.375 : 1 - (1.75 - t) ** 2 / 1.5;
  return tones[Math.min(tones.length - 1, Math.floor(u * tones.length))];
}

// Scan grain on retyped ink: the scan's ink is lighter (lift) and noisier
// (sigma, in 0-255 levels) than one flat color. Deterministic per page pixel.
function addGrain(ctx, w, h, x0, y0, { sigma = 0, lift = 0, tones, edge = 1, inset }, opacity) {
  if (!opacity || (sigma < 0.5 && !lift && !tones?.length && !inset)) return;
  const maxAlpha = opacity * 255;
  const im = ctx.getImageData(0, 0, w, h), d = im.data;
  const alpha = inset && Uint8Array.from({ length: w * h }, (_, i) => d[i * 4 + 3]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (!d[i + 3]) continue;
    const X = x0 + x, Y = y0 + y;
    const n = tones?.length ? wornTone(X, Y, tones) : lift + sigma * Math.sqrt(-2 * Math.log(hash(X, Y, 1))) * Math.cos(6.2832 * hash(Y, X, 7));
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
    if (alpha) {
      const a = d[i + 3], pivot = inset.pivot * maxAlpha;
      const narrowed = a + inset.amount * (crossMin(alpha, i / 4, w) - a);
      d[i + 3] = Math.min(maxAlpha, pivot + (narrowed - pivot) * inset.gain);
    }
    if (edge > 1) d[i + 3] = maxAlpha * Math.min(1, d[i + 3] / maxAlpha) ** edge;
  }
  ctx.putImageData(im, 0, 0);
}

// Text replacing 1-bit print is 1-bit too: ink where coverage reaches the cut, on the scan's own
// pixels (K: cellsOf) where they are known.
function toBilevel(ctx, w, h, o, K) {
  const im = ctx.getImageData(0, 0, w, h), d = im.data, on = 255 * (o.opacity ?? 1);
  if (!K) for (let i = 3; i < d.length; i += 4) d[i] = d[i] >= o.bilevel * 255 ? on : 0;
  else {
    const cov = cellMeans(d, w, h, K), n = parseInt(String(primaryStyle(o).color || '#000').slice(1), 16) || 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = K.cx[x], j = K.cy[y], k = (y * w + x) * 4, ink = inkCell(cov[j * K.w + i], K.i0 + i, K.j0 + j, o.bilevel, o.rag);
      if (ink && !d[k + 3]) (d[k] = n >> 16), (d[k + 1] = (n >> 8) & 255), (d[k + 2] = n & 255); // (a pixel of it no glyph reached)
      d[k + 3] = ink ? on : 0;
    }
  }
  ctx.putImageData(im, 0, 0);
}

function gridTextRaster(o) {
  const { canvas, rect, i0, j0, w, h } = gridRaster({ ...o, opacity: 1 });
  const ctx = ctxOf(canvas), im = ctx.getImageData(0, 0, w, h), d = im.data, on = 255 * (o.opacity ?? 1);
  for (let y = 0, k = 3; y < h; y++) for (let x = 0; x < w; x++, k += 4) d[k] = inkCell(Math.fround(d[k] / 255), i0 + x, j0 + y, o.bilevel, o.rag) ? on : 0;
  ctx.putImageData(im, 0, 0);
  ctx.setTransform(o.grid.sx, 0, 0, o.grid.sy, -rect.x * o.grid.sx, -rect.y * o.grid.sy);
  drawMoved(ctx, o);
  return { canvas, rect };
}

// The raster-source text bitmap, cached until the object changes.
const textRasters = new WeakMap();
function textRaster(o) {
  const key = JSON.stringify([o.x, o.y, o.ax, o.rot, o.opacity, o.softness, o.rasterScale, o.texture, o.bilevel, o.grid, o.gridAligned, o.lineHeight, o.align, o.lines, keptOf(o)?.pieces, keptOf(o)?.moved, o.rag]);
  let r = textRasters.get(o);
  if (r?.key !== key) textRasters.set(o, (r = { key, ...(o.gridAligned && o.bilevel ? gridTextRaster(o) : rasterizeObject(o, o.rasterScale, 0, true)) }));
  return r;
}

// ---------- page composites ----------
const pristineLRU = [];
// a closed document's pages leave the cache (app.js forgetDoc)
export function forgetPages(pages) {
  const gone = new Set(pages);
  for (let i = pristineLRU.length - 1; i >= 0; i--) if (gone.has(pristineLRU[i][0])) pristineLRU.splice(i, 1);
  for (const p of pages) delete p._pristine;
}
const MAX_PRISTINE = 6; // the views on screen hold theirs too; 7 MB each at fit zoom on Retina,
const MAX_PRISTINE_BYTES = 210e6; // 34 MB at the work scale
// (nothing asked for one for a good while: they go, whole; a page being edited holds its own)
const PRISTINE_IDLE = 15 * 60000;
let pristineTimer = 0;
const dropPristines = () => {
  for (const [pg, k] of pristineLRU.splice(0)) pg._pristine?.delete(k);
};
const pristineSize = ([p, k]) => p.width * p.height * k * k * 4;

// Untouched page pixels at `scale`, uncached: the caller owns the canvas
// (page views keep theirs and free it when the page leaves the screen).
export async function renderFresh(page, scale) {
  if (page.source.type === 'pdf') return renderRegion(page.pdfPage, { scale, page });
  const c = makeCanvas(page.width * scale, page.height * scale);
  const ctx = ctxOf(c);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  if (page.source.type === 'image') {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(page.source.canvas, 0, 0, c.width, c.height);
  }
  return c;
}
// Untouched page pixels at `scale` (cached).
export function renderPristine(page, scale) {
  clearTimeout(pristineTimer);
  pristineTimer = setTimeout(dropPristines, PRISTINE_IDLE);
  if (page._pristineForms !== page.formEdits) forgetPages([page]);
  page._pristineForms = page.formEdits;
  page._pristine ||= new Map();
  const key = scale.toFixed(4);
  let p = page._pristine.get(key);
  if (!p) {
    p = renderFresh(page, scale);
    page._pristine.set(key, p);
    pristineLRU.push([page, key]);
    while (pristineLRU.length > MAX_PRISTINE || (pristineLRU.length > 1 && pristineLRU.reduce((n, e) => n + pristineSize(e), 0) > MAX_PRISTINE_BYTES)) {
      const [pg, k] = pristineLRU.shift();
      pg._pristine?.delete(k);
    }
  }
  return p;
}

// whole: a scan edit's patches with all their lines' ink taken out, whatever words they keep
// (true: every one; an object's id: that one's). What decides which text an edit took (the
// exporter's editedArea, recognition) goes by the whole patch; what is painted doesn't.
export function drawLayers(ctx, page, scale, layers = page.layers, whole = null) {
  ctx.imageSmoothingQuality = 'high';
  for (const l of layers) ctx.drawImage(layerCanvas(page, l, whole), l.x * scale, l.y * scale, l.w * scale, l.h * scale);
}

export function drawObjects(ctx, page, scale, { except } = {}) {
  ctx.save();
  ctx.scale(scale, scale);
  for (const o of page.objects) if (o.id !== except) drawObject(ctx, o, scale);
  ctx.restore();
}

// Base + patches (+ objects) at `scale`.
// `cache: false` renders without touching the pristine cache (thumbnails, so
// they never push the views' bitmaps out of it).
export async function renderComposite(page, scale, { objects = true, cache = true } = {}) {
  const base = cache ? await renderPristine(page, scale) : await withPage(page.pdfPage, () => renderFresh(page, scale));
  const c = makeCanvas(base.width, base.height);
  const ctx = ctxOf(c);
  ctx.drawImage(base, 0, 0);
  if (!cache) base.width = base.height = 0;
  drawLayers(ctx, page, scale);
  if (objects) drawObjects(ctx, page, scale);
  return c;
}

// A unit rectangle of the page composite at any scale (renders only that area).
export async function areaRegion(page, r, scale, { objects = false } = {}) {
  let c;
  if (page.source.type === 'pdf') c = await renderRegion(page.pdfPage, { scale, rect: r, page });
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
export async function workRegion(page, r, { objects = false, whole = null } = {}) {
  const s = page.workScale;
  if (testGates.work) await testGates.work();
  const base = await renderPristine(page, s);
  const c = makeCanvas(r.w, r.h);
  const ctx = ctxOf(c);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, r.w, r.h);
  ctx.drawImage(base, -r.x, -r.y);
  ctx.save();
  ctx.translate(-r.x, -r.y);
  drawLayers(ctx, page, s, page.layers, whole);
  if (objects) drawObjects(ctx, page, s);
  ctx.restore();
  return c;
}
