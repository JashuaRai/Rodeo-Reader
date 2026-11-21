// Recognize Text (Document menu): OCR the whole document, a page range or the
// current page in the background with a pool of Apple Vision helpers (main/ocr.js).
// Results live on the page as `page.ocr` (shape in docs/ARCHITECTURE.md); the
// text tool reads them (textmodel.js ocrLines), search listens to `ocr-page`, and
// Save writes them as an invisible text layer (ocrlayer.js).
import { registerFeature, emit } from '../features.js';
import { Page } from '../model.js';
import { rasterInfo, drawLayers } from '../render.js';
import { renderRegion, textContent, baseViewport } from '../pdfengine.js';
import { makeCanvas } from '../raster.js';
import { registerPageExportHook } from '../exporter.js';
import { writeOcrLayer } from '../ocrlayer.js';

// ---------- page.ocr ----------
// The stored result plus the page's layers when its pixels were read. `page.ocr`
// is that result minus the words under layers added since (lasso, erase, heal,
// text edits), computed from page.layers, so undo/redo (which restore
// page.layers) bring the words back, and tab switches keep them (it's the page).
// It's an own property (page._ocr), so Save's frozen page copies (app.js
// frozenDoc, Object.assign) carry it, with their own layers.
// page._ocr = { raw, base: Set(layer), hadText, view, viewLayers }
const store = { get: (p) => p._ocr, has: (p) => !!p._ocr, set: (p, r) => (p._ocr = r) };
Object.defineProperty(Page.prototype, 'ocr', {
  configurable: true,
  get() {
    return this._ocr && viewOf(this, this._ocr);
  },
  set(v) {
    this._ocr = v ? { raw: v, base: new Set(this.layers), hadText: false } : undefined;
  },
});
export const ocrInfo = (page) => page._ocr;

function viewOf(page, r) {
  if (r.viewLayers !== page.layers) {
    const fresh = page.layers.filter((l) => !r.base.has(l));
    r.view = fresh.length ? dropUnder(r.raw, fresh) : r.raw;
    r.viewLayers = page.layers;
  }
  return r.view;
}

// a small alpha map of a layer (cached per canvas; layer canvases are never redrawn)
const alphaMaps = new WeakMap();
function alphaOf(l) {
  let a = alphaMaps.get(l.canvas);
  if (!a) {
    const k = Math.min(1, 512 / Math.max(l.canvas.width, l.canvas.height));
    const w = Math.max(1, Math.round(l.canvas.width * k)), h = Math.max(1, Math.round(l.canvas.height * k));
    const c = makeCanvas(w, h);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(l.canvas, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    a = { w, h, d };
    alphaMaps.set(l.canvas, a);
  }
  return a;
}
// is (x, y) under opaque pixels of layer l?
function opaqueAt(l, x, y) {
  if (x < l.x || y < l.y || x >= l.x + l.w || y >= l.y + l.h) return false;
  const a = alphaOf(l);
  const px = Math.min(a.w - 1, Math.floor(((x - l.x) / l.w) * a.w)), py = Math.min(a.h - 1, Math.floor(((y - l.y) / l.h) * a.h));
  return a.d[(py * a.w + px) * 4 + 3] > 128;
}
// a word goes when at least half of a 4x3 grid inside its box is under a new layer
// (the exporter's rule for original text: what the patches hide is gone)
function covered(wd, layers) {
  const near = layers.filter((l) => l.x < wd.x + wd.w && wd.x < l.x + l.w && l.y < wd.y + wd.h && wd.y < l.y + l.h);
  if (!near.length) return false;
  let n = 0;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
    const x = wd.x + wd.w * (0.125 + i * 0.25), y = wd.y + wd.h * (0.2 + j * 0.3);
    if (near.some((l) => opaqueAt(l, x, y))) n++;
  }
  return n >= 6;
}
function dropUnder(raw, layers) {
  let changed = false;
  const lines = [];
  for (const ln of raw.lines) {
    const words = ln.words.filter((w) => !covered(w, layers));
    if (words.length === ln.words.length) {
      lines.push(ln);
      continue;
    }
    changed = true;
    if (words.length) lines.push(shrink(ln, words));
  }
  return changed ? { ...raw, lines } : raw;
}
// the line cut down to `words`: its quad keeps its angle, spanning only them
function shrink(ln, words) {
  const q = ln.quad;
  const ux = q[2] - q[0], uy = q[3] - q[1], len = Math.hypot(ux, uy) || 1;
  const along = (x, y) => ((x - q[0]) * ux + (y - q[1]) * uy) / len;
  let t0 = Infinity, t1 = -Infinity;
  for (const w of words) for (const [x, y] of [[w.x, w.y], [w.x + w.w, w.y], [w.x, w.y + w.h], [w.x + w.w, w.y + w.h]]) {
    const t = along(x, y);
    t0 = Math.min(t0, t);
    t1 = Math.max(t1, t);
  }
  t0 = Math.max(0, t0);
  t1 = Math.min(len, t1);
  const ex = ux / len, ey = uy / len, dx = q[6] - q[0], dy = q[7] - q[1];
  const tl = [q[0] + ex * t0, q[1] + ey * t0], tr = [q[0] + ex * t1, q[1] + ey * t1];
  const quad = [...tl, ...tr, tr[0] + dx, tr[1] + dy, tl[0] + dx, tl[1] + dy];
  const xs = [quad[0], quad[2], quad[4], quad[6]], ys = [quad[1], quad[3], quad[5], quad[7]];
  const x = Math.min(...xs), y = Math.min(...ys);
  return { text: words.map((w) => w.text).join(' '), x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, quad, words };
}

