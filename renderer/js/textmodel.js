// Finding text on a page (PDF text layer or OCR) and turning it into an
// editable text object that matches the original font, size, color and spacing.
import { textContent, baseViewport, textOpBoxes, renderRegion, renderWithout, Util, OPS } from './pdfengine.js';
import { pdfFontStyle, familyStyle, matchScannedFont, measure, cssFont, preloadFonts } from './fonts.js';
import { workRegion, renderPristine, layoutText, withBox, drawLayers } from './render.js';
import { makeCanvas, ctxOf, otsu, dilate, fillHole, hex } from './raster.js';
import { uid } from './model.js';

const median = (arr) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

// ---------- PDF text layer ----------
async function vectorLines(page) {
  if (page.source.type !== 'pdf') return [];
  const tc = await textContent(page.pdfPage);
  const vp = baseViewport(page.pdfPage);
  const items = [];
  for (const it of tc.items) {
    if (!('str' in it) || !it.str) continue;
    const tx = Util.transform(vp.transform, it.transform);
    const size = Math.hypot(tx[2], tx[3]);
    const angle = Math.atan2(tx[1], tx[0]);
    if (size < 1 || Math.abs(angle) > 0.035) continue; // horizontal text only
    const st = tc.styles[it.fontName] || {};
    items.push({
      str: it.str,
      x: tx[4],
      base: tx[5],
      size,
      w: it.width,
      font: it.fontName,
      asc: st.ascent > 0.3 && st.ascent < 1.3 ? st.ascent : 0.85,
      desc: st.descent < 0 && st.descent > -0.6 ? -st.descent : 0.22,
    });
  }
  if (!items.some((i) => i.str.trim())) return [];
  // 1) baseline bands
  items.sort((a, b) => a.base - b.base);
  const bands = [];
  for (const it of items) {
    const b = bands[bands.length - 1];
    if (b && Math.abs(it.base - b.base) < 0.3 * Math.min(it.size, b.size)) b.items.push(it);
    else bands.push({ base: it.base, size: it.size, items: [it] });
  }
  // 2) split bands into line segments at big horizontal gaps
  const lines = [];
  for (const band of bands) {
    band.items.sort((a, b) => a.x - b.x);
    let cur = null;
    for (const it of band.items) {
      // whitespace items can span whole table gaps; they only hint at spaces
      if (!it.str.trim()) continue;
      const gap = cur ? it.x - cur.x1 : 0;
      if (!cur || gap > 1.6 * Math.max(it.size, cur.size) || gap < -0.5 * it.size) {
        if (cur) lines.push(cur);
        cur = { items: [], x0: it.x, x1: it.x, size: it.size };
      }
      cur.items.push(it);
      cur.x1 = Math.max(cur.x1, it.x + it.w);
      cur.size = Math.max(cur.size, it.size);
    }
    if (cur) lines.push(cur);
  }
  return lines
    .map((seg) => {
      const runs = [];
      let prevEnd = null;
      for (const it of seg.items) {
        let str = it.str;
        const r = runs[runs.length - 1];
        if (prevEnd !== null && it.x - prevEnd > 0.12 * it.size && r && !/\s$/.test(r.text) && !/^\s/.test(str)) str = ' ' + str;
        if (r && r.font === it.font && Math.abs(r.size - it.size) < 0.01) {
          r.text += str;
          r.w = it.x + it.w - r.x;
        } else {
          runs.push({ text: str, font: it.font, size: it.size, x: it.x, w: it.w });
        }
        prevEnd = it.x + it.w;
      }
      // trim leading/trailing whitespace runs
      while (runs.length && !runs[runs.length - 1].text.trim()) runs.pop();
      while (runs.length && !runs[0].text.trim()) runs.shift();
      if (!runs.length) return null;
      runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/\s+$/, '');
      runs[0].text = runs[0].text.replace(/^\s+/, '');
      const counts = new Map();
      for (const r of runs) counts.set(r.font, (counts.get(r.font) || 0) + r.text.length);
      const domFont = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
      const base = median(seg.items.map((i) => i.base));
      const asc = Math.max(...seg.items.map((i) => i.asc));
      const desc = Math.max(...seg.items.map((i) => i.desc));
      return {
        id: uid(),
        source: 'vector',
        text: runs.map((r) => r.text).join(''),
        runs,
        domFont,
        x: runs[0].x,
        w: runs[runs.length - 1].x + runs[runs.length - 1].w - runs[0].x,
        baseline: base,
        size: seg.size,
        asc,
        desc,
        top: base - seg.size * asc,
        bottom: base + seg.size * desc,
      };
    })
    .filter(Boolean);
}

