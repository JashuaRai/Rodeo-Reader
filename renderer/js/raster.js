// Pixel tools: selection masks, background fill (inpainting), knockout, wand.

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}
export const ctxOf = (c) => c.getContext('2d', { willReadFrequently: true });

export function crossMin(alpha, i, w) {
  return Math.min(i % w ? alpha[i - 1] : 0, (i + 1) % w ? alpha[i + 1] : 0, alpha[i - w] || 0, alpha[i + w] || 0);
}

export function cloneCanvas(src) {
  const c = makeCanvas(src.width, src.height);
  c.getContext('2d').drawImage(src, 0, 0);
  return c;
}

// ---------- masks ----------
// A mask is {x, y, w, h, data: Uint8ClampedArray(w*h)} in work pixels.

export function maskFromPolygons(polys) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const poly of polys) for (const [x, y] of poly) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  if (!isFinite(x0)) return null;
  x0 = Math.floor(x0) - 1; y0 = Math.floor(y0) - 1;
  const w = Math.ceil(x1) + 2 - x0, h = Math.ceil(y1) + 2 - y0;
  if (w < 2 || h < 2) return null;
  const c = makeCanvas(w, h);
  const ctx = ctxOf(c);
  ctx.fillStyle = '#000';
  ctx.beginPath();
  for (const poly of polys) {
    poly.forEach(([x, y], i) => (i ? ctx.lineTo(x - x0, y - y0) : ctx.moveTo(x - x0, y - y0)));
    ctx.closePath();
  }
  ctx.fill('nonzero');
  return trimMask({ x: x0, y: y0, w, h, data: alphaOf(ctx, w, h) });
}

function alphaOf(ctx, w, h) {
  const d = ctx.getImageData(0, 0, w, h).data;
  const a = new Uint8ClampedArray(w * h);
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
  return a;
}

export function maskFromRect(x, y, w, h) {
  x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
  if (w < 1 || h < 1) return null;
  return { x, y, w, h, data: new Uint8ClampedArray(w * h).fill(255) };
}

export function clipMask(m, W, H) {
  if (!m) return null;
  const x0 = Math.max(0, m.x), y0 = Math.max(0, m.y);
  const x1 = Math.min(W, m.x + m.w), y1 = Math.min(H, m.y + m.h);
  if (x1 <= x0 || y1 <= y0) return null;
  const out = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  out.data = new Uint8ClampedArray(out.w * out.h);
  for (let y = y0; y < y1; y++) {
    const s = (y - m.y) * m.w + (x0 - m.x);
    out.data.set(m.data.subarray(s, s + out.w), (y - y0) * out.w);
  }
  return trimMask(out);
}

export function combineMasks(a, b, op) {
  if (!a) return op === 'add' ? b : null;
  if (!b) return a;
  const x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.w, b.x + b.w), y1 = Math.max(a.y + a.h, b.y + b.h);
  const w = x1 - x0, h = y1 - y0;
  const data = new Uint8ClampedArray(w * h);
  const blit = (m, fn) => {
    for (let y = 0; y < m.h; y++) {
      const row = (y + m.y - y0) * w + (m.x - x0);
      for (let x = 0; x < m.w; x++) {
        const i = row + x;
        data[i] = fn(data[i], m.data[y * m.w + x]);
      }
    }
  };
  blit(a, (_d, v) => v);
  if (op === 'add') blit(b, (d, v) => Math.max(d, v));
  else blit(b, (d, v) => Math.min(d, 255 - v));
  return trimMask({ x: x0, y: y0, w, h, data });
}

export function trimMask(m) {
  let x0 = m.w, y0 = m.h, x1 = -1, y1 = -1;
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
    if (m.data[y * m.w + x] > 8) {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  if (x0 === 0 && y0 === 0 && x1 === m.w - 1 && y1 === m.h - 1) return m;
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const data = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) data.set(m.data.subarray((y + y0) * m.w + x0, (y + y0) * m.w + x0 + w), y * w);
  return { x: m.x + x0, y: m.y + y0, w, h, data };
}

export function maskCanvas(m) {
  const c = makeCanvas(m.w, m.h);
  const ctx = ctxOf(c);
  const img = ctx.createImageData(m.w, m.h);
  for (let i = 0; i < m.data.length; i++) img.data[i * 4 + 3] = m.data[i];
  ctx.putImageData(img, 0, 0);
  return c;
}

// Dilate a 0..255 mask by r pixels (square kernel), returning a new same-size array.
export function dilate(data, w, h, r) {
  if (r <= 0) return data.slice();
  const tmp = new Uint8ClampedArray(w * h);
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) if (data[y * w + k] > m) m = data[y * w + k];
      tmp[y * w + x] = m;
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let m = 0;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) if (tmp[k * w + x] > m) m = tmp[k * w + x];
      out[y * w + x] = m;
    }
  }
  return out;
}

// Outline points of a mask, sampled at `scale` (display px per work px).
export function maskOutline(m, scale) {
  const w = Math.max(1, Math.round(m.w * scale)), h = Math.max(1, Math.round(m.h * scale));
  const c = makeCanvas(w, h);
  const ctx = ctxOf(c);
  ctx.drawImage(maskCanvas(m), 0, 0, w, h);
  const a = alphaOf(ctx, w, h);
  const pts = [];
  const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && a[y * w + x] >= 128;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (on(x, y) && (!on(x - 1, y) || !on(x + 1, y) || !on(x, y - 1) || !on(x, y + 1))) pts.push(x, y);
  }
  return { pts, w, h };
}

// ---------- color helpers ----------
export const hex = (r, g, b) => '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');

function median(hist, total) {
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc * 2 >= total) return i;
  }
  return 255;
}

export function otsu(hist, total) {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) {
      best = v;
      thr = t;
    }
  }
  return thr;
}

