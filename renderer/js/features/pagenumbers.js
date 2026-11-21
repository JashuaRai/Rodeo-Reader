// Header & Footer / Bates numbers, and Remove Page Numbers (Document menu).
// Numbers are ordinary text objects tagged { kind: 'hf', set, slot }, so they
// render, save and export through the text path and stay editable by hand.
// Removal finds numbering in the top and bottom margins (a series that
// counts up page to page at a stable spot) and erases it with patches: the
// glyphs skipped on vector pages, the ink filled on scans.
import { registerFeature } from '../features.js';
import { textContent, baseViewport, Util, textOpBoxes, renderWithout } from '../pdfengine.js';
import { FONT_CHOICES, familyStyle, measure } from '../fonts.js';
import { withBox, drawObject, areaRegion, drawLayers, rasterInfo, atSourceScale, objectBounds } from '../render.js';
import { makeCanvas, ctxOf, otsu, dilate, fillHole } from '../raster.js';
import { uid } from '../model.js';
import { registerPageExportHook } from '../exporter.js';
import { PDFName, PDFHexString } from '../../vendor/pdf-lib.mjs';

export const SLOTS = ['tl', 'tc', 'tr', 'bl', 'bc', 'br'];
const SLOT_NAMES = { tl: 'Top left', tc: 'Top center', tr: 'Top right', bl: 'Bottom left', bc: 'Bottom center', br: 'Bottom right' };
export const DEFAULTS = {
  slots: { tl: '', tc: '', tr: '', bl: '', bc: 'Page {page} of {total}', br: '' },
  start: 1, pad: 0, prefix: '', suffix: '', countFrom: 'range',
  from: 1, to: 0, parity: 'all', skipFirst: false, // to: 0 = last page
  font: 'Helvetica', size: 10, color: '#000000',
  margins: { top: 0.5, bottom: 0.5, left: 0.75, right: 0.75 }, // inches
};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// settings with every field (from a test, an older marker, a partial object)
const norm = (s = {}) => ({ ...structuredClone(DEFAULTS), ...s, slots: { ...DEFAULTS.slots, ...Object.fromEntries(SLOTS.map((k) => [k, ''])), ...s.slots }, margins: { ...DEFAULTS.margins, ...s.margins } });
const isHf = (o, set) => o.tag?.kind === 'hf' && (set == null || o.tag.set === set);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---------- building a set ----------
// Physical page indices a setting covers.
export function rangePages(n, s) {
  const from = clamp(Math.round(s.from) || 1, 1, n), to = clamp(Math.round(s.to) || n, from, n);
  const out = [];
  for (let i = from - 1; i < to; i++) {
    if (s.parity === 'odd' && (i + 1) % 2 === 0) continue;
    if (s.parity === 'even' && (i + 1) % 2) continue;
    out.push(i);
  }
  if (s.skipFirst) out.shift();
  return out;
}
const fmt = (n, s) => s.prefix + String(n).padStart(Math.max(0, Math.round(s.pad) || 0), '0') + s.suffix;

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

// page -> its text objects. `only` limits it to one page (the preview).
export function buildSet(doc, s, set, only = null) {
  const n = doc.pages.length, list = rangePages(n, s);
  const total = String(s.countFrom === 'range' ? s.start + list.length - 1 : s.start + n - 1);
  const date = new Date().toLocaleDateString('en-US'), file = (doc.name || '').replace(/\.pdf$/i, '');
  const out = new Map();
  list.forEach((i, k) => {
    const page = doc.pages[i];
    if (only && page !== only) return;
    const num = fmt(s.countFrom === 'range' ? s.start + k : s.start + i, s);
    const vars = { page: num, total, date, file };
    const objs = [];
    for (const slot of SLOTS) {
      const tpl = s.slots[slot];
      if (!tpl?.trim()) continue;
      const o = placeText(page, slot, tpl.replace(/\{(page|total|date|file)\}/g, (_, k2) => vars[k2]), s);
      objs.push({ ...o, tag: { kind: 'hf', set, slot } });
    }
    if (objs.length) out.set(page, objs);
  });
  return out;
}

// Numbers saved by an earlier session (page text now, found again through
// the file's marker), unless erased since: { slot, set, text, x, y, w, h }.
const savedOf = (page, set) => (page._hfSaved || []).filter((e) => (set == null || e.set === set) && !covered(page, e));

// Sets on the document's pages right now (undo can take one away).
function liveSets(doc) {
  const found = new Map();
  const add = (set) => found.set(set, (found.get(set) || 0) + 1);
  for (const p of doc.pages) {
    for (const o of p.objects) if (isHf(o)) add(o.tag.set);
    for (const e of savedOf(p)) add(e.set);
  }
  return found;
}
const settingsOf = (doc) => (doc._hfSettings ||= new Map()); // set id -> settings

// Replace (or with s = null, remove) a set in one undo step: its objects
// go, its saved page text is erased, the new objects come in.
async function applySet(ctx, doc, s, set) {
  const t0 = performance.now();
  let ms = 0;
  await ctx.mutate(async () => {
    if (ctx.app.doc !== doc) return;
    const built = s ? buildSet(doc, s, set) : new Map();
    ctx.history().push();
    try {
      for (const page of doc.pages) {
        const had = page.objects.some((o) => isHf(o, set));
        const add = built.get(page);
        const saved = savedOf(page, set);
        if (saved.length) {
          const { patches } = await erasePage(page, saved.map((e) => ({ ...e, src: 'text', part: true })));
          if (patches.length) page.layers = [...page.layers, ...patches];
        }
        if (!had && !add && !saved.length) continue;
        if (had || add) page.objects = [...(had ? page.objects.filter((o) => !isHf(o, set)) : page.objects), ...(add || [])];
        if (ctx.app.views.has(page)) ctx.refresh(page);
      }
    } catch (err) {
      ctx.history().revertLast();
      throw err;
    }
    if (s) settingsOf(doc).set(set, structuredClone(s));
    ms = performance.now() - t0;
  });
  return ms;
}
const removeSet = (ctx, doc, set) => applySet(ctx, doc, null, set);

