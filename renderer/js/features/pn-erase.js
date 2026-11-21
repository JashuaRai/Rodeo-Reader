// Removing found page numbers exactly, or not at all.
// Vector text: the patch is the area drawn without exactly the number's
// glyphs (other glyphs of the same operator stay painted), and Save drops
// those glyphs and only those (exporter: a glyph goes when its ink box is
// fully under the patch). A plan that would make Save drop any other glyph,
// or that Save can't carry out, is refused or reported.
// Scans: only ink connected to the number's own strokes inside its box is
// filled; a number whose strokes run into other marks is refused.
import { renderWithout, textOpBoxes } from '../pdfengine.js';
import { hiddenGlyphs, exportPdf, LEFT_IN_TEXT, contentOps, savedPatch } from '../exporter.js';
import { loadShared } from '../pdfsource.js';
import { PDFArray, PDFStream, decodePDFRawStream } from '../../vendor/pdf-lib.mjs';
import { areaRegion, drawLayers, rasterInfo, atSourceScale } from '../render.js';
import { makeCanvas, ctxOf, dilate, fillHole } from '../raster.js';
import { uid } from '../model.js';
import { pageGlyphs, numberLeft } from './pn-find.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function snap(page, r, s) {
  const x0 = Math.max(0, Math.floor(r.x * s)), y0 = Math.max(0, Math.floor(r.y * s));
  const x1 = Math.min(Math.round(page.width * s), Math.ceil((r.x + r.w) * s)), y1 = Math.min(Math.round(page.height * s), Math.ceil((r.y + r.h) * s));
  const px = { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
  return { px, u: { x: px.x / s, y: px.y / s, w: px.w / s, h: px.h / s } };
}
const within = (b, r, tol) => b.x0 >= r.x - tol && b.x1 <= r.x + r.w + tol && b.y0 >= r.y - tol && b.y1 <= r.y + r.h + tol;
const areaIn = (b, r) => Math.max(0, Math.min(b.x1, r.x + r.w) - Math.max(b.x0, r.x)) * Math.max(0, Math.min(b.y1, r.y + r.h) - Math.max(b.y0, r.y));

// Plan for visible PDF text. `all`: every glyph of the page (pageGlyphs).
// { kind: 'vector', u, s, skip: Map(op -> Set(element)) } or { why }.
export function vectorPlan(page, c, all) {
  const mine = new Set(c.glyphs);
  const x0 = Math.min(...c.glyphs.map((g) => g.ink.x0)), y0 = Math.min(...c.glyphs.map((g) => g.ink.y0));
  const box = { x: x0, y: y0, w: Math.max(...c.glyphs.map((g) => g.ink.x1)) - x0, h: Math.max(...c.glyphs.map((g) => g.ink.y1)) - y0 };
  const s = page.workScale;
  // Save checks coverage on its own pixel grid (scale max(2, work scale),
  // anti-aliased at the patch's edge): two of its pixels to spare
  const pad = 2 / Math.max(2, s);
  const { u } = snap(page, { x: box.x - pad, y: box.y - pad, w: box.w + 2 * pad, h: box.h + 2 * pad }, s);
  // Save drops any glyph whose ink box the patch covers: none but ours may be
  for (const g of all) {
    if (mine.has(g)) continue;
    if (g.unknown && areaIn(g.ink, u) > 0) return { why: 'unreadable text is too close' };
    if (g.tr % 4 === 3) {
      const a = (g.core.x1 - g.core.x0) * (g.core.y1 - g.core.y0);
      if (a > 0 && areaIn(g.core, u) > 0.8 * a) return { why: 'other text is too close' };
    } else if (within(g.ink, u, 0.75)) return { why: 'other text is too close' };
  }
  const skip = new Map();
  for (const g of c.glyphs) (skip.get(g.op) || skip.set(g.op, new Set()).get(g.op)).add(g.k);
  return { kind: 'vector', u, s, skip };
}