function gauss() {
  let u = 0, v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// ---------- background fill ----------
// Fills pixels where fill[i] (0..255) > 0 using the surrounding pixels.
// Strategy: robust ring statistics (ignore ink cut by the selection edge),
// push-pull membrane interpolation, then matched grain so scans look natural.
export function fillHole(img, fill, { ring = 6, grain = true, asPatch = false } = {}) {
  const { width: W, height: H, data } = img;
  const N = W * H;
  const hole = new Uint8Array(N);
  for (let i = 0; i < N; i++) hole[i] = fill[i] > 4 ? 1 : 0;
  const near = dilate(fill, W, H, ring);
  const hr = new Uint32Array(256), hg = new Uint32Array(256), hb = new Uint32Array(256);
  let ringCount = 0;
  for (let i = 0; i < N; i++) {
    if (hole[i] || near[i] <= 4) continue;
    hr[data[i * 4]]++;
    hg[data[i * 4 + 1]]++;
    hb[data[i * 4 + 2]]++;
    ringCount++;
  }
  const known = new Float32Array(N);
  for (let i = 0; i < N; i++) known[i] = hole[i] ? 0 : 1;
  let mr = 255, mg = 255, mb = 255, uniform = false, sigma = 0, avoid = null;
  if (ringCount) {
    mr = median(hr, ringCount); mg = median(hg, ringCount); mb = median(hb, ringCount);
    let inl = 0, mid = 0;
    const devs = new Uint32Array(256);
    for (let i = 0; i < N; i++) {
      if (hole[i] || near[i] <= 4) continue;
      const d = Math.max(Math.abs(data[i * 4] - mr), Math.abs(data[i * 4 + 1] - mg), Math.abs(data[i * 4 + 2] - mb));
      if (d <= 18) inl++;
      else if (d <= 48) mid++;
      devs[Math.min(255, d)]++;
    }
    // paper/flat color: tight inliers, and anything else is far away (ink).
    // photos have a continuous spread of in-between values instead.
    uniform = inl / ringCount >= 0.6 && mid / ringCount <= 0.12;
    if (uniform) {
      // Pixels that clearly aren't background (ink sliced by the lasso) don't
      // vote, and texture fills don't copy them.
      avoid = new Uint8Array(N);
      for (let i = 0; i < N; i++) {
        if (hole[i]) continue;
        const d = Math.max(Math.abs(data[i * 4] - mr), Math.abs(data[i * 4 + 1] - mg), Math.abs(data[i * 4 + 2] - mb));
        if (d > 40) (known[i] = 0), (avoid[i] = 1);
      }
      sigma = Math.min(12, 1.4826 * median(devs, ringCount) * 0.8);
    } else {
      // not one flat color but still a background (paper of any color or
      // texture next to shading, rules or other lines' ink): its dominant
      // color, and nothing farther from it than the ink threshold (max(25,
      // 4 sigma of the background)) feeds the fill, so it never brings in
      // ink, shading or a neighbor's period; `avoid` keeps texture fills from
      // copying it. Photos (no dominant color) keep the plain fill.
      const bins = new Map();
      for (let i = 0; i < N; i++) {
        if (hole[i] || near[i] <= 4) continue;
        const k = ((data[i * 4] >> 4) << 8) | ((data[i * 4 + 1] >> 4) << 4) | (data[i * 4 + 2] >> 4);
        bins.set(k, (bins.get(k) || 0) + 1);
      }
      // the densest 3x3x3 neighborhood of 16-level bins
      let best = -1, bestN = 0;
      for (const k of bins.keys()) {
        let n = 0;
        for (let dr = -1; dr <= 1; dr++) for (let dg = -1; dg <= 1; dg++) for (let db = -1; db <= 1; db++) {
          const r = (k >> 8) + dr, g = ((k >> 4) & 15) + dg, b = (k & 15) + db;
          if (r >= 0 && g >= 0 && b >= 0 && r < 16 && g < 16 && b < 16) n += bins.get((r << 8) | (g << 4) | b) || 0;
        }
        if (n > bestN) (bestN = n), (best = k);
      }
      const dist = (i, c) => Math.max(Math.abs(data[i * 4] - c[0]), Math.abs(data[i * 4 + 1] - c[1]), Math.abs(data[i * 4 + 2] - c[2]));
      const seed = [((best >> 8) << 4) + 8, (((best >> 4) & 15) << 4) + 8, ((best & 15) << 4) + 8];
      const med = (v) => v.sort((x, y) => x - y)[v.length >> 1];
      const ring = [];
      for (let i = 0; i < N; i++) if (!hole[i] && near[i] > 4) ring.push(i);
      const core = ring.filter((i) => dist(i, seed) <= 16);
      if (core.length) {
        const bg = [0, 1, 2].map((k) => med(core.map((i) => data[i * 4 + k])));
        const sb = 1.4826 * med(ring.map((i) => dist(i, bg)).filter((d) => d <= 24)), cut = Math.min(50, Math.max(25, 4 * sb));
        // a background holds a good part of the ring within the ink
        // threshold; a photo's colors spread out instead
        if (ring.filter((i) => dist(i, bg) <= cut).length >= 0.4 * ring.length) {
          avoid = new Uint8Array(N);
          for (let i = 0; i < N; i++) if (!hole[i] && dist(i, bg) > cut) (known[i] = 0), (avoid[i] = 1);
          [mr, mg, mb] = bg;
          sigma = Math.min(12, sb * 0.8);
        }
      }
    }
  }
  const out = pushPull(data, known, W, H, [mr, mg, mb]);
  const res = new ImageData(new Uint8ClampedArray(data), W, H);
  const d = res.data;
  for (let i = 0; i < N; i++) {
    const a = fill[i] / 255;
    if (a <= 0) continue;
    const n = grain && sigma > 0.6 ? gauss() * sigma : 0;
    if (asPatch) {
      // pure fill color; the alpha carries the soft edge
      d[i * 4] = out[i * 3] + n;
      d[i * 4 + 1] = out[i * 3 + 1] + n;
      d[i * 4 + 2] = out[i * 3 + 2] + n;
      d[i * 4 + 3] = fill[i];
      continue;
    }
    d[i * 4] = data[i * 4] * (1 - a) + (out[i * 3] + n) * a;
    d[i * 4 + 1] = data[i * 4 + 1] * (1 - a) + (out[i * 3 + 1] + n) * a;
    d[i * 4 + 2] = data[i * 4 + 2] * (1 - a) + (out[i * 3 + 2] + n) * a;
    d[i * 4 + 3] = 255;
  }
  if (asPatch) for (let i = 0; i < N; i++) if (fill[i] <= 0) d[i * 4 + 3] = 0;
  return { image: res, uniform, background: hex(mr, mg, mb), avoid };
}

// Pyramid push-pull interpolation of unknown pixels (known[i] in 0..1).
function pushPull(data, known, W, H, fallback) {
  const levels = [];
  let w = W, h = H;
  let c = new Float32Array(W * H * 3), a = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const k = known[i];
    a[i] = k;
    c[i * 3] = data[i * 4] * k;
    c[i * 3 + 1] = data[i * 4 + 1] * k;
    c[i * 3 + 2] = data[i * 4 + 2] * k;
  }
  levels.push({ w, h, c, a });
  while (w > 1 || h > 1) {
    const nw = Math.max(1, Math.ceil(w / 2)), nh = Math.max(1, Math.ceil(h / 2));
    const nc = new Float32Array(nw * nh * 3), na = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      let sa = 0, sr = 0, sg = 0, sb = 0;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const xx = Math.min(w - 1, x * 2 + dx), yy = Math.min(h - 1, y * 2 + dy);
        const j = yy * w + xx;
        sa += a[j]; sr += c[j * 3]; sg += c[j * 3 + 1]; sb += c[j * 3 + 2];
      }
      const o = y * nw + x;
      if (sa > 0) {
        const na1 = Math.min(1, sa);
        na[o] = na1;
        nc[o * 3] = (sr / sa) * na1;
        nc[o * 3 + 1] = (sg / sa) * na1;
        nc[o * 3 + 2] = (sb / sa) * na1;
      }
    }
    w = nw; h = nh; c = nc; a = na;
    levels.push({ w, h, c, a });
  }
  // top level: anything still unknown gets the fallback color
  let top = levels[levels.length - 1];
  let filled = new Float32Array(top.w * top.h * 3);
  for (let i = 0; i < top.w * top.h; i++) {
    const k = top.a[i];
    for (let ch = 0; ch < 3; ch++) filled[i * 3 + ch] = top.c[i * 3 + ch] + (1 - k) * fallback[ch];
  }
  for (let li = levels.length - 2; li >= 0; li--) {
    const L = levels[li], U = levels[li + 1];
    const f = new Float32Array(L.w * L.h * 3);
    for (let y = 0; y < L.h; y++) {
      const fy = Math.min(U.h - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
      const y0 = Math.floor(fy), y1 = Math.min(U.h - 1, y0 + 1), ty = fy - y0;
      for (let x = 0; x < L.w; x++) {
        const i = y * L.w + x;
        const k = L.a[i];
        if (k >= 1) {
          f[i * 3] = L.c[i * 3]; f[i * 3 + 1] = L.c[i * 3 + 1]; f[i * 3 + 2] = L.c[i * 3 + 2];
          continue;
        }
        const fx = Math.min(U.w - 1, Math.max(0, (x + 0.5) / 2 - 0.5));
        const x0 = Math.floor(fx), x1 = Math.min(U.w - 1, x0 + 1), tx = fx - x0;
        for (let ch = 0; ch < 3; ch++) {
          const v00 = filled[(y0 * U.w + x0) * 3 + ch], v01 = filled[(y0 * U.w + x1) * 3 + ch];
          const v10 = filled[(y1 * U.w + x0) * 3 + ch], v11 = filled[(y1 * U.w + x1) * 3 + ch];
          const up = (v00 * (1 - tx) + v01 * tx) * (1 - ty) + (v10 * (1 - tx) + v11 * tx) * ty;
          f[i * 3 + ch] = L.c[i * 3 + ch] + (1 - k) * up;
        }
      }
    }
    filled = f;
  }
  return filled;
}

