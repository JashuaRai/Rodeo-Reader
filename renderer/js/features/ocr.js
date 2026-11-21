// Recognize Text (Document menu): OCR the whole document, a page range or the
// current page in the background with a pool of Apple Vision helpers (main/ocr.js).
// Results live on the page as `page.ocr` (shape in docs/ARCHITECTURE.md); the
// text tool reads them (textmodel.js ocrLines), search listens to `ocr-page`, and
// Save writes them as an invisible text layer (ocrlayer.js).
import { registerFeature, emit } from '../features.js';
import { drawLayers } from '../render.js';
import { renderRegion, OPS as pdfjsOps, withPage } from '../pdfengine.js';
import { makeCanvas } from '../raster.js';
import { registerPageExportHook, registerOwnTextFilter, contentOps } from '../exporter.js';
import { writeOcrLayer, pageInfo } from '../ocrlayer.js';
import { addResult, current, exactView, stillShows, sourceLines, pageWords, makeup, releaseMakeup, redoInfo } from '../ocrpage.js';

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
  if (!ims.length) return { skip: 'vector' };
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
  return { raster: inRaster, visible: mk.visible, native: Math.max(0, ...big.map((im) => im.scale)), hadLayer: chars > 0 };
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
  drawLayers(g, page, s, layers);
  const w = c.width, h = c.height;
  const d = g.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0, j = 0; j < gray.length; i += 4, j++) gray[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
  c.width = c.height = 0;
  return { w, h, gray };
}

