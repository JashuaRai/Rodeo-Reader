// Finding page numbering in the top and bottom margins (Remove Page Numbers).
// The search reads pdf.js text content only (no rendering), so a 1000-page
// packet is searched in seconds; scans without text are read by OCR, one
// margin strip at a time. Only "Page N" / "Page N of M" (Pg, P.) chains are
// "sure" (checked by default); everything else that looks like numbering is
// a "maybe". Before anything can be removed it is checked exactly
// (checkCandidate): mapped to its own glyphs in the page's text operators,
// or for scans, read again from the pixels.
import { textOpBoxes, acquireEdit, textContent, baseViewport, Util } from '../pdfengine.js';
import { areaRegion } from '../render.js';
import { ctxOf } from '../raster.js';
import { familyStyle, measure } from '../fonts.js';
import { vectorPlan, rasterPlan } from './pn-erase.js';

export const STRIP = 0.12; // top and bottom margins: this share of the page height,
const stripH = (page) => Math.max(page.height * STRIP, 108 / (page.ptPerUnit || 1)); // and at least 1.5 in (landscape pages)
export const SLOT_NAMES = { tl: 'Top left', tc: 'Top center', tr: 'Top right', bl: 'Bottom left', bc: 'Bottom center', br: 'Bottom right' };
const inStrip = (page, y) => y < stripH(page) || y > page.height - stripH(page);
const squash = (s) => s.replace(/\s+/g, '');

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
  const canon = (n) => [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].reduce((acc, [k, r]) => {
    while (n >= k) (acc += r), (n -= k);
    return acc;
  }, '');
  return v > 0 && v < 400 && canon(v) === t ? v : null;
}

// "Page 3", "Pg. 3 of 12", "P.3/12", "page: 3": the only form that can be sure
const PAGE_WORD = String.raw`(?:page|pg\.?|p\.)\s*:?\s*`;
const PAGE_RE = new RegExp(String.raw`^${PAGE_WORD}(\d{1,5})(?:\s*(?:of|\/)\s*(\d{1,5}))?$`, 'i');
// inside a longer line only where it stands apart (a footer field, not prose
// like "see page 3 of the report"): at the start or end, or set off by a wide
// gap (2+ spaces) or a separator
const PAGE_IN = new RegExp(String.raw`(?<=^\s*|\s{2}|[|•·:;,]\s*|\s[-–—]\s+)${PAGE_WORD}\d{1,5}(?:\s*(?:of|\/)\s*\d{1,5})?(?=\s*\.?\s*$|\s{2}|\s*[|•·;,]|\s+[-–—]\s)`, 'gi');
const fixOcr = (t) => t.replace(/\b[\dOolI|]+\b/g, (w) => (/\d/.test(w) ? w.replace(/[Oo]/g, '0').replace(/[lI|]/g, '1') : w));