// Plan for scanned ink (OCR lines, or invisible OCR text over a scan). A
// scanned number is removed only when it stands alone: in the zone around its
// confirmed print box (grown by half the text height), every piece of ink, at
// any colour or faintness (more than 8 levels off the paper, or 4 times the
// paper's own noise if that is more), must lie inside the box (grown by a
// fifth of the height) with at least 80% of it inside the recognizer's
// character boxes; any other ink there (a rule, a border, a stamp, a mark,
// other text) and the number is left alone. The fill is exactly those pieces
// grown by 2 px, and then the fill itself must hold only the glyphs and
// paper (see below). { kind: 'raster', u, px, s, fill, foot (masks, w*h),
// preview } or { why }.
// Glyphs are told apart at a core level (half the zone's strongest contrast)
// and counted per character box (one piece per character); at the low level
// each piece of ink must hold a glyph's core and stay in the number's box.
// ponytail: specks (6 px, or a tenth of the text height across; fainter than half the core level) are scanner
// noise, not marks: ignored (filled only inside the number's box)
// (violations of the soft edge, in a group of this many pixels: a mark; JPEG
// ringing breaks the ramp in ones and twos)
const RINGK = 3;
export async function rasterPlan(page, c, { grow = 0 } = {}) {
  if (!c.chars?.length) return { why: "the recognizer didn't place each character" };
  await rasterInfo(page);
  const s = page.workScale;
  const th = c.h, ring = 0.3 * th;
  const zoneU = { x: c.x - th / 2 - grow, y: c.y - th / 2 - grow, w: c.w + th + 2 * grow, h: c.h + th + 2 * grow };
  const { px, u } = snap(page, { x: zoneU.x - ring, y: zoneU.y - ring, w: zoneU.w + 2 * ring, h: zoneU.h + 2 * ring }, s);
  const region = await areaRegion(page, u, s);
  const img = ctxOf(region).getImageData(0, 0, region.width, region.height);
  const { width: w, height: h, data: d } = img;
  const rect = (r, grow = 0) => [clamp(Math.floor((r.x - grow) * s - px.x), 0, w), clamp(Math.ceil((r.x + r.w + grow) * s - px.x), 0, w), clamp(Math.floor((r.y - grow) * s - px.y), 0, h), clamp(Math.ceil((r.y + r.h + grow) * s - px.y), 0, h)];
  const Z = rect(zoneU), B = rect(c, 0.2 * th), C = c.chars.map((r) => rect(r));
  // characters sharing one box (the recognizer places letters within a word
  // by the word's box) are pooled: how many separate pieces of ink each box
  // may hold (one per character; two for those drawn in two: i j : ; % ! ? = ")
  const pool = new Map();
  c.chars.forEach((ch, k) => {
    const key = C[k].join();
    const p = pool.get(key) || pool.set(key, { r: C[k], allowed: 0, have: 0 }).get(key);
    p.allowed += /[ij:;%!?="]/.test(ch.text || '') ? 2 : /\S/.test(ch.text || 'x') ? 1 : 0;
  });
  const inR = (r, x, y) => x >= r[0] && x < r[1] && y >= r[2] && y < r[3];
  // the paper: the ring between the zone and the region's edge
  const ringPx = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!inR(Z, x, y)) ringPx.push(y * w + x);
  if (ringPx.length < 20) return { why: 'other marks are next to the number', gate: 'no-ring' };
  const med = (a) => a.sort((p, q) => p - q)[a.length >> 1];
  const paper = [0, 1, 2].map((k) => med(ringPx.map((i) => d[i * 4 + k])));
  const dev = (i) => Math.max(Math.abs(d[i * 4] - paper[0]), Math.abs(d[i * 4 + 1] - paper[1]), Math.abs(d[i * 4 + 2] - paper[2]));
  const sigma = 1.4826 * med(ringPx.map(dev));
  const t = Math.max(8, 4 * sigma);
  // Glyphs are told apart on their core (more than half the zone's strongest
  // contrast: anti-aliased halos at the low level would join a digit to a mark
  // a pixel or two away); every bit of ink at the low level must then lie
  // within 2 px of a core piece (its halo), or it is a mark of its own
  let top = 0;
  for (let y = Z[2]; y < Z[3]; y++) for (let x = Z[0]; x < Z[1]; x++) top = Math.max(top, dev(y * w + x));
  if (top <= t) return { why: 'no ink' };
  const T = Math.max(2 * t, top / 2);
  const seen = new Uint8Array(w * h), mask = new Uint8ClampedArray(w * h), stack = [];
  // (`gate`: which check refused, for tests and probes; the user sees `why`)
  const why = 'other marks are next to the number', refuse = (gate) => ({ why, gate });
  let pieces = 0;
  for (let y = Z[2]; y < Z[3]; y++) for (let x = Z[0]; x < Z[1]; x++) {
    const i0 = y * w + x;
    if (seen[i0] || dev(i0) <= T) continue;
    const comp = [];
    seen[i0] = 1;
    stack.push(i0);
    while (stack.length) {
      const j = stack.pop();
      comp.push(j);
      const jx = j % w, jy = (j - jx) / w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const qx = jx + dx, qy = jy + dy;
        if (!inR(Z, qx, qy)) continue;
        const q = qy * w + qx;
        if (!seen[q] && dev(q) > T) (seen[q] = 1), stack.push(q);
      }
    }
    let inChars = 0;
    for (const j of comp) {
      const jx = j % w, jy = (j - jx) / w;
      if (!inR(B, jx, jy)) return refuse('outside-box'); // past the number's own box: something else
      if (C.some((r) => inR(r, jx, jy))) inChars++;
    }
    if (inChars < 0.8 * comp.length) return refuse('outside-chars');
    // the box holding most of it gets it; one piece too many is a mark, not a glyph
    let best = null, bestN = 0;
    for (const p of pool.values()) {
      let n = 0;
      for (const j of comp) if (inR(p.r, j % w, (j - (j % w)) / w)) n++;
      if (n > bestN) (best = p), (bestN = n);
    }
    if (!best || ++best.have > best.allowed) return refuse('extra-piece');
    // a piece reaching well into another character's box joins them (a rule
    // run through the text): not a glyph of its own
    const g = 0.1 * th * s, own = [best.r[0] - g, best.r[1] + g, best.r[2] - g, best.r[3] + g];
    let outside = 0;
    for (const j of comp) if (!inR(own, j % w, (j - (j % w)) / w)) outside++;
    if (outside > 0.1 * comp.length) return refuse('spans-boxes');
    for (const j of comp) mask[j] = 255;
    pieces++;
  }
  if (!pieces) return { why: 'no ink' };
  // a mark of another colour fused to a glyph (a red or muted-blue stamp
  // touching a digit) is one piece with it: the core's hues must agree (hue
  // only: each pixel less its own gray level, so dark and light ink compare)
  // ponytail: a black mark fused to a black glyph passes; that needs a model of the glyph's shape
  const hue = (i) => { const m = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3; return [d[i * 4] - m, d[i * 4 + 1] - m, d[i * 4 + 2] - m]; };
  const core = [];
  for (let i = 0; i < w * h; i++) if (mask[i]) core.push(hue(i));
  const typ = [0, 1, 2].map((k) => core.map((v) => v[k]).sort((a, b) => a - b)[core.length >> 1]);
  if (core.filter((v) => Math.max(...v.map((x, k) => Math.abs(x - typ[k]))) > 14).length > 5) return refuse('hue');
  // all ink at the low level, piece by piece: a piece holding a glyph's core
  // is that glyph with its soft edge (it must stay in the number's box, and
  // is filled); a piece with no core is a mark of its own, unless it is a
  // speck of scanner noise (a tenth of the text height across at most, fainter
  // than half the core level)
  const seen2 = new Uint8Array(w * h), speck = Math.max(6, (0.1 * th * s) ** 2);
  // (a glyph's soft edge reaches a tenth of the text height from its core at
  // most, but for a speck's worth of pixels: more ink further out, joined to
  // it, is a pale rule or border)
  const edge = dilate(mask, w, h, Math.max(2, Math.round(0.1 * th * s)));
  for (let y = Z[2]; y < Z[3]; y++) for (let x = Z[0]; x < Z[1]; x++) {
    const i0 = y * w + x;
    if (seen2[i0] || dev(i0) <= t) continue;
    const comp = [];
    let glyph = false, peak = 0;
    seen2[i0] = 1;
    stack.push(i0);
    while (stack.length) {
      const j = stack.pop();
      comp.push(j);
      glyph ||= mask[j] > 0;
      peak = Math.max(peak, dev(j));
      const jx = j % w, jy = (j - jx) / w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const qx = jx + dx, qy = jy + dy;
        if (!inR(Z, qx, qy)) continue;
        const q = qy * w + qx;
        if (!seen2[q] && dev(q) > t) (seen2[q] = 1), stack.push(q);
      }
    }
    const inside = comp.every((j) => inR(B, j % w, (j - (j % w)) / w));
    if (glyph && (!inside || comp.filter((j) => !edge[j]).length > speck)) return refuse('ink-joined'); // a faint rule or border joined to it
    if (!glyph && (comp.length > speck || peak >= T / 2)) return refuse('ink-mark');
  }
  // The fill itself, judged against the paper at a tight band (the ink level
  // above lets faint things pass as neighbours):
  // - off the paper: more than 3 levels, twice its noise, more than all but
  //   0.5% of the ring's own paper (a textured or noisy scan), and more than
  //   1.5 times what 95% of the pixels just past the glyphs' soft edge are
  //   (a JPEG scan's ringing) off it;
  // - a glyph is its dark core and a soft edge of E px (2 px at 216 dpi): every
  //   pixel off the paper within E of a core is the glyph's, and is filled
  //   (grown 2 px);
  // - the footprint is all the saved patch may change (what the exporter
  //   writes for it, its paper ring included, and a viewer's resampling
  //   reach); the preview shows it;
  // - any other run of pixels off the paper, bigger than a speck, that is
  //   attached to a glyph (beyond its soft edge) or lies in the footprint,
  //   refuses the number: a pale rule through it, a gray mark on a digit, a
  //   shadow across the zone (a speck: as big as the paper's own clumps of
  //   noise in the ring, at most (0.15 h)^2 px)
  // ponytail: a fixed soft edge, not measured from each glyph's sides: blurrier scans are refused
  const ringDev = ringPx.map(dev).sort((p, q) => p - q);
  const E = Math.max(1, Math.round((2 * s) / 3));
  // (a JPEG scan rings around its glyphs, a few px out: the band also takes
  // in what 95% of the pixels just past the soft edge do)
  const past = [], e0 = dilate(mask, w, h, E), e3 = dilate(mask, w, h, E + 3);
  for (let y = Z[2]; y < Z[3]; y++) for (let x = Z[0]; x < Z[1]; x++) if (e3[y * w + x] && !e0[y * w + x]) past.push(dev(y * w + x));
  past.sort((p, q) => p - q);
  const band = Math.max(3, 2 * sigma, ringDev[Math.floor(0.995 * (ringDev.length - 1))], 1.5 * (past[Math.floor(0.95 * (past.length - 1))] || 0));
  const off = (i) => Math.abs(d[i * 4] - paper[0]) > band || Math.abs(d[i * 4 + 1] - paper[1]) > band || Math.abs(d[i * 4 + 2] - paper[2]) > band;
  // (a speck: the biggest clump of off-paper pixels the ring's own paper
  // holds, leaving out any running into the zone, at most (0.15 h)^2)
  const seenR = new Uint8Array(w * h);
  let clump = 0;
  for (const i0 of ringPx) {
    if (seenR[i0] || !off(i0)) continue;
    let n = 0, inZone = false;
    seenR[i0] = 1;
    stack.push(i0);
    while (stack.length) {
      const j = stack.pop();
      n++;
      const jx = j % w, jy = (j - jx) / w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const qx = jx + dx, qy = jy + dy;
        if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
        const q = qy * w + qx;
        if (inR(Z, qx, qy)) inZone ||= off(q);
        else if (!seenR[q] && off(q)) (seenR[q] = 1), stack.push(q);
      }
    }
    if (!inZone) clump = Math.max(clump, n);
  }
  // (a speck: no bigger than the ring paper's own biggest clump of noise)
  const tiny = clump;
  // the soft edge: distance from the core, step by step out to E; a pixel
  // there is the glyph's only if it is no darker (beyond the band) than its
  // darkest neighbour one step nearer the core: ink that darkens going
  // outward is a mark of its own, inside the soft edge (refused)
  const dist = new Uint8Array(w * h).fill(255);
  let front = [];
  for (let i = 0; i < w * h; i++) if (mask[i]) (dist[i] = 0), front.push(i);
  for (let k = 1; k <= E; k++) {
    const next = [];
    for (const j of front) {
      const jx = j % w, jy = (j - jx) / w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const qx = jx + dx, qy = jy + dy;
        if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
        const q = qy * w + qx;
        if (dist[q] === 255) (dist[q] = k), next.push(q);
      }
    }
    front = next;
  }
  const own = new Uint8ClampedArray(w * h), viol = new Uint8Array(w * h);
  for (let y = Z[2]; y < Z[3]; y++) for (let x = Z[0]; x < Z[1]; x++) {
    const i = y * w + x, k = dist[i];
    if (k === 255 || !off(i)) continue;
    if (k > 0) {
      let inner = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const qx = x + dx, qy = y + dy;
        if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
        const q = qy * w + qx;
        if (dist[q] === k - 1) inner = Math.max(inner, dev(q));
      }
      // (darker by more than the band, and itself more than twice the band
      // off the paper: a lone noise pixel past the glyph's ramp is not a mark)
      if (dev(i) > inner + band && dev(i) > 2 * band) viol[i] = 1;
    }
    own[i] = 255;
  }
  {
    let big = 0;
    const seenV = new Uint8Array(w * h);
    for (let i0 = 0; i0 < w * h; i0++) {
      if (!viol[i0] || seenV[i0]) continue;
      let n = 0;
      seenV[i0] = 1;
      stack.push(i0);
      while (stack.length) {
        const j = stack.pop();
        n++;
        const jx = j % w, jy = (j - jx) / w;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const qx = jx + dx, qy = jy + dy;
          if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
          const q = qy * w + qx;
          if (viol[q] && !seenV[q]) (seenV[q] = 1), stack.push(q);
        }
      }
      big = Math.max(big, n);
    }
    if (big >= RINGK) return refuse('ring-darker');
  }
  const fill = dilate(own, w, h, 2);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!inR(Z, x, y)) fill[y * w + x] = 0;
  // the footprint: what Save itself writes for the patch (the exporter's
  // answer, its paper ring included), on the analysis grid, grown by what a
  // viewer's resampling reaches: a render at 100 dpi (the coarsest checked)
  // has pixels spanning s * 72 / 100 analysis pixels and its filter reaches a
  // neighbour, so ceil(s * 72 / 100) + 1 (4 at 216 and 300 dpi, 3 at 150)
  const plan = { kind: 'raster', u, px, s, fill };
  const patch = await patchFor(page, plan);
  if (!patch) return { why: 'no ink' };
  const sv = await savedPatch(Object.create(page, { layers: { value: [...page.layers, patch] } }), patch);
  // (what Save writes reaching past the zone, the ring at a coarse scan's
  // scale: the number is judged again in a zone that holds it all, once)
  const reach = Math.ceil((s * 72) / 100) + 1, cw = sv.rect.w / sv.w, ch = sv.rect.h / sv.h;
  let X0 = sv.w, X1 = -1, Y0 = sv.h, Y1 = -1;
  for (let Y = 0; Y < sv.h; Y++) for (let X = 0; X < sv.w; X++) if (sv.shown[Y * sv.w + X]) (X0 = Math.min(X0, X)), (X1 = Math.max(X1, X)), (Y0 = Math.min(Y0, Y)), (Y1 = Math.max(Y1, Y));
  const sx = sv.rect.x, sy = sv.rect.y;
  const over = Math.max(zoneU.x - (sx + X0 * cw), sx + (X1 + 1) * cw - zoneU.x - zoneU.w, zoneU.y - (sy + Y0 * ch), sy + (Y1 + 1) * ch - zoneU.y - zoneU.h) + (reach + 1) / s;
  if (X1 >= 0 && over > 0 && !grow) return rasterPlan(page, c, { grow: over });
  const onGrid = new Uint8ClampedArray(w * h);
  for (let Y = 0; Y < sv.h; Y++) for (let X = 0; X < sv.w; X++) {
    if (!sv.shown[Y * sv.w + X]) continue;
    // (every analysis pixel this saved pixel overlaps; one off the grid is out of the zone)
    const ux = sv.rect.x + X * cw, uy = sv.rect.y + Y * ch;
    const x0 = Math.floor(ux * s - px.x + 1e-6), x1 = Math.ceil((ux + cw) * s - px.x - 1e-6), y0 = Math.floor(uy * s - px.y + 1e-6), y1 = Math.ceil((uy + ch) * s - px.y - 1e-6);
    if (x0 < 0 || y0 < 0 || x1 > w || y1 > h) return refuse('foot-out-of-zone');
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) onGrid[y * w + x] = 255;
  }
  const foot = dilate(onGrid, w, h, reach);
  // (the footprint must lie in the zone, where the paper has been checked)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (foot[y * w + x] && !inR(Z, x, y)) return refuse('foot-out-of-zone');
  // other ink: any run of pixels off the paper outside the glyphs that
  // touches a glyph or its fill refuses the number, whatever its size; one
  // in the rest of the footprint, if it is bigger than the paper's own clumps
  const seen3 = new Uint8Array(w * h);
  for (let y = Z[2]; y < Z[3]; y++) for (let x = Z[0]; x < Z[1]; x++) {
    const i0 = y * w + x;
    if (seen3[i0] || own[i0] || !off(i0)) continue;
    let n = 0, attached = false, inFoot = false;
    seen3[i0] = 1;
    stack.push(i0);
    while (stack.length) {
      const j = stack.pop();
      n++;
      attached ||= fill[j] > 0;
      inFoot ||= foot[j] > 0;
      const jx = j % w, jy = (j - jx) / w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const qx = jx + dx, qy = jy + dy;
        if (!inR(Z, qx, qy)) continue;
        const q = qy * w + qx;
        if (own[q]) attached = true;
        else if (!seen3[q] && off(q)) (seen3[q] = 1), stack.push(q);
      }
    }
    if (attached) return refuse('paper-attached');
    if (inFoot && n > tiny) return refuse('paper-footprint');
  }
  const preview = makeCanvas(w, h);
  const pi = ctxOf(preview).createImageData(w, h);
  for (let i = 0; i < w * h; i++) if (foot[i] > 4) (pi.data[i * 4] = 230), (pi.data[i * 4 + 1] = 60), (pi.data[i * 4 + 2] = 0), (pi.data[i * 4 + 3] = 150);
  ctxOf(preview).putImageData(pi, 0, 0);
  return { ...plan, foot, preview };
}

