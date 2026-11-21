// Header & Footer stamps: settings, validation and building the tagged text
// objects ({ kind: 'hf', set, slot }). No marker goes into saved files: a
// stamp is found again after reopening only once the text writer can tag
// its own content (planned after the branches merge).
import { FONT_CHOICES, familyStyle } from '../fonts.js';
import { withBox, objectBounds, paintBounds } from '../render.js';
import { uid } from '../model.js';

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
  const plain = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!plain(raw) || ('slots' in raw && !plain(raw.slots)) || ('margins' in raw && !plain(raw.margins)) || ('color' in raw && typeof raw.color !== 'string')) return null;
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
  if (!e.length && !rangePages(n, s).length) e.push('These pages and the odd/even choice select no pages.');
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
// (`misfit`) or cover a link or form field (`blocked`: Save would flatten
// it): those stamps aren't placed. `only` limits it to one page (the
// preview); `annots`: Map(page -> annotation unit rects).
export function buildSet(doc, s, set, only = null, annots = null) {
  const n = doc.pages.length, list = rangePages(n, s);
  const total = String(totalOf(s, n));
  const date = new Date().toLocaleDateString('en-US'), file = (doc.name || '').replace(/\.pdf$/i, '');
  const out = new Map(), misfit = [], blocked = [];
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
      const t = { ...o, tag: { kind: 'hf', set, slot } };
      // what Save flattens against is the stamp's painted area (paintBounds:
      // its box plus a third of a line, snapped out to whole pixels at 450
      // dpi, under 0.2 pt): that, and 3 pt more to be safe
      const pb = paintBounds(t), e = 3 / (page.ptPerUnit || 1);
      const q = { x: pb.x - e, y: pb.y - e, w: pb.w + 2 * e, h: pb.h + 2 * e };
      if (annots?.get(page)?.some((a) => a.x < q.x + q.w && q.x < a.x + a.w && a.y < q.y + q.h && q.y < a.y + a.h)) {
        if (blocked.at(-1) !== i) blocked.push(i);
        (out.blockedObjs ||= new Map()).set(page, [...(out.blockedObjs.get(page) || []), t]);
        continue;
      }
      objs.push(t);
    }
    if (objs.length) out.set(page, objs);
  });
  out.misfit = misfit;
  out.blocked = blocked;
  return out;
}