// Drop lines whose glyphs aren't actually painted (OCR'd scans have invisible text).
async function visibleOnly(page, lines) {
  const s = 1;
  const full = await renderPristine(page, s);
  const none = await renderRegion(page.pdfPage, { scale: s, filter: (i, ol) => ol.fnArray[i] !== OPS.showText });
  const W = full.width, H = full.height;
  const a = ctxOf(full).getImageData(0, 0, W, H).data;
  const b = ctxOf(none).getImageData(0, 0, W, H).data;
  return lines.filter((ln) => {
    const x0 = Math.max(0, Math.floor(ln.x)), x1 = Math.min(W, Math.ceil(ln.x + ln.w));
    const y0 = Math.max(0, Math.floor(ln.top)), y1 = Math.min(H, Math.ceil(ln.bottom));
    let diff = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 4;
      if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 30) diff++;
    }
    return diff >= Math.max(2, (x1 - x0) * (y1 - y0) * 0.01);
  });
}

// ---------- OCR ----------
async function ocrLines(app, page) {
  const ws = page.workScale;
  const W = Math.round(page.width * ws), H = Math.round(page.height * ws);
  const k = Math.min(1, 3600 / Math.max(W, H));
  const comp = await workRegion(page, { x: 0, y: 0, w: W, h: H });
  const c = makeCanvas(W * k, H * k);
  c.getContext('2d').drawImage(comp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const res = await window.host.ocr(new Uint8Array(await blob.arrayBuffer()));
  const U = (v, total) => v * total; // normalized -> units
  return res.lines
    .filter((l) => l.text.trim())
    .map((l) => {
      const x = U(l.x, page.width), y = U(l.y, page.height), w = U(l.w, page.width), h = U(l.h, page.height);
      const q = l.quad;
      const angle = Math.atan2((q[3] - q[1]) * page.height, (q[2] - q[0]) * page.width);
      return {
        id: uid(),
        source: 'ocr',
        text: l.text,
        x, w,
        top: y,
        bottom: y + h,
        size: h * 0.72,
        baseline: y + h * 0.8,
        angle,
        words: l.words,
        domFont: 'ocr',
      };
    });
}

// ---------- grouping ----------
// Chain each line to the nearest compatible line below it, then split chains
// where the gap jumps (paragraph breaks) so a block has one line spacing.
const NUMERIC = /^[\s$€£¥\d.,%()+\-–:/#*]+$/;
function compatible(a, b) {
  if (a.source !== b.source || a.domFont !== b.domFont) return false;
  // columns of amounts are edited cell by cell
  if (NUMERIC.test(a.text) || NUMERIC.test(b.text)) return false;
  const size = Math.max(a.size, b.size);
  if (Math.abs(a.size - b.size) > 0.15 * size) return false;
  const gap = b.baseline - a.baseline;
  if (gap < 0.8 * size || gap > 2.3 * size) return false;
  const overlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  if (overlap < Math.min(a.w, b.w) * 0.3) return false;
  const leftOk = Math.abs(a.x - b.x) < 4 * size;
  const rightOk = Math.abs(a.x + a.w - (b.x + b.w)) < 0.5 * size;
  const centerOk = Math.abs(a.x + a.w / 2 - (b.x + b.w / 2)) < 0.5 * size;
  return leftOk || rightOk || centerOk;
}

function groupBlocks(lines) {
  const sorted = [...lines].sort((a, b) => a.baseline - b.baseline || a.x - b.x);
  const next = new Map(), prev = new Map();
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    let best = null;
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j];
      if (b.baseline - a.baseline > 2.3 * Math.max(a.size, b.size)) break;
      if (prev.has(b) || !compatible(a, b)) continue;
      // nothing else may sit between them in the same column
      if (best && b.baseline - a.baseline >= best.baseline - a.baseline) continue;
      best = b;
    }
    if (best) {
      next.set(a, best);
      prev.set(best, a);
    }
  }
  const blocks = [];
  for (const ln of sorted) {
    if (prev.has(ln)) continue;
    const chain = [ln];
    while (next.has(chain[chain.length - 1])) chain.push(next.get(chain[chain.length - 1]));
    const gaps = chain.slice(1).map((l, i) => l.baseline - chain[i].baseline);
    const minGap = Math.min(...gaps);
    let cur = [chain[0]];
    for (let i = 1; i < chain.length; i++) {
      if (gaps[i - 1] > minGap * 1.3) {
        blocks.push({ lines: cur });
        cur = [];
      }
      cur.push(chain[i]);
    }
    blocks.push({ lines: cur });
  }
  for (const b of blocks) {
    b.align = detectAlign(b, lines);
    for (const l of b.lines) l.block = b;
  }
  return blocks;
}