function differs(a, b) {
  const da = ctxOf(a).getImageData(0, 0, a.width, a.height).data, db = ctxOf(b).getImageData(0, 0, b.width, b.height).data;
  let n = 0;
  for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 30 && ++n > 3) return true;
  return false;
}

// The patch for a plan, on the page as it is now (earlier patches included).
export async function patchFor(page, plan) {
  if (plan.kind === 'vector') {
    const clean = await renderWithout(page, { scale: plan.s, rect: plan.u, skip: plan.skip });
    const orig = await renderWithout(page, { scale: plan.s, rect: plan.u, skip: new Set() });
    if (!differs(orig, clean)) return null; // its glyphs weren't painted after all
    // only where the glyphs had ink (grown 2 px for their soft edges): around
    // them the page's own artwork shows through as drawn (a rule under the
    // number keeps its thickness, a neighbouring letter isn't repainted)
    const g = ctxOf(clean), W = clean.width, H = clean.height;
    const da = ctxOf(orig).getImageData(0, 0, W, H).data, db = g.getImageData(0, 0, W, H).data;
    const ink = new Uint8ClampedArray(W * H);
    for (let i = 0; i < W * H; i++) if (Math.abs(da[i * 4] - db[i * 4]) + Math.abs(da[i * 4 + 1] - db[i * 4 + 1]) + Math.abs(da[i * 4 + 2] - db[i * 4 + 2]) > 6) ink[i] = 255;
    const keep = dilate(ink, W, H, 2);
    g.save();
    g.translate(-plan.u.x * plan.s, -plan.u.y * plan.s);
    drawLayers(g, page, plan.s);
    g.restore();
    const img = g.getImageData(0, 0, W, H);
    for (let i = 0; i < W * H; i++) if (keep[i] <= 4) img.data[i * 4 + 3] = 0;
    g.putImageData(img, 0, 0);
    return { kind: 'patch', id: uid(), ...plan.u, canvas: clean };
  }
  const region = await areaRegion(page, plan.u, plan.s);
  if (region.width !== plan.px.w || region.height !== plan.px.h) return null;
  const img = ctxOf(region).getImageData(0, 0, region.width, region.height);
  const out = fillHole(img, plan.fill).image;
  // outside the mask the patch is transparent: the page shows through untouched
  for (let i = 0; i < plan.fill.length; i++) out.data[i * 4 + 3] = plan.fill[i] <= 4 ? 0 : 255;
  const c = makeCanvas(region.width, region.height);
  ctxOf(c).putImageData(out, 0, 0);
  // (clear or opaque only, at the source's scale too: Save writes it as a
  // hard 1-bit mask, nothing for a viewer to smooth)
  const l = atSourceScale(page, { kind: 'patch', id: uid(), ...plan.u, canvas: c });
  if (l.canvas !== c) {
    const g = ctxOf(l.canvas), im = g.getImageData(0, 0, l.canvas.width, l.canvas.height);
    for (let i = 3; i < im.data.length; i += 4) im.data[i] = im.data[i] >= 128 ? 255 : 0;
    g.putImageData(im, 0, 0);
  }
  return l;
}

