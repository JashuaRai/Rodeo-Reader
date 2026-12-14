// Recognize Text (Document menu): OCR the whole document, a page range or the
// current page in the background with a pool of Apple Vision helpers (main/ocr.js).
// Results live on the page as `page.ocr` (shape in docs/ARCHITECTURE.md); the
// text tool reads them (textmodel.js ocrLines), search listens to `ocr-page`, and
// Save writes them as an invisible text layer (ocrlayer.js).
import { registerFeature, emit } from '../features.js';
import { ICONS } from '../icons.js';
import { drawLayers } from '../render.js';
import { renderRegion, textOpBoxes, hasEditDoc, dropIdleEditDoc, OPS as pdfjsOps, withPage } from '../pdfengine.js';
import { makeCanvas } from '../raster.js';
import { registerPageExportHook, contentOps, glyphBoxes } from '../exporter.js';
import { writeOcrLayer, pageInfo, doName } from '../ocrlayer.js';
import { addResult, current, exactView, stillShows, sourceLines, makeup, releaseMakeup, redoInfo, shrink, pageText, settleFindLines, norm, ownWords, liftedText } from '../ocrpage.js';

// ---------- which pages need OCR ----------
// skip: 'blank' | 'done' (has results for these pixels) | 'vector' (no image that could
// hold a line of text) | 'text' (an invisible text layer covers it already)
// else { raster(x, y), visible: [painted text boxes], native (px/unit), hadLayer }
// From the page's makeup (ocrscan-worker.js): no image decoded, nothing rendered.
async function plan(page, redo) {
  if (page.source.type === 'blank') return { skip: 'blank' };
  // results read from exactly these pixels (read again after edits, or after an
  // undo took away pixels the results were read from)
  const R = current(page);
  if (R && !redo && page.layers.every((l) => R.base.has(l))) return { skip: 'done' };
  if (page.source.type === 'image') return { raster: null, visible: [], native: 1, hadLayer: false };
  const mk = await makeup(page);
  // images that could hold a line of text: at least 100 x 20 pt, at 100 dpi or more (not a
  // logo dot, a rule or a thumbnail); OCR itself then says whether there are words
  const pt = page.ptPerUnit || 1;
  const ims = mk.images.filter((im) => im.w * pt >= 100 && im.h * pt >= 20 && im.scale / pt >= 100 / 72);
  if (!ims.length) {
    // no image and no visible text, yet painted: words drawn as outlines (Print to PDF can turn
    // fonts into paths). Read the whole page as a scan's picture is; Vision says whether there are words
    if (!mk.vector || mk.visible.length) return { skip: 'vector' };
    if (mk.inv.chars >= 20 && !redo) return { skip: 'text' }; // (recognized and saved before)
    return { raster: null, visible: [], painted: [], native: 0, hadLayer: mk.inv.chars > 0 };
  }
  const inRaster = (x, y) => ims.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
  let hit = 0;
  for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) if (inRaster(((i + 0.5) / 40) * page.width, ((j + 0.5) / 40) * page.height)) hit++;
  hit /= 4; // (as a count out of 400)
  // an existing OCR layer: invisible text over the images (painted text, like a
  // letterhead over a scan, stays and isn't OCR'd again: toUnits)
  const inv = mk.inv.boxes.filter((b) => inRaster(b.x + b.w / 2, b.y + b.h / 2));
  const area = inv.reduce((a, b) => a + b.w * b.h, 0);
  const chars = inv.length ? mk.inv.chars * (inv.length / mk.inv.boxes.length) : 0;
  // a layer worth keeping covers 2% of the image area (three or so lines); a fax
  // header or stamp alone doesn't make a page "done"
  const rasterArea = (hit / 400) * page.width * page.height;
  if (chars >= 20 && area >= 0.02 * rasterArea && !redo && (await usableText(page, inRaster, mk.visible, rasterArea))) return { skip: 'text' };
  const big = ims.filter((im) => im.w * im.h >= 0.05 * page.width * page.height && im.scale > 0);
  const visible = await realBoxes(page, mk.visible);
  return { raster: inRaster, visible, painted: await paintedWords(page, visible), native: Math.max(0, ...big.map((im) => im.scale)), hadLayer: chars > 0 };
}

