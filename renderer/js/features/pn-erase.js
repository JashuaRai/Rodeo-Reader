// Removing found page numbers exactly, or not at all.
// Vector text: the patch is the area drawn without exactly the number's
// glyphs (other glyphs of the same operator stay painted), and Save drops
// those glyphs and only those (exporter: a glyph goes when its ink box is
// fully under the patch). A plan that would make Save drop any other glyph,
// or that Save can't carry out, is refused or reported.
// Scans: only ink connected to the number's own strokes inside its box is
// filled; a number whose strokes run into other marks is refused.
import { renderWithout, textOpBoxes } from '../pdfengine.js';
import { hiddenGlyphs } from '../exporter.js';
import { areaRegion, drawLayers, rasterInfo, atSourceScale } from '../render.js';
import { makeCanvas, ctxOf, otsu, dilate, fillHole } from '../raster.js';
import { uid } from '../model.js';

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

// Plan for scanned ink (OCR lines, or invisible OCR text over a scan):
// { kind: 'raster', u, px, s, fill (mask, w*h), preview (canvas) }
// or { why }.
export async function rasterPlan(page, c) {
  await rasterInfo(page);
  const s = page.workScale;
  const h0 = c.h;
  const { px, u } = snap(page, { x: c.x - h0, y: c.y - h0, w: c.w + 2 * h0, h: c.h + 2 * h0 }, s);
  const region = await areaRegion(page, u, s);
  const img = ctxOf(region).getImageData(0, 0, region.width, region.height);
  const { width: w, height: h, data: d } = img;
  const luma = (i) => 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  // the box (OCR boxes can clip a stroke: a little past it); the number's own
  // strokes may reach a fifth of its height past that, no further, or they
  // touch something else (measured on Bensonhurst: every refusal was the
  // number's own strokes 1 to 9 pt past a too-tight box)
  const m = Math.max(2, Math.round(0.12 * h0 * s)), tol = Math.max(1, Math.round(0.2 * h0 * s));
  const bx0 = clamp(Math.round(c.x * s - px.x) - m, 0, w), bx1 = clamp(Math.round((c.x + c.w) * s - px.x) + m, 0, w);
  const by0 = clamp(Math.round(c.y * s - px.y) - m, 0, h), by1 = clamp(Math.round((c.y + c.h) * s - px.y) + m, 0, h);
  const hist = new Uint32Array(256);
  let tot = 0;
  for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++) hist[Math.round(luma(y * w + x))]++, tot++;
  if (!tot) return { why: 'no ink' };
  let lo = 255, hi = 0;
  for (let i = 0; i < 256; i++) if (hist[i]) (lo = Math.min(lo, i)), (hi = i);
  if (hi - lo < 60) return { why: 'no ink' };
  const thr = otsu(hist, tot);
  const ink = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (luma(i) <= thr) ink[i] = 1;
  // The ink in its box, as connected (8 ways) pieces. Every piece must be the
  // number's own: wholly inside the box (a stroke may reach a fifth of its
  // height past it), the colour of its ink (a red mark beside black digits
  // isn't), and not a long thin run (an underline or rule). Anything else in
  // the box and the number is left alone: refusing is safe, erasing a
  // neighbour never is.
  const mask = new Uint8ClampedArray(w * h), stack = [], pieces = [];
  const ox0 = bx0 - tol, ox1 = bx1 + tol, oy0 = by0 - tol, oy1 = by1 + tol;
  for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++) {
    const i = y * w + x;
    if (!ink[i] || mask[i]) continue;
    const pc = { n: 0, x0: w, x1: 0, y0: h, y1: 0, out: false };
    mask[i] = 255;
    stack.push(i);
    while (stack.length) {
      const j = stack.pop(), jx = j % w, jy = (j - jx) / w;
      pc.n++;
      (pc.x0 = Math.min(pc.x0, jx)), (pc.x1 = Math.max(pc.x1, jx)), (pc.y0 = Math.min(pc.y0, jy)), (pc.y1 = Math.max(pc.y1, jy));
      if (jx < ox0 || jx >= ox1 || jy < oy0 || jy >= oy1 || jx === 0 || jy === 0 || jx === w - 1 || jy === h - 1) pc.out = true;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const qx = jx + dx, qy = jy + dy;
        if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
        const q = qy * w + qx;
        if (ink[q] && !mask[q]) (mask[q] = 255), stack.push(q);
      }
    }
    pieces.push(pc);
  }
  if (!pieces.length) return { why: 'no ink' };
  const other = "other marks are inside the number's area";
  const crossing = pieces.find((pc) => pc.out);
  // (how far past the box, in units, the joined ink runs: for the record)
  if (crossing) return { why: other, reach: { left: (bx0 - crossing.x0) / s, right: (crossing.x1 + 1 - bx1) / s, up: (by0 - crossing.y0) / s, down: (crossing.y1 + 1 - by1) / s, h: h0 } };
  // colour, pixel by pixel (a mark can touch a digit and join its piece)
  const chromaAt = (i) => Math.max(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]) - Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
  const cs = [];
  for (let i = 0; i < w * h; i++) if (mask[i]) cs.push(chromaAt(i));
  cs.sort((a, b) => a - b);
  const typical = cs[cs.length >> 1], odd = cs.filter((v) => Math.abs(v - typical) > 60).length;
  // (a few pixels: a mark mostly drawn over by a digit still shows a corner)
  if (odd > 5) return { why: other };
  const long = 0.8 * h0 * s;
  if (pieces.some((pc) => { const pw = pc.x1 - pc.x0 + 1, ph = pc.y1 - pc.y0 + 1; return (pw > long && pw >= 6 * ph) || (ph > long && ph >= 6 * pw); })) return { why: other };
  // a little wider for the soft edge, never onto other ink or its edge
  const fill = dilate(mask, w, h, Math.max(2, Math.round(s * 0.8))); // (the anti-aliased edge too)
  const theirs = new Uint8ClampedArray(w * h);
  for (let i = 0; i < w * h; i++) if (ink[i] && !mask[i]) theirs[i] = 255;
  const near = dilate(theirs, w, h, 1);
  for (let i = 0; i < w * h; i++) if (near[i] && !mask[i]) fill[i] = 0;
  const preview = makeCanvas(w, h);
  const pi = ctxOf(preview).createImageData(w, h);
  for (let i = 0; i < w * h; i++) if (fill[i] > 4) (pi.data[i * 4] = 230), (pi.data[i * 4 + 1] = 60), (pi.data[i * 4 + 2] = 0), (pi.data[i * 4 + 3] = 150);
  ctxOf(preview).putImageData(pi, 0, 0);
  return { kind: 'raster', u, px, s, fill, preview };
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
    const g = ctxOf(clean);
    g.save();
    g.translate(-plan.u.x * plan.s, -plan.u.y * plan.s);
    drawLayers(g, page, plan.s);
    g.restore();
    return { kind: 'patch', id: uid(), ...plan.u, canvas: clean };
  }
  const region = await areaRegion(page, plan.u, plan.s);
  if (region.width !== plan.px.w || region.height !== plan.px.h) return null;
  const img = ctxOf(region).getImageData(0, 0, region.width, region.height);
  const out = fillHole(img, plan.fill).image;
  // outside the mask the patch is transparent: the page shows through untouched
  for (let i = 0; i < plan.fill.length; i++) if (plan.fill[i] <= 4) out.data[i * 4 + 3] = 0;
  const c = makeCanvas(region.width, region.height);
  ctxOf(c).putImageData(out, 0, 0);
  return atSourceScale(page, { kind: 'patch', id: uid(), ...plan.u, canvas: c });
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
        const answer = page.source.type === 'pdf' ? await saveDrops(page) : () => true;
        const mine = new Set(done.flatMap((c) => [...(c.glyphs || []), ...(c.copies || [])]).map((g) => `${g.op}:${g.j}`));
        if (answer.others(mine)) {
          page.layers = before;
          r.refused += done.length;
          continue;
        }
        for (const c of done) {
          const text = [...(c.glyphs || []), ...(c.copies || [])].filter((g) => g.ch && !/^\s+$/.test(g.ch));
          if (text.every((g) => answer(g))) r.removed++;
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
  return answer;
}
// the TJ element of an op's j-th glyph
function glyphElement(b, j) {
  for (let k = 0, n = -1; k < b.glyph.length; k++) if (b.glyph[k] && ++n === j) return k;
  return -1;
}
