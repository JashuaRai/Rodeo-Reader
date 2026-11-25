// Straight rules or streaks underneath text. Read their profile beside the
// text so an erased character leaves the same line through its old position.
const MIN_CONTRAST = 22;
const luma = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
const quantile = (a, q) => a.sort((x, y) => x - y)[Math.floor(a.length * q)] || 0;

function trace(Y, w, h, box, vertical, scale) {
  const along = vertical ? h : w, across = vertical ? w : h;
  const [start, end, low, high] = vertical ? [box.y0, box.y1, box.x0, box.x1] : [box.x0, box.x1, box.y0, box.y1];
  const margin = Math.ceil(1.3 * scale), radius = Math.max(2, Math.round(1.7 * scale));
  if (start < 2 * margin || along - end < 2 * margin || end - start < 3 * scale) return [];
  const center = (start + end) / 2;
  const at = (x, y) => {
    const iy = Math.floor(y), f = y - iy;
    if (iy < 0 || iy + 1 >= across) return NaN;
    const i = vertical ? x * w + iy : iy * w + x;
    return Y[i] * (1 - f) + Y[i + (vertical ? 1 : w)] * f;
  };
  const side = (a, b) => {
    const samples = [], step = Math.max(1, Math.floor((b - a) / (vertical ? 40 : 20)));
    for (let x = a; x < b; x += step) samples.push(x);
    return samples;
  };
  const left = side(0, start - margin), right = side(end + margin, along), middle = side(start, end);
  const both = [left, right];
  // Vertical strokes in successive text lines can line up. A streak must
  // carry through the white space, too.
  const tail = vertical ? 0.1 : 0.5, samples = [];
  const score = (xs, y, slope) => {
    let weak = 0;
    const allowed = Math.floor(xs.length * tail);
    samples.length = xs.length;
    for (let i = 0; i < xs.length; i++) {
      const x = xs[i], p = y + (x - center) * slope;
      const contrast = ((at(x, p - radius) + at(x, p + radius)) / 2 - at(x, p)) || 0;
      if (contrast < MIN_CONTRAST && ++weak > allowed) return 0;
      samples[i] = contrast;
    }
    return quantile(samples, tail);
  };
  const peaks = [], ds = Math.max(0.003, Math.min(0.02, 2 / along));
  for (let y = Math.max(0, low - margin); y < Math.min(across, high + margin); y++) {
    let best = null;
    for (let k = -Math.ceil(0.05 / ds); k <= Math.ceil(0.05 / ds); k++) {
      const slope = k * ds;
      for (const dy of [0, 0.5]) {
        const p = y + dy;
        // A border beside the text can end at a horizontal rule on one side.
        const outside = vertical && (p < low || p >= high);
        const a = score(left, p, slope);
        if (a < MIN_CONTRAST && !outside) continue;
        const b = score(right, p, slope);
        const single = outside && Math.min(a, b) < MIN_CONTRAST && Math.max(a, b) >= 2 * MIN_CONTRAST;
        const support = single ? Math.max(a, b) : Math.min(a, b);
        if (support < MIN_CONTRAST) continue;
        const c = score(middle, p, slope);
        if (c < MIN_CONTRAST * (single ? 2 : 1)) continue;
        const strength = Math.min(support, c);
        if (!best || strength > best.strength) best = { p, slope, strength, ends: single ? [a > b ? left : right] : both };
      }
    }
    if (best) peaks.push(best);
  }
  peaks.sort((a, b) => b.strength - a.strength);
  const rules = [];
  for (const peak of peaks) {
    if (rules.some((r) => Math.abs(r.p - peak.p) < radius)) continue;
    const profile = [];
    for (let d = 1 - radius; d < radius; d++) {
      const sample = (xs) => quantile(xs.map((x) => {
        const p = peak.p + (x - center) * peak.slope;
        return ((at(x, p - radius) + at(x, p + radius)) / 2 - at(x, p + d)) || 0;
      }), 0.5);
      profile.push(Math.max(0, Math.min(...peak.ends.map(sample))));
    }
    rules.push({ p: peak.p, slope: peak.slope, profile, center, radius, vertical });
  }
  return rules;
}

export function scanRules({ width, height, data }, box, scale) {
  const values = new Float32Array(width * height);
  for (let i = 0; i < values.length; i++) values[i] = luma(data, i * 4);
  const rules = [...trace(values, width, height, box, false, scale), ...trace(values, width, height, box, true, scale)];
  if (!rules.length) return null;
  return (x, y) => {
    let depth = 0;
    for (const r of rules) {
      const u = r.vertical ? y : x, v = r.vertical ? x : y;
      const d = v - r.p - (u - r.center) * r.slope + r.radius - 1;
      const i = Math.floor(d), f = d - i;
      depth = Math.max(depth, (r.profile[i] || 0) * (1 - f) + (r.profile[i + 1] || 0) * f);
    }
    return depth;
  };
}