function detectAlign(b, all) {
  const L = b.lines;
  const near = (a, c, t) => Math.abs(a - c) < t;
  const size = L[0].size;
  if (L.length > 1) {
    const rest = L.slice(1);
    const lefts = rest.every((l) => near(l.x, rest[0].x, 0.5));
    const rights = L.every((l) => near(l.x + l.w, L[0].x + L[0].w, 0.8));
    const centers = L.every((l) => near(l.x + l.w / 2, L[0].x + L[0].w / 2, 0.8));
    const firstLeft = near(L[0].x, L[1].x, 0.5);
    if (rights && (!lefts || !firstLeft)) return 'right';
    if (lefts && L.length > 2) return 'left';
    if (centers && !lefts) return 'center';
    return 'left';
  }
  const ln = L[0];
  const neighbors = all.filter((o) => o !== ln && Math.abs(o.baseline - ln.baseline) < 6 * size && Math.abs(o.baseline - ln.baseline) > 0.5 * size);
  const sameLeft = neighbors.some((o) => near(o.x, ln.x, 0.6));
  const sameRight = neighbors.some((o) => near(o.x + o.w, ln.x + ln.w, 0.6) && !near(o.x, ln.x, 2));
  if (sameRight && !sameLeft) return 'right';
  return 'left';
}

export async function getTextModel(app, page, { ocr = false } = {}) {
  if (!page._textModel) {
    let lines = await vectorLines(page);
    if (lines.length) lines = await visibleOnly(page, lines);
    page._textModel = { lines, blocks: groupBlocks(lines), ocrDone: false };
  }
  const m = page._textModel;
  if (ocr && !m.ocrDone) {
    const o = (await ocrLines(app, page)).filter(
      (ol) => !m.lines.some((vl) => vl.x < ol.x + ol.w && ol.x < vl.x + vl.w && vl.top < ol.bottom && ol.top < vl.bottom),
    );
    m.lines = [...m.lines, ...o];
    m.blocks = groupBlocks(m.lines);
    m.ocrDone = true; // only after success, so a failed OCR can be retried
  }
  return m;
}

// Lines erased by a previous edit (or largely covered by patches) can't be hit again.
export function isConsumed(page, ln) {
  const area = ln.w * (ln.bottom - ln.top);
  for (const l of page.layers) {
    if (l.srcLines?.includes(ln.id)) return true;
    const ix = Math.min(l.x + l.w, ln.x + ln.w) - Math.max(l.x, ln.x);
    const iy = Math.min(l.y + l.h, ln.bottom) - Math.max(l.y, ln.top);
    if (ix > 0 && iy > 0 && (ix * iy) / area > 0.5 && !l.srcLines) return true;
  }
  return false;
}