// ---------- background removal for lifted / copied pieces ----------
// The lasso edge runs through background, so background is whatever can be
// reached from the piece's edge without crossing an ink edge (this follows
// gradients, tints and scan grain). Unreached pixels that still match the
// background estimate (insides of letters) count too. Ink is then un-mixed
// from the per-pixel background so anti-aliased edges stay smooth on any color.
// sens scales the thresholds (1 = default). Returns { canvas, ok, bgFrac };
// ok is false for photo-like pieces with no clear background.
export function removeBackground(src, opts) {
  const r = removeBackgroundData(ctxOf(src).getImageData(0, 0, src.width, src.height).data, src.width, src.height, opts);
  return { ...r, canvas: r.ok ? dataCanvas(r.data, src.width, src.height) : src };
}
// Same, off the main thread (big selections take a second or more).
let bgWorker = null, bgJobs = new Map(), bgJobId = 0;
export function removeBackgroundAsync(src, opts) {
  const W = src.width, H = src.height;
  const rgba = ctxOf(src).getImageData(0, 0, W, H).data;
  try {
    if (!bgWorker) {
      bgWorker = new Worker(new URL('./bg-worker.js', import.meta.url), { type: 'module' });
      bgWorker.onmessage = (e) => {
        const j = bgJobs.get(e.data.id);
        bgJobs.delete(e.data.id);
        if (e.data.error) j?.reject(new Error(e.data.error));
        else j?.resolve(e.data);
      };
      // a worker that fails to load or crashes fails its jobs (they then run here)
      bgWorker.onerror = bgWorker.onmessageerror = (e) => {
        e.preventDefault?.();
        for (const j of bgJobs.values()) j.reject(new Error('background worker failed'));
        bgJobs.clear();
        bgWorker?.terminate();
        bgWorker = null;
      };
    }
  } catch {
    return Promise.resolve(removeBackground(src, opts));
  }
  return new Promise((resolve, reject) => {
    const id = ++bgJobId;
    bgJobs.set(id, { resolve, reject });
    bgWorker.postMessage({ id, rgba, W, H, opts }, [rgba.buffer]);
  }).then((r) => ({ ...r, canvas: r.ok ? dataCanvas(r.data, W, H) : src }), () => removeBackground(src, opts));
}
function dataCanvas(data, W, H) {
  const c = makeCanvas(W, H);
  ctxOf(c).putImageData(new ImageData(data, W, H), 0, 0);
  return c;
}
export function removeBackgroundData(src, W0, H0, { sens = 1 } = {}) {
  // 2px transparent margin: pixels on the selection's own border (a rectangle
  // through a letter) get neighbors and stay ink instead of being dropped
  const P = 2, W = W0 + 2 * P, H = H0 + 2 * P, N = W * H;
  const d = new Uint8ClampedArray(N * 4);
  for (let y = 0; y < H0; y++) d.set(src.subarray(y * W0 * 4, (y + 1) * W0 * 4), ((y + P) * W + P) * 4);
  const inside = new Uint8Array(N);
  const outside = new Uint8ClampedArray(N);
  let nIn = 0;
  for (let i = 0; i < N; i++) {
    if (d[i * 4 + 3] > 200) (inside[i] = 1), nIn++;
    else outside[i] = 255;
  }
  const fail = { data: null, ok: false, bgFrac: 0 };
  if (nIn < 64) return fail;
  const near = dilate(outside, W, H, 3);
  // outside the lasso is transparent black; extend the inside colors over it so
  // blurring along the edge doesn't pick up a fake dark rim
  const insideW = new Float32Array(N);
  for (let i = 0; i < N; i++) insideW[i] = inside[i];
  const ext = pushPull(d, insideW, W, H, [255, 255, 255]);
  const raw = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) for (let c = 0; c < 3; c++) raw[i * 3 + c] = inside[i] ? d[i * 4 + c] : ext[i * 3 + c];
  // Edge decisions use the least blur that smooths the background's texture
  // (none for clean pages, more for scan grain or halftone) along the lasso edge.
  let bl = raw, sStep = 0, bandN = 0;
  for (const r of [0, 1, 2, 3]) {
    bl = raw;
    for (let k = 0; k < (r ? 2 : 0); k++) bl = boxBlur(bl, W, H, r);
    const steps = new Uint32Array(256);
    bandN = 0;
    for (let i = 0; i < N; i++) {
      if (!inside[i] || !near[i] || !inside[i + 1]) continue;
      steps[Math.min(255, Math.round(Math.max(Math.abs(bl[i * 3] - bl[i * 3 + 3]), Math.abs(bl[i * 3 + 1] - bl[i * 3 + 4]), Math.abs(bl[i * 3 + 2] - bl[i * 3 + 5]))))]++;
      bandN++;
    }
    if (!bandN) return fail;
    sStep = 1.4826 * median(steps, bandN);
    // texture (halftone, grain) shows in the upper quartile even when most
    // neighboring pixels match
    let acc = 0, p75 = 0;
    while (p75 < 255 && (acc += steps[p75]) < 0.75 * bandN) p75++;
    if (sStep <= 2.5 && p75 <= 4) break;
  }
  const maxStep = (a, b) => Math.max(Math.abs(bl[a * 3] - bl[b * 3]), Math.abs(bl[a * 3 + 1] - bl[b * 3 + 1]), Math.abs(bl[a * 3 + 2] - bl[b * 3 + 2]));
  const Ts = sens * Math.max(5, 3 * sStep), Tb = sens * Math.max(12, 5 * sStep);
  // flood from the edge band, one component per seed region
  const comp = new Int32Array(N).fill(-1);
  const ref = new Float32Array(N * 3);
  const comps = [];
  const queue = new Int32Array(N);
  for (let s = 0; s < N; s++) {
    if (!inside[s] || !near[s] || comp[s] >= 0) continue;
    if (maxStep(s, s - 1) > Ts || maxStep(s, s + 1) > Ts || maxStep(s, s - W) > Ts || maxStep(s, s + W) > Ts) continue;
    const id = comps.length;
    let head = 0, tail = 0, seeds = 0, sr = 0, sg = 0, sb = 0;
    comp[s] = id;
    ref.set(bl.subarray(s * 3, s * 3 + 3), s * 3);
    queue[tail++] = s;
    while (head < tail) {
      const p = queue[head++];
      if (near[p]) seeds++;
      sr += bl[p * 3]; sg += bl[p * 3 + 1]; sb += bl[p * 3 + 2];
      for (let k = 0; k < 4; k++) {
        const n = k === 0 ? p - 1 : k === 1 ? p + 1 : k === 2 ? p - W : p + W;
        if (!inside[n] || comp[n] >= 0) continue;
        if (maxStep(p, n) > Ts) continue;
        const r0 = ref[p * 3] * 0.9 + bl[n * 3] * 0.1, r1 = ref[p * 3 + 1] * 0.9 + bl[n * 3 + 1] * 0.1, r2 = ref[p * 3 + 2] * 0.9 + bl[n * 3 + 2] * 0.1;
        if (Math.max(Math.abs(bl[n * 3] - r0), Math.abs(bl[n * 3 + 1] - r1), Math.abs(bl[n * 3 + 2] - r2)) > Tb) continue;
        comp[n] = id;
        ref[n * 3] = r0; ref[n * 3 + 1] = r1; ref[n * 3 + 2] = r2;
        queue[tail++] = n;
      }
    }
    comps.push({ seeds, area: tail, color: [sr / tail, sg / tail, sb / tail] });
  }
  if (!comps.length) return fail;
  // The region carrying most of the lasso edge is the background. Other edge
  // regions count only if they're big and of similar lightness (a neighboring
  // tint); a dark shape the lasso touched is content, not background.
  const lum = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  const seedTotal = comps.reduce((a, c) => a + c.seeds, 0);
  const main = comps.reduce((a, c) => (c.seeds > a.seeds ? c : a));
  const keep = comps.map((c) => c === main || (c.seeds >= 0.15 * seedTotal && Math.abs(lum(c.color) - lum(main.color)) <= 70));
  let keptSeeds = 0;
  comps.forEach((c, k) => keep[k] && (keptSeeds += c.seeds));
  // photo-like: most of the lasso edge isn't smooth background
  if (keptSeeds < 0.4 * bandN) return fail;
  const known = new Float32Array(N);
  let nBg = 0;
  for (let i = 0; i < N; i++) if (comp[i] >= 0 && keep[comp[i]]) (known[i] = 1), nBg++;
  const med = main.color;
  // how much the background varies (flat paper/tint vs gradient or photo)
  let bgSpread = 0;
  for (let c = 0; c < 3; c++) {
    const h = new Uint32Array(256);
    for (let i = 0; i < N; i++) if (known[i]) h[d[i * 4 + c]]++;
    let acc = 0, lo = 0, hi = 255;
    while (lo < 255 && (acc += h[lo]) < 0.05 * nBg) lo++;
    acc = 0;
    while (hi > 0 && (acc += h[hi]) < 0.05 * nBg) hi--;
    bgSpread = Math.max(bgSpread, hi - lo);
  }
  let B = pushPull(d, known, W, H, med);
  // Unreached spots that match the background (insides of letters) count as
  // background when the ink around them is no thicker than they are; light
  // lettering set inside a solid shape (a logo) stays.
  const cand = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (!inside[i] || known[i]) continue;
    if (Math.max(Math.abs(bl[i * 3] - B[i * 3]), Math.abs(bl[i * 3 + 1] - B[i * 3 + 1]), Math.abs(bl[i * 3 + 2] - B[i * 3 + 2])) <= 0.6 * Tb) cand[i] = 1;
  }
  const dOut = chamfer(known, W, H, (v) => v > 0);
  const dIn = chamfer(cand, W, H, (v) => !v);
  // ink regions, so each hole knows the shape around it
  const inkLab = new Int32Array(N).fill(-1);
  let nLab = 0;
  for (let s0 = 0; s0 < N; s0++) {
    if (!inside[s0] || known[s0] || cand[s0] || inkLab[s0] >= 0) continue;
    let head = 0, tail = 0;
    inkLab[s0] = nLab;
    queue[tail++] = s0;
    while (head < tail) {
      const p = queue[head++];
      for (let k = 0; k < 4; k++) {
        const n = k === 0 ? p - 1 : k === 1 ? p + 1 : k === 2 ? p - W : p + W;
        if (inside[n] && !known[n] && !cand[n] && inkLab[n] < 0) (inkLab[n] = nLab), (queue[tail++] = n);
      }
    }
    nLab++;
  }
  const holeOf = new Int32Array(N).fill(-1);
  const holes = [];
  const holesIn = new Uint32Array(nLab + 1);
  for (let s0 = 0; s0 < N; s0++) {
    if (!cand[s0] || holeOf[s0] >= 0) continue;
    const h = { ring: Infinity, thick: 0, lab: -1, size: 0 };
    let head = 0, tail = 0;
    holeOf[s0] = holes.length;
    queue[tail++] = s0;
    while (head < tail) {
      const p = queue[head++];
      if (dOut[p] < h.ring) h.ring = dOut[p];
      if (dIn[p] > h.thick) h.thick = dIn[p];
      for (let k = 0; k < 4; k++) {
        const n = k === 0 ? p - 1 : k === 1 ? p + 1 : k === 2 ? p - W : p + W;
        if (cand[n] && holeOf[n] < 0) (holeOf[n] = holes.length), (queue[tail++] = n);
        else if (h.lab < 0 && inkLab[n] >= 0) h.lab = inkLab[n];
      }
    }
    h.size = tail;
    if (h.lab >= 0 && tail >= 12) holesIn[h.lab]++;
    holes.push(h);
  }
  // A letter's hole is ringed by a stroke not much thicker than itself (scaled
  // to type size; a glyph has at most two holes). A shape holding three or
  // more holes is a logo/banner with lettering: those stay unless the ring is thin.
  const solid = new Uint8ClampedArray(N); // background-colored content (lettering in a logo)
  const isBg = holes.map((h) => h.size < 12 || h.ring <= Math.max(4, (h.lab >= 0 && holesIn[h.lab] >= 3 ? 1.5 : 12) * h.thick));
  for (let i = 0; i < N; i++) {
    if (holeOf[i] < 0) continue;
    if (isBg[holeOf[i]]) (known[i] = 1), nBg++;
    else solid[i] = 255;
  }
  // its blended edge belongs to the content too
  const solidNear = dilate(solid, W, H, 2);
  // a pixel whose exact color already occurs in the background close by (a
  // halftone dot or grain touching a letter) is background too
  const known0 = known.slice(), Tm = sens * 12;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!inside[i] || known0[i] || solidNear[i]) continue;
    search: for (let yy = Math.max(0, y - 4); yy <= Math.min(H - 1, y + 4); yy++) {
      for (let xx = Math.max(0, x - 4); xx <= Math.min(W - 1, x + 4); xx++) {
        const q = yy * W + xx;
        if (known0[q] && Math.abs(d[q * 4] - d[i * 4]) <= Tm && Math.abs(d[q * 4 + 1] - d[i * 4 + 1]) <= Tm && Math.abs(d[q * 4 + 2] - d[i * 4 + 2]) <= Tm) {
          known[i] = 1;
          nBg++;
          break search;
        }
      }
    }
  }
  B = pushPull(d, known, W, H, med);
  const bgFrac = nBg / nIn;
  // ink: distance from background, for every visible non-background pixel
  // (including the lasso's soft edge)
  const dist = new Float32Array(N);
  let nInk = 0;
  for (let i = 0; i < N; i++) {
    if (!d[i * 4 + 3] || known[i]) continue;
    const a = d[i * 4] - B[i * 3], b = d[i * 4 + 1] - B[i * 3 + 1], c = d[i * 4 + 2] - B[i * 3 + 2];
    dist[i] = Math.sqrt(a * a + b * b + c * c);
    if (dist[i] > Tb) nInk++;
  }
  if (!nInk) return { ...fail, bgFrac };
  // Ink color comes from the strongest ink of the same hue nearby, so faint
  // (blurred) strokes become partly transparent dark ink, not opaque gray.
  const core = new Float32Array(N);
  let nCore = 0;
  const R = 12;
  // on paper, a small gray-ish spot lighter than the paper is grain or JPEG
  // ringing, never ink (bigger ones are real white content, like lettering)
  const lighter = new Uint8Array(N);
  for (let p = 0; p < N; p++) {
    if (!(dist[p] > Tb)) continue;
    const lb = 0.299 * B[p * 3] + 0.587 * B[p * 3 + 1] + 0.114 * B[p * 3 + 2];
    const r = d[p * 4], g = d[p * 4 + 1], b = d[p * 4 + 2];
    const up = 0.299 * r + 0.587 * g + 0.114 * b - lb;
    if (lb >= 165 && up > 0 && up <= 3 * Tb && Math.max(r, g, b) - Math.min(r, g, b) < 40) lighter[p] = 1;
  }
  const glint = new Uint8Array(N);
  for (let s0 = 0; s0 < N; s0++) {
    if (lighter[s0] !== 1) continue;
    let head = 0, tail = 0, onPaper = false;
    lighter[s0] = 2;
    queue[tail++] = s0;
    while (head < tail) {
      const p = queue[head++];
      for (let k = 0; k < 4; k++) {
        const n = k === 0 ? p - 1 : k === 1 ? p + 1 : k === 2 ? p - W : p + W;
        if (lighter[n] === 1) (lighter[n] = 2), (queue[tail++] = n);
        else if (known[n] || (d[n * 4 + 3] && dist[n] <= Tb)) onPaper = true;
      }
    }
    // ringing/grain touches the paper; a light detail inside artwork doesn't
    if (tail < (onPaper ? 64 : 4)) for (let k = 0; k < tail; k++) glint[queue[k]] = 1;
  }
  const paperGlint = (p) => glint[p] === 1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x;
    if (!(dist[p] > 2.5 * Tb)) continue; // grain and texture extremes never define an ink color
    if (paperGlint(p)) continue;
    const v0 = d[p * 4] - B[p * 3], v1 = d[p * 4 + 1] - B[p * 3 + 1], v2 = d[p * 4 + 2] - B[p * 3 + 2];
    let best = dist[p];
    for (let yy = Math.max(0, y - R); yy <= Math.min(H - 1, y + R); yy += 2) {
      for (let xx = Math.max(0, x - R); xx <= Math.min(W - 1, x + R); xx += 2) {
        const q = yy * W + xx;
        if (dist[q] <= best) continue;
        const dot = v0 * (d[q * 4] - B[q * 3]) + v1 * (d[q * 4 + 1] - B[q * 3 + 1]) + v2 * (d[q * 4 + 2] - B[q * 3 + 2]);
        // same hue, or a faint edge whose color is that ink blended with the paper
        // within noise (scan/JPEG color fringes) on the same connected mark
        if (inkLab[p] >= 0 && inkLab[q] !== inkLab[p]) continue; // another mark's ink doesn't count
        if (dot >= 0.97 * dist[p] * dist[q] || (dot > 0 && inkLab[p] >= 0 && dist[p] * dist[p] - (dot * dot) / (dist[q] * dist[q]) <= Tb * Tb)) best = dist[q];
      }
    }
    // a pixel on the ink's outline is usually part paper: it only sets the ink
    // color if it's as strong as the ink itself (else it'd stay opaque and lighter,
    // a pale rim on anything but white)
    const edge = dist[p - 1] < 0.6 * dist[p] || dist[p + 1] < 0.6 * dist[p] || dist[p - W] < 0.6 * dist[p] || dist[p + W] < 0.6 * dist[p];
    if (dist[p] >= (edge ? 0.97 : 0.85) * best) (core[p] = 1), nCore++;
  }
  if (!nCore) {
    // only faint ink (light pencil, watermark): its strongest pixels set the color
    let mx = 0;
    for (let i = 0; i < N; i++) if (dist[i] > mx && !paperGlint(i)) mx = dist[i];
    for (let i = 0; i < N; i++) if (dist[i] > Tb && dist[i] >= 0.7 * mx && !paperGlint(i)) (core[i] = 1), nCore++;
  }
  if (!nCore) return { ...fail, bgFrac };
  const F = pushPull(d, core, W, H, [0, 0, 0]);
  const o = new Uint8ClampedArray(N * 4);
  for (let i = 0; i < N; i++) {
    if (!d[i * 4 + 3]) continue;
    let alpha = 0;
    const col = [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]];
    if (solidNear[i] && !known[i]) alpha = 1;
    else if (!known[i]) {
      const f0 = F[i * 3] - B[i * 3], f1 = F[i * 3 + 1] - B[i * 3 + 1], f2 = F[i * 3 + 2] - B[i * 3 + 2];
      const f = Math.hypot(f0, f1, f2);
      const ref2 = Math.max(f, Tb);
      const dot = (d[i * 4] - B[i * 3]) * f0 + (d[i * 4 + 1] - B[i * 3 + 1]) * f1 + (d[i * 4 + 2] - B[i * 3 + 2]) * f2;
      // along the ink's direction: coverage = distance ratio; otherwise (lighter
      // than the paper, or off-hue noise) only the part pointing toward the ink counts
      alpha = dot >= 0.5 * dist[i] * f ? Math.min(1, dist[i] / ref2) : Math.max(0, Math.min(1, dot / (ref2 * ref2)));
      const a0 = Math.min(0.2, (0.4 * Tb) / ref2);
      const a1 = Math.max(0, (alpha - a0) / (1 - a0));
      // ink color plus this pixel's own deviation, weighted by coverage: solid
      // ink keeps its exact pixels, faint edges don't amplify noise
      for (let c = 0; c < 3; c++) {
        const e = d[i * 4 + c] - (alpha * F[i * 3 + c] + (1 - alpha) * B[i * 3 + c]);
        col[c] = F[i * 3 + c] + (alpha >= 0.98 ? e : Math.max(-Tb, Math.min(Tb, e)) * alpha);
      }
      alpha = a1;
    }
    o[i * 4] = col[0]; o[i * 4 + 1] = col[1]; o[i * 4 + 2] = col[2];
    o[i * 4 + 3] = alpha * d[i * 4 + 3];
  }
  const out = new Uint8ClampedArray(W0 * H0 * 4);
  for (let y = 0; y < H0; y++) out.set(o.subarray(((y + P) * W + P) * 4, ((y + P) * W + P + W0) * 4), y * W0 * 4);
  return { data: out, ok: true, bgFrac, bg: med, bgSpread };
}
// 3-4 chamfer distance (in px) to the nearest pixel where isSource(v[i]).
function chamfer(v, W, H, isSource) {
  const INF = 1e9, D = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) D[i] = isSource(v[i]) ? 0 : INF;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    let m = D[i];
    if (x > 0) m = Math.min(m, D[i - 1] + 3);
    if (y > 0) {
      m = Math.min(m, D[i - W] + 3);
      if (x > 0) m = Math.min(m, D[i - W - 1] + 4);
      if (x < W - 1) m = Math.min(m, D[i - W + 1] + 4);
    }
    D[i] = m;
  }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
    const i = y * W + x;
    let m = D[i];
    if (x < W - 1) m = Math.min(m, D[i + 1] + 3);
    if (y < H - 1) {
      m = Math.min(m, D[i + W] + 3);
      if (x < W - 1) m = Math.min(m, D[i + W + 1] + 4);
      if (x > 0) m = Math.min(m, D[i + W - 1] + 4);
    }
    D[i] = m;
  }
  for (let i = 0; i < W * H; i++) D[i] /= 3;
  return D;
}
function boxBlur(a, W, H, r = 1) {
  // separable running-sum box filter on RGB floats, edges averaged over what's there
  const tmp = new Float32Array(a.length), out = new Float32Array(a.length);
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let c = 0; c < 3; c++) {
      let s = 0, n = 0;
      for (let x = 0; x < Math.min(r, W); x++) (s += a[(row + x) * 3 + c]), n++;
      for (let x = 0; x < W; x++) {
        if (x + r < W) (s += a[(row + x + r) * 3 + c]), n++;
        if (x - r - 1 >= 0) (s -= a[(row + x - r - 1) * 3 + c]), n--;
        tmp[(row + x) * 3 + c] = s / n;
      }
    }
  }
  for (let x = 0; x < W; x++) {
    for (let c = 0; c < 3; c++) {
      let s = 0, n = 0;
      for (let y = 0; y < Math.min(r, H); y++) (s += tmp[(y * W + x) * 3 + c]), n++;
      for (let y = 0; y < H; y++) {
        if (y + r < H) (s += tmp[((y + r) * W + x) * 3 + c]), n++;
        if (y - r - 1 >= 0) (s -= tmp[((y - r - 1) * W + x) * 3 + c]), n--;
        out[(y * W + x) * 3 + c] = s / n;
      }
    }
  }
  return out;
}