// The makeup's painted-text boxes are guesses (half the font size a character, and each
// show after the first in a text object placed by the guessed widths before it). On a
// page that has painted text, the real ones: what each text operator paints, as pdf.js
// records it (textOpBoxes, its render mode with it: invisible text and annotations left
// out). If that can't be read, the guesses.
async function realBoxes(page, visible) {
  if (!visible.length || page.source.type !== 'pdf') return visible;
  try {
    // (textOpBoxes reads the page through the exporter's second pdf.js reader: one opened
    // for this is closed when the run settles or its document closes, dropReaders)
    const pdf = page.source.pdf, mine = !hasEditDoc(pdf);
    if (mine) opened.add(pdf);
    // (each glyph's own width and whether it's a space come with its bounds, from the
    // same rendering list: textOpBoxes' gl.widths, null for a space; post/kept-layer)
    const boxes = await textOpBoxes(page);
    // (its document closed while this read: dropReaders found nothing open yet)
    if (mine && !opened.has(pdf)) dropIdleEditDoc(pdf);
    const out = [];
    for (const b of boxes) {
      if ([3, 7].includes(b.tr) || b.annot || !(b.x1 > b.x0 && b.y1 > b.y0)) continue;
      // (each glyph's own painted box: the exporter's glyphBoxes 'painted', from
      // textOpBoxes' own list, spaces and spacing painting nothing)
      const v = b.parts ? b : b.allParts ? { ...b, parts: b.allParts, glyph: b.allGlyph } : null;
      const g = v?.geo ? glyphBoxes(v, 'painted').filter(Boolean).map((r) => ({ x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0 })) : null;
      if (g) out.push(...g);
      else out.push({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 });
    }
    return out;
  } catch {
    return visible;
  }
}
// The page's painted words (pdf.js's words whose centre lies on a painted glyph), by
// their letters: a recognized word that spells one inside its box is that word read
// again, however far Vision's box reaches past it
async function paintedWords(page, visible) {
  if (!visible.length || page.source.type !== 'pdf') return [];
  let words;
  try {
    words = (await sourceLines(page)).flatMap((l) => l.words);
  } catch {
    return [];
  }
  const on = (w) => visible.some((b) => w.x + w.w / 2 >= b.x && w.x + w.w / 2 <= b.x + b.w && w.y + w.h / 2 >= b.y && w.y + w.h / 2 <= b.y + b.h);
  return words.filter(on).map((w) => ({ key: norm(w.text), x: w.x, y: w.y, w: w.w, h: w.h }));
}
const opened = new Set(); // pdf.js documents whose second reader recognition opened
function dropReaders(pdfs = [...opened]) {
  for (const pdf of pdfs) if (opened.delete(pdf)) dropIdleEditDoc(pdf);
}

// Does the page's existing text, as pdf.js extracts it, hold real words over the images
// (letters or digits, 20 of them, covering 2% of the image area)? A layer of spaces or
// symbols doesn't make a page searchable.
async function usableText(page, inRaster, visible, rasterArea) {
  const shown = (w) => visible.some((b) => w.x + w.w / 2 > b.x - 1 && w.x + w.w / 2 < b.x + b.w + 1 && w.y + w.h / 2 > b.y - 1 && w.y + w.h / 2 < b.y + b.h + 1);
  let chars = 0, area = 0;
  for (const ln of await sourceLines(page)) for (const w of ln.words) {
    if (!inRaster(w.x + w.w / 2, w.y + w.h / 2) || shown(w)) continue;
    const n = (w.text.match(/[\p{L}\p{N}]/gu) || []).length;
    if (!n) continue;
    chars += n;
    area += w.w * w.h;
  }
  return chars >= 20 && area >= 0.02 * rasterArea;
}