export function hitLine(page, model, ux, uy) {
  let best = null, bestD = Infinity;
  for (const ln of model.lines) {
    const pad = ln.size * 0.15;
    if (ux < ln.x - pad || ux > ln.x + ln.w + pad || uy < ln.top - pad || uy > ln.bottom + pad) continue;
    const d = Math.abs(uy - (ln.top + ln.bottom) / 2);
    if (d < bestD && !isConsumed(page, ln)) {
      best = ln;
      bestD = d;
    }
  }
  return best;
}

// ---------- building the editable object ----------
function lumaOf(d, i) {
  return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
}

function snapRect(x, y, w, h, ws, W, H) {
  const x0 = Math.max(0, Math.floor(x * ws)), y0 = Math.max(0, Math.floor(y * ws));
  const x1 = Math.min(W, Math.ceil((x + w) * ws)), y1 = Math.min(H, Math.ceil((y + h) * ws));
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

function spacingFor(text, style, targetW, justified = false) {
  const measured = measure(text, style);
  const extra = targetW - measured;
  const n = [...text].length;
  const spaces = (text.match(/ /g) || []).length;
  const size = style.size;
  if (Math.abs(extra) < 0.01 * size * Math.max(1, n / 10)) return {};
  // stretched spaces only happen in justified paragraphs; elsewhere it's tracking
  if (justified && spaces && extra > 0 && extra / spaces < 0.8 * size) return { wordSpacing: extra / spaces };
  const s = extra / n;
  if (Math.abs(s) > 0.2 * size) return {};
  return { spacing: s };
}

// Each text op belongs to the vector line whose middle is closest to it.
function opsForLines(ops, lines, allLines) {
  const mine = new Set(lines);
  const skip = new Set();
  for (const b of ops) {
    const cy = (b.y0 + b.y1) / 2;
    let best = null, bd = Infinity;
    for (const ln of allLines) {
      if (ln.source !== 'vector' || b.x1 <= ln.x - 0.2 * ln.size || b.x0 >= ln.x + ln.w + 0.2 * ln.size) continue;
      if (b.y1 - b.y0 > 3 * ln.size) continue;
      const d = Math.abs(cy - (ln.top + ln.bottom) / 2);
      if (d < bd) { bd = d; best = ln; }
    }
    if (best && mine.has(best) && bd < best.size) skip.add(b.op);
  }
  return skip;
}

async function vectorEdit(page, lines, allLines, justified) {
  const ws = page.workScale;
  const W = Math.round(page.width * ws), H = Math.round(page.height * ws);
  const ops = await textOpBoxes(page);
  const skipAll = opsForLines(ops, lines, allLines);
  const pristine = await renderPristine(page, ws);
  const patches = [];
  const outLines = [];
  for (const ln of lines) {
    const pad = 0.2 * ln.size;
    const top = ln.baseline - ln.size * Math.max(ln.asc, 0.95);
    const bottom = ln.baseline + ln.size * Math.max(ln.desc, 0.3);
    const r = snapRect(ln.x - pad, top, ln.w + 2 * pad, bottom - top, ws, W, H);
    // skip the glyphs of every line being edited, or overlapping patches
    // would paint the other edited lines back in
    const skip = skipAll;
    const clean = await renderWithout(page, { scale: ws, rect: { x: r.x / ws, y: r.y / ws, w: r.w / ws, h: r.h / ws }, skip });
    // sample each run's color where the glyphs were
    const cctx = ctxOf(clean);
    const pd = ctxOf(pristine).getImageData(r.x, r.y, r.w, r.h).data;
    const cd = cctx.getImageData(0, 0, r.w, r.h).data;
    const runs = [];
    for (const run of ln.runs) {
      const base = await pdfFontStyle(page, run.font);
      const rx0 = Math.max(0, Math.floor((run.x - r.x / ws) * ws)), rx1 = Math.min(r.w, Math.ceil((run.x + run.w) * ws - r.x));
      let maxD = 0;
      for (let y = 0; y < r.h; y++) for (let x = rx0; x < rx1; x++) {
        const i = (y * r.w + x) * 4;
        maxD = Math.max(maxD, Math.abs(pd[i] - cd[i]) + Math.abs(pd[i + 1] - cd[i + 1]) + Math.abs(pd[i + 2] - cd[i + 2]));
      }
      let sr = 0, sg = 0, sb = 0, n = 0;
      for (let y = 0; y < r.h; y++) for (let x = rx0; x < rx1; x++) {
        const i = (y * r.w + x) * 4;
        const d = Math.abs(pd[i] - cd[i]) + Math.abs(pd[i + 1] - cd[i + 1]) + Math.abs(pd[i + 2] - cd[i + 2]);
        if (d >= maxD * 0.8 && d > 20) {
          sr += pd[i]; sg += pd[i + 1]; sb += pd[i + 2]; n++;
        }
      }
      const style = { ...base, size: run.size, color: n ? hex(sr / n, sg / n, sb / n) : '#000000' };
      // same glyph outline as the original (fill+stroke text looks heavier)
      const runOps = ops.filter((b) => skipAll.has(b.op) && b.x1 > run.x && b.x0 < run.x + run.w && Math.abs((b.y0 + b.y1) / 2 - (ln.top + ln.bottom) / 2) < ln.size);
      const stroke = Math.max(0, ...runOps.map((b) => b.stroke || 0));
      if (stroke > 0) style.stroke = stroke;
      Object.assign(style, spacingFor(run.text, style, run.w, justified));
      runs.push({ text: run.text, style });
    }
    // earlier edits in this area still apply on top of the cleaned background
    cctx.save();
    cctx.translate(-r.x, -r.y);
    drawLayers(cctx, page, ws);
    cctx.restore();
    patches.push({ kind: 'patch', id: uid(), x: r.x / ws, y: r.y / ws, w: r.w / ws, h: r.h / ws, canvas: clean, srcLines: [ln.id] });
    outLines.push({ ln, runs });
  }
  return { patches, outLines, softness: 0 };
}

// Scanned / image text: find the ink, match a font, inpaint the ink away.
async function rasterEdit(page, lines) {
  await preloadFonts();
  const ws = page.workScale;
  const W = Math.round(page.width * ws), H = Math.round(page.height * ws);
  const patches = [];
  const outLines = [];
  let softSum = 0;
  for (const ln of lines) {
    const lh = ln.bottom - ln.top;
    const r = snapRect(ln.x - 0.15 * lh, ln.top - 0.3 * lh, ln.w + 0.3 * lh, lh * 1.6, ws, W, H);
    const region = await workRegion(page, r);
    const rctx = ctxOf(region);
    const img = rctx.getImageData(0, 0, r.w, r.h);
    const d = img.data;
    // line box inside the region (work px)
    const bx0 = Math.max(0, Math.round(ln.x * ws - r.x) - 2), bx1 = Math.min(r.w, Math.round((ln.x + ln.w) * ws - r.x) + 2);
    const by0 = Math.max(0, Math.round(ln.top * ws - r.y) - 2), by1 = Math.min(r.h, Math.round(ln.bottom * ws - r.y) + 2);
    const hist = new Uint32Array(256);
    let tot = 0;
    for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++) {
      hist[Math.round(lumaOf(d, (y * r.w + x) * 4))]++;
      tot++;
    }
    const thr = otsu(hist, tot);
    let below = 0;
    for (let i = 0; i <= thr; i++) below += hist[i];
    const darkInk = below < tot / 2;
    const ink = new Uint8ClampedArray(r.w * r.h);
    for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++) {
      const l = lumaOf(d, (y * r.w + x) * 4);
      if (darkInk ? l <= thr : l > thr) ink[y * r.w + x] = 255;
    }
    // metrics from the ink
    const rows = new Float32Array(r.h), cols = new Float32Array(r.w);
    for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) if (ink[y * r.w + x]) { rows[y]++; cols[x]++; }
    const maxRow = Math.max(...rows);
    let left = bx0, right = bx1 - 1;
    while (left < right && !cols[left]) left++;
    while (right > left && !cols[right]) right--;
    let capTop = by0;
    while (capTop < by1 && rows[capTop] < maxRow * 0.08) capTop++;
    // baseline = bottom of the densest band (x-height band)
    let peak = 0;
    for (let y = 0; y < r.h; y++) if (rows[y] > rows[peak]) peak = y;
    let baseline = peak;
    while (baseline < by1 - 1 && rows[baseline + 1] > maxRow * 0.3) baseline++;
    baseline += 1;
    const match = matchScannedFont(ink, r.w, r.h, ln.text, { left, right: right + 1, baseline, inkTop: capTop });
    const famStyle = match ? familyStyle(match.family, match.bold) : familyStyle('Helvetica');
    const size = match ? match.sizePx / ws : ln.size;
    // ink color: the darkest (or lightest) 40% of ink pixels
    const vals = [];
    for (let i = 0; i < ink.length; i++) if (ink[i]) vals.push(i);
    vals.sort((a, b) => (darkInk ? 1 : -1) * (lumaOf(d, a * 4) - lumaOf(d, b * 4)));
    const core = vals.slice(0, Math.max(1, Math.round(vals.length * 0.4)));
    let cr = 0, cg = 0, cb = 0;
    for (const i of core) { cr += d[i * 4]; cg += d[i * 4 + 1]; cb += d[i * 4 + 2]; }
    const color = core.length ? hex(cr / core.length, cg / core.length, cb / core.length) : '#000000';
    // softness: compare blurred renders against the scan's ink coverage
    const soft = edgeSigma(d, ink, r.w, r.h, bx0, bx1, by0, by1);
    softSum += soft / ws;
    // erase: dilated ink, feathered
    const fill = dilate(ink, r.w, r.h, Math.max(2, Math.round(ws * 0.6)));
    const filled = fillHole(img, fill).image;
    const pc = makeCanvas(r.w, r.h);
    ctxOf(pc).putImageData(filled, 0, 0);
    patches.push({ kind: 'patch', id: uid(), x: r.x / ws, y: r.y / ws, w: r.w / ws, h: r.h / ws, canvas: pc, srcLines: [ln.id] });
    const style = { ...famStyle, size, color };
    const fixedLn = { ...ln, x: (r.x + left) / ws, baseline: (r.y + baseline) / ws, w: (right + 1 - left) / ws };
    // nudge x so the rendered ink starts where the scanned ink started
    const mctx = makeCanvas(4, 4).getContext('2d');
    mctx.font = cssFont(style, size * 10);
    const bearing = mctx.measureText(ln.text.trim()).actualBoundingBoxLeft / 10;
    fixedLn.x += bearing;
    outLines.push({ ln: fixedLn, runs: [{ text: ln.text.trim(), style }] });
  }
  return { patches, outLines, softness: lines.length ? softSum / lines.length : 0 };
}

