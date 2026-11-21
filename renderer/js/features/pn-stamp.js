// Header & Footer stamps: settings, validation, building the tagged text
// objects, and the private marker that lets a reopened file's stamps be
// found again (Info /LassoProHF). The marker is untrusted input: it is
// checked strictly, and nothing is erased on its word alone, only page text
// that matches a recorded stamp exactly (text, place, size), once per page.
import { FONT_CHOICES, familyStyle } from '../fonts.js';
import { withBox, objectBounds } from '../render.js';
import { baseViewport } from '../pdfengine.js';
import { uid } from '../model.js';
import { PDFName, PDFHexString } from '../../vendor/pdf-lib.mjs';
import { pageGlyphs, glyphSegments, spanGlyphs } from './pn-find.js';

export const SLOTS = ['tl', 'tc', 'tr', 'bl', 'bc', 'br'];
export const DEFAULTS = {
  slots: { tl: '', tc: '', tr: '', bl: '', bc: 'Page {page} of {total}', br: '' },
  start: 1, pad: 0, prefix: '', suffix: '', countFrom: 'range', total: null, // total: null = automatic
  from: 1, to: 0, parity: 'all', skipFirst: false, // to: 0 = last page
  font: 'Helvetica', size: 10, color: '#000000',
  margins: { top: 0.5, bottom: 0.5, left: 0.75, right: 0.75 }, // inches
};
export const LIMITS = { start: 999999999, pad: 12, text: 200, affix: 40, size: [4, 72], margin: 10 };
export const isHf = (o, set) => o.tag?.kind === 'hf' && (set == null || o.tag.set === set);
const int = (v) => Number.isInteger(v);