// ---------- which pages need OCR ----------
// skip: 'blank' | 'done' (has results) | 'vector' (raster covers < 15%) | 'text' (has an invisible text layer)
async function plan(page, redo) {
  if (page.source.type === 'blank') return { skip: 'blank' };
  if (store.has(page) && !redo) return { skip: 'done' };
  if (page.source.type === 'image') return { raster: null, hadText: false };
  await rasterInfo(page);
  const ims = (page.images || []).map((im) => im.vis || im);
  const inRaster = (x, y) => ims.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
  let hit = 0;
  for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) if (inRaster(((i + 0.5) / 20) * page.width, ((j + 0.5) / 20) * page.height)) hit++;
  if (hit < 0.15 * 400) return { skip: 'vector' };
  // an existing OCR layer: text over the raster area that isn't painted (visible
  // vector text, like a letterhead over a scan, stays and isn't OCR'd again: toUnits)
  const tc = await textContent(page.pdfPage);
  const vp = baseViewport(page.pdfPage);
  const shown = page.vectorText || [];
  let chars = 0;
  for (const it of tc.items) {
    if (!it.str?.trim()) continue;
    const [x, y] = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
    if (!inRaster(x, y) || shown.some((b) => x >= b.x - 1 && x <= b.x + b.w + 1 && y >= b.y - 1 && y <= b.y + b.h + 1)) continue;
    chars += it.str.replace(/\s+/g, '').length;
  }
  const hadText = chars >= 20;
  if (hadText && !redo) return { skip: 'text' };
  return { raster: inRaster, hadText };
}