// What a margin string says: { fam, kind, value, of }. kind 'page' (the page
// word, then N or N of M) or 'other' (a bare number, N of M, N/M, - N -, a
// roman numeral, a Bates-style or labeled number: never pre-checked).
export function parseNumbering(raw, ocr = false) {
  let t = raw.trim().replace(/\s+/g, ' ');
  if (ocr) t = fixOcr(t);
  if (!t || t.length > 40) return null;
  let m = PAGE_RE.exec(t);
  if (m) {
    const value = +m[1], of = m[2] ? +m[2] : null;
    if (of != null && (value > of || value < 1)) return null;
    return { fam: of != null ? 'page n of m' : 'page n', kind: 'page', value, of };
  }
  if ((m = /^(\d{1,5})(?:\s*(of|\/)\s*(\d{1,5}))?$/i.exec(t))) {
    const value = +m[1], of = m[3] ? +m[3] : null;
    if (of != null && (value > of || value < 1)) return null;
    if (of != null) return { fam: m[2] === '/' ? 'n/m' : 'n of m', kind: 'other', value, of };
    return { fam: /^(19|20)\d\d$/.test(m[1]) ? 'year' : 'n', kind: 'other', value, of };
  }
  if ((m = /^[-–—]\s*(\d{1,5})\s*[-–—]$/.exec(t))) return { fam: '- n -', kind: 'other', value: +m[1], of: null };
  if ((m = new RegExp(String.raw`^(?:${PAGE_WORD})?([ivxlcdm]{1,9})$`, 'i').exec(t))) {
    const v = romanValue(m[1]);
    if (v) return { fam: 'roman', kind: 'other', value: v, of: null };
  }
  if ((m = /^([A-Za-z][A-Za-z0-9 _.-]{0,24}?)[ _-]?(\d{6,10})$/.exec(t)) && /[A-Za-z]/.test(m[1])) return { fam: `id ${m[1].toUpperCase().trim()} ${m[2].length}`, kind: 'other', value: +m[2], of: null };
  if ((m = /^([A-Za-z][A-Za-z.]{0,15})\s*[:#.]?\s*(\d{1,9})(?:\s*(?:of|\/)\s*\d{1,9})?$/.exec(t))) return { fam: `label ${m[1].toUpperCase()}`, kind: 'other', value: +m[2], of: null };
  return null;
}

// Character ranges of a margin string to read: every page-word phrase in it
// (a composite footer "Printed 11/20/2026  Page 3 of 12  MRN 0012345" gives
// exactly "Page 3 of 12"); without one, the whole string, else the longest
// run of words at either end that reads as numbering (a label in front of a
// number makes it a labeled number, never a page number).
export function spansOf(text, ocr = false) {
  const t = ocr ? fixOcr(text) : text;
  const out = [...t.matchAll(PAGE_IN)].map((m) => [m.index, m.index + m[0].length]);
  if (out.length) return out;
  const words = [...t.matchAll(/\S+/g)].map((m) => [m.index, m.index + m[0].length]);
  if (!words.length) return [];
  const tries = [[0, words.length]];
  for (let k = words.length - 1; k >= 1; k--) tries.push([words.length - k, words.length], [0, k]);
  for (const [w0, w1] of tries) {
    const a = words[w0][0], b = words[w1 - 1][1];
    if (parseNumbering(t.slice(a, b), ocr)) return [[a, b]];
  }
  return [];
}

// ---------- the quick read (text content) ----------
const HELV = { ...familyStyle('Helvetica'), size: 10 };
// Margin text as lines split at wide gaps, with approximate word boxes (by
// share of measured width): enough to find and show numbers; the exact
// check maps them to glyphs. `any`: the page has text; `strips`: which
// margin strips hold some.
async function quickLines(page) {
  const out = { any: false, strips: { t: false, b: false }, lines: [], boxes: [] };
  if (page.source.type !== 'pdf') return out;
  const tc = await textContent(page.pdfPage);
  const vp = baseViewport(page.pdfPage);
  const k = Math.hypot(vp.transform[0], vp.transform[1]); // widths are in user space (/UserUnit)
  const items = [];
  for (const it of tc.items) {
    if (!it.str?.trim()) continue;
    out.any = true;
    const tx = Util.transform(vp.transform, it.transform);
    const size = Math.hypot(tx[2], tx[3]);
    if (size < 1) continue;
    // (tilted text isn't read here: the pixel pass reads it, and the check maps
    // what it finds to the glyphs under it)
    if (Math.abs(Math.atan2(tx[1], tx[0])) > 0.035) continue;
    const w = it.width * k;
    out.boxes.push({ x0: tx[4], x1: tx[4] + w, y0: tx[5] - size, y1: tx[5] + size * 0.3 });
    const mid = tx[5] - size * 0.3;
    if (!inStrip(page, mid)) continue;
    out.strips[mid < page.height / 2 ? 't' : 'b'] = true;
    items.push({ str: it.str, x: tx[4], base: tx[5], w, size });
  }
  items.sort((a, b) => a.base - b.base || a.x - b.x);
  let cur = null;
  for (const it of items) {
    const near = cur && Math.abs(it.base - cur.base) < 0.3 * Math.min(it.size, cur.size);
    const gap = near ? it.x - (cur.x + cur.w) : Infinity;
    if (!near || gap > 1.0 * Math.max(it.size, cur.size) || gap < -0.5 * it.size) {
      cur = { text: '', x: it.x, w: 0, base: it.base, size: it.size, words: [] };
      out.lines.push(cur);
    }
    const sep = cur.text && gap > 0.12 * it.size && !/\s$/.test(cur.text) && !/^\s/.test(it.str) ? (gap > 0.6 * it.size ? '  ' : ' ') : '';
    // each character's x (approximate), for word boxes
    const total = measure(it.str, HELV) || 1;
    const start = cur.text.length + sep.length;
    cur.text += sep + it.str;
    (cur.xs ||= []).length = start;
    for (let k = 0; k <= it.str.length; k++) cur.xs[start + k] = it.x + (it.w * measure(it.str.slice(0, k), HELV)) / total;
    cur.w = Math.max(cur.w, it.x + it.w - cur.x);
    cur.size = Math.max(cur.size, it.size);
  }
  for (const l of out.lines) Object.assign(l, { y: l.base - l.size * 0.85, h: l.size * 1.07, src: 'quick' });
  return out;
}

// ---------- candidates ----------
function makeCand(page, i, text, box, extra) {
  const p = parseNumbering(text, extra.src === 'ocr');
  if (!p) return null;
  const W = page.width, H = page.height;
  // distance from the edge in the file's own space (a /UserUnit page is drawn bigger)
  const u = (page.ptPerUnit || 1) / (page.pdfPage?.userUnit || 1);
  const row = box.y + box.h / 2 < H / 2 ? 't' : 'b';
  const c = (box.x + box.w / 2) / W;
  return { ...p, ...extra, text: text.trim(), ...box, pg: page, i, row, col: c < 0.36 ? 'l' : c > 0.64 ? 'r' : 'c', edge: (row === 't' ? box.y : H - box.y - box.h) * u, cx: c, exact: false, plan: null, why: null };
}
// a quick line's candidates (approximate boxes)
function quickCands(page, i, line) {
  const out = [];
  for (const [a, b] of spansOf(line.text)) {
    const x0 = line.xs?.[a] ?? line.x, x1 = line.xs?.[b] ?? line.x + line.w;
    const c = makeCand(page, i, line.text.slice(a, b), { x: Math.min(x0, x1), y: line.y, w: Math.max(1, Math.abs(x1 - x0)), h: line.h }, { src: 'quick', size: line.size, part: b - a < line.text.trim().length, line: { x: line.x, w: line.w } });
    if (c) out.push(c);
  }
  return out;
}
// an OCR line's candidates (word boxes from OCR)
function ocrCands(page, i, line) {
  const t = fixOcr(line.text), words = line.words?.length ? line.words : null;
  const out = [];
  for (const [a, b] of spansOf(t, true)) {
    let box = { x: line.x, y: line.y, w: line.w, h: line.h }, ws = words || [];
    if (words && (a > 0 || b < t.length)) {
      // the words that make up characters [a, b)
      let pos = 0;
      ws = [];
      for (const w of words) {
        const at = t.indexOf(fixOcr(w.text), pos);
        if (at < 0) break;
        pos = at + w.text.length;
        if (at < b && pos > a) ws.push(w);
      }
      if (!ws.length) continue;
      const x0 = Math.min(...ws.map((w) => w.x)), y0 = Math.min(...ws.map((w) => w.y));
      box = { x: x0, y: y0, w: Math.max(...ws.map((w) => w.x + w.w)) - x0, h: Math.max(...ws.map((w) => w.y + w.h)) - y0 };
    }
    // each character's box, as the recognizer placed it (null when it gave none)
    const chars = ws.length && ws.every((w) => w.chars?.length) ? ws.flatMap((w) => w.chars) : null;
    const c = makeCand(page, i, t.slice(a, b), box, { src: line.fromModel ? 'model' : 'ocr', size: box.h, part: b - a < t.trim().length, chars });
    if (c) out.push(c);
  }
  return out;
}

// ---------- series ----------
// Candidates of one format at one spot (top/bottom x left/center/right),
// chained page to page while the number goes up by about the page step
// (skipped numbers allowed) at the same distance from the edge; "N of M" may
// restart at 1 after M. Sure (checked by default) only: a chain of page-word
// numbers ("Page N", "Page N of M") with a real step; inside it, any "of 1"
// item stays unchecked (`off`). Every other chain is a maybe. A grid (3+ of
// one format in one spot on a page) leaves that page out.
export function findSeries(cands, pageCount) {
  void pageCount;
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
      const stepped = ch.some((c, i) => i && c.value - ch[i - 1].value >= 1);
      const exact = ch.every((c, i) => !i || c.value - ch[i - 1].value === c.i - ch[i - 1].i || c.value === 1);
      if (!(ch.length >= 3 || (ch.length === 2 && exact && stepped))) continue;
      const sure = ch[0].kind === 'page' && stepped;
      for (const c of ch) c.off = sure && c.of === 1;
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
  // the unsure chains a maybe of their own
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
    s.id = id;
    s.slot = SLOT_NAMES[a.row + a.col];
    s.pattern = a.fam.replace(/^page /, 'Page ').replace(/^id (.*) (\d+)$/, (_, p, n) => `${p} + ${n} digits`).replace(/^label (.*)$/, (_, p) => `${p[0] + p.slice(1).toLowerCase()} + number`).replace(/^n$/, 'a number alone').replace(/^year$/, 'a year');
    for (const c of s.items) c.series = id;
    return s;
  });
}

// ---------- glyphs (the exact check) ----------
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

// Every glyph of a PDF page, from one textOpBoxes pass: { ch, op, k, j, core,
// ink, tr, size, horizontal } (k: its element in the op's TJ array, j: its
// place among the op's glyphs, as the exporter's glyphBoxes counts them).
export async function pageGlyphs(page) {
  if (page.source.type !== 'pdf') return Object.assign([], { boxes: [] });
  // (the edit copy held while it reads: an export's clean-up waits for it)
  const { p2, release } = await acquireEdit(page);
  try {
    return await pageGlyphsOn(page, p2);
  } finally {
    release();
  }
}
async function pageGlyphsOn(page, p2) {
  const cached = !!p2._lsTextOps;
  const boxes = await textOpBoxes(page);
  const out = [];
  for (const b of boxes) {
    if (!b.parts || !b.geo || !b.uni) {
      out.push({ ch: '', op: b.op, k: -1, core: { x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1 }, ink: { x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1 }, tr: b.tr ?? 0, size: b.y1 - b.y0, horizontal: false, unknown: true });
      continue;
    }
    const { m } = b.geo;
    const sx = Math.hypot(m[0], m[1]), sy = Math.hypot(m[2], m[3]);
    const horizontal = Math.abs(m[1]) < 0.02 * sx && Math.abs(m[2]) < 0.02 * sy && m[0] > 0 && m[3] < 0;
    const core = opGlyphBoxes(b), ink = opGlyphBoxes(b, true);
    // (each glyph's pen positions along the op's baseline, in text space:
    // the gaps a TJ puts between glyphs, for text read at an angle)
    const { x: gx, fs, th } = b.geo;
    let j = 0, pen = 0;
    b.glyph.forEach((isG, k) => {
      const u0 = gx + (pen / 1000) * fs * th;
      pen -= b.parts[k];
      if (!isG) return;
      out.push({ ch: b.uni[k] ?? '', space: b.uni[k] === ' ', op: b.op, k, j, core: core[j], ink: ink[j], tr: b.tr ?? 0, size: Math.abs(b.geo.fs) * sy, horizontal, u0, u1: gx + (pen / 1000) * fs * th, em: Math.abs(fs * th) });
      j++;
    });
  }
  out.boxes = boxes;
  // a 900-page search shouldn't keep 900 op lists: drop what this made
  if (!cached) {
    delete p2._lsTextOps;
    try {
      p2.cleanup();
    } catch {}
  }
  return out;
}

// Margin text from glyphs, as segments split at wide gaps. `chars[i]` is the
// glyph that drew UTF-16 unit i of `text` (null for a space put in for a
// gap); a glyph whose text has several units (a ligature, a character
// outside the BMP) draws them all.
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
        cur = { text: '', chars: [], glyphs: [] };
        segs.push(cur);
      } else if (gap > 0.15 * size && !/\s$/.test(cur.text) && !g.space && !/^\s/.test(g.ch)) {
        // a wide gap (a field separator) reads as two spaces
        for (let n = gap > 0.6 * size ? 2 : 1; n > 0; n--) (cur.text += ' '), cur.chars.push(null);
      }
      cur.glyphs.push(g);
      const ch = g.space && !g.ch ? ' ' : g.ch;
      for (let k = 0; k < ch.length; k++) (cur.text += ch[k]), cur.chars.push(g);
      prev = g;
    }
  }
  return segs;
}

