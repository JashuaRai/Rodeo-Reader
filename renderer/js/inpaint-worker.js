// Content-aware fill: multi-scale PatchMatch image completion (Wexler/Barnes).
// in:  { rgba: Uint8ClampedArray, w, h, hole: Uint8Array (1 = fill), budget,
//        avoid: Uint8Array | null (1 = no source patch may contain it) }
// Levels with more than `budget` hole pixels only refine what the coarser
// level found (one pass, short local search), so big holes stay quick.
// out: { rgba } with hole pixels synthesized from the surrounding texture.
const R = 3; // patch radius (7x7)
const HOLE_W = 0.35; // synthesized pixels count less than real ones when matching

self.onmessage = (e) => {
  const { rgba, w, h, hole, id, budget = Infinity, avoid = null } = e.data;
  try {
    const out = complete(rgba, w, h, hole, budget, avoid);
    self.postMessage({ id, rgba: out }, [out.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};

function toRGB(rgba, n) {
  const f = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    f[i * 3] = rgba[i * 4];
    f[i * 3 + 1] = rgba[i * 4 + 1];
    f[i * 3 + 2] = rgba[i * 4 + 2];
  }
  return f;
}

function downsample(L) {
  const w = Math.max(1, L.w >> 1), h = Math.max(1, L.h >> 1);
  const img = new Float32Array(w * h * 3), hole = new Uint8Array(w * h), avoid = L.avoid && new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, n = 0, anyHole = 0;
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const xx = Math.min(L.w - 1, x * 2 + dx), yy = Math.min(L.h - 1, y * 2 + dy);
      const j = yy * L.w + xx;
      if (L.hole[j]) anyHole = 1;
      if (avoid && L.avoid[j]) avoid[y * w + x] = 1;
      else { r += L.img[j * 3]; g += L.img[j * 3 + 1]; b += L.img[j * 3 + 2]; n++; }
    }
    const o = y * w + x;
    hole[o] = anyHole;
    if (n) { img[o * 3] = r / n; img[o * 3 + 1] = g / n; img[o * 3 + 2] = b / n; }
  }
  return { w, h, img, hole, avoid };
}

function dilate(hole, w, h, r) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!hole[y * w + x]) continue;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < w && yy < h) out[yy * w + xx] = 1;
    }
  }
  return out;
}

// Smooth initial guess: pyramid push-pull membrane from the known pixels.
function diffuse(L) {
  const { w, h, img, hole } = L;
  const levels = [];
  let cw = w, ch = h;
  let c = new Float32Array(w * h * 3), a = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const k = hole[i] ? 0 : 1;
    a[i] = k;
    for (let q = 0; q < 3; q++) c[i * 3 + q] = img[i * 3 + q] * k;
  }
  levels.push({ w, h, c, a });
  while (cw > 1 || ch > 1) {
    const nw = Math.max(1, Math.ceil(cw / 2)), nh = Math.max(1, Math.ceil(ch / 2));
    const nc = new Float32Array(nw * nh * 3), na = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      let sa = 0, s0 = 0, s1 = 0, s2 = 0;
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const j = Math.min(ch - 1, y * 2 + dy) * cw + Math.min(cw - 1, x * 2 + dx);
        sa += a[j]; s0 += c[j * 3]; s1 += c[j * 3 + 1]; s2 += c[j * 3 + 2];
      }
      const o = y * nw + x;
      if (sa > 0) {
        const k = Math.min(1, sa);
        na[o] = k;
        nc[o * 3] = (s0 / sa) * k; nc[o * 3 + 1] = (s1 / sa) * k; nc[o * 3 + 2] = (s2 / sa) * k;
      }
    }
    cw = nw; ch = nh; c = nc; a = na;
    levels.push({ w: cw, h: ch, c, a });
  }
  let up = levels[levels.length - 1].c.slice();
  for (let li = levels.length - 2; li >= 0; li--) {
    const Lv = levels[li], U = levels[li + 1];
    const f = new Float32Array(Lv.w * Lv.h * 3);
    for (let y = 0; y < Lv.h; y++) for (let x = 0; x < Lv.w; x++) {
      const i = y * Lv.w + x, k = Lv.a[i];
      const j = Math.min(U.h - 1, y >> 1) * U.w + Math.min(U.w - 1, x >> 1);
      for (let q = 0; q < 3; q++) f[i * 3 + q] = Lv.c[i * 3 + q] + (1 - k) * up[j * 3 + q];
    }
    up = f;
  }
  for (let i = 0; i < w * h; i++) if (hole[i]) for (let q = 0; q < 3; q++) img[i * 3 + q] = up[i * 3 + q];
}