// px per unit to read a page at: the scan's own resolution, between 150 and 300 dpi
function ocrScale(page) {
  const dpi = (d) => (d / 72) * (page.ptPerUnit || 1);
  const native = page.scanScale || Math.max(0, ...(page.images || []).map((i) => i.scale || 0)) || dpi(300);
  return Math.min(Math.max(Math.min(native, dpi(300)), dpi(150)), 4200 / Math.max(page.width, page.height));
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
function toUnits(page, res, raster) {
  const X = (v) => v * page.width, Y = (v) => v * page.height;
  const vt = page.vectorText || [];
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
  const j = { id: ++jobIds, doc: ctx.app.doc, total: pages.length, done: 0, ocred: 0, skipped: {}, failed: [], cancelled: false, t0: performance.now(), renderMs: 0, waitMs: 0, visionMs: 0 };
  job = j;
  showStatus(ctx);
  j.promise = run(ctx, j, pages, redo).then(
    () => finish(ctx, j),
    (e) => (finish(ctx, j), ctx.fail(e)),
  );
  return j;
}

async function run(ctx, j, pages, redo) {
  const { procs } = await ctx.host.feat('ocr-info');
  const inflight = new Set();
  for (const page of pages) {
    while (inflight.size >= procs + 2) await Promise.race(inflight);
    if (j.cancelled) break;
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

async function onePage(ctx, j, page, redo) {
  const skip = (why) => (j.skipped[why] = (j.skipped[why] || 0) + 1);
  if (!j.doc.pages.includes(page)) return skip('gone');
  const p = await plan(page, redo);
  if (p.skip) return skip(p.skip);
  if (j.cancelled) return;
  const s = ocrScale(page);
  const layers = page.layers;
  const px = await oneRender(async () => {
    if (j.cancelled) return null;
    await breathe();
    const t0 = performance.now();
    const px = await grayPixels(page, s, layers);
    j.renderMs += performance.now() - t0;
    return px;
  });
  if (!px) return;
  const t1 = performance.now();
  const res = await ctx.host.feat('ocr-recognize', { job: j.id, ...px });
  j.waitMs += performance.now() - t1; // queue + Vision + IPC
  j.visionMs += res.ms;
  if (j.cancelled || !j.doc.pages.includes(page)) return;
  const r = { raw: { lines: toUnits(page, res, p.raster), source: 'vision', scale: s }, base: new Set(layers), hadText: p.hadText };
  store.set(page, r);
  viewOf(page, r); // (edits made while it was read already drop their words)
  j.ocred++;
  emit('ocr-page', page);
}

function finish(ctx, j) {
  if (job === j) job = null;
  j.ms = Math.round(performance.now() - j.t0);
  showStatus(ctx);
  const sk = Object.values(j.skipped).reduce((a, b) => a + b, 0);
  const parts = [`${j.ocred} page${j.ocred === 1 ? '' : 's'} recognized`];
  if (j.skipped.text) parts.push(`${j.skipped.text} already had text`);
  if (sk - (j.skipped.text || 0)) parts.push(`${sk - (j.skipped.text || 0)} needed none`);
  if (j.failed.length) parts.push(`${j.failed.length} failed (page ${j.failed.slice(0, 5).map((f) => f.page).join(', ')}${j.failed.length > 5 ? '…' : ''})`);
  if (ctx.app.doc === j.doc) ctx.toast((j.cancelled ? 'Text recognition stopped: ' : 'Text recognition done: ') + parts.join(', ') + '.', 5000);
}

function cancel(ctx) {
  if (!job) return;
  job.cancelled = true;
  ctx.host.feat('ocr-cancel', job.id);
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
  return ctx.host.feat('ocr-warm', { w: 600, h: 80, gray });
}

async function askRange(ctx) {
  warm(ctx);
  const n = ctx.app.doc.pages.length;
  const cur = ctx.app.doc.pages.indexOf(ctx.app.current) + 1;
  const body = document.createElement('div');
  body.className = 'ocr-dialog';
  body.innerHTML = `
    <label><input type="radio" name="ocr-r" value="all" checked> All pages (${n})</label>
    <label><input type="radio" name="ocr-r" value="cur"> Current page (${cur})</label>
    <label><input type="radio" name="ocr-r" value="range"> Pages <input class="ocr-from" type="number" min="1" max="${n}" value="1"> to <input class="ocr-to" type="number" min="1" max="${n}" value="${n}"></label>
    <label class="ocr-redo"><input type="checkbox" class="ocr-redo-box"> Redo pages that already have text</label>`;
  for (const i of body.querySelectorAll('input[type=number]')) i.onfocus = () => (body.querySelector('[value=range]').checked = true);
  const ok = await ctx.modal({ title: 'Recognize Text', body, buttons: [{ label: 'Cancel', value: null }, { label: 'Recognize', value: true, primary: true }] });
  if (!ok) return null;
  const which = body.querySelector('input[name=ocr-r]:checked').value;
  let from = 1, to = n;
  if (which === 'cur') from = to = cur;
  if (which === 'range') {
    from = Math.max(1, Math.min(n, Math.round(+body.querySelector('.ocr-from').value) || 1));
    to = Math.max(from, Math.min(n, Math.round(+body.querySelector('.ocr-to').value) || n));
  }
  return { from, to, redo: body.querySelector('.ocr-redo-box').checked };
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
      const r = arg && typeof arg === 'object' && 'from' in arg ? arg : await askRange(ctx);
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
    // words dropped by an edit (or brought back by undo): tell search, after the edit is done
    let checking = false;
    ctx.on('history', () => {
      if (checking) return;
      checking = true;
      ctx.mutate(() => {
        checking = false;
        for (const page of ctx.app.doc?.pages || []) {
          const r = store.get(page);
          if (!r || r.viewLayers === page.layers) continue;
          const before = r.view;
          if (viewOf(page, r) !== before) emit('ocr-page', page);
        }
      });
    });
    registerPageExportHook((a) => {
      const r = store.get(a.page);
      // a page that already had a text layer keeps it, and gets no second one
      if (r && !r.hadText) return writeOcrLayer({ ...a, ocr: viewOf(a.page, r) });
    });
    window.__lsOcr = { start: (pages, o) => start(ctx, pages, o), get job() { return job; }, info: ocrInfo, plan, ocrScale, grayPixels, warm: () => warm(ctx) }; // tests, probes
  },
});