// The glyphs that draw characters [a, b) of a segment, or the reason that
// isn't exact: a glyph drawing characters on both sides of the cut, a glyph
// with no text of its own (no ToUnicode) near it, glyphs of one op in
// another order than on the page, visible and hidden text mixed, or glyphs
// whose own text doesn't spell the matched text.
export function spanGlyphs(seg, a, b) {
  const inside = new Set(), outside = new Set();
  seg.chars.forEach((g, i) => g && (i >= a && i < b ? inside : outside).add(g));
  for (const g of inside) if (outside.has(g)) return { why: 'a glyph draws more than the number' };
  const list = [...inside];
  if (!list.length) return { why: 'no glyphs' };
  const x0 = Math.min(...list.map((g) => g.core.x0)), x1 = Math.max(...list.map((g) => g.core.x1));
  const size = Math.max(...list.map((g) => g.size));
  for (const g of seg.glyphs) if (!inside.has(g) && !outside.has(g) && g.core.x0 >= x0 - 0.01 && g.core.x1 <= x1 + 0.01) inside.add(g);
  for (const g of seg.glyphs) if (!inside.has(g) && !outside.has(g) && !(g.ch && /^\s+$/.test(g.ch))) return { why: 'a glyph with no readable text' };
  for (const g of outside) if (g.core.x1 > x0 + 0.05 * size && g.core.x0 < x1 - 0.05 * size) return { why: 'other text overlaps it' };
  const byOp = new Map();
  for (const g of seg.glyphs) (byOp.get(g.op) || byOp.set(g.op, []).get(g.op)).push(g);
  for (const gs of byOp.values()) for (let i = 1; i < gs.length; i++) if (gs[i].k < gs[i - 1].k) return { why: 'its glyphs are drawn out of order' };
  const glyphs = [...inside].sort((p, q) => p.core.x0 - q.core.x0);
  if (squash(glyphs.map((g) => g.ch).join('')) !== squash(seg.text.slice(a, b))) return { why: "its glyphs don't spell it" };
  const vis = glyphs.map((g) => g.tr % 4 !== 3);
  if (vis.some((v) => v !== vis[0])) return { why: 'visible and hidden text mixed' };
  return { glyphs, visible: vis[0] };
}

