// Finding page numbering in the top and bottom margins (Remove Page Numbers).
// PDF text is read glyph by glyph from the page's own text operators (each
// glyph's unicode and box), so a match maps to exact glyphs or is refused.
// Scans without usable text are read by OCR, one margin strip at a time.
// Rule throughout: when in doubt, it's a "maybe" (unchecked), and what can't
// be mapped exactly is listed but never removed.
import { textOpBoxes, editPage, renderRegion, OPS } from '../pdfengine.js';
import { areaRegion } from '../render.js';
import { ctxOf } from '../raster.js';
import { vectorPlan } from './pn-erase.js';

export const STRIP = 0.12; // top and bottom margins: this share of the page height
export const SLOT_NAMES = { tl: 'Top left', tc: 'Top center', tr: 'Top right', bl: 'Bottom left', bc: 'Bottom center', br: 'Bottom right' };
const inStrip = (page, y) => y < page.height * STRIP || y > page.height * (1 - STRIP);

// ---------- glyphs ----------
// Page-unit boxes of an op's glyph elements (as glyphBoxes in exporter.js):
// core = the advance from the baseline up to the ascent; ink = joined with the
// font's FontBBox and a stroke's reach (what Save checks before dropping it).
export function opGlyphBoxes(b, ink = false) {
  const { m, x, y, fs, th, asc, bbox, reach = 0 } = b.geo;
  const at = (u, v) => [u * m[0] + v * m[2] + m[4], u * m[1] + v * m[3] + m[5]];
  const out = [];
  let pen = 0;
  b.parts.forEach((p, k) => {
    const u0 = x + (pen / 1000) * fs * th;
    pen -= p;
    if (!b.glyph[k]) return;
    const u1 = x + (pen / 1000) * fs * th;
    let [ux0, ux1, vy0, vy1] = [Math.min(u0, u1), Math.max(u0, u1), y, y + asc * fs];
    if (ink) {
      const [bx0, by0, bx1, by1] = bbox || [-0.3, -0.35, (u1 - u0) / (fs * th || 1) + 0.3, 1.05];
      (ux0 = Math.min(u0 + bx0 * fs * th, u0, u1)), (ux1 = Math.max(u0 + bx1 * fs * th, u0, u1));
      (vy0 = Math.min(y + by0 * fs, y)), (vy1 = Math.max(y + by1 * fs, y + asc * fs));
    }
    const pts = [at(ux0, vy0), at(ux1, vy0), at(ux0, vy1), at(ux1, vy1)];
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const r = ink ? reach : 0;
    out.push({ x0: Math.min(...xs) - r, x1: Math.max(...xs) + r, y0: Math.min(...ys) - r, y1: Math.max(...ys) + r });
  });
  return out;
}

// Every glyph of a PDF page: { ch, op, k, core, ink, tr, size, horizontal,
// saveable }. `saveable`: the exporter can rewrite that op (it drops glyphs
// only from the page content and first-level forms, see rewriteContent).
// `bad` is set when the op list doesn't line up with the boxes (refuse all).
export async function pageGlyphs(page) {
  if (page.source.type !== 'pdf') return Object.assign([], { boxes: [] });
  const p2 = await editPage(page);
  const cached = !!p2._lsTextOps;
  const boxes = await textOpBoxes(page);
  let list = null;
  await renderRegion(p2, { scale: 1, rect: { x: 0, y: 0, w: 1, h: 1 }, filter: (i, l) => ((list = l), false) });
  // text render mode per show op: 3 and 7 paint nothing (an OCR layer)
  const tr = new Map();
  if (list) {
    let cur = 0;
    const stack = [];
    for (let i = 0; i < list.fnArray.length; i++) {
      const fn = list.fnArray[i];
      if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) stack.push(cur);
      else if ((fn === OPS.restore || fn === OPS.paintFormXObjectEnd) && stack.length) cur = stack.pop();
      else if (fn === OPS.setTextRenderingMode) cur = list.argsArray[i][0];
      else if (fn === OPS.showText) tr.set(i, cur);
    }
  }
  const out = [];
  for (const b of boxes) {
    const args = list?.argsArray[b.op]?.[0];
    if (!b.parts || !b.geo || !Array.isArray(args) || args.length !== b.parts.length) {
      out.unmapped = (out.unmapped || 0) + 1; // can't say which glyph is which: nothing in it is offered
      out.push({ ch: '', op: b.op, k: -1, core: { x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1 }, ink: { x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1 }, tr: tr.get(b.op) ?? 0, size: b.y1 - b.y0, horizontal: false, unknown: true });
      continue;
    }
    const { m } = b.geo;
    const sx = Math.hypot(m[0], m[1]), sy = Math.hypot(m[2], m[3]);
    const horizontal = Math.abs(m[1]) < 0.02 * sx && Math.abs(m[2]) < 0.02 * sy && m[0] > 0 && m[3] < 0;
    const core = opGlyphBoxes(b), ink = opGlyphBoxes(b, true);
    let j = 0;
    b.glyph.forEach((isG, k) => {
      if (!isG) return;
      const g = args[k];
      const ok = g && typeof g === 'object';
      out.push({ ch: ok ? g.unicode ?? '' : '', space: ok && !!g.isSpace, op: b.op, k, core: core[j], ink: ink[j], tr: tr.get(b.op) ?? 0, size: Math.abs(b.geo.fs) * sy, horizontal, saveable: b.ord >= 0 && b.adv != null, unknown: !ok });
      j++;
    });
  }
  out.boxes = boxes;
  // a scan of 900 pages shouldn't keep 900 op lists: drop what this made
  if (!cached) {
    delete p2._lsTextOps;
    try {
      p2.cleanup();
    } catch {}
  }
  return out;
}