// px per unit to read a page at: the scan's own resolution, between 150 and 300 dpi
function ocrScale(page, native) {
  const dpi = (d) => (d / 72) * (page.ptPerUnit || 1);
  return Math.min(Math.max(Math.min(native || dpi(300), dpi(300)), dpi(150)), 4200 / Math.max(page.width, page.height));
}

// The page's pixels (pristine render + the given layers, no objects) as 8-bit gray.
async function grayPixels(page, s, layers) {
  const W = Math.max(1, Math.round(page.width * s)), H = Math.max(1, Math.round(page.height * s));
  let c;
  if (page.source.type === 'pdf') c = await renderRegion(page.pdfPage, { scale: s });
  else {
    c = makeCanvas(W, H);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff';
    g.fillRect(0, 0, W, H);
    g.imageSmoothingQuality = 'high';
    if (page.source.canvas) g.drawImage(page.source.canvas, 0, 0, W, H);
  }
  const g = c.getContext('2d', { willReadFrequently: true });
  drawLayers(g, page, s, layers, true);
  const w = c.width, h = c.height;
  const d = g.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0, j = 0; j < gray.length; i += 4, j++) gray[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
  c.width = c.height = 0;
  return { w, h, gray };
}

// helper result (normalized, top-left) -> page units, kept to the raster area and
// off visible vector text (a mixed page's letterhead is real text already), word by
// word: a line that loses some words is cut down to the rest (text, box and quad)
function toUnits(page, res, raster, vt = [], painted = []) {
  const X = (v) => v * page.width, Y = (v) => v * page.height;
  const overlap = (b, w) => Math.max(0, Math.min(b.x + b.w, w.x + w.w) - Math.max(b.x, w.x)) * Math.max(0, Math.min(b.y + b.h, w.y + w.h) - Math.max(b.y, w.y));
  // (a word goes when at least half its box lies under painted text, overlapping boxes
  // counted once: sampled on a 24 x 8 grid over the word; touching it isn't enough)
  const under = (w) => {
    const near = vt.filter((b) => overlap(b, w) > 0);
    if (!near.length) return 0;
    let n = 0;
    for (let i = 0; i < 24; i++) for (let j = 0; j < 8; j++) {
      const x = w.x + ((i + 0.5) / 24) * w.w, y = w.y + ((j + 0.5) / 8) * w.h;
      if (near.some((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)) n++;
    }
    return n / 192;
  };
  const spelled = (w) => {
    const k = norm(w.text);
    return !!k && painted.some((p) => p.key === k && p.x + p.w / 2 >= w.x && p.x + p.w / 2 <= w.x + w.w && p.y + p.h / 2 >= w.y && p.y + p.h / 2 <= w.y + w.h);
  };
  const keep = (w) => (!raster || raster(w.x + w.w / 2, w.y + w.h / 2)) && under(w) < 0.5 && !spelled(w);
  const lines = [];
  for (const l of res.lines) {
    if (!l.text.trim()) continue;
    const ln = {
      text: l.text,
      x: X(l.x), y: Y(l.y), w: X(l.w), h: Y(l.h),
      quad: l.quad.map((v, i) => (i % 2 ? Y(v) : X(v))),
      words: l.words.map((w) => ({ text: w.text, x: X(w.x), y: Y(w.y), w: X(w.w), h: Y(w.h) })),
    };
    const words = ln.words.filter(keep);
    if (words.length === ln.words.length && ln.words.length) lines.push(ln);
    else if (words.length) lines.push(shrink(ln, words));
  }
  return lines;
}

// ---------- jobs ----------
// this page load's token: main ends its helpers' work when the page reloads or closes
const SESSION = crypto.randomUUID();
let job = null; // one recognition at a time per window
let jobIds = 0;
let renderQueue = Promise.resolve();
const oneRender = (fn) => (renderQueue = renderQueue.then(fn, fn));
// let a frame and input through before each page render
const breathe = () => new Promise((r) => (window.requestIdleCallback ? requestIdleCallback(r, { timeout: 60 }) : setTimeout(r, 0)));

export function start(ctx, pages, { redo = false } = {}) {
  if (job) {
    ctx.toast('Text recognition is already running.');
    return job;
  }
  const j = { id: ++jobIds, doc: ctx.app.doc, total: pages.length, done: 0, ocred: 0, skipped: {}, kept: {}, keptPages: {}, failed: [], cancelled: false, t0: performance.now(), renderMs: 0, waitMs: 0, visionMs: 0 };
  job = j;
  showStatus(ctx);
  j.promise = run(ctx, j, pages, redo).then(
    () => finish(ctx, j),
    (e) => { j.error = e; finish(ctx, j); ctx.fail(e); },
  );
  return j;
}

async function run(ctx, j, pages, redo) {
  const { procs } = await ctx.host.feat('ocr-info', { session: SESSION });
  const inflight = new Set();
  for (const page of pages) {
    while (inflight.size >= procs + 2) await Promise.race(inflight);
    if (j.cancelled) break;
    // (each step holds the page itself while it reads it: a page waiting for Vision, ten of them
    // at a time, keeps its gray pixels, not its decoded 33 MB picture)
    const p = onePage(ctx, j, page, redo)
      .catch((e) => !j.cancelled && j.failed.push({ page: j.doc.pages.indexOf(page) + 1, error: String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') }))
      .finally(() => {
        j.done++;
        inflight.delete(p);
        showStatus(ctx);
      });
    inflight.add(p);
  }
  await Promise.allSettled([...inflight]);
}

async function onePage(ctx, j, page, redo, attempt = 0) {
  const skip = (why) => (j.skipped[why] = (j.skipped[why] || 0) + 1);
  if (!j.doc.pages.includes(page)) return skip('gone');
  const p = await plan(page, redo);
  if (p.skip) return skip(p.skip);
  if (j.cancelled) return;
  const s = ocrScale(page, p.native);
  const layers = page.layers;
  const px = await oneRender(async () => {
    if (j.cancelled) return null;
    await breathe();
    const t0 = performance.now();
    const px = await grayPixels(page, s, layers);
    j.renderMs += performance.now() - t0;
    return px;
  });
  if (!px || j.cancelled) return; // (Stop while it was rendering)
  const t1 = performance.now();
  let res;
  for (;;) {
    if (j.cancelled) return; // (Stop while it waited for room: nothing more is sent)
    try {
      res = await ctx.host.feat('ocr-recognize', { session: SESSION, job: j.id, ...px });
      break;
    } catch (e) {
      // every window's queued pages share one byte budget in main: wait for room
      if (!/OCR queue full/.test(e?.message) || j.cancelled) throw e;
      j.full = (j.full || 0) + 1;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  j.waitMs += performance.now() - t1; // queue + Vision + IPC
  j.visionMs += res.ms;
  if (j.cancelled || !j.doc.pages.includes(page)) return;
  // an undo took away pixels it was read from while it ran: read it again
  if (!layers.every((l) => page.layers.includes(l))) {
    if (attempt < 2) return onePage(ctx, j, page, redo, attempt + 1);
    throw new Error('the page kept changing while it was read');
  }
  // Redo replaces the file's own layer only where that touches nothing else (replaceable)
  let rep = { ok: false, shows: null };
  if (redo && p.hadLayer) rep = await replaceable(page);
  // (after the last wait: Stop, a removed page or an undo that took the pixels away win)
  if (j.cancelled || !j.doc.pages.includes(page)) return;
  if (!layers.every((l) => page.layers.includes(l))) {
    if (attempt < 2) return onePage(ctx, j, page, redo, attempt + 1);
    throw new Error('the page kept changing while it was read');
  }
  if (redo && p.hadLayer && !rep.ok) {
    j.kept[rep.why] = (j.kept[rep.why] || 0) + 1;
    (j.keptPages[rep.why] ||= []).push(j.doc.pages.indexOf(page) + 1);
  }
  // (a page whose old layer is replaced has no painted text at all, and that layer may
  // have covered more than the images, text drawn as outlines say: keep every line read)
  const lines = toUnits(page, res, rep.ok ? null : p.raster, p.visible, p.painted);
  addResult(page, { lines, source: 'vision', scale: s }, layers, { redo, replaces: rep.ok, shows: rep.shows, drop: rep.drop, reachable: reachableLayers(ctx, j.doc, page) });
  ctx.sideChange(j.doc); // results are unsaved work
  j.ocred++;
  await publish(page);
}

// Can Redo remove this page's old invisible text without touching anything else?
// pdf.js must read every text-show on the page as invisible (render mode 3), each either
// in the page's own content or in a form the page content draws directly, and the
// page's makeup (ocrscan-worker.js redoInfo) must agree: the same number of shows in
// the page content by the exporter's tokenizer, every inline image read to its exact end, and
// each form holding text holds invisible text only, no painting, is drawn once on this
// page and is used nowhere else (the usual OCRmyPDF layer). Then Save drops
// those shows and that form's one `Do`, whole. { ok, why ('visible' | 'forms' | 'inline'
// (unreadable image data) | 'unsure'), shows, drop: [form names] }
async function replaceable(page) {
  if (page.source.type !== 'pdf') return { ok: false, why: 'unsure' };
  let ol;
  try {
    ol = await withPage(page.pdfPage, () => page.pdfPage.getOperatorList({ intent: 'any', isEditing: true })); // (no picture decoded for it: scripts/vendor.mjs)
  } catch {
    return { ok: false, why: 'unsure' };
  }
  const O = pdfjsOps;
  const SHOW = new Set([O.showText, O.showSpacedText, O.nextLineShowText, O.nextLineSetSpacingShowText]);
  let tr = 0, forms = 0, annots = 0, shows = 0, inForms = 0;
  const stack = [];
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i];
    if (fn === O.beginAnnotation) annots++;
    else if (fn === O.endAnnotation) annots--;
    if (annots) continue; // (annotation appearances aren't the page's content)
    if (fn === O.save) stack.push(tr);
    else if (fn === O.restore) tr = stack.length ? stack.pop() : tr;
    else if (fn === O.paintFormXObjectBegin) forms++, stack.push(tr);
    else if (fn === O.paintFormXObjectEnd) forms--, (tr = stack.length ? stack.pop() : tr);
    else if (fn === O.setTextRenderingMode) tr = ol.argsArray[i][0];
    else if (SHOW.has(fn)) {
      if (tr !== 3) return { ok: false, why: 'visible' };
      if (forms > 1) return { ok: false, why: 'forms' };
      forms ? inForms++ : shows++;
    }
  }
  if (!shows && !inForms) return { ok: false, why: 'unsure' };
  let info;
  try {
    info = await redoInfo(page);
  } catch {
    info = null;
  }
  if (!info) return { ok: false, why: 'unsure' };
  // inline images are fine when the exporter's tokenizer reads every one to its exact end
  // (Save reads the same content the same way); data it can't delimit leaves the rest unknown
  const ops = contentOps(info.content);
  if (ops.unreadable != null || ops.some((o) => o.op === 'ID' && o.exact === false)) return { ok: false, why: 'inline' };
  if (ops.filter((o) => SHOW_OPS.has(o.op)).length !== shows) return { ok: false, why: 'unsure' };
  // how often the content draws each form, by that same read (pageInfo's, at Save)
  const draws = new Map();
  for (const o of ops) {
    const name = o.op === 'Do' && doName(info.content.slice(o.start, o.end));
    if (name) draws.set(name, (draws.get(name) || 0) + 1);
  }
  // (only forms the content draws: one the resources name but nothing draws is no text of the page)
  const text = Object.entries(info.forms).filter(([name, f]) => f.shows > 0 && draws.get(name) > 0);
  if (text.some(([name, f]) => !f.invisibleOnly || draws.get(name) !== 1 || f.elsewhere)) return { ok: false, why: 'forms' };
  if (text.reduce((n, [, f]) => n + f.shows, 0) !== inForms) return { ok: false, why: 'unsure' };
  return { ok: true, shows, drop: text.map(([name]) => name) };
}
const SHOW_OPS = new Set(['Tj', 'TJ', "'", '"']);


// page numbers as ranges: [3, 4, 5, 9] -> '3–5, 9'
function pageRanges(ns) {
  const out = [];
  for (const n of [...new Set(ns)].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last && n === last[1] + 1) last[1] = n;
    else out.push([n, n]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
}

// the layers of every state the doc's undo history can still reach, for `page`
function reachableLayers(ctx, doc, page) {
  const h = ctx.app.doc === doc ? ctx.app.history : ctx.app.tabs.find((t) => t.doc === doc)?.history;
  const out = [page.layers];
  if (!h) return out;
  const visit = (snap) => {
    for (const [p, l] of snap?.states || []) if (p === page) out.push(l);
  };
  for (const s of h.undoStack) {
    visit(s);
    for (const r of s.redo || []) visit(r);
  }
  for (const s of h.redoStack) visit(s);
  return out;
}

// tell search what page.ocr now is, when that changed since it was last told
// (edits that hide words, undo/redo that bring them back, new results)
const published = new WeakMap(); // page -> the sig last announced
async function publish(page) {
  if (!page._ocr && !published.has(page)) return;
  // (objects placed on top don't remove words: "What removes text")
  const layers = page.layers, R = current(page);
  const v = R ? await exactView(page, R, layers) : undefined;
  if (page.layers !== layers) return; // edited meanwhile: that edit's own publish follows
  // (what Find indexes: the same words Save writes, worked out now; integ)
  const changed = await settleFindLines(page);
  if (page.layers !== layers) return;
  if ((v?.sig ?? null) === (published.get(page) ?? null) && !changed) return;
  published.set(page, v?.sig ?? null);
  emit('ocr-page', page);
}

function finish(ctx, j) {
  if (job === j) job = null;
  if (!job) releaseMakeup(), dropReaders();
  j.ms = Math.round(performance.now() - j.t0);
  showStatus(ctx);
  const sk = Object.values(j.skipped).reduce((a, b) => a + b, 0);
  const parts = [`${j.ocred} page${j.ocred === 1 ? '' : 's'} recognized`];
  if (j.skipped.text) parts.push(`${j.skipped.text} already had text`);
  if (sk - (j.skipped.text || 0)) parts.push(`${sk - (j.skipped.text || 0)} needed none`);
  const kept = Object.values(j.kept).reduce((a, b) => a + b, 0);
  if (kept) {
    const why = { visible: 'visible text', forms: 'text inside forms', inline: "inline image data that couldn't be read", unsure: "couldn't be checked" };
    const by = Object.entries(why).filter(([k]) => j.keptPages[k]?.length).map(([k, w]) => `${w}: page${j.keptPages[k].length === 1 ? '' : 's'} ${pageRanges(j.keptPages[k])}`);
    parts.push(`${kept} kept old searchable text (${by.join(', ')}). Redo can replace matching lines when you save`);
  }
  if (j.failed.length) parts.push(`${j.failed.length} failed (page ${j.failed.slice(0, 5).map((f) => f.page).join(', ')}${j.failed.length > 5 ? '…' : ''})`);
  if (ctx.app.doc === j.doc) ctx.toast((j.cancelled ? 'Text recognition stopped: ' : 'Text recognition done: ') + parts.join(', ') + '.', 5000);
  // the pages' text is editable now: Edit Text shows its boxes (editboxes.js) without another click
  if (!j.cancelled && (j.ocred || j.skipped.text) && ctx.app.doc === j.doc && !ctx.app.isTextTool() && !ctx.app.drag) ctx.setTool('text');
}

function cancel(ctx) {
  if (!job) return;
  job.cancelled = true;
  ctx.host.feat('ocr-cancel', { session: SESSION, job: job.id });
}

// ---------- how far it is: above the hint line, in the left panel ----------
let statusEl = null;
function showStatus(ctx) {
  if (!statusEl) {
    statusEl = document.createElement('div');
    statusEl.id = 'ocr-status';
    statusEl.innerHTML = '<span class="ocr-text"></span><button class="ocr-stop" title="Stop recognizing text">Stop</button><span class="bar"><i></i></span>';
    statusEl.querySelector('button').onclick = () => cancel(ctx);
    document.getElementById('status').before(statusEl);
  }
  const j = job;
  statusEl.hidden = !j || j.doc !== ctx.app.doc;
  if (!j) return;
  const left = j.done ? ((performance.now() - j.t0) / j.done) * (j.total - j.done) : 0;
  const eta = !j.done ? '' : left < 45000 ? ', under a minute left' : `, about ${Math.round(left / 60000)} min left`;
  statusEl.querySelector('.bar i').style.width = (100 * j.done) / j.total + '%';
  statusEl.querySelector('.ocr-text').textContent = `OCR ${j.done} / ${j.total}${eta}`;
}

// ---------- the range dialog ----------
// start the helpers (and Vision's models) with a line of text
function warm(ctx) {
  const c = makeCanvas(600, 80);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 600, 80);
  g.fillStyle = '#000';
  g.font = '32px Helvetica';
  g.fillText('Recognize text 0123', 20, 52);
  const d = g.getImageData(0, 0, 600, 80).data, gray = new Uint8Array(600 * 80);
  for (let j = 0; j < gray.length; j++) gray[j] = d[j * 4];
  return ctx.host.feat('ocr-warm', { session: SESSION, w: 600, h: 80, gray });
}

async function askRange(ctx, { title = 'Recognize Text', button = 'Recognize', redo = true } = {}) {
  if (redo) warm(ctx);
  const n = ctx.app.doc.pages.length;
  const cur = ctx.app.doc.pages.indexOf(ctx.app.current) + 1;
  const body = document.createElement('div');
  body.className = 'ocr-dialog';
  body.innerHTML = `
    <label><input type="radio" name="ocr-r" value="all" ${redo ? 'checked' : ''}> All pages (${n})</label>
    <label><input type="radio" name="ocr-r" value="cur" ${redo ? '' : 'checked'}> Current page (${cur})</label>
    <label><input type="radio" name="ocr-r" value="range"> Pages <input class="ocr-from" type="number" min="1" max="${n}" value="1"> to <input class="ocr-to" type="number" min="1" max="${n}" value="${n}"></label>
    ${redo ? '<label class="ocr-redo"><input type="checkbox" class="ocr-redo-box"> Redo pages that already have text</label>' : ''}`;
  for (const i of body.querySelectorAll('input[type=number]')) i.onfocus = () => (body.querySelector('[value=range]').checked = true);
  const ok = await ctx.modal({ title, body, buttons: [{ label: 'Cancel', value: null }, { label: button, value: true, primary: true }] });
  if (!ok) return null;
  const which = body.querySelector('input[name=ocr-r]:checked').value;
  let from = 1, to = n;
  if (which === 'cur') from = to = cur;
  if (which === 'range') {
    from = Math.max(1, Math.min(n, Math.round(+body.querySelector('.ocr-from').value) || 1));
    to = Math.max(from, Math.min(n, Math.round(+body.querySelector('.ocr-to').value) || n));
  }
  return { from, to, redo: !!body.querySelector('.ocr-redo-box')?.checked };
}

// ---------- the feature ----------
registerFeature({
  id: 'ocr',
  css: true,
  menu: [
    { menu: 'Document', label: 'Recognize Text…', accelerator: 'CmdOrCtrl+Alt+R', cmd: 'ocr.recognize' },
    { menu: 'Document', label: 'Recognize Text on This Page', cmd: 'ocr.page' },
    { menu: 'Document', label: 'Stop Recognizing Text', cmd: 'ocr.stop' },
  ],
  commands: {
    // arg (tests, other features): { from, to, redo } skips the dialog. Returns the job;
    // job.promise settles when it's over. The command itself returns right away.
    'ocr.recognize': async (ctx, arg) => {
      const r = arg?.from ? arg : await askRange(ctx);
      if (!r || !ctx.app.doc) return null;
      const pages = ctx.app.doc.pages.slice(r.from - 1, r.to);
      return start(ctx, pages, { redo: !!r.redo });
    },
    'ocr.page': (ctx) => start(ctx, [ctx.app.current], { redo: true }),
    'ocr.stop': (ctx) => cancel(ctx),
  },
  init(ctx) {
    const tb = document.createElement('button');
    tb.className = 'tb text icon';
    tb.dataset.cmd = 'ocr.recognize';
    tb.title = 'Recognize text on scans (⌥⌘R): makes them searchable and editable';
    tb.innerHTML = ICONS.ocr + '<span>OCR</span>';
    document.getElementById('tb-doc').prepend(tb);
    ctx.on('tab-switch', () => showStatus(ctx));
    // a close stops the run on its document as it starts: results stop arriving, so a Save
    // at its prompt saves what's in and the close goes through (cancelling the prompt
    // leaves the run stopped; pages already read are skipped as done next time)
    ctx.on('doc-closing', (doc) => job?.doc === doc && cancel(ctx));
    ctx.on('doc-close', (doc) => (job?.doc === doc && cancel(ctx), dropReaders(doc.pages.map((p) => p.source.pdf).filter(Boolean))));
    // words dropped by an edit (or brought back by undo/redo): tell search
    ctx.on('page-edited', (page) => page._ocr && publish(page).catch(console.error));
    // Save: the page's words (pageText), written as the invisible layer
    registerPageExportHook(async (a) => {
      const { out, pg, page, sourceText, toPdf, superseded } = a;
      const R = current(page), lifted = page.objects.flatMap(liftedText); // (and the words of recognized blocks moved here)
      if (!R && !lifted.length) return;
      // a flattened page (scanned image pages too) or the raster fallback of an encrypted
      // source: the exporter says so by giving the words it carried (sourceText)
      const flat = sourceText != null;
      // Redo removes the old layer only where Save's own read of the content matches what
      // was checked (replaceable); a flattened page has no source content left to edit
      let strip = false;
      if (R?.replaces && !flat) {
        const info = pageInfo(out, pg, a.sourceRefs);
        strip = !!(info && !info.unreadable && info.shows === R.shows && (R.drop || []).every((n) => info.dos.get(n) === 1));
      }
      const lines = await pageText(page, R, { flat, sourceText, toPdf, replaced: strip, superseded });
      if (a.glyphs && superseded?.size) a.glyphs.superseded = superseded;
      // (a normal Save keeps the page's own text beside the layer: its words, for the gaps)
      const others = flat ? [] : (await ownWords(page)).filter((w) => !(strip && w.inv) && !superseded?.has(w.op)).map((w) => w.quad);
      writeOcrLayer({ ...a, lines: [...lines, ...lifted], strip, drop: strip ? R.drop : [], others });
    });
    window.__lsOcr = { start: (pages, o) => start(ctx, pages, o), get job() { return job; }, info: (p) => p._ocr, plan, ocrScale, grayPixels, warm: () => warm(ctx), session: SESSION, releaseMakeup, replaceable }; // tests, probes
  },
});