// The glyph span of a quick candidate: the same text (spaces aside) in the
// glyph segments, within its text line (word positions from text content are
// estimates) and on its baseline, found exactly once.
function findGlyphs(page, glyphs, c) {
  const want = squash(c.text);
  const hits = [];
  for (const seg of glyphSegments(page, glyphs)) {
    // the segment without spaces, with each kept unit's index
    const idx = [];
    let flat = '';
    for (let i = 0; i < seg.text.length; i++) if (!/\s/.test(seg.text[i])) (flat += seg.text[i]), idx.push(i);
    for (let at = flat.indexOf(want); at >= 0; at = flat.indexOf(want, at + 1)) {
      const a = idx[at], b = idx[at + want.length - 1] + 1;
      // whole words of their own
      if ((a > 0 && /[A-Za-z0-9]/.test(seg.text[a - 1]) && /[A-Za-z0-9]/.test(seg.text[a])) || (b < seg.text.length && /[\dA-Za-z]/.test(seg.text[b]) && /[\dA-Za-z]/.test(seg.text[b - 1]))) continue;
      const sp = spanGlyphs(seg, a, b);
      const gs = sp.glyphs || seg.chars.slice(a, b).filter(Boolean);
      if (!gs.length) continue;
      const x0 = Math.min(...gs.map((g) => g.core.x0)), x1 = Math.max(...gs.map((g) => g.core.x1));
      const y0 = Math.min(...gs.map((g) => g.core.y0)), y1 = Math.max(...gs.map((g) => g.core.y1));
      const em = Math.max(...gs.map((g) => g.size));
      const lx0 = (c.line?.x ?? c.x) - em, lx1 = (c.line ? c.line.x + c.line.w : c.x + c.w) + em;
      if (x0 < lx0 || x1 > lx1 || Math.abs((y0 + y1) / 2 - (c.y + c.h / 2)) > em) continue;
      hits.push({ ...sp, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, em });
    }
  }
  return hits.length === 1 ? hits[0] : { why: hits.length ? 'it is printed more than once there' : "it couldn't be matched to its glyphs" };
}

