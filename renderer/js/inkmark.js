// The whole mark under a point (the Remove tool's Whole mark mode, features/erasemark.js): a page's
// ink, which of it is ruled lines, and the mark grown from one pixel of it. Pixels are work pixels,
// `k` is how many of them a point has.
import { floodSpans } from './raster.js';

// strokes are one mark across gaps up to this many stroke widths, and never more than GAP_PT
export const GAP_STROKES = 5, GAP_PT = 6;
const GAP_MIN_PT = 1;
// a mark whose box covers more of the page than this is too much
export const MAX_SHARE = 0.15, MAX_SIDE = 0.5;
// a ruled line: at least this long (an upright one longer: a tall letter's stem), at most this thick, this much off level or upright
const RULE_PT = 36, UPRIGHT_PT = 54, RULE_THICK_PT = 4.5, RULE_SLOPE = 0.035;
const RUN_PT = 12; // (its pieces: straight runs of ink this long)
const LETTER_PT = [3, 16]; // the height of a printed letter
const CROSS_PT = 3, EDGE_PT = 0.7; // a stroke that comes out of a line of text's box, at least (EDGE_PT: its other side)
const DOT_PT = 4, DOT_ROOM_PT = 2.5; // a dot, and the room round it
const REACH_PT = 12; // a piece smaller than this, reached over a gap, reaches nothing over another
const PAPER_PT = 2; // the paper painted round a mark, so that no edge of it shows at any zoom
const INK = 1, RULE = 2, TEXT = 4, SOFT = 8; // bits of a pixel
const DARK = 0.72, FAINT = 0.93; // of the paper's own value there: ink, the soft edge round it

export function readInk(img, k) {
  const { width: W, height: H, data } = img, N = W * H, v = new Uint8Array(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const r = data[j], g = data[j + 1], b = data[j + 2];
    v[i] = r < g ? (r < b ? r : b) : g < b ? g : b; // (coloured ink is dark in one channel)
  }
  // the paper, tile by tile: the value 80% of the tile's pixels don't pass
  const T = Math.max(16, Math.round(12 * k)), tw = Math.ceil(W / T), th = Math.ceil(H / T), paper = new Uint8Array(tw * th), all = new Uint32Array(256);
  const top = (h, n) => { let i = 255, s = h[255]; while (i > 0 && s < n * 0.2) s += h[--i]; return i; };
  for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
    const h = new Uint32Array(256), x1 = Math.min(W, (tx + 1) * T), y1 = Math.min(H, (ty + 1) * T);
    let n = 0;
    for (let y = ty * T; y < y1; y += 2) for (let x = tx * T; x < x1; x += 2) h[v[y * W + x]]++, n++;
    for (let i = 0; i < 256; i++) all[i] += h[i];
    paper[ty * tw + tx] = top(h, n);
  }
  const page = top(all, all.reduce((a, b) => a + b, 0)) * 0.6; // (a tile that is all ink)
  for (let y = 0; y < H; y++) {
    const row = Math.floor(y / T) * tw;
    for (let tx = 0; tx < tw; tx++) {
      const p = Math.max(paper[row + tx], page), dark = p * DARK, faint = p * FAINT, e = y * W + Math.min(W, (tx + 1) * T);
      for (let i = y * W + tx * T; i < e; i++) v[i] = v[i] < dark ? INK : v[i] < faint ? SOFT : 0;
    }
  }
  const map = { W, H, k, px: v, out: new Uint8Array(N), rules: [], boxes: [] };
  findRules(map);
  return map;
}