// ---------- the private marker in saved files ----------
// Info /LassoProHF: JSON { v: 1, n: page count, sets: { id: settings },
// items: [[page index, slot, set, text, x, y, w, h]] } (boxes in page units,
// rotated text by its bounding box). Written on every save, read on open.
const MARKER = 'LassoProHF';
function markerHook({ out, page, doc }) {
  const i = doc.pages.indexOf(page);
  if (i === 0) doc._hfOut = [];
  const r1 = (v) => Math.round(v * 10) / 10;
  for (const o of page.objects) if (isHf(o)) {
    const b = objectBounds(o);
    doc._hfOut.push([i, o.tag.slot, o.tag.set, o.lines.map((l) => l.runs.map((r) => r.text).join('')).join(' '), r1(b.x), r1(b.y), r1(b.w), r1(b.h)]);
  }
  for (const e of savedOf(page)) doc._hfOut.push([i, e.slot, e.set, e.text, e.x, e.y, e.w, e.h]);
  if (i !== doc.pages.length - 1) return;
  const items = doc._hfOut;
  doc._hfOut = null;
  const info = out.getInfoDict();
  if (!items.length) return info.delete(PDFName.of(MARKER)); // and no stale copy from the source
  const sets = Object.fromEntries([...new Set(items.map((it) => it[2]))].filter((id) => settingsOf(doc).has(id)).map((id) => [id, settingsOf(doc).get(id)]));
  info.set(PDFName.of(MARKER), PDFHexString.fromText(JSON.stringify({ v: 1, n: doc.pages.length, sets, items })));
}

async function readMarker(doc) {
  const src = doc.sources?.[0];
  if (doc.sources?.length !== 1 || !src.pdf?.getMetadata) return;
  const custom = (await src.pdf.getMetadata().catch(() => null))?.info?.Custom;
  const raw = custom instanceof Map ? custom.get(MARKER) : custom?.[MARKER];
  if (typeof raw !== 'string') return;
  let m;
  try {
    m = JSON.parse(raw);
  } catch {
    return;
  }
  if (m?.v !== 1 || m.n !== doc.pages.length || !Array.isArray(m.items)) return;
  for (const [id, st] of Object.entries(m.sets || {})) settingsOf(doc).set(id, norm(st));
  for (const [i, slot, set, text, x, y, w, h] of m.items) {
    const page = doc.pages[i];
    if (page && page.source.key === src.key && page.index === i) (page._hfSaved ||= []).push({ slot, set, text, x, y, w, h });
  }
}

// ---------- the dialog ----------
let preview = null; // { doc, s, page } while the dialog is open
let previewCache = null;