// ---------- scans ----------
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

// OCR of an area (unit rect) at about 300 dpi: lines with unit boxes
async function ocrArea(ctx, page, r) {
  const s = Math.min((300 / 72) * (page.ptPerUnit || 1), 3200 / Math.max(r.w, 1));
  const res = await ctx.host.ocr(await toPng(await areaRegion(page, r, s)));
  const box = (b) => ({ x: r.x + b.x * r.w, y: r.y + b.y * r.h, w: b.w * r.w, h: b.h * r.h });
  return (res?.lines || []).filter((l) => l.text?.trim()).map((l) => ({ text: l.text, ...box(l), words: (l.words || []).map((w) => ({ text: w.text, ...box(w), chars: (w.chars || []).map((ch) => ({ text: ch.text, ...box(ch) })) })), src: 'ocr' }));
}

// Margin lines read from pixels: page.ocr when the OCR feature has read the
// page, else OCR of each strip with ink that the page's text doesn't explain
// (`textBoxes`, unit boxes). Lines overlapping text are dropped.
async function rasterLines(ctx, page, textBoxes, { stripsWithText = { t: false, b: false } } = {}) {
  // (OCR reads a strip less reliably the more of the page it holds: 12% of
  // the height, at least 1 in, where text strips take 1.5 in)
  const H = page.height, W = page.width, sh = Math.max(H * STRIP, 72 / (page.ptPerUnit || 1));
  const overlapsText = (l) => textBoxes.some((b) => b.x0 < l.x + l.w && b.x1 > l.x && b.y0 < l.y + l.h && b.y1 > l.y);
  if (page.ocr?.lines) return page.ocr.lines.filter((l) => l.text?.trim() && inStrip(page, l.y + l.h / 2) && !overlapsText(l)).map((l) => ({ text: l.text, x: l.x, y: l.y, w: l.w, h: l.h, words: l.words, src: 'ocr', fromModel: true }));
  if (page.source.type === 'blank') return [];
  const out = [];
  for (const y0 of [0, H - sh]) {
    const r = { x: 0, y: y0, w: W, h: sh };
    void stripsWithText;
    const ls = Math.min(2.5 * (page.ptPerUnit || 1), 1600 / W);
    if (inkOutside(await areaRegion(page, r, ls), r, ls, textBoxes) < 12) continue;
    for (const l of await ocrArea(ctx, page, r)) if (!overlapsText(l)) out.push(l);
  }
  return out;
}

// ---------- the search ----------
// Already erased (an opaque patch over most of it): not found again.
export function covered(page, c) {
  for (const l of page.layers) {
    const ix = Math.min(l.x + l.w, c.x + c.w) - Math.max(l.x, c.x), iy = Math.min(l.y + l.h, c.y + c.h) - Math.max(l.y, c.y);
    if (ix > 0 && iy > 0 && ix * iy > 0.6 * c.w * c.h) return true;
  }
  return false;
}

// One page, quickly: candidates from its text content, or for a page with
// no text at all (a scan) from page.ocr or margin OCR. `raster: true` also
// reads the margins of a page with text from its pixels (numbers printed in
// a scanned part), which renders the page: the slow, later pass.
export async function scanPage(ctx, page, i, { raster = false } = {}) {
  const snap = { layers: page.layers, objects: page.objects };
  const q = await quickLines(page);
  let cands = [];
  if (!raster) {
    for (const l of q.lines) cands.push(...quickCands(page, i, l));
    if (!q.any) for (const l of await rasterLines(ctx, page, [])) cands.push(...ocrCands(page, i, l));
  } else if (q.any) for (const l of await rasterLines(ctx, page, q.boxes, { stripsWithText: q.strips })) cands.push(...ocrCands(page, i, l));
  cands = cands.filter((c) => !covered(page, c));
  for (const c of cands) c.snap = snap;
  return cands;
}