// Margin text as segments split at wide gaps ("Confidential" and its page
// number are two segments). `chars[i]` is the glyph that drew character i
// (null for a space put in for a gap); a glyph whose unicode has several
// characters (a ligature) draws them all.
export function glyphSegments(page, glyphs, { all = false } = {}) {
  const gs = glyphs.filter((g) => g.horizontal && !g.unknown && g.core && (all || inStrip(page, (g.core.y0 + g.core.y1) / 2)));
  for (const g of gs) g.base = g.core.y1;
  gs.sort((a, b) => a.base - b.base || a.core.x0 - b.core.x0);
  const lines = [];
  for (const g of gs) {
    const l = lines.at(-1);
    if (l && Math.abs(g.base - l.base) < 0.3 * Math.min(g.size, l.size)) l.gs.push(g);
    else lines.push({ base: g.base, size: g.size, gs: [g] });
  }
  const segs = [];
  for (const l of lines) {
    l.gs.sort((a, b) => a.core.x0 - b.core.x0);
    let cur = null, prev = null;
    for (const g of l.gs) {
      const gap = prev ? g.core.x0 - prev.core.x1 : Infinity;
      const size = Math.max(g.size, prev?.size || 0);
      if (!cur || gap > 1.0 * size) {
        cur = { text: '', chars: [], glyphs: [], src: 'text' };
        segs.push(cur);
      } else if (gap > 0.15 * size && !/\s$/.test(cur.text) && !g.space && !/^\s/.test(g.ch)) {
        cur.text += ' ';
        cur.chars.push(null);
      }
      cur.glyphs.push(g);
      const ch = g.space && !g.ch ? ' ' : g.ch;
      for (const c of ch) (cur.text += c), cur.chars.push(g);
      prev = g;
    }
  }
  return segs;
}

// The glyphs that draw characters [a, b) of a segment, or the reason that
// isn't exact: a glyph that draws characters on both sides of the cut, a
// glyph with no text of its own (no ToUnicode) near it, glyphs of one op in
// another order than on the page, or visible and invisible text mixed.
export function spanGlyphs(seg, a, b) {
  const inside = new Set(), outside = new Set();
  seg.chars.forEach((g, i) => g && (i >= a && i < b ? inside : outside).add(g));
  for (const g of inside) if (outside.has(g)) return { why: 'a glyph draws more than the number' };
  const list = [...inside];
  if (!list.length) return { why: 'no glyphs' };
  const x0 = Math.min(...list.map((g) => g.core.x0)), x1 = Math.max(...list.map((g) => g.core.x1));
  const size = Math.max(...list.map((g) => g.size));
  // glyphs between the number's glyphs (spaces drawn as glyphs) go with it
  for (const g of seg.glyphs) if (!inside.has(g) && !outside.has(g) && g.core.x0 >= x0 - 0.01 && g.core.x1 <= x1 + 0.01) inside.add(g);
  for (const g of seg.glyphs) if (!inside.has(g) && !outside.has(g) && !(g.ch && /^\s+$/.test(g.ch))) return { why: 'a glyph with no readable text' };
  for (const g of outside) if (g.core.x1 > x0 + 0.05 * size && g.core.x0 < x1 - 0.05 * size) return { why: 'other text overlaps it' };
  const byOp = new Map();
  for (const g of seg.glyphs) (byOp.get(g.op) || byOp.set(g.op, []).get(g.op)).push(g);
  for (const gs of byOp.values()) for (let i = 1; i < gs.length; i++) if (gs[i].k < gs[i - 1].k) return { why: 'its glyphs are drawn out of order' };
  const vis = [...inside].map((g) => g.tr % 4 !== 3);
  if (vis.some((v) => v !== vis[0])) return { why: 'visible and hidden text mixed' };
  return { glyphs: [...inside], visible: vis[0] };
}