// ---------- knockout (make a background transparent) ----------
export async function knockoutAsync(src, tol = 40) {
  const r = await removeBackgroundAsync(src, { sens: tol / 40 });
  return r.ok ? r.canvas : knockoutFlat(src, tol);
}
export function knockout(src, tol = 40) {
  // background-aware removal first; the single-color fallback suits pasted images with no clear background
  const r = removeBackground(src, { sens: tol / 40 });
  if (r.ok) return r.canvas;
  return knockoutFlat(src, tol);
}
function knockoutFlat(src, tol) {
  const c = cloneCanvas(src);
  const ctx = ctxOf(c);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data, W = c.width, H = c.height;
  // background = median of opaque pixels on the shape's border
  const hr = new Uint32Array(256), hg = new Uint32Array(256), hb = new Uint32Array(256);
  let n = 0;
  const opaque = (x, y) => x >= 0 && y >= 0 && x < W && y < H && d[(y * W + x) * 4 + 3] > 200;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!opaque(x, y)) continue;
    if (opaque(x - 2, y) && opaque(x + 2, y) && opaque(x, y - 2) && opaque(x, y + 2)) continue;
    const i = (y * W + x) * 4;
    hr[d[i]]++; hg[d[i + 1]]++; hb[d[i + 2]]++; n++;
  }
  if (!n) return c;
  const br = median(hr, n), bg = median(hg, n), bb = median(hb, n);
  const lo = tol * 0.5, hi = tol * 1.5;
  for (let i = 0; i < d.length; i += 4) {
    const dist = Math.max(Math.abs(d[i] - br), Math.abs(d[i + 1] - bg), Math.abs(d[i + 2] - bb));
    const a = Math.max(0, Math.min(1, (dist - lo) / (hi - lo)));
    if (a > 0) {
      d[i] = br + (d[i] - br) / a;
      d[i + 1] = bg + (d[i + 1] - bg) / a;
      d[i + 2] = bb + (d[i + 2] - bb) / a;
    }
    d[i + 3] = d[i + 3] * a;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

// ---------- magic wand ----------
export function wandMask(img, sx, sy, tol, contiguous = true) {
  const { width: W, height: H, data } = img;
  sx = Math.round(sx); sy = Math.round(sy);
  if (sx < 0 || sy < 0 || sx >= W || sy >= H) return null;
  const s = (sy * W + sx) * 4;
  const r0 = data[s], g0 = data[s + 1], b0 = data[s + 2];
  const match = (i) => Math.max(Math.abs(data[i * 4] - r0), Math.abs(data[i * 4 + 1] - g0), Math.abs(data[i * 4 + 2] - b0)) <= tol;
  const out = new Uint8ClampedArray(W * H);
  if (!contiguous) {
    for (let i = 0; i < W * H; i++) if (match(i)) out[i] = 255;
  } else {
    floodSpans(W, H, match, out, sx, sy);
  }
  return trimMask({ x: 0, y: 0, w: W, h: H, data: out });
}
// The connected pixels round (sx, sy) that match(index), set to 255 in `out`, span by span.
// `span(y, x0, x1)`: told each one (x1 included); true stops it there.
export function floodSpans(W, H, match, out, sx, sy, span = null) {
  const stack = [sx, sy];
  while (stack.length) {
    const y = stack.pop(), x0 = stack.pop();
    let x = x0;
    while (x >= 0 && !out[y * W + x] && match(y * W + x)) x--;
    const from = ++x;
    let up = false, down = false;
    while (x < W && !out[y * W + x] && match(y * W + x)) {
      out[y * W + x] = 255;
      if (y > 0) {
        const m = !out[(y - 1) * W + x] && match((y - 1) * W + x);
        if (m && !up) stack.push(x, y - 1);
        up = m;
      }
      if (y < H - 1) {
        const m = !out[(y + 1) * W + x] && match((y + 1) * W + x);
        if (m && !down) stack.push(x, y + 1);
        down = m;
      }
      x++;
    }
    if (span && x > from && span(y, from, x - 1)) return;
  }
}

// ---------- texture-aware fill (PatchMatch in a worker) ----------
let worker = null, jobId = 0;
const jobs = new Map();
function inpaintWorker() {
  if (!worker) {
    worker = new Worker(new URL('./inpaint-worker.js', import.meta.url));
    worker.onmessage = (e) => {
      const j = jobs.get(e.data.id);
      jobs.delete(e.data.id);
      if (e.data.error) j.reject(new Error(e.data.error));
      else j.resolve(e.data.rgba);
    };
    // (a worker that died answers nothing: what waits for it fails, the next fill starts another)
    worker.onerror = (e) => {
      worker.terminate();
      worker = null;
      for (const j of jobs.values()) j.reject(new Error(e.message || 'the fill failed'));
      jobs.clear();
    };
  }
  return worker;
}
function runInpaint(rgba, w, h, hole, budget, avoid) {
  return new Promise((resolve, reject) => {
    const id = ++jobId;
    jobs.set(id, { resolve, reject });
    inpaintWorker().postMessage({ id, rgba, w, h, hole, budget, avoid }, [rgba.buffer, hole.buffer]);
  });
}

// Synthesize `fill` pixels from surrounding texture, at full resolution: holes
// past ~120k px get the full search only on the coarse levels and a quick
// refinement on the fine ones, so they keep the source's detail.
// `avoid`: pixels no source patch may contain (ink on a paper background).
export async function textureFill(img, fill, { asPatch = false, avoid = null } = {}) {
  const { width: W, height: H } = img;
  const hole = new Uint8Array(W * H);
  for (let i = 0; i < hole.length; i++) hole[i] = fill[i] > 4 ? 1 : 0;
  const full = new ImageData(await runInpaint(new Uint8ClampedArray(img.data), W, H, hole, 120000, avoid), W, H);
  const res = new ImageData(new Uint8ClampedArray(img.data), W, H);
  const d = res.data, f = full.data, o = img.data;
  for (let i = 0; i < W * H; i++) {
    const a = fill[i] / 255;
    if (asPatch) {
      d[i * 4] = f[i * 4]; d[i * 4 + 1] = f[i * 4 + 1]; d[i * 4 + 2] = f[i * 4 + 2];
      d[i * 4 + 3] = fill[i];
    } else if (a > 0) {
      for (let ch = 0; ch < 3; ch++) d[i * 4 + ch] = o[i * 4 + ch] * (1 - a) + f[i * 4 + ch] * a;
    }
  }
  return res;
}

// Did the texture fill invent structure? Compare it with the smooth fill at
// low frequency over the hole; big disagreement means it copied something.
export function inventedStructure(texture, smooth, fill, W, H) {
  const k = 8;
  const w = Math.max(1, Math.ceil(W / k)), h = Math.max(1, Math.ceil(H / k));
  const acc = (img) => {
    const out = new Float32Array(w * h * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (fill[i] < 128) continue;
      const o = (((y / k) | 0) * w + ((x / k) | 0)) * 4;
      out[o] += img.data[i * 4]; out[o + 1] += img.data[i * 4 + 1]; out[o + 2] += img.data[i * 4 + 2]; out[o + 3]++;
    }
    return out;
  };
  const a = acc(texture), b = acc(smooth);
  let bad = 0, n = 0;
  for (let o = 0; o < w * h * 4; o += 4) {
    if (a[o + 3] < 8) continue;
    n++;
    const d = Math.max(Math.abs(a[o] - b[o]), Math.abs(a[o + 1] - b[o + 1]), Math.abs(a[o + 2] - b[o + 2])) / a[o + 3];
    if (d > 26) bad++;
  }
  return n > 0 && bad / n > 0.1;
}