// Erase the chosen candidates in one undo step, as one queued edit of `doc`.
// Each one is bound to its page object and the page's [layers, objects] when
// it was found: a page that has gone or changed since is left alone. Whether
// a number's text leaves the file is Save's own answer (exporter,
// hiddenGlyphs) with the page's new patches in place: removed (all its
// glyphs, and any copy of it, go), textStays (erased on the page, still in
// the text). If Save would take any other glyph of the page with them, that
// page's patches are taken back (refused). Also counted: changed, refused.
export async function removeCandidates(ctx, doc, cands, { onProgress } = {}) {
  const byPage = new Map();
  for (const c of cands) (byPage.get(c.pg) || byPage.set(c.pg, []).get(c.pg)).push(c);
  const r = { removed: 0, textStays: 0, changed: 0, refused: 0, pages: 0 };
  const shared = new Map(); // source key -> its pdf-lib document (read once)
  await ctx.mutate(async () => {
    // (owned by `doc`: it runs against that document even behind another tab)
    ctx.history().push();
    try {
      let k = 0;
      for (const [page, list] of byPage) {
        onProgress?.(++k, byPage.size);
        const snapOk = doc.pages.includes(page) && list.every((c) => c.snap.layers === page.layers && c.snap.objects === page.objects);
        if (!snapOk) {
          r.changed += list.length;
          continue;
        }
        const before = page.layers, done = [];
        for (const c of list) {
          const p = c.plan?.kind ? await patchFor(page, c.plan) : null;
          if (!p) {
            r.refused++;
            continue;
          }
          page.layers = [...page.layers, p]; // the next patch on this page is drawn over this one
          done.push(c);
        }
        if (!done.length) continue;
        // Save's answer, glyph by glyph
        const answer = page.source.type === 'pdf' ? await saveDrops(page) : Object.assign(() => true, { others: () => false });
        // only the numbers' own glyphs and their copies may go; text that lies
        // over a pixel find without spelling it (c.over) is someone else's
        const mine = new Set(done.flatMap((c) => [...(c.glyphs || []), ...(c.copies || [])]).map((g) => `${g.op}:${g.j}`));
        if (answer.others(mine)) {
          page.layers = before;
          r.refused += done.length;
          continue;
        }
        // what Save drops it may still be unable to take out of the file (a
        // form nested too deep, an operator split between streams): Save says
        // so; a page where it might is saved alone, as a trial, and asked
        // ponytail: per page, so every number on such a page counts as staying; per glyph if pages with several numbers there matter
        const ownKeys = new Set(done.flatMap((c) => c.glyphs || []).map((g) => `${g.op}:${g.j}`));
        const stuck = page.source.type === 'pdf' && (answer.deep(ownKeys) || ((answer.inForm(ownKeys) || (await splitContent(doc, page, shared))) && (await leftInText(doc, page)) > 0));
        // and whatever text Save leaves in the number's strip: any number
        // token there with its value counts it as still present
        const all = page.source.type === 'pdf' ? await pageGlyphs(page) : [];
        for (const c of done) {
          const text = [...(c.glyphs || []), ...(c.copies || []), ...(c.over || [])].filter((g) => g.ch && !/^\s+$/.test(g.ch));
          if (!stuck && text.every((g) => answer(g)) && !numberLeft(page, all, c, (g) => !answer(g))) r.removed++;
          else r.textStays++;
        }
        r.pages++;
        if (ctx.app.views.has(page)) ctx.refresh(page);
      }
    } catch (err) {
      ctx.history().revertLast();
      throw err;
    }
    if (!r.removed && !r.textStays) ctx.history().revertLast();
  }, { doc });
  return r;
}