// Blur of the scan, from its steepest ink edges: a Gaussian edge of contrast C
// and sigma s has peak gradient C / (s * sqrt(2 pi)).
function edgeSigma(d, ink, w, h, x0, x1, y0, y1) {
  let bgL = 0, inkL = 0, nb = 0, ni = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = y * w + x, l = lumaOf(d, i * 4);
    if (ink[i]) { inkL += l; ni++; } else { bgL += l; nb++; }
  }
  if (!ni || !nb) return 0;
  const contrast = Math.abs(bgL / nb - inkL / ni);
  const grads = [];
  for (let y = Math.max(1, y0); y < Math.min(h - 1, y1); y++) for (let x = Math.max(1, x0); x < Math.min(w - 1, x1); x++) {
    const gx = (lumaOf(d, (y * w + x + 1) * 4) - lumaOf(d, (y * w + x - 1) * 4)) / 2;
    const gy = (lumaOf(d, ((y + 1) * w + x) * 4) - lumaOf(d, ((y - 1) * w + x) * 4)) / 2;
    grads.push(Math.hypot(gx, gy));
  }
  if (!grads.length || contrast < 20) return 0;
  grads.sort((a, b) => b - a);
  const g = grads[Math.floor(grads.length * 0.01)] || grads[0];
  const sigma = contrast / (g * 2.5066);
  // canvas anti-aliasing already looks like ~0.45px of blur
  return Math.sqrt(Math.max(0, sigma * sigma - 0.45 * 0.45));
}