// helper result (normalized, top-left) -> page units, kept to the raster area and
// off visible vector text (a mixed page's letterhead is real text already)
function toUnits(page, res, raster, vt = []) {
  const X = (v) => v * page.width, Y = (v) => v * page.height;
  const lines = [];
  for (const l of res.lines) {
    if (!l.text.trim()) continue;
    const ln = {
      text: l.text,
      x: X(l.x), y: Y(l.y), w: X(l.w), h: Y(l.h),
      quad: l.quad.map((v, i) => (i % 2 ? Y(v) : X(v))),
      words: l.words.map((w) => ({ text: w.text, x: X(w.x), y: Y(w.y), w: X(w.w), h: Y(w.h) })),
    };
    if (raster && !raster(ln.x + ln.w / 2, ln.y + ln.h / 2)) continue;
    const area = ln.w * ln.h || 1;
    if (vt.some((b) => Math.max(0, Math.min(b.x + b.w, ln.x + ln.w) - Math.max(b.x, ln.x)) * Math.max(0, Math.min(b.y + b.h, ln.y + ln.h) - Math.max(b.y, ln.y)) > 0.3 * area)) continue;
    lines.push(ln);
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

function start(ctx, pages, { redo = false } = {}) {
  if (job) {
    ctx.toast('Text recognition is already running.');
    return job;
  }
  const j = { id: ++jobIds, doc: ctx.app.doc, total: pages.length, done: 0, ocred: 0, skipped: {}, kept: {}, failed: [], cancelled: false, t0: performance.now(), renderMs: 0, waitMs: 0, visionMs: 0 };
  job = j;
  showStatus(ctx);
  j.promise = run(ctx, j, pages, redo).then(
    () => finish(ctx, j),
    (e) => (finish(ctx, j), ctx.fail(e)),
  );
  return j;
}

async function run(ctx, j, pages, redo) {
  const { procs } = await ctx.host.feat('ocr-info', { session: SESSION });
  const inflight = new Set();
  for (const page of pages) {
    while (inflight.size >= procs + 2) await Promise.race(inflight);
    if (j.cancelled) break;
    // (held while it is read, so its renders and operator list are decoded
    // once; released after, so a page range is freed page by page)
    const p = withPage(page.pdfPage, () => onePage(ctx, j, page, redo))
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
  if (redo && p.hadLayer && !rep.ok) j.kept[rep.why] = (j.kept[rep.why] || 0) + 1;
  // (a page whose old layer is replaced has no painted text at all, and that layer may
  // have covered more than the images, text drawn as outlines say: keep every line read)
  const lines = toUnits(page, res, rep.ok ? null : p.raster, p.visible);
  addResult(page, { lines, source: 'vision', scale: s }, layers, { redo, replaces: rep.ok, shows: rep.shows, drop: rep.drop, reachable: reachableLayers(ctx, j.doc, page) });
  ctx.sideChange(j.doc); // results are unsaved work
  j.ocred++;
  await publish(page);
}

// Can Redo remove this page's old invisible text without touching anything else?
// pdf.js must read every text-show on the page as invisible (render mode 3), each either
// in the page's own content or in a form the page content draws directly, and the
// page's makeup (ocrscan-worker.js redoInfo) must agree: the same number of shows in
// the page content by the tokenizer, no inline image (its data can't yet be delimited
// exactly), and each form holding text holds invisible text only, no painting, is drawn
// once on this page and is used nowhere else (the usual OCRmyPDF layer). Then Save drops
// those shows and that form's one `Do`, whole. { ok, why ('visible' | 'forms' | 'inline'
// | 'unsure'), shows, drop: [form names] }
async function replaceable(page) {
  if (page.source.type !== 'pdf') return { ok: false, why: 'unsure' };
  let ol;
  try {
    ol = await withPage(page.pdfPage, () => page.pdfPage.getOperatorList()); // (during a read it is held: cached)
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
  if (info.inline) return { ok: false, why: 'inline' };
  if (info.shows !== shows || contentOps(info.content).filter((o) => SHOW_OPS.has(o.op)).length !== shows) return { ok: false, why: 'unsure' };
  const text = Object.entries(info.forms).filter(([, f]) => f.shows > 0);
  if (text.some(([, f]) => !f.invisibleOnly || f.draws !== 1 || f.elsewhere)) return { ok: false, why: 'forms' };
  if (text.reduce((n, [, f]) => n + f.shows, 0) !== inForms) return { ok: false, why: 'unsure' };
  return { ok: true, shows, drop: text.map(([name]) => name) };
}
const SHOW_OPS = new Set(['Tj', 'TJ', "'", '"']);

// The page's words for the saved text layer: one definition for every save path. `source`:
// the file's own words that still show ("What removes text": layers, and for a flattened
// file objects too), all of them, or only its painted text when the old invisible layer
// is `replaced`; an exact overprint once. `ocr`: recognized words where the source has
// none. A normal Save writes `ocr` (the source text is in the copied page already); a
// flattened page, whose source text is gone, writes both, the source words where their
// glyphs were drawn (pageWords).
async function pageText(page, R, { baked = false, replaced = false } = {}) {
  const cover = baked ? page.objects || [] : null;
  const ocrLines = R ? (await (cover ? exactView(page, R, page.layers, cover) : exactView(page, R, page.layers))).lines : [];
  if (page.source.type !== 'pdf' || (!baked && (!ocrLines.length || replaced))) return { source: [], ocr: ocrLines };
  // (positions only matter where source words get written: a flattened page)
  const all = baked ? await pageWords(page) : await sourceLines(page);
  const src = all.filter((l) => l.vis !== false || !replaced);
  const seen = new Set();
  const once = (w) => {
    const k = `${w.text}@${w.x.toFixed(1)},${w.y.toFixed(1)},${w.w.toFixed(1)}`; // (an exact overprint once)
    return !seen.has(k) && seen.add(k);
  };
  let source;
  if (baked) {
    // the file's own text glyph by glyph ("What removes text"), judged even with no edit
    // (text the file itself hides stays hidden): runs of glyphs that still show are the
    // carried words, each on its own baseline
    const items = src.flatMap((l) => l.words.map((w) => ({ cells: w.glyphs, unit: 'glyph', painted: l.vis !== false, w, l })));
    const res = await stillShows(page, items, [], page.layers, cover || []);
    const byLine = new Map();
    items.forEach((it, n) => {
      let run = [];
      const out = byLine.get(it.l) || byLine.set(it.l, []).get(it.l);
      const end = () => {
        if (!run.length) return;
        const a = run[0], z = run.at(-1);
        const x = Math.min(...run.map((q) => q.x)), y = Math.min(...run.map((q) => q.y));
        const w = { text: run.map((q) => q.ch).join(''), x, y, w: Math.max(...run.map((q) => q.x + q.w)) - x, h: Math.max(...run.map((q) => q.y + q.h)) - y, base: { ...a.base, x1: z.base.x1, y1: z.base.y1 } };
        if (once(w)) out.push(w);
        run = [];
      };
      it.cells.forEach((q, j) => (res[n][j] ? end() : run.push(q)));
      end();
    });
    source = src.map((l) => ({ ...l, words: byLine.get(l) || [] })).filter((l) => l.words.length);
  } else {
    // a copy keeps the file's text minus what pixel edits removed (the exporter's job):
    // recognized words go only where none of it is
    const items = src.flatMap((l) => l.words.map((w) => ({ cells: [w], unit: 'word', w })));
    const res = page.layers.length ? await stillShows(page, items, [], page.layers) : items.map(() => [false]);
    source = [{ words: items.filter((_, n) => !res[n][0]).map((it) => it.w).filter(once) }];
  }
  const there = source.flatMap((l) => l.words);
  const inside = (w) => there.some((b) => w.x + w.w / 2 > b.x && w.x + w.w / 2 < b.x + b.w && w.y + w.h / 2 > b.y && w.y + w.h / 2 < b.y + b.h);
  return { source, ocr: ocrLines.map((l) => ({ ...l, words: l.words.filter((w) => !inside(w)) })) };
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
  if ((v?.sig ?? null) === (published.get(page) ?? null)) return;
  published.set(page, v?.sig ?? null);
  emit('ocr-page', page);
}

function finish(ctx, j) {
  if (job === j) job = null;
  if (!job) releaseMakeup();
  j.ms = Math.round(performance.now() - j.t0);
  showStatus(ctx);
  const sk = Object.values(j.skipped).reduce((a, b) => a + b, 0);
  const parts = [`${j.ocred} page${j.ocred === 1 ? '' : 's'} recognized`];
  if (j.skipped.text) parts.push(`${j.skipped.text} already had text`);
  if (sk - (j.skipped.text || 0)) parts.push(`${sk - (j.skipped.text || 0)} needed none`);
  const kept = Object.values(j.kept).reduce((a, b) => a + b, 0);
  if (kept) parts.push(`${kept} kept their old text layer (${[j.kept.visible && `${j.kept.visible} with visible text`, j.kept.forms && `${j.kept.forms} with text inside forms`, j.kept.inline && `${j.kept.inline} with inline images`, j.kept.unsure && `${j.kept.unsure} couldn't be checked`].filter(Boolean).join(', ')}; new words were added only where it had none)`);
  if (j.failed.length) parts.push(`${j.failed.length} failed (page ${j.failed.slice(0, 5).map((f) => f.page).join(', ')}${j.failed.length > 5 ? '…' : ''})`);
  if (ctx.app.doc === j.doc) ctx.toast((j.cancelled ? 'Text recognition stopped: ' : 'Text recognition done: ') + parts.join(', ') + '.', 5000);
}

function cancel(ctx) {
  if (!job) return;
  job.cancelled = true;
  ctx.host.feat('ocr-cancel', { session: SESSION, job: job.id });
}

// ---------- status bar ----------
let statusEl = null;
function showStatus(ctx) {
  if (!statusEl) {
    statusEl = document.createElement('span');
    statusEl.id = 'ocr-status';
    statusEl.innerHTML = '<span class="ocr-text"></span><button class="ocr-stop" title="Stop recognizing text">Stop</button>';
    statusEl.querySelector('button').onclick = () => cancel(ctx);
    document.getElementById('status-page').before(statusEl);
  }
  const j = job;
  statusEl.hidden = !j || j.doc !== ctx.app.doc;
  if (!j) return;
  const left = j.done ? ((performance.now() - j.t0) / j.done) * (j.total - j.done) : 0;
  const eta = !j.done ? '' : left < 45000 ? ', under a minute left' : `, about ${Math.round(left / 60000)} min left`;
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
    tb.className = 'tb text';
    tb.dataset.cmd = 'ocr.recognize';
    tb.title = 'Recognize text on scans (⌥⌘R): makes them searchable and editable';
    tb.textContent = 'OCR';
    document.querySelector('[data-cmd=open]')?.before(tb);
    ctx.on('tab-switch', () => showStatus(ctx));
    ctx.on('doc-close', (doc) => job?.doc === doc && cancel(ctx));
    // words dropped by an edit (or brought back by undo/redo): tell search
    ctx.on('page-edited', (page) => page._ocr && publish(page).catch(console.error));
    // Save: the page's words (pageText), written as the invisible layer
    registerPageExportHook(async (a) => {
      const { out, pg, page, sourceTextKept } = a;
      const R = current(page);
      const baked = page.source.type === 'pdf' && !sourceTextKept; // flattened or raster fallback
      // Redo removes the old layer only where Save's own read of the content matches what
      // was checked (replaceable); a flattened page has no source content left to edit
      let strip = false;
      if (R?.replaces && !baked) {
        const info = pageInfo(out, pg);
        strip = !!(info && !info.inline && info.shows === R.shows && (R.drop || []).every((n) => info.dos.get(n) === 1));
      }
      const { source, ocr } = await pageText(page, R, { baked, replaced: baked ? !!R?.replaces : strip });
      // a flattened page's own words: the exporter carries them (a.sourceText),
      // and this hook writes those it didn't. (integ: the exporter carries
      // invisible text only over ink; a page whose old layer Recognize Text
      // kept carries all of that layer, as before. Needs a decision.)
      const carried = (w) => {
        const [x, y] = a.toPdf(w.base?.x0 ?? w.x, w.base?.y0 ?? w.y + w.h);
        return a.sourceText.some((s) => s.text.trim() === w.text.trim() && Math.hypot(s.quad[0][0] - x, s.quad[0][1] - y) < 2);
      };
      const own = !baked ? [] : !a.sourceText ? source : !R || R.replaces ? [] : source.map((l) => ({ ...l, words: l.words.filter((w) => !carried(w)) })).filter((l) => l.words.length);
      return writeOcrLayer({ ...a, lines: [...own, ...ocr], strip, drop: strip ? R.drop : [] });
    });
    // after Redo, a flattened page carries only its painted text: the new result
    // replaces the file's invisible layer
    registerOwnTextFilter((page, b) => !([3, 7].includes(b.tr) && current(page)?.replaces));
    window.__lsOcr = { start: (pages, o) => start(ctx, pages, o), get job() { return job; }, info: (p) => p._ocr, plan, ocrScale, grayPixels, warm: () => warm(ctx), session: SESSION, releaseMakeup, replaceable }; // tests, probes
  },
});