function complete(rgba, W, H, hole0, budget, avoid) {
  let L0 = { w: W, h: H, img: toRGB(rgba, W * H), hole: hole0, avoid };
  const levels = [L0];
  let holeCount = hole0.reduce((a, b) => a + b, 0);
  L0.holes = holeCount;
  while (Math.min(levels[levels.length - 1].w, levels[levels.length - 1].h) > 2 * (2 * R + 1) + 2 && holeCount > 16) {
    const d = downsample(levels[levels.length - 1]);
    levels.push(d);
    holeCount = d.holes = d.hole.reduce((a, b) => a + b, 0);
  }
  const top = levels[levels.length - 1];
  for (let i = 0; i < top.w * top.h; i++) if (top.hole[i]) top.img[i * 3] = top.img[i * 3 + 1] = top.img[i * 3 + 2] = 0;
  diffuse(top);
  let nnf = null;
  for (let li = levels.length - 1; li >= 0; li--) {
    const L = levels[li];
    const { w, h } = L;
    const valid = buildValid(L);
    if (valid.count < 8) {
      if (li < levels.length - 1) upsampleColors(levels[li + 1], L);
      continue;
    }
    if (nnf) {
      // never let the pixels being removed influence the match
      upsampleColors(levels[li + 1], L);
      nnf = upsampleNNF(nnf, levels[li + 1], L, valid);
      vote(L, nnf);
    } else nnf = randomNNF(L, valid);
    const quick = L.holes > budget && li < levels.length - 1;
    const iters = quick ? 1 : li === 0 ? 2 : li === 1 ? 3 : 5;
    for (let it = 0; it < iters; it++) {
      patchMatch(L, nnf, valid, quick ? 1 : 4, quick ? 4 : Infinity);
      vote(L, nnf);
    }
  }
  const out = new Uint8ClampedArray(rgba);
  const img = levels[0].img;
  for (let i = 0; i < W * H; i++) {
    if (!hole0[i]) continue;
    out[i * 4] = img[i * 3];
    out[i * 4 + 1] = img[i * 3 + 1];
    out[i * 4 + 2] = img[i * 3 + 2];
  }
  return out;
}

// A source patch center is valid when its whole patch is known image.
function buildValid(L) {
  const { w, h, hole } = L;
  const bad = dilate(L.avoid ? hole.map((v, i) => v || L.avoid[i]) : hole, w, h, R);
  const ok = new Uint8Array(w * h);
  const list = [];
  for (let y = R; y < h - R; y++) for (let x = R; x < w - R; x++) {
    if (!bad[y * w + x]) {
      ok[y * w + x] = 1;
      list.push(y * w + x);
    }
  }
  // targets: pixels whose patch touches the hole
  const target = dilate(hole, w, h, R);
  const tlist = [];
  for (let i = 0; i < w * h; i++) if (target[i]) tlist.push(i);
  return { ok, list, count: list.length, target, tlist };
}

function dist(L, tx, ty, sx, sy, cap) {
  const { w, h, img, hole } = L;
  let d = 0;
  for (let dy = -R; dy <= R; dy++) {
    const ty2 = ty + dy;
    if (ty2 < 0 || ty2 >= h) continue;
    const sRow = (sy + dy) * w, tRow = ty2 * w;
    for (let dx = -R; dx <= R; dx++) {
      const tx2 = tx + dx;
      if (tx2 < 0 || tx2 >= w) continue;
      const a = (tRow + tx2) * 3, b = (sRow + sx + dx) * 3;
      const dr = img[a] - img[b], dg = img[a + 1] - img[b + 1], db = img[a + 2] - img[b + 2];
      d += (dr * dr + dg * dg + db * db) * (hole[tRow + tx2] ? HOLE_W : 1);
    }
    if (d > cap) return d;
  }
  return d;
}

function randomNNF(L, valid) {
  const { w } = L;
  const n = L.w * L.h;
  const nx = new Int32Array(n), ny = new Int32Array(n), nd = new Float64Array(n).fill(Infinity);
  for (const i of valid.tlist) {
    const s = valid.list[(Math.random() * valid.count) | 0];
    nx[i] = s % w;
    ny[i] = (s / w) | 0;
    nd[i] = dist(L, i % w, (i / w) | 0, nx[i], ny[i], Infinity);
  }
  return { nx, ny, nd };
}

