// Recognize Text (Document menu): OCR the whole document, a page range or the
// current page in the background with a pool of Apple Vision helpers (main/ocr.js).
// Results live on the page as `page.ocr` (shape in docs/ARCHITECTURE.md); the
// text tool reads them (textmodel.js ocrLines), search listens to `ocr-page`, and
// Save writes them as an invisible text layer (ocrlayer.js).
import { registerFeature, emit } from '../features.js';
import { uid } from '../model.js';
import { drawLayers } from '../render.js';
import { renderRegion, baseViewport } from '../pdfengine.js';
import { makeCanvas } from '../raster.js';
import { registerPageExportHook, registerPageCopyHook, jpegQuality, canvasBytes } from '../exporter.js';
import { PDFName, PDFDict, PDFRef } from '../../vendor/pdf-lib.mjs';
import { writeOcrLayer, ownContent } from '../ocrlayer.js';
import { addResult, current, exactView, inkHidden, sourceLines, onScreen, release, makeup, releaseMakeup, imageStream } from '../ocrpage.js';

// ---------- which pages need OCR ----------
// skip: 'blank' | 'done' (has results for these pixels) | 'vector' (images cover
// under 15%) | 'text' (an invisible text layer covers it already)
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
  const ims = mk.images.filter((im) => !im.mask || im.w * im.h > 0);
  const inRaster = (x, y) => ims.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
  let hit = 0;
  for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) if (inRaster(((i + 0.5) / 20) * page.width, ((j + 0.5) / 20) * page.height)) hit++;
  if (hit < 0.15 * 400) return { skip: 'vector' };
  // an existing OCR layer: invisible text over the images (painted text, like a
  // letterhead over a scan, stays and isn't OCR'd again: toUnits)
  const inv = mk.inv.boxes.filter((b) => inRaster(b.x + b.w / 2, b.y + b.h / 2));
  const area = inv.reduce((a, b) => a + b.w * b.h, 0);
  const chars = inv.length ? mk.inv.chars * (inv.length / mk.inv.boxes.length) : 0;
  // a layer worth keeping covers 2% of the image area (three or so lines); a fax
  // header or stamp alone doesn't make a page "done"
  const full = chars >= 20 && area >= 0.02 * (hit / 400) * page.width * page.height;
  // (straightened: the file's layer turns with the scan on save, but its words are
  // read again to match the page as shown)
  const turned = page.layers.some((l) => l.scanFix === 'straighten');
  if (full && !turned && !redo) return { skip: 'text' };
  const big = ims.filter((im) => im.w * im.h >= 0.05 * page.width * page.height && im.scale > 0);
  return { raster: inRaster, visible: mk.visible, native: Math.max(0, ...big.map((im) => im.scale)), hadLayer: chars > 0 };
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
  const { procs } = await ctx.host.feat('ocr-info', { session: SESSION });
  const inflight = new Set();
  for (const page of pages) {
    while (inflight.size >= procs + 2) await Promise.race(inflight);
    if (j.cancelled) break;
    const p = onePage(ctx, j, page, redo)
      .finally(() => release(page))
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
    try {
      res = await ctx.host.feat('ocr-recognize', { session: SESSION, job: j.id, ...px });
      break;
    } catch (e) {
      // every window's queued pages share one byte budget in main: wait for room
      if (!/OCR queue full/.test(e?.message) || j.cancelled) throw e;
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
  addResult(page, { lines: toUnits(page, res, p.raster, p.visible), source: 'vision', scale: s }, layers, { replaces: redo && p.hadLayer });
  ctx.sideChange(j.doc); // results are unsaved work
  j.ocred++;
  await publish(page);
}

// tell search what page.ocr now is, when that changed since it was last told
// (edits that hide words, undo/redo that bring them back, new results)
async function publish(page) {
  const o = page._ocr;
  if (!o) return;
  const layers = page.layers, R = current(page);
  const v = R ? await exactView(page, R, layers) : undefined;
  if (page.layers !== layers) return; // edited meanwhile: that edit's own publish follows
  release(page);
  if ((v?.sig ?? null) === (o.published ?? null)) return;
  o.published = v?.sig ?? null;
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
  if (j.failed.length) parts.push(`${j.failed.length} failed (page ${j.failed.slice(0, 5).map((f) => f.page).join(', ')}${j.failed.length > 5 ? '…' : ''})`);
  if (ctx.app.doc === j.doc) ctx.toast((j.cancelled ? 'Text recognition stopped: ' : 'Text recognition done: ') + parts.join(', ') + '.', 5000);
}

function cancel(ctx) {
  if (!job) return;
  job.cancelled = true;
  if (job.kind !== 'fix') ctx.host.feat('ocr-cancel', { session: SESSION, job: job.id });
}

// ---------- status bar ----------
let statusEl = null;
function showStatus(ctx) {
  if (!statusEl) {
    statusEl = document.createElement('span');
    statusEl.id = 'ocr-status';
    statusEl.innerHTML = '<span class="ocr-text"></span><button class="ocr-stop" title="Stop this run">Stop</button>';
    statusEl.querySelector('button').onclick = () => cancel(ctx);
    document.getElementById('status-page').before(statusEl);
  }
  const j = job;
  statusEl.hidden = !j || j.doc !== ctx.app.doc;
  if (!j) return;
  const left = j.done ? ((performance.now() - j.t0) / j.done) * (j.total - j.done) : 0;
  const eta = !j.done ? '' : left < 45000 ? ', under a minute left' : `, about ${Math.round(left / 60000)} min left`;
  statusEl.querySelector('.ocr-text').textContent = `${j.label || 'OCR'} ${j.done} / ${j.total}${eta}`;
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

// ---------- scan clean-up: Straighten Pages, Whiten Background ----------
// For pages that are one scan and nothing else (no painted text, no edits yet).
// Save writes the result in the file's own terms, so nothing grows: Whiten replaces
// the scan image with the whitened one at its own size (JPEG at the scan's quality),
// Straighten turns the page's own content (lossless, any encoding). On screen each
// is a full-page layer drawn from a compact image (JPEG, or PNG for black-and-white
// scans) the browser decodes on demand. One undo step for the whole range; the run
// can be stopped (pages done so far are kept).
// The text's tilt (radians, y down; lines run along (cos a, sin a)), from the
// projection profile of the dark pixels: the angle whose rows are sharpest.
// ponytail: +-6 degrees, coarse then fine; a sideways page is Rotate Page's job
function skewOf(c) {
  const k = Math.min(1, 1100 / c.height);
  const w = Math.max(1, Math.round(c.width * k)), h = Math.max(1, Math.round(c.height * k));
  const sm = makeCanvas(w, h);
  const g = sm.getContext('2d', { willReadFrequently: true });
  g.drawImage(c, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const xs = [], ys = [];
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) if (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11 < 110) xs.push(x - w / 2), ys.push(y - h / 2);
  if (xs.length < 200) return 0;
  const step = Math.max(1, Math.floor(xs.length / 150000));
  const bins = new Float64Array(2 * (w + h));
  // rows (or, with X and Y swapped, columns) at angle a: sum of squared counts
  const sharp = (X, Y, a) => {
    bins.fill(0);
    const sn = Math.sin(a), cs = Math.cos(a), off = w + h;
    for (let i = 0; i < X.length; i += step) bins[Math.round(Y[i] * cs - X[i] * sn) + off]++;
    let q = 0;
    for (const b of bins) q += b * b;
    return q;
  };
  const best = (X, Y, from, to, by) => {
    let a0 = 0, q0 = -1;
    for (let a = from; a <= to + 1e-9; a += by) {
      const q = sharp(X, Y, a);
      if (q > q0) (q0 = q), (a0 = a);
    }
    return { a: a0, q: q0 };
  };
  const r = Math.PI / 180;
  const fit = (X, Y) => {
    const c = best(X, Y, -6 * r, 6 * r, 0.25 * r);
    const f = best(X, Y, c.a - 0.3 * r, c.a + 0.3 * r, 0.02 * r);
    return { a: f.a, sharp: f.q / sharp(X, Y, 30 * r) }; // against a blurred, off-axis profile
  };
  // text running down the page (scanned sideways) has sharp columns, not rows;
  // swapping X and Y mirrors the angle
  const rows = fit(xs, ys), cols = fit(ys, xs);
  return cols.sharp > rows.sharp ? -cols.a : rows.a;
}


// Why `page` can't be cleaned up ('' when it can), and its scan image.
async function fixable(page, kind) {
  if (page.source.type !== 'pdf') return { why: 'not a PDF page' };
  if (page.layers.length || page.objects.length) return { why: 'already edited' };
  const mk = await makeup(page);
  if (!mk || mk.rendered) return { why: "file can't be read" };
  if (mk.visible.length) return { why: 'has text' };
  const area = page.width * page.height;
  const scans = mk.images.filter((im) => im.w * im.h >= 0.9 * area);
  const im = scans[0];
  if (scans.length !== 1 || !im.axis || !im.name || mk.images.some((x) => x !== im && x.w * x.h > 0.02 * area)) return { why: 'not a single scan' };
  if (kind === 'whiten') {
    const bilevel = im.bpc === 1 || im.mask || im.filters.some((f) => f === 'CCITTFaxDecode' || f === 'JBIG2Decode');
    if (bilevel) return { why: 'already black and white' };
    const jpeg = im.filters.at(-1) === 'DCTDecode' && im.filters.slice(0, -1).every((f) => f === 'FlateDecode');
    if (!jpeg || im.bpc !== 8 || im.smask || im.decode || !(['DeviceGray', 'DeviceRGB'].includes(im.cs) || (im.cs === 'ICCBased' && [1, 3].includes(im.n)))) return { why: 'not a JPEG scan' };
    if (mk.vector) return { why: 'has drawing' };
  }
  return { im };
}

async function encodedImage(bytes, mime) {
  const img = new Image();
  img.src = URL.createObjectURL(new Blob([bytes], { type: mime }));
  await img.decode();
  return img;
}
const inflate = async (b) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());

// Paper to white, ink kept: each pixel divided by the local paper colour (a
// max-filtered low-resolution copy), so uneven light and tinted paper go too.
function whitenCanvas(src) {
  const W = src.width, H = src.height;
  const bw = Math.max(4, Math.round(W / 24)), bh = Math.max(4, Math.round(H / 24));
  const sm = makeCanvas(bw, bh);
  const sg = sm.getContext('2d', { willReadFrequently: true });
  sg.imageSmoothingQuality = 'high';
  sg.drawImage(src, 0, 0, bw, bh);
  let bg = sg.getImageData(0, 0, bw, bh);
  for (let pass = 0; pass < 3; pass++) {
    const o = new ImageData(bw, bh), a = bg.data, b = o.data;
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const i = (y * bw + x) * 4;
      for (let ch = 0; ch < 3; ch++) {
        let m = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const yy = Math.min(bh - 1, Math.max(0, y + dy)), xx = Math.min(bw - 1, Math.max(0, x + dx));
          m = Math.max(m, a[(yy * bw + xx) * 4 + ch]);
        }
        b[i + ch] = m;
      }
      b[i + 3] = 255;
    }
    bg = o;
  }
  sg.putImageData(bg, 0, 0);
  const full = makeCanvas(W, H);
  const fg = full.getContext('2d', { willReadFrequently: true });
  fg.imageSmoothingQuality = 'high';
  fg.drawImage(sm, 0, 0, W, H);
  const back = fg.getImageData(0, 0, W, H).data;
  full.width = full.height = 0;
  const g = src.getContext('2d', { willReadFrequently: true });
  const im = g.getImageData(0, 0, W, H), d = im.data;
  for (let i = 0; i < d.length; i += 4) {
    for (let ch = 0; ch < 3; ch++) {
      const v = (d[i + ch] * 255) / Math.max(1, back[i + ch]);
      d[i + ch] = v > 232 ? 255 : v; // paper speckle goes white
    }
    d[i + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  return src;
}

// the whitened scan image, at its own pixel size, as the layer covering it
async function makeWhiten(page, im) {
  const r = await imageStream(page, im);
  const jpg = r.filters.length > 1 ? await inflate(r.bytes) : r.bytes;
  const bmp = await createImageBitmap(new Blob([jpg], { type: 'image/jpeg' }));
  const c = makeCanvas(bmp.width, bmp.height);
  c.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0);
  bmp.close();
  whitenCanvas(c);
  const q = jpegQuality(jpg);
  const bytes = await canvasBytes(c, 'image/jpeg', q ? Math.max(0.75, q / 100) : 0.92);
  const [w, h] = [c.width, c.height];
  c.width = c.height = 0;
  return { kind: 'patch', id: uid(), x: im.x, y: im.y, w: im.w, h: im.h, canvas: await encodedImage(bytes, 'image/jpeg'), scanFix: 'whiten', exportedBy: 'ocr', encoded: { bytes, w, h }, image: { name: im.name, form: im.form } };
}