// Which glyphs of `page` Save drops with its layers as they are now:
// answer(glyph) -> true when Save drops it; answer.others(keys) -> true when
// Save would drop any glyph whose `${op}:${j}` isn't in `keys`.
async function saveDrops(page) {
  const boxes = await textOpBoxes(page);
  const hidden = await hiddenGlyphs(page, boxes);
  const byOp = new Map(boxes.map((b) => [b.op, b]));
  const answer = (g) => {
    const v = hidden.get(byOp.get(g.op));
    return v === true || (!!v?.keep && v.keep[g.j] === false);
  };
  answer.others = (keys) => {
    for (const [b, v] of hidden) {
      const n = (b.glyph || []).filter(Boolean).length;
      for (let j = 0; j < n; j++) {
        if (!(v === true || v.keep?.[j] === false) || keys.has(`${b.op}:${j}`)) continue;
        const u = b.uni?.[glyphElement(b, j)];
        if (!(u && /^\s+$/.test(u))) return true; // (a space going is no loss)
      }
    }
    return false;
  };
  // whether any of these glyphs Save drops sits in a form, or in one nested
  // deeper than Save rewrites
  const dropped = (keys, f) => boxes.some((b) => f(b) && (b.glyph || []).filter(Boolean).some((_, j) => keys.has(`${b.op}:${j}`) && answer({ op: b.op, j })));
  answer.inForm = (keys) => dropped(keys, (b) => b.form >= 0);
  answer.deep = (keys) => dropped(keys, (b) => b.ord < 0);
  return answer;
}