// Ruled lines: long straight thin level or upright runs, as chains of them row by row.
function findRules({ W, H, k, px, rules }) {
  const L = Math.round(RUN_PT * k), GAP = 2;
  const across = [], down = []; // [at, from, to]: a run in row or column `at`, of a thin line (not of a picture or a bar)
  const T = Math.ceil(RULE_THICK_PT * k);
  const thin = (at, f, t, step, next) => {
    let wide = 0, n = 0;
    for (let q = f; q <= t; q += L >> 2, n++) {
      const i = at * step + q * next;
      let d = 1;
      for (let z = i + step; d <= T && z < px.length && px[z] & INK; z += step) d++;
      for (let z = i - step; d <= T && z >= 0 && px[z] & INK; z -= step) d++;
      if (d > T) wide++;
    }
    return wide * 2 <= n;
  };
  const level = (y, f, t) => t - f + 1 >= L && f <= t && thin(y, f, t, W, 1) && across.push([y, f, t]);
  const upright = (x, f, t) => t - f + 1 >= L && t >= 0 && thin(x, f, t, 1, W) && down.push([x, f, t]);
  const st = new Int32Array(W), last = new Int32Array(W).fill(-9);
  for (let y = 0; y < H; y++) {
    let s = 0, e = -9;
    for (let x = 0, i = y * W; x < W; x++, i++) if (px[i] & INK) {
      if (x - e > GAP + 1) {
        level(y, s, e);
        s = x;
      }
      e = x;
      if (y - last[x] > GAP + 1) {
        upright(x, st[x], last[x]);
        st[x] = y;
      }
      last[x] = y;
    }
    if (e >= 0) level(y, s, e);
  }
  for (let x = 0; x < W; x++) upright(x, st[x], last[x]);
  for (const [runs, level] of [[across, true], [down, false]]) {
    if (runs.length > 60000) continue; // (a picture)
    runs.sort((a, b) => a[0] - b[0]);
    const up = runs.map((_, i) => i), root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
    for (let i = 0, from = 0; i < runs.length; i++) {
      while (runs[from][0] < runs[i][0] - 2) from++;
      for (let j = from; j < i; j++) if (runs[j][1] <= runs[i][2] + 2 * k && runs[i][1] <= runs[j][2] + 2 * k) up[root(i)] = root(j);
    }
    const sets = new Map();
    runs.forEach((r, i) => { const t = root(i); sets.has(t) ? sets.get(t).push(r) : sets.set(t, [r]); });
    for (const set of sets.values()) {
      let a = Infinity, b = -1, lo = Infinity, hi = -1, n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (const [at, f, t] of set) {
        const w = t - f + 1, m = (f + t) / 2;
        a = Math.min(a, f); b = Math.max(b, t); lo = Math.min(lo, at); hi = Math.max(hi, at);
        n += w; sx += w * m; sy += w * at; sxx += w * (m * m + (w * w) / 12); sxy += w * m * at;
      }
      const len = b - a + 1, thick = n / len;
      if (len < (level ? RULE_PT : UPRIGHT_PT) * k || thick > RULE_THICK_PT * k || hi - lo + 1 > RULE_THICK_PT * k + RULE_SLOPE * len) continue;
      const d = n * sxx - sx * sx, slope = d ? (n * sxy - sx * sy) / d : 0, base = (sy - slope * sx) / n;
      if (Math.abs(slope) > RULE_SLOPE) continue;
      let off = 0;
      for (const [at, f, t] of set) off += (t - f + 1) * (at - base - (slope * (f + t)) / 2) ** 2;
      if (Math.sqrt(off / n) > 1.2 + 0.35 * thick) continue; // (drawn by hand)
      const rule = { level, runs: [] }, P = level ? (x, at) => at * W + x : (y, at) => y * W + at, end = level ? H : W;
      const take = (q, at) => { px[P(q, at)] |= RULE; rule.runs.push([at, q, q]); };
      for (const r of set) {
        for (let q = r[1]; q <= r[2]; q++) if (px[P(q, r[0])] & INK) px[P(q, r[0])] |= RULE;
        rule.runs.push(r);
      }
      // the specks of its rough edge, at most two pixels of them, are its too; a stroke goes on
      for (const [at, f, t] of set) for (const s of [-1, 1]) for (let q = f; q <= t; q++) {
        const on = (d) => at + s * d >= 0 && at + s * d < end && (px[P(q, at + s * d)] & 3) === INK;
        if (!on(1) || on(3) || (on(2) && at + s * 3 >= 0 && at + s * 3 < end && px[P(q, at + s * 3)] & INK)) continue;
        take(q, at + s);
        if (on(2)) take(q, at + 2 * s);
      }
      rules.push(rule);
    }
  }
}