// the page turned straight, for the screen; Save turns the page's own content
async function makeStraighten(page, im) {
  const s = Math.min(im.scale || 300 / 72, 300 / 72, 4200 / Math.max(page.width, page.height));
  const src = await renderRegion(page.pdfPage, { scale: s });
  const a = skewOf(src);
  if (Math.abs(a) < (0.15 * Math.PI) / 180) return (src.width = src.height = 0), null;
  const c = makeCanvas(src.width, src.height);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  g.translate(c.width / 2, c.height / 2);
  g.rotate(-a);
  g.drawImage(src, -src.width / 2, -src.height / 2);
  src.width = src.height = 0;
  const bilevel = im.bpc === 1 || im.mask || im.filters.some((f) => f === 'CCITTFaxDecode' || f === 'JBIG2Decode');
  const mime = bilevel ? 'image/png' : 'image/jpeg';
  const bytes = await canvasBytes(c, mime, 0.9);
  c.width = c.height = 0;
  return { kind: 'patch', id: uid(), x: 0, y: 0, w: page.width, h: page.height, canvas: await encodedImage(bytes, mime), scanFix: 'straighten', exportedBy: 'ocr', angle: a };
}

// a background run over `pages`, applied as one undo step when it ends (or is stopped)
let lastFix = null;
function scanFix(ctx, pages, kind) {
  if (job) {
    ctx.toast('Wait for the run in progress to finish (or stop it).');
    return null;
  }
  const label = kind === 'whiten' ? 'Whiten' : 'Straighten';
  const doc = ctx.app.doc;
  const j = { id: ++jobIds, kind: 'fix', label, doc, total: pages.length, done: 0, ocred: 0, skipped: {}, failed: [], cancelled: false, t0: performance.now() };
  job = j;
  showStatus(ctx);
  j.promise = (async () => {
    const made = [], why = {};
    for (const page of pages) {
      if (j.cancelled) break;
      try {
        await breathe();
        const f = doc.pages.includes(page) ? await fixable(page, kind) : { why: 'deleted' };
        if (f.why) why[f.why] = (why[f.why] || 0) + 1;
        else {
          const layers = page.layers;
          const l = await (kind === 'whiten' ? makeWhiten(page, f.im) : makeStraighten(page, f.im));
          if (l) made.push({ page, layers, l });
          else why['already straight'] = (why['already straight'] || 0) + 1;
        }
      } catch (e) {
        j.failed.push({ page: doc.pages.indexOf(page) + 1, error: String(e?.message || e) });
      } finally {
        release(page);
        j.done++;
        showStatus(ctx);
      }
    }
    // one undo step: pages edited meanwhile are left alone
    const ok = made.filter((m) => doc.pages.includes(m.page) && m.page.layers === m.layers);
    if (ok.length) await ctx.mutate(() => {
      ctx.history().push();
      for (const m of ok) {
        m.page.layers = [m.l];
        ctx.refresh(m.page);
      }
    });
    // (the exact page.ocr for the new pixels, before anyone asks: Whiten keeps the words)
    for (const m of ok) if (m.page._ocr) await publish(m.page).catch(console.error);
    j.changed = ok.length;
    j.why = why;
    lastFix = j;
    if (job === j) job = null;
    releaseMakeup();
    showStatus(ctx);
    const parts = Object.entries(why).map(([k, n]) => `${n} ${k}`);
    if (j.failed.length) parts.push(`${j.failed.length} failed`);
    if (ctx.app.doc === doc) ctx.toast(`${label}${j.cancelled ? ' stopped' : ''}: ${ok.length} of ${pages.length} page${pages.length === 1 ? '' : 's'} changed${parts.length ? ` (skipped: ${parts.join(', ')})` : ''}.`, 5000);
    // a straightened page's text (OCR results, or the file's own layer, turned with
    // it on save) is read again, replacing the old
    if (kind === 'straighten') {
      const again = [];
      for (const m of ok) if (m.page._ocr || (await makeup(m.page))?.inv.chars) again.push(m.page);
      if (again.length && !job) start(ctx, again, { redo: true });
    }
    return ok.length;
  })();
  return j;
}