// Create the erase patches + the editable text object for a set of lines.
export async function buildTextEdit(page, lines) {
  const vector = lines[0].source === 'vector';
  const allLines = page._textModel?.lines || lines;
  const R = lines.map((l) => l.x + l.w), Lf = lines.map((l) => l.x);
  let looksJustified = lines.length > 2 && R.slice(0, -1).every((r) => Math.abs(r - R[0]) < 1) && Lf.slice(1).every((l) => Math.abs(l - Lf[1]) < 1);
  // equal right edges can be a coincidence; justified text has stretched spaces
  if (vector && looksJustified) {
    const ratios = [];
    for (const ln of lines.slice(0, -1)) {
      let nat = 0, sp = 0;
      for (const r of ln.runs) {
        nat += measure(r.text, { ...(await pdfFontStyle(page, r.font)), size: r.size });
        sp += (r.text.match(/ /g) || []).length;
      }
      if (sp) ratios.push((ln.w - nat) / sp / ln.size);
    }
    looksJustified = ratios.length > 0 && median(ratios) > 0.03;
  }
  const { patches, outLines, softness } = vector ? await vectorEdit(page, lines, allLines, looksJustified) : await rasterEdit(page, lines);
  const block = lines[0].block;
  const align = lines.length === (block?.lines.length || 1) ? block?.align || 'left' : 'left';
  const baselines = outLines.map((o) => o.ln.baseline);
  const gaps = baselines.slice(1).map((b, i) => b - baselines[i]);
  const size0 = outLines[0].runs[0].style.size;
  const L = gaps.length ? median(gaps) : size0 * 1.2;
  const lefts = outLines.map((o) => o.ln.x);
  const rights = outLines.map((o) => o.ln.x + o.ln.w);
  // justified paragraph: every line but the last ends at the same right edge
  const justified = looksJustified && align === 'left';
  const ax = align === 'right' ? Math.max(...rights) : align === 'center' ? (Math.min(...lefts) + Math.max(...rights)) / 2 : Math.min(...lefts);
  const obj = {
    kind: 'text',
    id: uid(),
    ax,
    y: 0,
    align,
    lineHeight: L,
    lines: outLines.map((o, i) => ({ dx: align === 'left' ? o.ln.x - ax : 0, runs: o.runs, ...(justified && i < outLines.length - 1 ? { jw: o.ln.w } : {}) })),
    style: outLines[0].runs[0].style,
    softness,
    rot: 0,
    opacity: 1,
    matched: true,
  };
  const lay = layoutText(obj);
  obj.y = baselines[0] - lay.baseOff;
  obj.original = JSON.stringify(obj.lines);
  return { patches, obj: withBox(obj) };
}