// ---------- reading the numbers ----------
const ROMAN = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
function romanValue(s) {
  const t = s.toLowerCase();
  if (!/^[ivxlcdm]+$/.test(t) || (s !== t && s !== s.toUpperCase())) return null;
  let v = 0;
  for (let i = 0; i < t.length; i++) {
    const a = ROMAN[t[i]], b = ROMAN[t[i + 1]] || 0;
    v += a < b ? -a : a;
  }
  // canonical numerals only ("mid", "dim", "civil" are words)
  const canon = (n) => [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].reduce((acc, [k, r]) => {
    while (n >= k) (acc += r), (n -= k);
    return acc;
  }, '');
  return v > 0 && v < 400 && canon(v) === t ? v : null;
}

// What a margin string says: { fam, kind, value, of, digits }. kind:
// 'page' (Page/Pg/P. N, N of M, - N -, roman), 'bare' (a number alone),
// 'bates' (prefix + 6 or more digits), 'label' (any other word + number:
// Room 101, Ext. 201, ID 987: never a confident series). null otherwise.
const PAGE_WORD = /^(?:(page|pg\.?|p\.)\s*[:#]?\s*)?/i;
export function parseNumbering(raw, ocr = false) {
  let t = raw.trim().replace(/\s+/g, ' ');
  if (ocr) t = t.replace(/\b[\dOolI|]+\b/g, (w) => (/\d/.test(w) ? w.replace(/[Oo]/g, '0').replace(/[lI|]/g, '1') : w));
  if (!t || t.length > 40) return null;
  let m = new RegExp(PAGE_WORD.source + /(\d{1,5})(?:\s*(of|\/)\s*(\d{1,5}))?$/.source, 'i').exec(t);
  if (m) {
    const value = +m[2], of = m[4] ? +m[4] : null;
    if (of != null && (value > of || value < 1)) return null;
    const word = !!m[1];
    if (!word && of == null) {
      // a number alone: a year, or anything past 9999, is not a page number we'd bet on
      const year = /^(19|20)\d\d$/.test(m[2]);
      return { fam: year ? 'year' : 'n', kind: year || value > 9999 ? 'label' : 'bare', value, of };
    }
    return { fam: (word ? 'page ' : '') + (of != null ? 'n of m' : 'n'), kind: 'page', value, of };
  }
  m = /^[-–—]\s*(\d{1,5})\s*[-–—]$/.exec(t);
  if (m) return { fam: '- n -', kind: 'page', value: +m[1], of: null };
  m = new RegExp(PAGE_WORD.source + /([ivxlcdm]{1,9})$/.source, 'i').exec(t);
  if (m) {
    const v = romanValue(m[2]);
    if (v) return { fam: (m[1] ? 'page ' : '') + 'roman', kind: 'page', value: v, of: null };
  }
  m = /^([A-Za-z][A-Za-z0-9 _.-]{0,24}?)[ _-]?(\d{6,10})$/.exec(t);
  if (m && /[A-Za-z]/.test(m[1])) return { fam: `bates ${m[1].toUpperCase().trim()} ${m[2].length}`, kind: 'bates', value: +m[2], of: null, digits: m[2] };
  m = /^([A-Za-z][A-Za-z.]{0,15})\s*[:#.]?\s*(\d{1,9})$/.exec(t);
  if (m) return { fam: `label ${m[1].toUpperCase()}`, kind: 'label', value: +m[2], of: null };
  return null;
}

// ---------- candidates ----------
// One page's candidates from its segments (text) or OCR lines: the whole
// segment, else the longest run of words at either end that reads as one.
export function candidates(page, segs, pageIndex) {
  const out = [];
  // distance from the edge in the file's own space (a /UserUnit page is drawn bigger)
  const W = page.width, H = page.height, u = (page.ptPerUnit || 1) / (page.pdfPage?.userUnit || 1);
  const add = (text, box, extra) => {
    const p = parseNumbering(text, extra.src === 'ocr');
    if (!p) return false;
    const row = box.y + box.h / 2 < H / 2 ? 't' : 'b';
    const c = (box.x + box.w / 2) / W;
    out.push({ ...p, ...extra, text: text.trim(), ...box, pg: page, i: pageIndex, row, col: c < 0.36 ? 'l' : c > 0.64 ? 'r' : 'c', edge: (row === 't' ? box.y : H - box.y - box.h) * u, cx: c });
    return true;
  };
  const boxOf = (gs) => {
    const x0 = Math.min(...gs.map((g) => g.core.x0)), y0 = Math.min(...gs.map((g) => g.core.y0));
    return { x: x0, y: y0, w: Math.max(...gs.map((g) => g.core.x1)) - x0, h: Math.max(...gs.map((g) => g.core.y1)) - y0 };
  };
  for (const seg of segs) {
    if (seg.src === 'ocr') {
      const ws = seg.words?.length ? seg.words : [{ text: seg.text, x: seg.x, y: seg.y, w: seg.w, h: seg.h }];
      const union = (a) => {
        const x0 = Math.min(...a.map((w) => w.x)), y0 = Math.min(...a.map((w) => w.y));
        return { x: x0, y: y0, w: Math.max(...a.map((w) => w.x + w.w)) - x0, h: Math.max(...a.map((w) => w.y + w.h)) - y0 };
      };
      if (add(seg.text, { x: seg.x, y: seg.y, w: seg.w, h: seg.h }, { src: 'ocr', part: false, exact: true })) continue;
      for (let k = ws.length - 1; k >= 1; k--) {
        const tail = ws.slice(ws.length - k), head = ws.slice(0, k);
        if (add(tail.map((w) => w.text).join(' '), union(tail), { src: 'ocr', part: true, exact: true }) || add(head.map((w) => w.text).join(' '), union(head), { src: 'ocr', part: true, exact: true })) break;
      }
      continue;
    }
    // text: words are character ranges of the segment
    const words = [...seg.text.matchAll(/\S+/g)].map((m) => [m.index, m.index + m[0].length]);
    if (!words.length) continue; // only space glyphs
    const tries = [[0, words.length]];
    for (let k = words.length - 1; k >= 1; k--) tries.push([words.length - k, words.length], [0, k]);
    for (const [w0, w1] of tries) {
      const a = words[w0][0], b = words[w1 - 1][1];
      const text = seg.text.slice(a, b);
      if (!parseNumbering(text)) continue;
      const sp = spanGlyphs(seg, a, b);
      const gs = sp.glyphs || seg.chars.slice(a, b).filter(Boolean);
      add(text, boxOf(gs), { src: sp.glyphs ? (sp.visible ? 'text' : 'hidden') : 'text', part: w1 - w0 < words.length, glyphs: sp.glyphs || null, exact: !!sp.glyphs, why: sp.why || null, size: Math.max(...gs.map((g) => g.size)) });
      break;
    }
  }
  return out;
}

// ---------- series ----------
// Candidates of one format at one spot (top/bottom x left/center/right),
// chained page to page while the number goes up by about the page step
// (skipped numbers allowed), at the same distance from the edge; "N of M"
// may restart at 1 after M. Confident ("sure", checked by default) only:
//  - page formats (Page N, N of M, - N -, roman) in a chain of 3, or 2 with
//    an exact step; an "N of M" chain needs a real step inside one document
//    (a run of "1 of 1" is a form field as often as a page number);
//  - a bare number below 10000 (not a year) in a chain of 3 with steps;
//  - Bates: 6+ digits with leading zeros, on most (60%) of the pages.
// Everything else that chains, word-labeled numbers (Room 101, ID 987)
// above all, and a bare "1" repeated in one spot, is a "maybe".
// A grid (3+ of one format in one spot on a page) leaves that page out.
export function findSeries(cands, pageCount) {
  const groups = new Map();
  for (const c of cands) {
    const k = `${c.row}${c.col}|${c.fam}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  const series = [];
  for (const [key, all] of groups) {
    const per = new Map();
    for (const c of all) per.set(c.i, (per.get(c.i) || 0) + 1);
    const list = all.filter((c) => per.get(c.i) < 3).sort((a, b) => a.i - b.i || a.edge - b.edge);
    const chains = [];
    for (const c of list) {
      let best = null, bestCost = Infinity;
      for (const ch of chains) {
        const l = ch.at(-1);
        const dp = c.i - l.i, dv = c.value - l.value;
        if (dp < 1 || dp > 4 || Math.abs(c.edge - l.edge) > 18 || Math.abs(c.cx - l.cx) > 0.12) continue;
        const restart = c.of != null && l.of != null && c.value === 1 && l.value === l.of && dp <= 2;
        if (!restart && (dv < 1 || dv > dp + 3 || (c.of !== l.of && c.of != null && l.of != null))) continue;
        const cost = restart ? dp - 1 : Math.abs(dv - dp) + dp * 0.01;
        if (cost < bestCost) (best = ch), (bestCost = cost);
      }
      if (best) best.push(c);
      else chains.push([c]);
    }
    const taken = new Set();
    for (const ch of chains) {
      const f = ch[0];
      const stepped = ch.some((c, i) => i && c.value - ch[i - 1].value >= 1);
      const exact = ch.every((c, i) => !i || c.value - ch[i - 1].value === c.i - ch[i - 1].i || c.value === 1);
      let keep = ch.length >= 3 || (ch.length === 2 && exact && f.kind === 'page');
      if (!keep) continue;
      let sure = false;
      if (f.kind === 'page') sure = f.of != null ? stepped : ch.length >= 3 || exact;
      else if (f.kind === 'bare') sure = ch.length >= 3 && stepped;
      series.push({ key, items: ch, sure });
      ch.forEach((c) => taken.add(c));
    }
    // the same bare "1" in one spot on page after page
    let run = [];
    const flush = () => {
      if (run.length >= 3) series.push({ key: key + '|ones', items: run, sure: false, ones: true });
      run = [];
    };
    for (const c of list) {
      if (taken.has(c) || c.value !== 1 || c.of != null || !/^(page )?n$/.test(c.fam)) continue;
      const l = run.at(-1);
      if (l && (c.i - l.i > 2 || c.i === l.i || Math.abs(c.edge - l.edge) > 18 || Math.abs(c.cx - l.cx) > 0.12)) flush();
      if (!run.length || run.at(-1).i !== c.i) run.push(c);
    }
    flush();
  }
  // one entry per format and spot (a numbering that restarts is one series),
  // its unsure chains (a run of "1 of 1" between documents) a maybe of their own
  const merged = new Map();
  for (const s of series) {
    const key = s.key + (s.sure ? '' : '|maybe');
    const m = merged.get(key);
    if (m) m.items.push(...s.items);
    else merged.set(key, { ...s, key, items: [...s.items] });
  }
  return [...merged.values()].map((s, id) => {
    s.items.sort((a, b) => a.i - b.i);
    const a = s.items[0];
    // Bates: zero-padded and on most pages, or it's a record number
    if (a.kind === 'bates') s.sure = s.items.every((c) => /^0/.test(c.digits)) && new Set(s.items.map((c) => c.i)).size >= 0.6 * pageCount;
    s.id = id;
    s.slot = SLOT_NAMES[a.row + a.col];
    for (const c of s.items) c.series = id;
    return s;
  });
}

// ---------- the scan ----------
// Already erased (an opaque patch over most of it): not found again.
export function covered(page, c) {
  for (const l of page.layers) {
    const ix = Math.min(l.x + l.w, c.x + c.w) - Math.max(l.x, c.x), iy = Math.min(l.y + l.h, c.y + c.h) - Math.max(l.y, c.y);
    if (ix > 0 && iy > 0 && ix * iy > 0.6 * c.w * c.h) return true;
  }
  return false;
}

const toPng = (c) => new Promise((r) => c.toBlob((b) => b.arrayBuffer().then((a) => r(new Uint8Array(a))), 'image/png'));
// dark pixels in a canvas outside the given unit boxes (r: the canvas's unit rect at scale s)
function inkOutside(c, r, s, boxes) {
  const d = ctxOf(c).getImageData(0, 0, c.width, c.height).data;
  const hole = new Uint8Array(c.width * c.height);
  for (const b of boxes) {
    const x0 = Math.max(0, Math.floor((b.x0 - r.x) * s) - 2), x1 = Math.min(c.width, Math.ceil((b.x1 - r.x) * s) + 2);
    const y0 = Math.max(0, Math.floor((b.y0 - r.y) * s) - 2), y1 = Math.min(c.height, Math.ceil((b.y1 - r.y) * s) + 2);
    for (let y = y0; y < y1; y++) hole.fill(1, y * c.width + x0, y * c.width + x1);
  }
  let n = 0;
  for (let i = 0; i < hole.length; i++) if (!hole[i] && d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2] < 330) n++;
  return n;
}

// OCR lines in the margins: page.ocr when the OCR feature has read the page,
// else the OCR helper on each strip whose ink isn't already text. Lines that
// overlap text are dropped (the text has them).
async function ocrSegments(ctx, page, glyphs) {
  const H = page.height, W = page.width, sh = H * STRIP;
  const textBoxes = glyphs.filter((g) => g.ink).map((g) => g.ink);
  const overlapsText = (l) => textBoxes.some((b) => b.x0 < l.x + l.w && b.x1 > l.x && b.y0 < l.y + l.h && b.y1 > l.y);
  const out = [];
  if (page.ocr?.lines) {
    for (const l of page.ocr.lines) if (l.text?.trim() && inStrip(page, l.y + l.h / 2) && !overlapsText(l)) out.push({ text: l.text, x: l.x, y: l.y, w: l.w, h: l.h, words: l.words, src: 'ocr' });
    return out;
  }
  if (page.source.type === 'blank') return out;
  for (const y0 of [0, H - sh]) {
    const r = { x: 0, y: y0, w: W, h: sh };
    // a quick look first: is there ink that isn't text?
    const ls = Math.min(2.5 * (page.ptPerUnit || 1), 1600 / W);
    if (inkOutside(await areaRegion(page, r, ls), r, ls, textBoxes) < 12) continue;
    const s = Math.min((300 / 72) * (page.ptPerUnit || 1), 3200 / W);
    const res = await ctx.host.ocr(await toPng(await areaRegion(page, r, s)));
    for (const l of res?.lines || []) {
      if (!l.text?.trim()) continue;
      const box = (b) => ({ x: r.x + b.x * r.w, y: r.y + b.y * r.h, w: b.w * r.w, h: b.h * r.h });
      const line = { text: l.text, ...box(l), words: (l.words || []).map((w) => ({ text: w.text, ...box(w) })), src: 'ocr' };
      if (!overlapsText(line)) out.push(line);
    }
  }
  return out;
}

// One page: its candidates (not already erased), bound to the page object
// and the [layers, objects] it had when read.
// (a page that has started is always read whole: half a page reads as no numbers)
export async function scanPage(ctx, page, i) {
  const snap = { layers: page.layers, objects: page.objects };
  const glyphs = await pageGlyphs(page);
  const segs = [...glyphSegments(page, glyphs), ...(await ocrSegments(ctx, page, glyphs))];
  const out = candidates(page, segs, i).filter((c) => !covered(page, c));
  for (const c of out) {
    c.snap = snap;
    // visible text: planned now, while the page's glyphs are at hand
    if (c.exact && c.src === 'text') {
      c.plan = vectorPlan(page, c, glyphs);
      if (c.plan.why) (c.exact = false), (c.why = c.plan.why), (c.plan = null);
    }
  }
  return out;
}

// The whole document, 4 pages at a time (margin OCR runs a process per
// strip). Stops early when `signal` aborts; `done` says how far it got.
export async function scanDoc(ctx, doc, { onProgress, signal } = {}) {
  const pages = doc.pages.slice(), per = new Array(pages.length);
  let next = 0, done = 0;
  const worker = async () => {
    while (next < pages.length && !signal?.aborted) {
      const i = next++;
      per[i] = await scanPage(ctx, pages[i], i);
      onProgress?.(++done, pages.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  const cands = per.flat().filter(Boolean);
  // contiguous prefix of pages read (with 4 workers, pages after a gap may be done too)
  let upto = 0;
  while (upto < pages.length && per[upto]) upto++;
  return { cands, upto, complete: upto === pages.length, pages };
}