// `boxes` ({x, y, w, h} in page units, `ws` px a unit): lines of text a mark isn't grown into
export function setText(map, boxes, ws) {
  const { W, H, px } = map;
  if (map.boxes.length) for (let i = 0; i < px.length; i++) px[i] &= ~TEXT;
  map.boxes = boxes.map((b) => [Math.max(0, Math.floor(b.x * ws)), Math.max(0, Math.floor(b.y * ws)), Math.min(W, Math.ceil((b.x + b.w) * ws)), Math.min(H, Math.ceil((b.y + b.h) * ws))]);
  for (const [x0, y0, x1, y1] of map.boxes) for (let y = y0; y < y1; y++) for (let i = y * W + x0; i < y * W + x1; i++) px[i] |= TEXT;
}
// the ink under a mark taken out: the map is the page's again
export function dropMark(map, m) {
  for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) if (m.data[y * m.w + x]) map.px[(y + m.y) * map.W + x + m.x] &= TEXT;
}

// The mark at a point: null over paper, { tooMuch }, or
// { mask, painted }: its pixels, and what a removal paints: { fill, keep } (the mask to fill, and the
// test of what is never painted). `reach`: how far from the
// point its ink may lie. The nearest pen ink counts first; over nothing but a ruled line, that line.
export function markAt(map, x, y, reach) {
  const { W, H, k, px, out } = map;
  x = Math.floor(x); y = Math.floor(y); reach = Math.max(1, Math.round(reach));
  let seed = -1, rule = -1, best = Infinity, bestRule = Infinity;
  for (let b = Math.max(0, y - reach); b <= Math.min(H - 1, y + reach); b++) for (let a = Math.max(0, x - reach); a <= Math.min(W - 1, x + reach); a++) {
    const v = px[b * W + a] & 3, d = (a - x) ** 2 + (b - y) ** 2;
    if (v === INK && d < best) (best = d), (seed = b * W + a);
    if (v === 3 && d < bestRule) (bestRule = d), (rule = b * W + a);
  }
  if (seed < 0 && rule < 0) return null;
  const at = seed < 0 ? rule : seed, X = at % W, Y = (at - X) / W;
  const open = map.boxes.filter(([x0, y0, x1, y1]) => X >= x0 && X < x1 && Y >= y0 && Y < y1);
  const shut = (i) => px[i] & TEXT && !open.some(([x0, y0, x1, y1]) => { const a = i % W, b = (i - a) / W; return a >= x0 && a < x1 && b >= y0 && b < y1; });
  const ink = (i) => (px[i] & 3) === INK && !shut(i);
  const spans = [], via = [];
  let bx0 = W, by0 = H, bx1 = -1, by1 = -1;
  const flood = (a, b) => {
    const p = { from: spans.length, x0: W, y0: H, x1: -1, y1: -1 };
    floodSpans(W, H, ink, out, a, b, (yy, f, t) => {
      spans.push(yy, f, t);
      p.x0 = Math.min(p.x0, f); p.x1 = Math.max(p.x1, t); p.y0 = Math.min(p.y0, yy); p.y1 = Math.max(p.y1, yy);
      return big(Math.min(bx0, p.x0), Math.min(by0, p.y0), Math.max(bx1, p.x1), Math.max(by1, p.y1));
    });
    p.to = spans.length;
    p.w = p.x1 - p.x0 + 1; p.h = p.y1 - p.y0 + 1;
    return p;
  };
  const big = (a, b, c, d) => (c - a + 1) * (d - b + 1) > MAX_SHARE * W * H || (c - a + 1 > MAX_SIDE * W && d - b + 1 > MAX_SIDE * H);
  const undo = (from, to, list = spans) => {
    for (let s = from; s < to; s += 3) out.fill(0, list[s] * W + list[s + 1], list[s] * W + list[s + 2] + 1);
  };
  const letter = (p) => p.h >= LETTER_PT[0] * k && p.h <= LETTER_PT[1] * k && p.w <= 3 * p.h;
  // a letter of a printed row: two more its size stand beside it, close and on its line
  // (text a scan has but nobody has recognized)
  const printed = (p) => {
    if (!letter(p)) return false;
    let n = 0;
    for (const s of [-1, 1]) for (let at = p; n < 2 && (at = beside(p, at, s)); ) n++;
    return n > 1;
  };
  const beside = (p, at, s) => {
    for (let d = 1; d <= p.h; d++) {
      const a = s < 0 ? at.x0 - d : at.x1 + d;
      if (a < 0 || a >= W) return null;
      for (let b = p.y0; b <= p.y1; b++) {
        if (!ink(b * W + a) || out[b * W + a]) continue;
        const q = flood(a, b), near = 0.2 * Math.max(p.h, q.h);
        undo(q.from, q.to);
        spans.length = q.from;
        if (q.h < LETTER_PT[0] * k && q.w < LETTER_PT[0] * k) { b = q.y1; continue; } // (a letter's dot)
        return letter(q) && q.h > 0.5 * p.h && p.h > 0.5 * q.h && (Math.abs(p.y1 - q.y1) < near || Math.abs(p.y0 - q.y0) < near) ? q : null;
      }
    }
    return null;
  };
  let tooMuch = false;
  if (seed < 0) {
    // the ruled line itself
    const r = map.rules.find((r) => r.runs.some(([q, f, t]) => (r.level ? q === Y && X >= f && X <= t : q === X && Y >= f && Y <= t)));
    for (const [q, f, t] of r?.runs || []) {
      if (r.level) spans.push(q, f, t);
      else for (let b = f; b <= t; b++) spans.push(b, q, q);
    }
    for (let s = 0; s < spans.length; s += 3) { bx0 = Math.min(bx0, spans[s + 1]); bx1 = Math.max(bx1, spans[s + 2]); by0 = Math.min(by0, spans[s]); by1 = Math.max(by1, spans[s]); }
  } else {
    const todo = [];
    const add = (p, go) => {
      bx0 = Math.min(bx0, p.x0); by0 = Math.min(by0, p.y0); bx1 = Math.max(bx1, p.x1); by1 = Math.max(by1, p.y1);
      if (big(bx0, by0, bx1, by1)) tooMuch = true;
      p.go = go || Math.max(p.w, p.h) >= REACH_PT * k;
      todo.push(p);
    };
    const first = flood(X, Y);
    add(first, !printed(first));
    const refused = new Set(), beyond = new Set(), shutInk = (i) => (px[i] & 3) === INK && shut(i);
    // what a piece meets: a ruled line ('rule'), the ink in a line of text's box ('text'), or nothing
    const meets = (q) => {
      let held = '';
      for (let s = q.from; s < q.to; s += 3) for (let a = spans[s + 1] - 1; a <= spans[s + 2] + 1; a++) for (const f of [-1, 0, 1]) {
        const z = (spans[s] + f) * W + a;
        if (a < 0 || a >= W || z < 0 || z >= px.length) continue;
        if (px[z] & RULE) return 'rule';
        if (shutInk(z)) held = 'text';
      }
      return held;
    };
    const tips = new Set(); // (the tips of letters that stick out of their line's box)
    const take = (i, how) => { // how: over a 'gap' ('over': one with a ruled line in it, to what meets that line), 'rule' (the far side of one) or 'text' (out of a line's box)
      const q = flood(i % W, Math.floor(i / W));
      const met = how === 'rule' ? '' : meets(q), tip = met === 'text' && (Math.max(q.w, q.h) < CROSS_PT * k || Math.min(q.w, q.h) < EDGE_PT * k);
      if (tip || (how === 'over' && met !== 'rule') || (how === 'gap' && !met && printed(q))) {
        undo(q.from, q.to); // (and not asked about again)
        for (let s = q.from; s < q.to; s += 3) for (let a = spans[s + 1]; a <= spans[s + 2]; a++) (tip ? tips : how === 'over' ? beyond : refused).add(spans[s] * W + a);
        spans.length = q.from;
      } else add(q, how !== 'gap' || met === 'rule'); // (what a rule cuts is part of a longer stroke)
    };
    // a stroke that goes on inside a line of text's box: its ink there stays, and where it comes out
    // again it is the mark's. (`reach`: it bridges a gap from in there too; not what a gap led to, which may be a letter)
    const through = (i, reach) => {
      const v = via.length;
      floodSpans(W, H, shutInk, out, i % W, Math.floor(i / W), (...s) => void via.push(...s));
      const inside = [];
      for (let s = v; s < via.length && !tooMuch; s += 3) for (let e = via[s + 1] - 1; e <= via[s + 2] + 1; e++) {
        if (e < 0 || e >= W) continue;
        if (reach && e >= via[s + 1] && e <= via[s + 2]) inside.push(via[s] * W + e);
        for (const f of [-1, 0, 1]) {
          const z = (via[s] + f) * W + e;
          if (z >= 0 && z < px.length && px[z] & INK && !out[z] && ink(z) && !tips.has(z)) take(z, 'text');
        }
      }
      return inside;
    };
    const gapOf = (stroke) => Math.round(Math.min(GAP_PT * k, Math.max(GAP_MIN_PT * k, GAP_STROKES * stroke)));
    const discs = new Map();
    const disc = (g) => {
      if (!discs.has(g)) {
        const near = [], step = g > 8 ? 2 : 1;
        for (let b = -g; b <= g; b++) for (let a = -g; a <= g; a++) if (a * a + b * b <= g * g && (a * a + b * b <= 4 || (!(a % step) && !(b % step)))) near.push([a, b]);
        discs.set(g, near);
      }
      return discs.get(g);
    };
    const bridge = (list, g) => {
      for (let n = 0; n < list.length && !tooMuch; n += 2) {
        const a = list[n] % W, b = (list[n] - a) / W;
        for (const [dx, dy] of disc(g)) {
          const c = a + dx, d = b + dy, j = d * W + c;
          if (c < 0 || d < 0 || c >= W || d >= H || (px[j] & 3) !== INK || out[j] || refused.has(j) || tips.has(j)) continue;
          const over = ruled(map, a, b, c, d);
          if (over && (beyond.has(j) || !ink(j))) continue;
          if (ink(j)) take(j, over ? 'over' : 'gap');
          else through(j, false);
          if (tooMuch) break;
        }
      }
    };
    while (todo.length && !tooMuch) {
      const p = todo.pop();
      let area = 0;
      const edge = [];
      for (let s = p.from; s < p.to; s += 3) {
        const yy = spans[s], f = spans[s + 1], t = spans[s + 2];
        area += t - f + 1;
        for (let a = f; a <= t; a++) {
          const i = yy * W + a;
          if (a === f || a === t || !yy || yy === H - 1 || !out[i - W] || !out[i + W]) edge.push(i);
        }
      }
      const g = gapOf((2 * area) / edge.length);
      for (const i of edge) {
        if (tooMuch) break;
        const a = i % W, b = (i - a) / W;
        for (const [dx, dy] of DIRS) {
          let c = a + dx, d = b + dy, l = 0;
          if (c < 0 || d < 0 || c >= W || d >= H) continue;
          if (!out[d * W + c] && shutInk(d * W + c)) bridge(through(d * W + c, true), g);
          // over a ruled line: the stroke goes on at its other side, right where it meets it
          while (c >= 0 && d >= 0 && c < W && d < H && px[d * W + c] & RULE && l <= RULE_THICK_PT * k) (c += dx), (d += dy), l++;
          const j = d * W + c;
          if (l && l <= RULE_THICK_PT * k && c >= 0 && d >= 0 && c < W && d < H && !out[j]) ink(j) ? take(j, 'rule') : shutInk(j) && bridge(through(j, true), g);
        }
      }
      if (p.go) bridge(edge, g);
    }
    // the dots of it, wherever they stand in its box: small, and nothing else close to them (a printed letter's or a sentence's)
    const asked = [], lone = Math.round(DOT_ROOM_PT * k), [l, r, t, u] = [bx0, bx1, by0, by1];
    for (let b = t; b <= u && !tooMuch; b++) for (let a = l; a <= r; a++) {
      const i = b * W + a;
      if ((px[i] & 3) !== INK || out[i] || shut(i)) continue;
      const q = flood(a, b), dot = Math.max(q.w, q.h) <= DOT_PT * k && q.x0 >= l && q.x1 <= r && q.y0 >= t && q.y1 <= u;
      let alone = dot;
      for (let d = Math.max(0, q.y0 - lone); alone && d <= Math.min(H - 1, q.y1 + lone); d++) for (let c = Math.max(0, q.x0 - lone); c <= Math.min(W - 1, q.x1 + lone); c++) {
        if (px[d * W + c] & INK && !out[d * W + c]) { alone = false; break; }
      }
      if (alone) continue;
      for (let s = q.from; s < q.to; s++) asked.push(spans[s]); // (left marked until the end: asked about once)
      spans.length = q.from;
    }
    undo(0, asked.length, asked);
  }
  if (big(bx0, by0, bx1, by1) && seed >= 0) tooMuch = true;
  if (tooMuch) {
    undo(0, spans.length);
    undo(0, via.length, via);
    return { tooMuch };
  }
  // its mask, with the soft edge round it (a scan's blur): up to HALO pixels, not a rule's own
  const HALO = Math.max(1, Math.min(3, Math.round(0.6 * k))), PAD = Math.max(HALO, Math.round(PAPER_PT * k)), pad = PAD + 1;
  const mx = Math.max(0, bx0 - pad), my = Math.max(0, by0 - pad), w = Math.min(W, bx1 + pad + 1) - mx, h = Math.min(H, by1 + pad + 1) - my, m = { x: mx, y: my, w, h, data: new Uint8ClampedArray(w * h) };
  let rim = [];
  for (let s = 0; s < spans.length; s += 3) for (let a = spans[s + 1]; a <= spans[s + 2]; a++) {
    if (!(px[spans[s] * W + a] & INK)) continue; // (a gap in a rule)
    m.data[(spans[s] - my) * w + a - mx] = 255;
    rim.push((spans[s] - my) * w + a - mx);
  }
  if (seed >= 0) undo(0, spans.length), undo(0, via.length, via);
  const byRule = (a, b) => { for (let d = -1; d <= 1; d++) for (let c = -1; c <= 1; c++) if (a + c >= 0 && b + d >= 0 && a + c < W && b + d < H && px[(b + d) * W + a + c] & RULE) return true; return false; };
  const soft = (a, b) => { const i = b * W + a; return (px[i] & 11) === SOFT && !shut(i) && (seed < 0 || !byRule(a, b)); };
  for (let n = 0; n < HALO; n++) {
    const next = [];
    for (const i of rim) {
      const a = i % w, b = (i - a) / w;
      for (const [dx, dy] of DIRS) {
        const c = a + dx, d = b + dy;
        if (c < 0 || d < 0 || c >= w || d >= h || m.data[d * w + c] || !soft(c + mx, d + my)) continue;
        m.data[d * w + c] = 255;
        next.push(d * w + c);
      }
    }
    rim = next;
  }
  const painted = () => {
    // what is painted: it and the paper round it, clear of everything else
    const others = (a, b) => { for (let d = -2; d <= 2; d++) for (let c = -2; c <= 2; c++) { const x = a + c - mx, y = b + d - my; if (x >= 0 && y >= 0 && x < w && y < h && px[(b + d) * W + a + c] & INK && !m.data[y * w + x]) return true; } return false; };
    const fill = { ...m, data: m.data.slice() };
    let rim = [];
    for (let i = 0; i < fill.data.length; i++) if (fill.data[i]) rim.push(i);
    for (let n = 0; n < PAD; n++) {
      const next = [];
      for (const i of rim) {
        const a = i % w, b = (i - a) / w;
        for (let z = 0; z < (n % 2 ? 4 : 8); z++) {
          const c = a + DIRS[z][0], d = b + DIRS[z][1], j = d * w + c;
          if (c < 0 || d < 0 || c >= w || d >= h || fill.data[j] || px[(d + my) * W + c + mx] & INK || shut((d + my) * W + c + mx) || others(c + mx, d + my)) continue;
          fill.data[j] = 255;
          next.push(j);
        }
      }
      rim = next;
    }
    // what the fill round it never paints: other ink, the rules' edges, the text
    const keep = (a, b) => {
      const c = a - mx, d = b - my, i = b * W + a;
      if (c >= 0 && d >= 0 && c < w && d < h && fill.data[d * w + c]) return false;
      return (px[i] & INK) !== 0 || !!shut(i) || (seed >= 0 && (px[i] & SOFT) !== 0 && byRule(a, b));
    };
    return { fill, keep };
  };
  return { mask: m, painted };
}
const DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];
// a ruled line between two points
function ruled({ W, px }, a, b, c, d) {
  const n = Math.max(Math.abs(c - a), Math.abs(d - b));
  for (let s = 1; s < n; s++) if (px[Math.round(b + ((d - b) * s) / n) * W + Math.round(a + ((c - a) * s) / n)] & RULE) return true;
  return false;
}