// New text typed onto an empty spot.
export function newTextObject(ux, uy, style) {
  const obj = {
    kind: 'text',
    id: uid(),
    ax: ux,
    y: uy - style.size * 0.9,
    align: 'left',
    lineHeight: style.size * 1.2,
    lines: [{ dx: 0, runs: [{ text: '', style }] }],
    style,
    softness: 0,
    rot: 0,
    opacity: 1,
  };
  obj.original = JSON.stringify(obj.lines);
  return withBox(obj);
}

// Re-solve word spacing so edited justified lines keep their original width.
export function rejustify(obj) {
  const lines = obj.lines.map((ln) => {
    if (!ln.jw) return ln;
    const runs = ln.runs.map((r) => ({ ...r, style: { ...r.style, wordSpacing: 0 } }));
    const natural = runs.reduce((w, r) => w + measure(r.text, r.style) + (r.style.spacing || 0) * [...r.text].length, 0);
    const spaces = runs.reduce((n, r) => n + (r.text.match(/ /g) || []).length, 0);
    const size = runs[0]?.style.size || 10;
    const ws = spaces ? (ln.jw - natural) / spaces : 0;
    if (!spaces || ws < -0.12 * size || ws > 1.2 * size) return { ...ln, runs };
    return { ...ln, runs: runs.map((r) => ({ ...r, style: { ...r.style, wordSpacing: ws } })) };
  });
  return { ...obj, lines };
}