// Settings from anywhere (the dialog, a test, a marker) made whole, or null
// when something is the wrong type or out of bounds.
export function cleanSettings(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const s = { ...structuredClone(DEFAULTS), ...raw, slots: { ...Object.fromEntries(SLOTS.map((k) => [k, ''])), ...(raw.slots || {}) }, margins: { ...DEFAULTS.margins, ...(raw.margins || {}) } };
  const str = (v, n) => typeof v === 'string' && v.length <= n;
  if (Object.keys(s.slots).some((k) => !SLOTS.includes(k)) || SLOTS.some((k) => !str(s.slots[k], LIMITS.text))) return null;
  if (!int(s.start) || s.start < 0 || s.start > LIMITS.start || !int(s.pad) || s.pad < 0 || s.pad > LIMITS.pad) return null;
  if (!str(s.prefix, LIMITS.affix) || !str(s.suffix, LIMITS.affix) || !['range', 'page'].includes(s.countFrom)) return null;
  if (s.total !== null && (!int(s.total) || s.total < 1 || s.total > LIMITS.start)) return null;
  if (!int(s.from) || !int(s.to) || s.from < 1 || s.to < 0 || !['all', 'odd', 'even'].includes(s.parity) || typeof s.skipFirst !== 'boolean') return null;
  if (!FONT_CHOICES.includes(s.font) || typeof s.size !== 'number' || !(s.size >= LIMITS.size[0] && s.size <= LIMITS.size[1]) || !/^#[0-9a-f]{6}$/i.test(s.color)) return null;
  if (Object.keys(s.margins).some((k) => !['top', 'bottom', 'left', 'right'].includes(k)) || Object.values(s.margins).some((v) => typeof v !== 'number' || !(v >= 0 && v <= LIMITS.margin))) return null;
  return s;
}

// What's wrong with settings from the dialog, for this document (messages).
export function settingsErrors(s, n) {
  const e = [];
  if (!SLOTS.some((k) => s.slots[k]?.trim())) e.push('Type something in at least one box.');
  if (SLOTS.some((k) => s.slots[k]?.length > LIMITS.text)) e.push(`A box holds at most ${LIMITS.text} characters.`);
  if (!int(s.start) || s.start < 0 || s.start > LIMITS.start) e.push('Start at: a whole number from 0.');
  if (!int(s.pad) || s.pad < 0 || s.pad > LIMITS.pad) e.push(`Digits: 0 to ${LIMITS.pad}.`);
  if (s.prefix.length > LIMITS.affix || s.suffix.length > LIMITS.affix) e.push(`Prefix and suffix: at most ${LIMITS.affix} characters.`);
  if (s.total !== null && (!int(s.total) || s.total < 1 || s.total > LIMITS.start)) e.push('Total: a whole number from 1, or leave it empty.');
  if (!int(s.from) || s.from < 1 || s.from > n || !int(s.to) || s.to < 1 || s.to > n || s.from > s.to) e.push(`Pages: from 1 to ${n}, the first no later than the last.`);
  if (!(s.size >= LIMITS.size[0] && s.size <= LIMITS.size[1])) e.push(`Size: ${LIMITS.size[0]} to ${LIMITS.size[1]} points.`);
  if (Object.values(s.margins).some((v) => !(v >= 0 && v <= LIMITS.margin))) e.push(`Margins: 0 to ${LIMITS.margin} inches.`);
  if (!/^#[0-9a-f]{6}$/i.test(s.color)) e.push('Pick a color.');
  return e;
}

// Physical page indices a setting covers.
export function rangePages(n, s) {
  const from = Math.max(1, Math.min(n, s.from || 1)), to = Math.max(from, Math.min(n, s.to || n));
  const out = [];
  for (let i = from - 1; i < to; i++) {
    if (s.parity === 'odd' && (i + 1) % 2 === 0) continue;
    if (s.parity === 'even' && (i + 1) % 2) continue;
    out.push(i);
  }
  if (s.skipFirst) out.shift();
  return out;
}
// {total}: the last number printed when counting from the range, the
// document's page count with real page numbers, or the number typed in.
export function totalOf(s, n) {
  if (s.total) return s.total;
  return s.countFrom === 'range' ? s.start + rangePages(n, s).length - 1 : n;
}
const fmt = (v, s) => s.prefix + String(v).padStart(s.pad, '0') + s.suffix;

// One slot's text as a text object, placed by the page as the user sees it
// (its rotation included) and turned to read upright there.
export function placeText(page, slot, text, s) {
  const u = page.ptPerUnit || 1, inch = 72 / u;
  const style = { ...familyStyle(s.font), size: s.size / u, color: s.color };
  const col = slot[1], row = slot[0];
  let o = withBox({ kind: 'text', id: uid(), ax: 0, y: 0, align: { l: 'left', c: 'center', r: 'right' }[col], lineHeight: style.size * 1.2, lines: [{ dx: 0, runs: [{ text, style }] }], style, softness: 0, rot: 0, opacity: 1 });
  const r = page.userRotation || 0, W = page.width, H = page.height;
  const VW = r % 180 ? H : W, VH = r % 180 ? W : H, m = s.margins;
  const cx = col === 'l' ? m.left * inch + o.w / 2 : col === 'c' ? VW / 2 : VW - m.right * inch - o.w / 2;
  const cy = row === 't' ? m.top * inch + o.h / 2 : VH - m.bottom * inch - o.h / 2;
  // screen (rotated) -> page units, as PageView.toUnits
  const [ux, uy] = r === 90 ? [cy, H - cx] : r === 180 ? [W - cx, H - cy] : r === 270 ? [W - cy, cx] : [cx, cy];
  o = { ...o, ax: o.ax + ux - (o.x + o.w / 2), y: o.y + uy - (o.y + o.h / 2), rot: (360 - r) % 360 };
  o.original = JSON.stringify(o.lines);
  return withBox(o);
}

// page -> its stamps, plus the pages where a stamp would leave the page
// (those get none). `only` limits it to one page (the preview).
export function buildSet(doc, s, set, only = null) {
  const n = doc.pages.length, list = rangePages(n, s);
  const total = String(totalOf(s, n));
  const date = new Date().toLocaleDateString('en-US'), file = (doc.name || '').replace(/\.pdf$/i, '');
  const out = new Map(), misfit = [];
  list.forEach((i, k) => {
    const page = doc.pages[i];
    if (only && page !== only) return;
    const vars = { page: fmt(s.countFrom === 'range' ? s.start + k : s.start + i, s), total, date, file };
    const objs = [];
    for (const slot of SLOTS) {
      const tpl = s.slots[slot];
      if (!tpl?.trim()) continue;
      const o = placeText(page, slot, tpl.replace(/\{(page|total|date|file)\}/g, (_, v) => vars[v]), s);
      const b = objectBounds(o);
      if (b.x < -0.01 || b.y < -0.01 || b.x + b.w > page.width + 0.01 || b.y + b.h > page.height + 0.01) {
        misfit.push(i);
        return;
      }
      objs.push({ ...o, tag: { kind: 'hf', set, slot } });
    }
    if (objs.length) out.set(page, objs);
  });
  out.misfit = misfit;
  return out;
}

// ---------- the marker ----------
// Info /LassoProHF = JSON { v: 2, n: page count, sets: { id: settings },
// items: [[page index, slot, set id, text, x, y, size]] }: x, y the stamp's
// center in the saved page's own PDF space (so the page's rotation, saved as
// /Rotate, doesn't move it), size in points.
export const MARKER = 'LassoProHF';
const MAX_MARKER = 4e6;

// page units <-> the page's PDF space, as the exporter maps them
function toPdf(page, x, y) {
  if (page.source.type === 'pdf') return baseViewport(page.pdfPage).convertToPdfPoint(x, y);
  const k = page.ptPerUnit || 1;
  return [x * k, (page.height - y) * k];
}
function fromPdf(page, x, y) {
  if (page.source.type === 'pdf') return baseViewport(page.pdfPage).convertToViewportPoint(x, y);
  const k = page.ptPerUnit || 1;
  return [x / k, page.height - y / k];
}
const stampText = (o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join(' ');

// The page export hook (exporter.js registerPageExportHook): collects every
// stamp on pages whose text is kept and writes (or removes) the marker on
// the last page, after the source's Info has been copied, so a stale marker
// from the source never survives.
export function markerHook({ out, page, doc, sourceTextKept }, settingsOf, savedItems) {
  const i = doc.pages.indexOf(page);
  if (i === 0) doc._hfOut = [];
  const r2 = (v) => Math.round(v * 100) / 100;
  if (sourceTextKept) {
    for (const o of page.objects) if (isHf(o)) {
      const b = objectBounds(o);
      const [x, y] = toPdf(page, b.x + b.w / 2, b.y + b.h / 2);
      doc._hfOut.push([i, o.tag.slot, o.tag.set, stampText(o), r2(x), r2(y), r2((o.lines[0].runs[0]?.style.size || o.style.size) * (page.ptPerUnit || 1))]);
    }
    for (const it of savedItems(page)) doc._hfOut.push([i, it.slot, it.set, it.text, it.x, it.y, it.size]);
  }
  if (i !== doc.pages.length - 1) return;
  const items = doc._hfOut;
  doc._hfOut = null;
  const info = out.getInfoDict();
  const sets = Object.fromEntries([...new Set(items.map((it) => it[2]))].filter((id) => settingsOf(doc).has(id)).map((id) => [id, settingsOf(doc).get(id)]));
  const json = JSON.stringify({ v: 2, n: doc.pages.length, sets, items });
  if (!items.length || json.length > MAX_MARKER) info.delete(PDFName.of(MARKER));
  else info.set(PDFName.of(MARKER), PDFHexString.fromText(json));
}

// The marker, checked field by field: { n, sets: Map(id -> settings),
// items: [{ i, slot, set, text, x, y, size }] }, or null if anything in it
// is malformed.
export function parseMarker(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_MARKER) return null;
  let m;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object' || m.v !== 2 || !int(m.n) || m.n < 1 || m.n > 100000) return null;
  if (!m.sets || typeof m.sets !== 'object' || Array.isArray(m.sets) || !Array.isArray(m.items) || m.items.length > m.n * SLOTS.length) return null;
  const ids = Object.keys(m.sets);
  if (ids.length > 100 || ids.some((id) => !/^hf\d{1,15}$/.test(id))) return null;
  const sets = new Map();
  for (const id of ids) {
    const s = cleanSettings(m.sets[id]);
    if (!s) return null;
    sets.set(id, s);
  }
  const items = [];
  for (const it of m.items) {
    if (!Array.isArray(it) || it.length !== 7) return null;
    const [i, slot, set, text, x, y, size] = it;
    if (!int(i) || i < 0 || i >= m.n || !SLOTS.includes(slot) || !sets.has(set)) return null;
    if (typeof text !== 'string' || !text.trim() || text.length > LIMITS.text * 2) return null;
    if (![x, y, size].every((v) => typeof v === 'number' && Number.isFinite(v)) || Math.abs(x) > 1e5 || Math.abs(y) > 1e5 || size < 1 || size > 500) return null;
    items.push({ i, slot, set, text, x, y, size });
  }
  return { n: m.n, sets, items };
}

// The one place on `page` where `it` (a marker item) is still printed:
// the same text exactly, its center within half its size (or 4 pt), and its
// size within 15%. { glyphs, visible, x, y, w, h } or null (none, or more
// than one).
export function matchStamp(page, glyphs, it) {
  const k = page.ptPerUnit || 1;
  const [cx, cy] = fromPdf(page, it.x, it.y);
  const tol = Math.max(4, 0.5 * it.size) / k;
  const found = [];
  for (const seg of glyphSegments(page, glyphs, { all: true })) {
    for (let a = seg.text.indexOf(it.text); a >= 0; a = seg.text.indexOf(it.text, a + 1)) {
      const b = a + it.text.length;
      if ((a > 0 && /\S/.test(seg.text[a - 1])) || (b < seg.text.length && /\S/.test(seg.text[b]))) continue;
      const sp = spanGlyphs(seg, a, b);
      if (!sp.glyphs) continue;
      const x0 = Math.min(...sp.glyphs.map((g) => g.core.x0)), x1 = Math.max(...sp.glyphs.map((g) => g.core.x1));
      const y0 = Math.min(...sp.glyphs.map((g) => g.core.y0)), y1 = Math.max(...sp.glyphs.map((g) => g.core.y1));
      const size = Math.max(...sp.glyphs.map((g) => g.size)) * k;
      if (Math.abs(size - it.size) > 0.15 * it.size) continue;
      // the stamp's box center was saved; its glyphs sit a little low in it
      if (Math.abs((x0 + x1) / 2 - cx) > tol || Math.abs((y0 + y1) / 2 - cy) > tol + 0.3 * it.size / k) continue;
      found.push({ ...sp, x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }
  }
  return found.length === 1 ? found[0] : null;
}

// Where each saved stamp of `set` is now: pages are found by the file page
// they came from (so moving pages in the app doesn't matter); if the file's
// page count no longer fits the marker, every page is searched and a stamp
// counts only where exactly one page has it.
export async function locateSaved(doc, marker, set, { onProgress, signal } = {}) {
  const items = marker.items.filter((it) => it.set === set);
  const src = marker.src;
  const byIndex = marker.n === marker.pagesAtOpen;
  const glyphCache = new Map();
  const glyphsOf = async (p) => glyphCache.get(p) || glyphCache.set(p, await pageGlyphs(p)).get(p);
  const found = [], missing = [];
  let k = 0;
  for (const it of items) {
    if (signal?.aborted) break;
    onProgress?.(++k, items.length);
    let hits = [];
    if (byIndex) {
      const page = doc.pages.find((p) => p.source.key === src && p.index === it.i);
      const m = page && matchStamp(page, await glyphsOf(page), it);
      if (m) hits.push({ page, m });
    } else {
      for (const page of doc.pages) {
        const m = matchStamp(page, await glyphsOf(page), it);
        if (m) hits.push({ page, m });
        if (hits.length > 1) break;
      }
    }
    if (hits.length === 1) found.push({ it, page: hits[0].page, m: hits[0].m, glyphs: await glyphsOf(hits[0].page) });
    else missing.push(it);
  }
  return { found, missing, total: items.length };
}