// Pages 4 at a time (margin OCR runs a process per strip). Stops starting
// pages when `signal` aborts (a page that has started is read whole).
export async function scanDoc(ctx, doc, { onProgress, signal, raster = false, pages = doc.pages.slice() } = {}) {
  const per = new Array(pages.length);
  let next = 0, done = 0;
  const worker = async () => {
    while (next < pages.length && !signal?.aborted) {
      const k = next++;
      per[k] = await scanPage(ctx, pages[k], doc.pages.indexOf(pages[k]), { raster });
      onProgress?.(++done, pages.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  let upto = 0;
  while (upto < pages.length && per[upto]) upto++;
  return { cands: per.flat().filter(Boolean), upto, complete: upto === pages.length, pages };
}

// ---------- the exact check ----------
// Annotations (links, form fields) of a page, as unit rects: Save flattens
// any that a patch touches, so no patch may.
export async function annotRects(page) {
  if (page.source.type !== 'pdf') return [];
  if (!page._pnAnnots) {
    const vp = baseViewport(page.pdfPage);
    const list = await page.pdfPage.getAnnotations().catch(() => []);
    // what Save would bake if an edit touched it (exporter, flattenAnnots): not
    // a popup, nor a link that paints nothing (without an appearance; a link
    // with one counts, even if it paints nothing: pdf.js can't say)
    page._pnAnnots = list.filter((a) => a.rect && a.subtype !== 'Popup' && !(a.subtype === 'Link' && !a.hasAppearance)).map((a) => {
      const [x0, y0] = vp.convertToViewportPoint(a.rect[0], a.rect[1]), [x1, y1] = vp.convertToViewportPoint(a.rect[2], a.rect[3]);
      return { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
    });
  }
  return page._pnAnnots;
}
export const touchesAny = (u, rects) => rects.some((a) => a.x < u.x + u.w && u.x < a.x + a.w && a.y < u.y + u.h && u.y < a.y + a.h);

// The same number read from the pixels in its box: a hidden text layer or
// page.ocr is only a hint about where to look. Returns where it is printed
// (unit box, from that reading), or null.
async function printedAt(ctx, page, c) {
  const pad = c.h * 0.8;
  const r = { x: Math.max(0, c.x - pad * 2), y: Math.max(0, c.y - pad), w: c.w + pad * 4, h: c.h + 2 * pad };
  r.w = Math.min(r.w, page.width - r.x);
  r.h = Math.min(r.h, page.height - r.y);
  const lines = await ocrArea(ctx, page, r);
  const want = parseNumbering(c.text, true);
  for (const l of lines) {
    for (const cand of ocrCands(page, -1, l)) if (cand.kind === want.kind && cand.value === want.value && cand.of === want.of && cand.fam === want.fam) return { x: cand.x, y: cand.y, w: cand.w, h: cand.h, chars: cand.chars };
  }
  // the same letters and digits, read with extra marks among them (a stamp
  // read as a period): refused all the same, but for what it is
  // ponytail: loose key (0/o, 1/l/i alike); it only picks the refusal's wording
  const key = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').replace(/0/g, 'o').replace(/[1i|]/g, 'l');
  if (lines.some((l) => key(l.text).includes(key(c.text)))) return { marks: true };
  return null;
}

// The PDF glyphs (any angle) whose boxes lie in a pixel-found number's box,
// in drawing order, if their own text spells that number: { glyphs, visible },
// or { overlaps: true } when there is text there that doesn't, or null.
function glyphsUnder(c, glyphs) {
  const pad = c.h * 0.3, inBox = (g) => {
    const mx = (g.core.x0 + g.core.x1) / 2, my = (g.core.y0 + g.core.y1) / 2;
    return mx > c.x - pad && mx < c.x + c.w + pad && my > c.y - pad && my < c.y + c.h + pad;
  };
  const touching = glyphs.filter((g) => g.core && g.core.x1 > c.x && g.core.x0 < c.x + c.w && g.core.y1 > c.y && g.core.y0 < c.y + c.h);
  if (!touching.length) return null;
  const mine = glyphs.filter((g) => g.core && !g.unknown && inBox(g)).sort((p, q) => p.op - q.op || p.k - q.k);
  if (touching.some((g) => g.unknown || !mine.includes(g))) return { overlaps: true, touching };
  if (squash(mine.map((g) => g.ch).join('')) !== squash(fixOcr(c.text))) return { overlaps: true, touching };
  const vis = mine.map((g) => g.tr % 4 !== 3);
  if (vis.some((v) => v !== vis[0])) return { overlaps: true, touching };
  return { glyphs: mine, visible: vis[0] };
}

// The same numbering in the page's text elsewhere in the same margin strip,
// not among the glyphs this candidate takes: read as numbering, so case,
// spacing and the page word's abbreviation don't matter ("page 3 of 12" is
// a copy of "Pg. 3 of 12"). Erasing the print may leave it in the file's
// text (Save decides; see removeCandidates). Returns those glyphs.
function copiesElsewhere(page, glyphs, c) {
  const want = parseNumbering(c.text, true), mine = new Set(c.glyphs || []), out = [];
  if (!want) return out;
  const same = (n) => n && n.kind === want.kind && n.value === want.value && n.of === want.of && (n.kind === 'page' || n.fam === want.fam);
  const top = c.y + c.h / 2 < page.height / 2;
  // Gaps are optional boundaries: letter spacing or a kern inside a word
  // reads as spaces, so the text is also matched with all spacing removed
  // (the page word, the number and the total in order). When in doubt it is
  // a copy: "still present" too often is harmless, "removed" wrongly is not.
  const n = String(want.value), m = want.of != null ? `(?:of|\\/)${want.of}` : '';
  const bare = want.kind === 'page' ? new RegExp(`(?:page|pg\\.?|p\\.)${n}${m}(?!\\d)`, 'gi')
    : want.of != null ? new RegExp(`(?<!\\d)${n}${m}(?!\\d)`, 'gi')
    : want.fam === '- n -' ? new RegExp(`-${n}-`, 'g') : null;
  const take = (gs) => {
    gs = [...new Set(gs.filter(Boolean))];
    if (gs.length && !gs.some((g) => mine.has(g))) out.push(...gs);
  };
  const look = (text, chars) => {
    for (const [i, j] of spansOf(text, true)) if (same(parseNumbering(text.slice(i, j), true))) take(chars.slice(i, j));
    if (!bare) return;
    let flat = '';
    const at = [];
    for (let i = 0; i < text.length; i++) if (!/\s/.test(text[i])) (flat += text[i]), at.push(chars[i]);
    for (const hit of fixOcr(flat).matchAll(bare)) take(at.slice(hit.index, hit.index + hit[0].length));
  };
  for (const seg of glyphSegments(page, glyphs)) {
    if (!seg.glyphs.length || (seg.glyphs[0].core.y0 < page.height / 2) !== top) continue;
    look(seg.text, seg.chars);
  }
  // text at an angle (which glyphSegments leaves out): each operator's glyphs
  // in their own order, read the same way
  // ponytail: one operator at a time; a turned copy split across operators is missed
  const turned = new Map();
  for (const g of glyphs) {
    if (g.horizontal || g.unknown || !g.core || !inStrip(page, (g.core.y0 + g.core.y1) / 2) || (g.core.y0 < page.height / 2) !== top) continue;
    (turned.get(g.op) || turned.set(g.op, []).get(g.op)).push(g);
  }
  for (const gs of turned.values()) {
    gs.sort((a, b) => a.k - b.k);
    let text = '';
    const chars = [];
    gs.forEach((g, n) => {
      // (a gap along the baseline reads as a space, a wide one as two, as
      // glyphSegments reads upright text)
      const prev = gs[n - 1];
      if (prev && !/\s$/.test(text) && !/^\s/.test(g.ch)) {
        const gap = (g.u0 - prev.u1) * (Math.sign(prev.u1 - prev.u0) || 1);
        for (let k = gap > 0.6 * g.em ? 2 : gap > 0.15 * g.em ? 1 : 0; k > 0; k--) (text += ' '), chars.push(null);
      }
      for (const ch of g.ch || ' ') (text += ch), chars.push(g);
    });
    look(text, chars);
  }
  return out;
}

// Whether a removed number may still be in the file's text: the page's text
// left after Save (`kept(g)`: Save leaves glyph g) in the number's margin
// strip, split into number tokens; true if any token's value is the
// number's (leading zeros ignored; Roman numerals for a Roman series). No
// page word, punctuation, total or language is looked at, so it can't miss a
// spelling; a date or form number with that value over-reports, which is
// accepted. Digits join into one number when the next lies within 0.6 em
// along its operator's baseline (tilted, tracked and kerned text alike), or,
// upright, within 0.6 of the size across operators. A glyph whose text
// can't be read counts as the number.
export function numberLeft(page, glyphs, c, kept) {
  const want = parseNumbering(c.text, true);
  if (!want) return false;
  const top = c.y + c.h / 2 < page.height / 2;
  const roman = want.fam === 'roman';
  const isPart = (ch) => (roman ? /^[ivxlcdm]$/i.test(ch) : /^\d$/.test(ch));
  const value = (t) => (roman ? romanValue(t.toLowerCase()) : parseInt(t, 10));
  const left = glyphs.filter((g) => g.core && inStrip(page, (g.core.y0 + g.core.y1) / 2) && (g.core.y0 < page.height / 2) === top && kept(g));
  if (left.some((g) => g.unknown || (!g.ch && !g.space))) return true;
  const hit = (t) => t && value(t) === want.value;
  // along each operator's baseline
  const byOp = new Map();
  for (const g of left) (byOp.get(g.op) || byOp.set(g.op, []).get(g.op)).push(g);
  for (const gs of byOp.values()) {
    gs.sort((a, b) => a.k - b.k);
    let tok = '', prev = null;
    for (const g of gs) {
      for (const ch of g.ch || ' ') {
        const near = prev && g !== prev ? (g.u0 - prev.u1) * (Math.sign(prev.u1 - prev.u0) || 1) < 0.6 * g.em : true;
        if (isPart(ch) && (tok === '' || near)) tok += ch;
        else {
          if (hit(tok)) return true;
          tok = isPart(ch) ? ch : '';
        }
      }
      prev = g;
    }
    if (hit(tok)) return true;
  }
  // upright text across operators: by position on the line
  const up = left.filter((g) => g.horizontal && isPart(g.ch || ''));
  up.sort((a, b) => a.core.y1 - b.core.y1 || a.core.x0 - b.core.x0);
  const lines = [];
  for (const g of up) {
    const l = lines.find((l) => Math.abs(l.base - g.core.y1) < 0.3 * g.size);
    if (l) l.gs.push(g);
    else lines.push({ base: g.core.y1, gs: [g] });
  }
  for (const l of lines) {
    l.gs.sort((a, b) => a.core.x0 - b.core.x0);
    let tok = '', prev = null;
    for (const g of l.gs) {
      if (prev && g.core.x0 - prev.core.x1 >= 0.6 * g.size) {
        if (hit(tok)) return true;
        tok = '';
      }
      tok += g.ch;
      prev = g;
    }
    if (hit(tok)) return true;
  }
  return false;
}

// Make a candidate removable, or say why it isn't: c.exact, c.plan, c.why.
// `glyphsOf(page)` gives (and caches) a page's glyphs. c.glyphs are the
// number's own glyphs in the page's text, c.copies the same numbering
// elsewhere in the strip, c.over text over a pixel find that doesn't spell
// it: whether Save drops them is asked of Save when removing.
export async function checkCandidate(ctx, c, glyphsOf, signal) {
  const page = c.pg;
  if (c.snap.layers !== page.layers || c.snap.objects !== page.objects) return void (c.why = 'the page changed');
  const refuse = (why) => ((c.exact = false), (c.plan = null), (c.why = why));
  if (c.src === 'quick') {
    const m = findGlyphs(page, await glyphsOf(page), c);
    if (signal?.aborted) return;
    if (!m.glyphs) return refuse(m.why);
    Object.assign(c, m.box, { glyphs: m.glyphs, src: m.visible ? 'text' : 'hidden', size: m.em });
  } else if (c.src === 'ocr' && page.source.type === 'pdf') {
    // read from pixels, but PDF text may lie under it (a tilted footer the
    // text search skipped, an OCR layer): its glyphs go too, or it is reported
    const under = glyphsUnder(c, await glyphsOf(page));
    if (signal?.aborted) return;
    if (under?.glyphs) {
      c.glyphs = under.glyphs;
      if (under.visible) {
        const x0 = Math.min(...c.glyphs.map((g) => g.core.x0)), y0 = Math.min(...c.glyphs.map((g) => g.core.y0));
        Object.assign(c, { src: 'text', x: x0, y: y0, w: Math.max(...c.glyphs.map((g) => g.core.x1)) - x0, h: Math.max(...c.glyphs.map((g) => g.core.y1)) - y0 });
      }
    } else if (under?.overlaps) c.over = under.touching; // never Save's to drop (see removeCandidates)
  }
  if (c.src === 'hidden' || c.src === 'model') {
    const at = await printedAt(ctx, page, c);
    if (signal?.aborted) return;
    if (!at) return refuse("the printed text here doesn't match");
    if (at.marks) return refuse('other marks are next to the number');
    // the fill starts from the print alone; a text layer's boxes only say
    // which hidden text Save should drop (checked against the fill)
    Object.assign(c, { layerBox: { x: c.x, y: c.y, w: c.w, h: c.h }, x: at.x, y: at.y, w: at.w, h: at.h, chars: at.chars, glyphsBox: true });
  }
  const plan = c.src === 'text' ? vectorPlan(page, c, await glyphsOf(page)) : await rasterPlan(page, c);
  if (signal?.aborted) return;
  if (plan.reach) c.reach = plan.reach;
  if (plan.why) return void ((c.gate = plan.gate), refuse(plan.why));
  if (touchesAny(plan.u, await annotRects(page))) return refuse('it overlaps a link or form field');
  if (page.source.type === 'pdf') c.copies = copiesElsewhere(page, await glyphsOf(page), c);
  c.exact = true;
  c.plan = plan;
  c.why = null;
}