function form(doc, s, sets, editing) {
  const n = doc.pages.length;
  const box = document.createElement('div');
  box.className = 'pn-dialog';
  const input = (k, v, type = 'text', extra = '') => `<input data-k="${k}" type="${type}" value="${esc(v)}" ${extra}>`;
  box.innerHTML = `
    ${sets.size ? `<div class="pn-row"><label>Set <select data-k="set">${[...sets].map(([id, c], i) => `<option value="${id}" ${id === editing ? 'selected' : ''}>Set ${i + 1} (${c} items)</option>`).join('')}<option value="">New set</option></select></label></div>` : ''}
    <div class="pn-grid">
      ${SLOTS.map((k) => `<label>${SLOT_NAMES[k]}${input('slot.' + k, s.slots[k])}</label>`).join('')}
    </div>
    <div class="pn-row pn-tokens">Insert:
      <button class="btn" data-tok="{page}">Page number</button><button class="btn" data-tok="{total}">Total pages</button>
      <button class="btn" data-tok="{date}">Date</button><button class="btn" data-tok="{file}">File name</button>
    </div>
    <div class="pn-row">
      <label>Start at ${input('start', s.start, 'number', 'min="0"')}</label>
      <label>Digits ${input('pad', s.pad, 'number', 'min="0" max="12"')}</label>
      <label>Prefix ${input('prefix', s.prefix)}</label>
      <label>Suffix ${input('suffix', s.suffix)}</label>
    </div>
    <div class="pn-row">
      <label><input type="radio" name="pn-count" data-k="countFrom" value="range" ${s.countFrom === 'range' ? 'checked' : ''}> Count from the first page of the range</label>
      <label><input type="radio" name="pn-count" data-k="countFrom" value="page" ${s.countFrom === 'page' ? 'checked' : ''}> Use the page's own number</label>
    </div>
    <div class="pn-row">
      <label>Pages ${input('from', s.from, 'number', `min="1" max="${n}"`)}</label>
      <label>to ${input('to', s.to || n, 'number', `min="1" max="${n}"`)}</label>
      <select data-k="parity">${['all', 'odd', 'even'].map((v) => `<option value="${v}" ${s.parity === v ? 'selected' : ''}>${{ all: 'All pages', odd: 'Odd pages', even: 'Even pages' }[v]}</option>`).join('')}</select>
      <label><input type="checkbox" data-k="skipFirst" ${s.skipFirst ? 'checked' : ''}> Skip first page</label>
    </div>
    <div class="pn-row">
      <select data-k="font">${FONT_CHOICES.map((f) => `<option ${f === s.font ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select>
      <label>Size ${input('size', s.size, 'number', 'min="4" max="72" step="0.5"')}</label>
      <label>Color ${input('color', s.color, 'color')}</label>
    </div>
    <div class="pn-row">Margins (in)
      ${['top', 'bottom', 'left', 'right'].map((k) => `<label>${k[0].toUpperCase() + k.slice(1)} ${input('m.' + k, s.margins[k], 'number', 'min="0" step="0.05"')}</label>`).join('')}
    </div>
    <div class="pn-row pn-step">Preview
      <button class="btn" data-step="-1">‹</button><input data-k="pv" type="number" min="1" max="${n}"><span>of ${n}</span><button class="btn" data-step="1">›</button>
      <span class="pn-note" data-note></span>
    </div>`;
  return box;
}

function readForm(box, base) {
  const v = (k) => box.querySelector(`[data-k="${k}"]`);
  const num = (k, d) => (Number.isFinite(parseFloat(v(k).value)) ? parseFloat(v(k).value) : d);
  return {
    slots: Object.fromEntries(SLOTS.map((k) => [k, v('slot.' + k).value])),
    start: Math.round(num('start', 1)), pad: Math.round(num('pad', 0)), prefix: v('prefix').value, suffix: v('suffix').value,
    countFrom: box.querySelector('[data-k="countFrom"]:checked')?.value || 'range',
    from: Math.round(num('from', 1)), to: Math.round(num('to', 0)), parity: v('parity').value, skipFirst: v('skipFirst').checked,
    font: v('font').value, size: clamp(num('size', base.size), 4, 72), color: v('color').value,
    margins: Object.fromEntries(['top', 'bottom', 'left', 'right'].map((k) => [k, Math.max(0, num('m.' + k, base.margins[k]))])),
  };
}

// `chosen`: the set to edit (undefined: the newest one, '': a new set)
async function hfDialog(ctx, chosen) {
  const doc = ctx.app.doc;
  const sets = liveSets(doc);
  const editing = chosen === undefined ? ([...sets.keys()].pop() ?? null) : chosen || null;
  let s = norm((editing && settingsOf(doc).get(editing)) || ctx._hfLast || DEFAULTS);
  const box = form(doc, s, sets, editing);
  const pv = box.querySelector('[data-k="pv"]');
  const note = box.querySelector('[data-note]');
  let focused = box.querySelector('[data-k="slot.bc"]');
  const update = () => {
    s = readForm(box, s);
    const page = doc.pages[clamp(Math.round(pv.value) || 1, 1, doc.pages.length) - 1];
    preview = { doc, s, page };
    previewCache = null;
    note.textContent = rangePages(doc.pages.length, s).includes(doc.pages.indexOf(page)) ? '' : 'Not in the range';
    ctx.redrawOverlays();
  };
  const goto = (i) => {
    pv.value = clamp(i, 1, doc.pages.length);
    ctx.scrollToPage(doc.pages[pv.value - 1], false);
    update();
  };
  pv.value = doc.pages.indexOf(ctx.app.current) + 1;
  box.addEventListener('input', update);
  box.addEventListener('change', update);
  box.addEventListener('focusin', (e) => e.target.dataset.k?.startsWith('slot.') && (focused = e.target));
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b?.dataset.tok) {
      const i = focused.selectionStart ?? focused.value.length, j = focused.selectionEnd ?? i;
      focused.value = focused.value.slice(0, i) + b.dataset.tok + focused.value.slice(j);
      focused.focus();
      focused.setSelectionRange(i + b.dataset.tok.length, i + b.dataset.tok.length);
      update();
    } else if (b?.dataset.step) goto(Number(pv.value) + Number(b.dataset.step));
  });
  pv.addEventListener('change', () => goto(Number(pv.value)));
  // switching sets reopens the dialog with that set's settings
  let switchTo;
  box.querySelector('[data-k="set"]')?.addEventListener('change', (e) => {
    switchTo = e.target.value;
    document.querySelector('#modal-root .modal-actions .btn')?.click(); // Cancel
  });
  update();
  const buttons = [{ label: 'Cancel', value: null }];
  if (editing) buttons.push({ label: 'Remove', value: 'remove' });
  buttons.push({ label: editing ? 'Update' : 'Apply', value: 'apply', primary: true });
  const res = await ctx.modal({ title: 'Header & Footer', body: box, buttons, width: 560 });
  preview = null;
  ctx.redrawOverlays();
  if (ctx.app.doc !== doc) return;
  if (switchTo !== undefined) return hfDialog(ctx, switchTo);
  if (res === 'remove') return editing && removeSet(ctx, doc, editing);
  if (res !== 'apply') return;
  ctx._hfLast = structuredClone(s);
  ctx.app.hfLastApplyMs = await applySet(ctx, doc, s, editing || 'hf' + uid()); // tests read it
}

// ---------- remove existing page numbers ----------
const STRIP = 0.12; // top and bottom margins: this share of the page height
const ROMAN = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
function romanValue(s) {
  const t = s.toLowerCase();
  if (!/^[ivxlcdm]+$/.test(t) || (s !== t && s !== s.toUpperCase())) return null;
  let v = 0;
  for (let i = 0; i < t.length; i++) {
    const a = ROMAN[t[i]], b = ROMAN[t[i + 1]] || 0;
    v += a < b ? -a : a;
  }
  // only canonical numerals (so "mid", "dim", "civil" don't count)
  const canon = (n) => [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].reduce((acc, [k, r]) => {
    while (n >= k) (acc += r), (n -= k);
    return acc;
  }, '');
  return v > 0 && v < 400 && canon(v) === t ? v : null;
}

// What a margin string says, if it is page numbering: family (format) and value.
export function parseNumbering(raw, ocr = false) {
  let t = raw.trim().replace(/\s+/g, ' ');
  // OCR misreads inside numbers: O for 0, l/I/| for 1
  if (ocr) t = t.replace(/\b[\dOolI|]+\b/g, (w) => (/\d/.test(w) ? w.replace(/[Oo]/g, '0').replace(/[lI|]/g, '1') : w));
  if (!t || t.length > 40) return null;
  let m = /^(?:(page|pg\.?|p\.)\s*[:#]?\s*)?(\d{1,5})(?:\s*(of|\/)\s*(\d{1,5}))?$/i.exec(t);
  if (m) {
    const value = +m[2], of = m[4] ? +m[4] : null;
    if (of != null && value > of) return null;
    return { fam: (m[1] ? 'page ' : '') + (of != null ? 'n of m' : 'n'), value, of };
  }
  m = /^[-–—]\s*(\d{1,5})\s*[-–—]$/.exec(t);
  if (m) return { fam: '- n -', value: +m[1], of: null };
  m = /^(?:(page|pg\.?|p\.)\s*[:#]?\s*)?([ivxlcdm]{1,9})$/i.exec(t);
  if (m) {
    const v = romanValue(m[2]);
    if (v) return { fam: (m[1] ? 'page ' : '') + 'roman', value: v, of: null };
  }
  // Bates: a prefix with a letter in it, then a zero-padded number
  m = /^([A-Za-z][A-Za-z0-9 _.-]{0,24}?)[ _-]?(\d{3,10})$/.exec(t);
  if (m && /[A-Za-z]/.test(m[1])) return { fam: `bates ${m[1].toUpperCase().trim()} ${m[2].length}`, value: +m[2], of: null };
  return null;
}

// Horizontal text in the margins, as segments split at wide gaps (a footer's
// "Confidential" and its page number are two segments).
async function textSegments(page) {
  const tc = await textContent(page.pdfPage);
  const vp = baseViewport(page.pdfPage);
  const H = page.height, items = [];
  let any = false;
  for (const it of tc.items) {
    if (!it.str?.trim()) continue;
    any = true;
    const tx = Util.transform(vp.transform, it.transform);
    const size = Math.hypot(tx[2], tx[3]);
    if (size < 1 || Math.abs(Math.atan2(tx[1], tx[0])) > 0.035) continue;
    const mid = tx[5] - size * 0.3;
    if (mid > H * STRIP && mid < H * (1 - STRIP)) continue;
    items.push({ str: it.str, x: tx[4], base: tx[5], w: it.width, size });
  }
  items.sort((a, b) => a.base - b.base || a.x - b.x);
  const segs = [];
  let cur = null;
  for (const it of items) {
    const near = cur && Math.abs(it.base - cur.base) < 0.3 * Math.min(it.size, cur.size);
    const gap = near ? it.x - (cur.x + cur.w) : Infinity;
    if (!near || gap > 1.0 * Math.max(it.size, cur.size) || gap < -0.5 * it.size) {
      cur = { text: '', x: it.x, w: 0, base: it.base, size: it.size, items: [] };
      segs.push(cur);
    }
    cur.items.push(it);
    cur.text += (cur.text && gap > 0.12 * it.size && !/\s$/.test(cur.text) && !/^\s/.test(it.str) ? ' ' : '') + it.str;
    cur.w = Math.max(cur.w, it.x + it.w - cur.x);
    cur.size = Math.max(cur.size, it.size);
  }
  return {
    any,
    lines: segs.map((s) => {
      const y = s.base - s.size * 0.85, h = s.size * 1.07;
      return { text: s.text.trim(), x: s.x, y, w: s.w, h, words: s.items.flatMap((it) => itemWords(it, y, h)), src: 'text' };
    }),
  };
}
// An item's words, placed by their share of its measured width. Close, not
// exact: the patch is cut at the real glyph edges later (vectorPatch).
const HELV = { ...familyStyle('Helvetica'), size: 10 };
function itemWords(it, y, h) {
  const total = measure(it.str, HELV) || 1, out = [];
  for (const m of it.str.matchAll(/\S+/g)) {
    const x0 = it.x + (it.w * measure(it.str.slice(0, m.index), HELV)) / total;
    const x1 = it.x + (it.w * measure(it.str.slice(0, m.index + m[0].length), HELV)) / total;
    out.push({ text: m[0], x: x0, y, w: x1 - x0, h });
  }
  return out;
}

const toPng = (c) => new Promise((r) => c.toBlob((b) => b.arrayBuffer().then((a) => r(new Uint8Array(a))), 'image/png'));
function hasInk(c) {
  const d = ctxOf(c).getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 16) if (d[i] + d[i + 1] + d[i + 2] < 300 && ++n > 20) return true;
  return false;
}

// OCR of just the two margin strips (scans with no text layer and no page.ocr).
async function ocrStrips(ctx, page) {
  const W = page.width, H = page.height, sh = H * STRIP, out = [];
  const scale = Math.min((300 / 72) * (page.ptPerUnit || 1), 3200 / W);
  for (const y0 of [0, H - sh]) {
    const r = { x: 0, y: y0, w: W, h: sh };
    const c = await areaRegion(page, r, scale);
    if (!hasInk(c)) continue;
    const res = await ctx.host.ocr(await toPng(c));
    for (const l of res?.lines || []) {
      if (!l.text?.trim()) continue;
      const box = (b) => ({ x: r.x + b.x * r.w, y: r.y + b.y * r.h, w: b.w * r.w, h: b.h * r.h });
      out.push({ text: l.text, ...box(l), words: (l.words || []).map((w) => ({ text: w.text, ...box(w) })), src: 'ocr' });
    }
  }
  return out;
}

// page.ocr (the OCR feature's result) in the margins
function ocrModelLines(page) {
  const H = page.height;
  return page.ocr.lines
    .filter((l) => l.text?.trim() && (l.y + l.h / 2 < H * STRIP || l.y + l.h / 2 > H * (1 - STRIP)))
    .map((l) => ({ text: l.text, x: l.x, y: l.y, w: l.w, h: l.h, words: l.words, src: 'ocr' }));
}

async function marginLines(ctx, page) {
  if (page.source.type === 'pdf') {
    const { any, lines } = await textSegments(page);
    if (any) return lines;
  }
  if (page.ocr?.lines) return ocrModelLines(page);
  if (page.source.type === 'blank') return [];
  return ocrStrips(ctx, page);
}

// Numbering candidates on one page: whole segments, or for OCR lines the
// longest run of words at either end that reads as numbering.
function candidates(page, lines, pageIndex) {
  const out = [];
  const W = page.width, H = page.height, u = page.ptPerUnit || 1;
  const add = (text, b, src, part = false) => {
    const p = parseNumbering(text, src === 'ocr');
    if (!p) return false;
    const row = b.y + b.h / 2 < H / 2 ? 't' : 'b';
    const c = (b.x + b.w / 2) / W;
    out.push({ ...p, text: text.trim(), x: b.x, y: b.y, w: b.w, h: b.h, src, part, page: pageIndex, row, col: c < 0.36 ? 'l' : c > 0.64 ? 'r' : 'c', edge: (row === 't' ? b.y : H - b.y - b.h) * u, cx: c });
    return true;
  };
  for (const ln of lines) {
    if (add(ln.text, ln, ln.src)) continue;
    const ws = ln.words || [];
    const union = (a) => {
      const x0 = Math.min(...a.map((w) => w.x)), y0 = Math.min(...a.map((w) => w.y));
      return { x: x0, y: y0, w: Math.max(...a.map((w) => w.x + w.w)) - x0, h: Math.max(...a.map((w) => w.y + w.h)) - y0 };
    };
    for (let k = ws.length - 1; k >= 1; k--) {
      const tail = ws.slice(ws.length - k), head = ws.slice(0, k);
      if (add(tail.map((w) => w.text).join(' '), union(tail), ln.src, true) || add(head.map((w) => w.text).join(' '), union(head), ln.src, true)) break;
    }
  }
  // the same text twice (a text layer drawn twice): keep the longer reading
  return out.filter((c) => !out.some((d) => d !== c && d.text.length >= c.text.length && (d.text.length > c.text.length || out.indexOf(d) < out.indexOf(c)) && Math.abs(d.x + d.w / 2 - c.x - c.w / 2) < d.w / 2 && Math.abs(d.y + d.h / 2 - c.y - c.h / 2) < d.h / 2));
}

// Series: candidates of one format at one spot (top/bottom, left/center/
// right) chained page to page while the number goes up by about the page
// step (gaps of a few for skipped numbers), at the same distance from the
// edge; "N of M" may restart at 1 after M. A chain of 3 or more is
// numbering; 2 when its step is exact.
// ponytail: bare numbers never restart and nothing counts down; add when a
// packet shows numbering that does
// Two numbering systems on a page are two series.
export function findSeries(cands) {
  const groups = new Map();
  for (const c of cands) {
    const k = `${c.row}${c.col}|${c.fam}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  const series = [];
  for (const [key, all] of groups) {
    // a grid of numbers (a flowsheet in the margin) is not numbering: 3 or
    // more of one format in one spot on a page leave that page out
    const per = new Map();
    for (const c of all) per.set(c.page, (per.get(c.page) || 0) + 1);
    const list = all.filter((c) => per.get(c.page) < 3).sort((a, b) => a.page - b.page || a.edge - b.edge);
    const chains = [];
    for (const c of list) {
      let best = null, bestCost = Infinity;
      for (const ch of chains) {
        const l = ch.at(-1);
        const dp = c.page - l.page, dv = c.value - l.value;
        if (dp < 1 || dp > 4 || Math.abs(c.edge - l.edge) > 18 || Math.abs(c.cx - l.cx) > 0.12) continue;
        // "N of M": the next document starts at 1 where the last one ended
        // (merged packets of short forms: "1 of 1", "1 of 1", "1 of 2", "2 of 2")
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
      const exact = ch.every((c, i) => !i || c.value - ch[i - 1].value === c.page - ch[i - 1].page || c.value === 1);
      // two pages are enough only for a labeled format ("Page 2", "ii", "- 3 -")
      if (ch.length >= 3 || (ch.length === 2 && exact && !/^n$/.test(ch[0].fam))) series.push({ key, items: ch }), ch.forEach((c) => taken.add(c));
    }
    // the same bare "1" in one spot on page after page: each page printed on
    // its own (likely numbering, maybe a form's field); offered unchecked
    let run = [];
    const flush = () => {
      if (run.length >= 3) series.push({ key: key + '|ones', items: run, possible: true });
      run = [];
    };
    for (const c of list) {
      if (taken.has(c) || c.value !== 1 || c.of != null || !/^(page )?n$/.test(c.fam)) continue;
      const l = run.at(-1);
      if (l && (c.page - l.page > 2 || c.page === l.page || Math.abs(c.edge - l.edge) > 18 || Math.abs(c.cx - l.cx) > 0.12)) flush();
      if (!run.length || run.at(-1).page !== c.page) run.push(c);
    }
    flush();
  }
  // one entry per format and spot: a numbering that restarts (two packets
  // merged) is still one series
  const merged = new Map();
  for (const s of series) {
    if (!merged.has(s.key)) merged.set(s.key, { key: s.key, items: [], possible: !!s.possible });
    merged.get(s.key).items.push(...s.items);
  }
  return [...merged.values()].map((s, i) => {
    s.items.sort((a, b) => a.page - b.page);
    const a = s.items[0], z = s.items.at(-1);
    s.id = i;
    s.label = s.possible ? `${SLOT_NAMES[a.row + a.col]}: “${a.text}” on every page (maybe)` : `${SLOT_NAMES[a.row + a.col]}: “${a.text}” … “${z.text}”`;
    return s;
  });
}

// Already erased (an opaque patch over most of it): not found again.
function covered(page, c) {
  for (const l of page.layers) {
    const ix = Math.min(l.x + l.w, c.x + c.w) - Math.max(l.x, c.x), iy = Math.min(l.y + l.h, c.y + c.h) - Math.max(l.y, c.y);
    if (ix > 0 && iy > 0 && ix * iy > 0.6 * c.w * c.h) return true;
  }
  return false;
}

// ponytail: 4 pages at a time, so margin OCR (a process per strip) overlaps
export async function scanCandidates(ctx, doc, { onProgress } = {}) {
  const pages = doc.pages.slice(), per = new Array(pages.length);
  let next = 0, done = 0;
  const worker = async () => {
    while (next < pages.length) {
      const i = next++, page = pages[i];
      const lines = await marginLines(ctx, page);
      per[i] = candidates(page, lines, i).filter((c) => !covered(page, c));
      onProgress?.(done++, pages.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return per.flat();
}
export const detect = async (ctx, doc, opts) => findSeries(await scanCandidates(ctx, doc, opts));

// ---------- erasing ----------
function snapRect(page, r, s) {
  const x0 = Math.max(0, Math.floor(r.x * s)), y0 = Math.max(0, Math.floor(r.y * s));
  const x1 = Math.min(Math.round(page.width * s), Math.ceil((r.x + r.w) * s)), y1 = Math.min(Math.round(page.height * s), Math.ceil((r.y + r.h) * s));
  return { px: { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) }, u: { x: x0 / s, y: y0 / s, w: Math.max(1, x1 - x0) / s, h: Math.max(1, y1 - y0) / s } };
}
function differs(a, b) {
  const da = ctxOf(a).getImageData(0, 0, a.width, a.height).data, db = ctxOf(b).getImageData(0, 0, b.width, b.height).data;
  let n = 0;
  for (let i = 0; i < da.length; i += 4) if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 30 && ++n > 3) return true;
  return false;
}

// Page-unit boxes of an op's glyphs (as glyphBoxes in exporter.js): 'core'
// is the advance up to the ascent, 'ink' adds the font's FontBBox.
function glyphs(b, ink = false) {
  const { m, x, y, fs, th, asc, bbox } = b.geo;
  const at = (u, v) => [u * m[0] + v * m[2] + m[4], u * m[1] + v * m[3] + m[5]];
  const out = [];
  let pen = 0;
  b.parts.forEach((p, k) => {
    const u0 = x + (pen / 1000) * fs * th;
    pen -= p;
    if (!b.glyph[k]) return;
    const u1 = x + (pen / 1000) * fs * th;
    let [ux0, ux1, vy0, vy1] = [Math.min(u0, u1), Math.max(u0, u1), y, y + asc * fs];
    if (ink && bbox) (ux0 = Math.min(ux0, u0 + bbox[0] * fs * th)), (ux1 = Math.max(ux1, u0 + bbox[2] * fs * th)), (vy0 = Math.min(vy0, y + bbox[1] * fs)), (vy1 = Math.max(vy1, y + bbox[3] * fs));
    const pts = [at(ux0, vy0), at(ux1, vy0), at(ux0, vy1), at(ux1, vy1)];
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    out.push({ x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
  });
  return out;
}

// Visible PDF text: the patch is the area drawn without those glyphs (what
// the text tool does), so Save drops them from the content too. Numbering
// that shares an op with other words ("Name (12) - Page: 1 of 2") gets a
// patch cut between the glyphs: the op is blanked inside it only, and Save
// keeps the glyphs it doesn't cover.
async function vectorPatch(page, c, ops) {
  const pad = c.h * 0.3;
  const over = ops.filter((b) => b.x1 > c.x - pad && b.x0 < c.x + c.w + pad && b.y1 > c.y && b.y0 < c.y + c.h && (b.y0 + b.y1) / 2 > c.y - pad && (b.y0 + b.y1) / 2 < c.y + c.h + pad);
  if (!over.length) return null;
  let box = { x0: c.x - pad, x1: c.x + c.w + pad, y0: c.y - pad, y1: c.y + c.h + pad };
  let lo = -Infinity, hi = Infinity; // kept glyphs' edges left and right of the number
  for (const b of over) {
    if (!b.parts) return 'skip';
    const core = glyphs(b), ink = glyphs(b, true);
    core.forEach((g, k) => {
      const mid = (g.x0 + g.x1) / 2;
      if (mid < c.x) lo = Math.max(lo, g.x1);
      else if (mid > c.x + c.w) hi = Math.min(hi, g.x0);
      else {
        // all it could paint, within reason
        const e = ink[k], cap = c.h;
        box = { x0: Math.min(box.x0, Math.max(e.x0, g.x0 - cap)), x1: Math.max(box.x1, Math.min(e.x1, g.x1 + cap)), y0: Math.min(box.y0, Math.max(e.y0, g.y0 - cap)), y1: Math.max(box.y1, Math.min(e.y1, g.y1 + cap)) };
      }
    });
  }
  box.x0 = Math.max(box.x0, lo);
  box.x1 = Math.min(box.x1, hi);
  if (box.x1 - box.x0 < c.h * 0.3) return 'skip';
  const s = page.workScale;
  const { u } = snapRect(page, { x: box.x0, y: box.y0, w: box.x1 - box.x0, h: box.y1 - box.y0 }, s);
  // the snapped rect must not reach into a kept glyph
  if (u.x < lo - 0.01) (u.w -= Math.ceil((lo - u.x) * s) / s), (u.x += Math.ceil((lo - u.x) * s) / s);
  if (u.x + u.w > hi + 0.01) u.w -= Math.ceil((u.x + u.w - hi) * s) / s;
  const clean = await renderWithout(page, { scale: s, rect: u, skip: new Set(over.map((b) => b.op)) });
  const orig = await renderWithout(page, { scale: s, rect: u, skip: new Set() });
  if (!differs(orig, clean)) return null; // invisible (an OCR layer): the ink is in the image
  const g = ctxOf(clean);
  g.save();
  g.translate(-u.x * s, -u.y * s);
  drawLayers(g, page, s);
  g.restore();
  return { kind: 'patch', id: uid(), ...u, canvas: clean };
}

// Scanned ink: like the eraser, the number's ink (dilated) is filled from
// the paper around it.
async function rasterPatch(page, c) {
  const s = page.workScale;
  const pad = c.h * 0.35;
  const { px, u } = snapRect(page, { x: c.x - pad, y: c.y - pad, w: c.w + 2 * pad, h: c.h + 2 * pad }, s);
  const region = await areaRegion(page, u, s);
  const img = ctxOf(region).getImageData(0, 0, region.width, region.height);
  const { width: w, height: h, data: d } = img;
  const luma = (i) => 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  // the box itself (OCR boxes can clip a mark: a little past it)
  const m = Math.round(0.15 * c.h * s);
  const bx0 = clamp(Math.round(c.x * s - px.x) - m, 0, w), bx1 = clamp(Math.round((c.x + c.w) * s - px.x) + m, 0, w);
  const by0 = clamp(Math.round(c.y * s - px.y) - m, 0, h), by1 = clamp(Math.round((c.y + c.h) * s - px.y) + m, 0, h);
  const hist = new Uint32Array(256);
  let tot = 0;
  for (let y = by0; y < by1; y++) for (let x = bx0; x < bx1; x++) hist[Math.round(luma(y * w + x))]++, tot++;
  if (!tot) return null;
  const thr = otsu(hist, tot);
  let lo = 255, hi = 0;
  for (let i = 0; i < 256; i++) if (hist[i]) (lo = Math.min(lo, i)), (hi = i);
  if (hi - lo < 60) return null; // no ink here
  const ink = new Uint8ClampedArray(w * h);
  let n = 0;
  for (let y = by0; y < by1; y++) {
    for (let x = bx0; x < bx1; x++) if (luma(y * w + x) <= thr) (ink[y * w + x] = 255), n++;
    // a rule under the footer is not the number
    for (let x = bx0; x < bx1; ) {
      let e = x;
      while (e < bx1 && ink[y * w + e]) e++;
      if (e - x > 1.5 * c.h * s) for (let k = x; k < e; k++) ink[y * w + k] = 0;
      x = Math.max(e, x + 1);
    }
  }
  if (!n) return null;
  const fill = dilate(ink, w, h, Math.max(2, Math.round(s * 0.6)));
  const out = makeCanvas(w, h);
  ctxOf(out).putImageData(fillHole(img, fill).image, 0, 0);
  return atSourceScale(page, { kind: 'patch', id: uid(), ...u, canvas: out });
}

async function erasePage(page, cands) {
  await rasterInfo(page);
  const ops = page.source.type === 'pdf' && cands.some((c) => c.src === 'text') ? await textOpBoxes(page) : [];
  const patches = [];
  let skipped = 0;
  for (const c of cands) {
    let p = c.src === 'text' ? await vectorPatch(page, c, ops) : null;
    if (!p) p = await rasterPatch(page, c);
    if (p && p !== 'skip') patches.push(p);
    else skipped++;
  }
  return { patches, skipped };
}

// Erase the chosen candidates: one undo step.
export async function removeNumbers(ctx, doc, cands, { onProgress } = {}) {
  const byPage = new Map();
  for (const c of cands) {
    const page = doc.pages[c.page];
    if (!byPage.has(page)) byPage.set(page, []);
    byPage.get(page).push(c);
  }
  let removed = 0, skipped = 0;
  await ctx.mutate(async () => {
    if (ctx.app.doc !== doc) return;
    ctx.history().push();
    try {
      let k = 0;
      for (const [page, list] of byPage) {
        onProgress?.(k++, byPage.size);
        if (!doc.pages.includes(page)) continue;
        const r = await erasePage(page, list);
        skipped += r.skipped;
        removed += r.patches.length;
        if (!r.patches.length) continue;
        page.layers = [...page.layers, ...r.patches];
        if (ctx.app.views.has(page)) ctx.refresh(page);
      }
    } catch (err) {
      ctx.history().revertLast();
      throw err;
    }
    if (!removed) ctx.history().revertLast();
  });
  return { removed, skipped };
}

// ---------- the Remove Page Numbers dialog ----------
let review = null; // { doc, series, chosen: Set(series id), from, to } while it is open

const progressText = (label) => (i, n) => {
  const el = document.getElementById('busy-text');
  if (el && (i % 10 === 0 || i === n - 1)) el.textContent = `${label} ${i + 1} of ${n}…`;
};

function inReview(c) {
  return review && review.chosen.has(c.series) && c.page + 1 >= review.from && c.page + 1 <= review.to;
}

async function removeDialog(ctx) {
  const doc = ctx.app.doc;
  const t0 = performance.now();
  const series = await ctx.busy('Looking for page numbers…', () => detect(ctx, doc, { onProgress: progressText('Looking for page numbers: page') }));
  ctx.app.pnDetectMs = performance.now() - t0;
  if (ctx.app.doc !== doc) return;
  if (!series.length) return ctx.toast('No page numbers found in the top or bottom margins.');
  for (const s of series) for (const c of s.items) c.series = s.id;
  const n = doc.pages.length;
  review = { doc, series, chosen: new Set(series.filter((s) => !s.possible).map((s) => s.id)), from: 1, to: n };
  const box = document.createElement('div');
  box.className = 'pn-dialog';
  box.innerHTML = `
    <p class="pn-count" data-count></p>
    <div class="pn-series">${series.map((s) => `<label><input type="checkbox" data-series="${s.id}" ${s.possible ? '' : 'checked'}> ${esc(s.label)} <span class="pn-note">(${s.items.length} pages)</span></label>`).join('')}</div>
    <div class="pn-row"><label>Pages <input data-k="from" type="number" min="1" max="${n}" value="1"></label><label>to <input data-k="to" type="number" min="1" max="${n}" value="${n}"></label>
      <button class="btn" data-step="-1">‹ Found</button><button class="btn" data-step="1">Found ›</button></div>`;
  const count = box.querySelector('[data-count]');
  const chosen = () => series.flatMap((s) => s.items).filter(inReview);
  const update = () => {
    review.chosen = new Set([...box.querySelectorAll('[data-series]')].filter((b) => b.checked).map((b) => +b.dataset.series));
    review.from = clamp(+box.querySelector('[data-k=from]').value || 1, 1, n);
    review.to = clamp(+box.querySelector('[data-k=to]').value || n, review.from, n);
    const list = chosen();
    count.textContent = `Found ${list.length} page number${list.length === 1 ? '' : 's'} on ${new Set(list.map((c) => c.page)).size} pages (highlighted).`;
    ctx.redrawOverlays();
  };
  box.addEventListener('input', update);
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]');
    if (!b) return;
    const cur = doc.pages.indexOf(ctx.app.current), dir = +b.dataset.step;
    const pages = [...new Set(chosen().map((c) => c.page))].sort((a, z) => a - z);
    const next = dir > 0 ? pages.find((p) => p > cur) : pages.reverse().find((p) => p < cur);
    if (next != null) ctx.scrollToPage(doc.pages[next], false);
  });
  update();
  const first = chosen()[0];
  if (first) ctx.scrollToPage(doc.pages[first.page], false);
  const res = await ctx.modal({ title: 'Remove Page Numbers', body: box, buttons: [{ label: 'Cancel', value: null }, { label: 'Remove', value: 'remove', primary: true }], width: 520 });
  const list = chosen();
  review = null;
  ctx.redrawOverlays();
  if (res !== 'remove' || ctx.app.doc !== doc || !list.length) return;
  const t1 = performance.now();
  const r = await ctx.busy('Removing page numbers…', () => removeNumbers(ctx, doc, list, { onProgress: progressText('Removing page numbers: page') }));
  ctx.app.pnRemoveMs = performance.now() - t1;
  ctx.app.pnLastRemove = r;
  ctx.toast(`Removed ${r.removed} page number${r.removed === 1 ? '' : 's'}${r.skipped ? `, ${r.skipped} left (they share their text with other words)` : ''}.`);
}

// ---------- overlay: the preview and the found numbers ----------
function paint(ctx, g, page, view) {
  const unit = page.width / view.overlay.width; // one canvas pixel
  if (preview && preview.page === page && ctx.app.doc === preview.doc) {
    const key = JSON.stringify(preview.s) + page.id + page.userRotation;
    if (previewCache?.key !== key) previewCache = { key, objs: buildSet(preview.doc, preview.s, 'preview', page).get(page) || [] };
    for (const o of previewCache.objs) {
      drawObject(g, o, 1 / unit);
      g.save();
      g.setLineDash([4 * unit, 3 * unit]);
      g.strokeStyle = 'rgba(47,111,224,.9)';
      g.lineWidth = unit;
      if (o.rot) {
        const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
        g.translate(cx, cy);
        g.rotate((o.rot * Math.PI) / 180);
        g.translate(-cx, -cy);
      }
      g.strokeRect(o.x, o.y, o.w, o.h);
      g.restore();
    }
  }
  if (review && review.doc === ctx.app.doc) {
    const i = review.doc.pages.indexOf(page);
    for (const s of review.series) for (const c of s.items) {
      if (c.page !== i || !inReview(c)) continue;
      g.fillStyle = 'rgba(255,196,0,.35)';
      g.strokeStyle = 'rgba(230,120,0,.95)';
      g.lineWidth = 1.5 * unit;
      g.fillRect(c.x - 2 * unit, c.y - 2 * unit, c.w + 4 * unit, c.h + 4 * unit);
      g.strokeRect(c.x - 2 * unit, c.y - 2 * unit, c.w + 4 * unit, c.h + 4 * unit);
    }
  }
}

registerFeature({
  id: 'pagenumbers',
  css: true,
  menu: [
    { menu: 'Document', label: 'Header & Footer…', cmd: 'hf.dialog' },
    { menu: 'Document', label: 'Remove Page Numbers…', cmd: 'hf.removeNumbers' },
  ],
  commands: {
    'hf.dialog': (ctx) => hfDialog(ctx),
    'hf.removeNumbers': (ctx) => removeDialog(ctx),
  },
  on: { 'doc-open': (ctx, doc) => readMarker(doc).catch((e) => console.warn('page-number marker', e)) },
  init(ctx) {
    registerPageExportHook(markerHook);
    ctx.addOverlayPainter((g, page, view) => paint(ctx, g, page, view));
    // test hooks
    ctx.pagenumbers = { buildSet, applySet: (s, set) => applySet(ctx, ctx.app.doc, norm({ slots: {}, ...s }), set || 'hf' + uid()), detect: (o) => detect(ctx, ctx.app.doc, o), removeNumbers: (c) => removeNumbers(ctx, ctx.app.doc, c), parseNumbering, findSeries };
  },
});