// ---------- the feature ----------
registerFeature({
  id: 'ocr',
  css: true,
  menu: [
    { menu: 'Document', label: 'Recognize Text…', accelerator: 'CmdOrCtrl+Alt+R', cmd: 'ocr.recognize' },
    { menu: 'Document', label: 'Recognize Text on This Page', cmd: 'ocr.page' },
    { menu: 'Document', label: 'Stop Recognizing Text', cmd: 'ocr.stop' },
    { menu: 'Document', label: 'Straighten Pages…', cmd: 'scan.straighten', separatorBefore: true },
    { menu: 'Document', label: 'Whiten Background…', cmd: 'scan.whiten' },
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
    // arg { from, to } skips the dialog; returns the run (run.promise resolves the pages changed)
    'scan.straighten': async (ctx, arg) => {
      const r = arg?.from ? arg : await askRange(ctx, { title: 'Straighten Pages', button: 'Straighten', redo: false });
      return r && ctx.app.doc ? scanFix(ctx, ctx.app.doc.pages.slice(r.from - 1, r.to), 'straighten') : null;
    },
    'scan.whiten': async (ctx, arg) => {
      const r = arg?.from ? arg : await askRange(ctx, { title: 'Whiten Background', button: 'Whiten', redo: false });
      return r && ctx.app.doc ? scanFix(ctx, ctx.app.doc.pages.slice(r.from - 1, r.to), 'whiten') : null;
    },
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
    ctx.on('view-visible', (page) => onScreen.add(page));
    ctx.on('view-hidden', (page) => onScreen.delete(page));
    registerPageExportHook(async (a) => {
      const { page, sourceTextKept } = a;
      const R = current(page);
      let lines = R ? (await exactView(page, R, page.layers)).lines : [];
      const strip = !!(R?.replaces && sourceTextKept); // Redo: the new layer replaces the file's
      if (page.source.type === 'pdf' && (!sourceTextKept || (lines.length && !strip))) {
        // the file's own text, minus what the user erased
        const src = await sourceLines(page);
        const words = src.flatMap((l) => l.words);
        const hidden = page.layers.length ? await inkHidden(page, words, [], page.layers) : [];
        const kept = new Set(words.filter((_, n) => !hidden[n]));
        const inside = (w, boxes) => boxes.some((b) => w.x + w.w / 2 > b.x && w.x + w.w / 2 < b.x + b.w && w.y + w.h / 2 > b.y && w.y + w.h / 2 < b.y + b.h);
        const ocrWords = lines.flatMap((l) => l.words);
        if (!sourceTextKept) {
          // flattened: the file's text is gone from this page, so its words come over
          // too (OCR's where both read the same place)
          const carried = src.map((l) => ({ ...l, words: l.words.filter((w) => kept.has(w) && !inside(w, ocrWords)) })).filter((l) => l.words.length);
          lines = [...carried, ...lines];
        } else {
          // a copy: the file's text is in it; OCR adds only words outside that text
          const there = [...kept];
          lines = lines.map((l) => ({ ...l, words: l.words.filter((w) => !inside(w, there)) }));
        }
        release(page);
      }
      return writeOcrLayer({ ...a, lines, strip });
    });
    // Save for scan clean-up layers (exportedBy 'ocr'): Whiten's image takes the
    // place of the scan image object; Straighten turns the page's own content
    registerPageCopyHook(({ out, src, page }) => {
      const fix = page.layers.filter((l) => l.exportedBy === 'ocr');
      if (!fix.length) return;
      const c = out.context, N = (k) => PDFName.of(k);
      const wl = fix.find((l) => l.scanFix === 'whiten');
      if (wl) {
        let res = src.pages[page.index].node.Resources();
        if (wl.image.form) res = res?.lookupMaybe(N('XObject'), PDFDict)?.lookup(N(wl.image.form))?.dict?.lookupMaybe(N('Resources'), PDFDict) || res;
        const ref = res?.lookupMaybe(N('XObject'), PDFDict)?.get(N(wl.image.name));
        const orig = src.pdf.context.lookup(ref);
        if (ref instanceof PDFRef && orig?.dict) {
          const dict = {};
          for (const [k, v] of orig.dict.entries()) if (!['/Filter', '/DecodeParms', '/Length', '/ColorSpace', '/Decode', '/BitsPerComponent', '/Width', '/Height'].includes(String(k))) dict[String(k).slice(1)] = src.copier.copy(v);
          const st = c.stream(wl.encoded.bytes, { ...dict, Type: 'XObject', Subtype: 'Image', Width: wl.encoded.w, Height: wl.encoded.h, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'DCTDecode' });
          src.copier.traversedObjects.set(ref, c.register(st)); // the copy uses it instead
        }
      }
      const sl = fix.find((l) => l.scanFix === 'straighten');
      if (!sl) return;
      return (pg) => {
        // on screen the page turned by -a (y down); in PDF space (y up) that's +a
        const [cx, cy] = baseViewport(page.pdfPage).convertToPdfPoint(page.width / 2, page.height / 2);
        const a = sl.angle, co = Math.cos(a), si = Math.sin(a);
        const cm = [co, si, -si, co, cx - cx * co + cy * si, cy - cx * si - cy * co].map((v) => +v.toFixed(6));
        const b = pg.getCropBox();
        ownContent(out, pg, false); // one balanced stream of its own
        const list = pg.node.get(N('Contents')).asArray();
        pg.node.set(N('Contents'), c.obj([c.register(c.flateStream(`q 1 g ${b.x} ${b.y} ${b.width} ${b.height} re f Q q ${cm.join(' ')} cm\n`)), ...list, c.register(c.flateStream('\nQ\n'))]));
      };
    });
    window.__lsOcr = { start: (pages, o) => start(ctx, pages, o), get job() { return job; }, info: (p) => p._ocr, plan, ocrScale, grayPixels, warm: () => warm(ctx), skewOf, session: SESSION, get lastFix() { return lastFix; } }; // tests, probes
  },
});