function upsampleNNF(c, C, L, valid) {
  const { w, h } = L;
  const n = w * h;
  const nx = new Int32Array(n), ny = new Int32Array(n), nd = new Float64Array(n).fill(Infinity);
  for (const i of valid.tlist) {
    const x = i % w, y = (i / w) | 0;
    const cx = Math.min(C.w - 1, x >> 1), cy = Math.min(C.h - 1, y >> 1);
    const ci = cy * C.w + cx;
    let sx = c.nx[ci] * 2 + (x & 1), sy = c.ny[ci] * 2 + (y & 1);
    if (sx < R || sy < R || sx >= w - R || sy >= h - R || !valid.ok[sy * w + sx]) {
      const s = valid.list[(Math.random() * valid.count) | 0];
      sx = s % w;
      sy = (s / w) | 0;
    }
    nx[i] = sx;
    ny[i] = sy;
    nd[i] = dist(L, x, y, sx, sy, Infinity);
  }
  return { nx, ny, nd };
}

function patchMatch(L, f, valid, iters, maxRad = Infinity) {
  const { w, h } = L;
  const { nx, ny, nd } = f;
  const tl = valid.tlist;
  const tryS = (i, x, y, sx, sy) => {
    if (sx < R || sy < R || sx >= w - R || sy >= h - R || !valid.ok[sy * w + sx]) return;
    const d = dist(L, x, y, sx, sy, nd[i]);
    if (d < nd[i]) {
      nd[i] = d;
      nx[i] = sx;
      ny[i] = sy;
    }
  };
  for (let it = 0; it < iters; it++) {
    const fwd = it % 2 === 0;
    const dir = fwd ? -1 : 1;
    for (let k = 0; k < tl.length; k++) {
      const i = tl[fwd ? k : tl.length - 1 - k];
      const x = i % w, y = (i / w) | 0;
      // re-score with current colors (they change between EM steps)
      if (k === 0 || it === 0) nd[i] = dist(L, x, y, nx[i], ny[i], Infinity);
      const xn = x + dir, yn = y + dir;
      if (xn >= 0 && xn < w && valid.target[y * w + xn]) tryS(i, x, y, nx[y * w + xn] - dir, ny[y * w + xn]);
      if (yn >= 0 && yn < h && valid.target[yn * w + x]) tryS(i, x, y, nx[yn * w + x], ny[yn * w + x] - dir);
      let rad = Math.min(maxRad, Math.max(w, h));
      while (rad >= 1) {
        tryS(i, x, y, nx[i] + Math.round((Math.random() * 2 - 1) * rad), ny[i] + Math.round((Math.random() * 2 - 1) * rad));
        rad >>= 1;
      }
    }
  }
}

// Each hole pixel = weighted average of what overlapping patches say it should be.
function vote(L, f) {
  const { w, h, img, hole } = L;
  const { nx, ny, nd } = f;
  const acc = new Float64Array(w * h * 4);
  const npix = (2 * R + 1) ** 2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const q = y * w + x;
    if (!isFinite(nd[q])) continue;
    const wt = 1 / (1 + nd[q] / (npix * 64));
    for (let dy = -R; dy <= R; dy++) {
      const py = y + dy;
      if (py < 0 || py >= h) continue;
      for (let dx = -R; dx <= R; dx++) {
        const px = x + dx;
        if (px < 0 || px >= w) continue;
        const p = py * w + px;
        if (!hole[p]) continue;
        const s = ((ny[q] + dy) * w + nx[q] + dx) * 3;
        acc[p * 4] += img[s] * wt;
        acc[p * 4 + 1] += img[s + 1] * wt;
        acc[p * 4 + 2] += img[s + 2] * wt;
        acc[p * 4 + 3] += wt;
      }
    }
  }
  for (let p = 0; p < w * h; p++) {
    if (!hole[p] || !acc[p * 4 + 3]) continue;
    const a = acc[p * 4 + 3];
    img[p * 3] = acc[p * 4] / a;
    img[p * 3 + 1] = acc[p * 4 + 1] / a;
    img[p * 3 + 2] = acc[p * 4 + 2] / a;
  }
}

function upsampleColors(C, L) {
  for (let y = 0; y < L.h; y++) for (let x = 0; x < L.w; x++) {
    const i = y * L.w + x;
    if (!L.hole[i]) continue;
    const j = Math.min(C.h - 1, y >> 1) * C.w + Math.min(C.w - 1, x >> 1);
    L.img[i * 3] = C.img[j * 3];
    L.img[i * 3 + 1] = C.img[j * 3 + 1];
    L.img[i * 3 + 2] = C.img[j * 3 + 2];
  }
}