// whether Save may be unable to rewrite a page's own content: it comes in
// more than one stream (an operator may be split between them), or holds
// image data Save can't read to its end (contentOps, Save's own reader)
async function splitContent(doc, page, shared) {
  const key = page.source.key;
  if (!shared.has(key)) shared.set(key, loadShared(doc.sources.find((x) => x.key === key).bytes).catch(() => null));
  const pdf = await shared.get(key);
  const pg = pdf?.getPages()[page.index];
  if (!pg) return true;
  const c = pg.node.Contents();
  if (c instanceof PDFArray && c.size() > 1) return true;
  try {
    const st = c instanceof PDFArray ? pdf.context.lookup(c.get(0)) : c;
    if (!(st instanceof PDFStream)) return false;
    let txt = '';
    for (const b of decodePDFRawStream(st).decode()) txt += String.fromCharCode(b);
    return contentOps(txt).unreadable != null;
  } catch {
    return true;
  }
}

// How many erased characters a save of `page` (alone, as it is now) leaves in
// its text: Save's own count (Infinity if it leaves the page's text as it was)
async function leftInText(doc, page) {
  const warnings = [];
  await exportPdf(Object.create(doc, { pages: { value: [page] } }), { warnings });
  if (warnings.some((w) => /original text was left unchanged|saved as (a picture|pictures)|left out of/.test(w))) return Infinity;
  const m = warnings.map((w) => LEFT_IN_TEXT.exec(w)).find(Boolean);
  return m ? +m[1] : 0;
}
// the TJ element of an op's j-th glyph
function glyphElement(b, j) {
  for (let k = 0, n = -1; k < b.glyph.length; k++) if (b.glyph[k] && ++n === j) return k;
  return -1;
}
