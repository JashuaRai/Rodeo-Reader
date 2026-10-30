// Compositing: base page + patches + objects. Display, export and pixel tools
// all go through these functions so what you see is what you save.
import { renderRegion } from './pdfengine.js';
import { makeCanvas, ctxOf } from './raster.js';
import { cssFont, measure, fontMetrics } from './fonts.js';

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
export function drawObject(ctx, o, scale) {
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

export function rasterizeObject(o, scale, pad = 0) {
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
  drawObject(ctx, o, scale);
  return { canvas: c, rect: r };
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
