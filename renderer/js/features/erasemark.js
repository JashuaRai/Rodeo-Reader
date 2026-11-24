// The Remove tool's Whole mark mode: pointing at ink shows the whole mark one click takes (inkmark.js),
// the click takes it as a brush stroke would (app.js markDown, removeNow). The page's ink is read once
// when the pointer comes over it and kept, for that one page, until the page changes or the mode is left.
import { registerFeature } from '../features.js';
import { readInk, setText, markAt, dropMark } from '../inkmark.js';
import { rasterInfo, workRegion, rasterizeObject, objectBounds } from '../render.js';
import { sourceLines } from '../ocrpage.js';
import { ctxOf, makeCanvas, maskCanvas } from '../raster.js';
import { PAPER } from '../papercolors.js';

const TOO_MUCH = 'Too much is connected here: use the brush';
const HINT = 'Point at a mark to see what one click removes. ⇧B goes back to the brush.';
let ctx, app, vp, read = null, reading = null; // read: the ink of one page
let shown = null; // { page, mask, pic, x, y, w, h } or { page, obj, pic, ... }, in page units
let tooMuch = false, pointer = null, again = 0, unpaint = null;
const stats = { read: 0, find: 0 };

const on = () => app.tool === 'heal' && app.opts.eraseMode === 'mark' && !!app.doc;
const fresh = (r, page) => !!r && r.page === page && r.layers === page.layers && r.objects === page.objects && r.ocr === page.ocr && r.ws === page.workScale;

// The page's ink as it is now (at once when it is already read).
function inkOf(page) {
  if (fresh(read, page)) return read;
  if (reading?.page === page && fresh(reading, page)) return reading.done;
  const r = (reading = { page, layers: page.layers, objects: page.objects, ocr: page.ocr, ws: page.workScale });
  return (r.done = (async () => {
    try {
      await rasterInfo(page).catch(() => {});
      r.ws = page.workScale;
      r.layers = page.layers;
      const ws = r.ws, W = Math.round(page.width * ws), H = Math.round(page.height * ws);
      // the text lines: printed, invisible over a scan, recognized, typed; what is placed on the page as well
      const [own, c] = await Promise.all([sourceLines(page).catch(() => []), workRegion(page, { x: 0, y: 0, w: W, h: H })]);
      r.objects = page.objects;
      r.ocr = page.ocr;
      const t0 = performance.now();
      r.map = readInk(ctxOf(c).getImageData(0, 0, W, H), ws / page.ptPerUnit);
      c.width = c.height = 0;
      setText(r.map, [...own, ...(r.ocr?.lines || []), ...r.objects.map(objectBounds)], ws);
      stats.read = performance.now() - t0;
      if (reading === r && on()) read = r;
      return r;
    } finally {
      if (reading === r) reading = null;
    }
  })());
}
function markOf(r, u, near) {
  const t0 = performance.now(), m = markAt(r.map, u.x * r.ws, u.y * r.ws, near * r.ws);
  stats.find = performance.now() - t0;
  return m;
}

function show(next, much = false) {
  if (next === shown && much === tooMuch) return;
  const pages = new Set([shown?.page, next?.page].filter(Boolean));
  shown = next;
  stats.shownAt = performance.now();
  if (next && !unpaint) unpaint = ctx.addOverlayPainter(paint);
  else for (const p of pages) ctx.redrawOverlays(p);
  if (!next && unpaint) (unpaint(), (unpaint = null));
  if (much !== tooMuch) (tooMuch = much), app.hint();
}
function paint(g, page) {
  if (shown?.page !== page) return;
  g.imageSmoothingEnabled = false;
  g.drawImage(shown.pic, shown.x, shown.y, shown.w, shown.h);
}
function tinted(c) {
  const g = c.getContext('2d');
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = PAPER.mark;
  g.fillRect(0, 0, c.width, c.height);
  return c;
}
function look() {
  const p = pointer && on() && !app.drag && !app.spaceDown ? app.pageUnder(pointer.x, pointer.y) : null;
  if (!p) return show(null);
  const { page, u } = p, o = app.markObjectAt(page, u);
  if (o) {
    if (o.kind !== 'image') return show(null);
    if (shown?.obj === o) return;
    const { canvas, rect } = rasterizeObject(o, app.zoom * devicePixelRatio), c = makeCanvas(canvas.width, canvas.height);
    c.getContext('2d').drawImage(canvas, 0, 0);
    return show({ page, obj: o, pic: tinted(c), ...rect });
  }
  const r = inkOf(page);
  if (r.then) return show(null), void r.then(look, () => {});
  const m = shown?.page === page && shown.map === r.map && shown.mask, x = Math.floor(u.x * r.ws) - (m?.x ?? 0), y = Math.floor(u.y * r.ws) - (m?.y ?? 0);
  if (m && x >= 0 && y >= 0 && x < m.w && y < m.h && m.data[y * m.w + x]) return; // (still on it)
  const f = markOf(r, u, 3 / app.zoom);
  if (!f?.mask) return show(null, !!f?.tooMuch);
  const k = r.ws;
  show({ page, map: r.map, mask: f.mask, pic: tinted(maskCanvas(f.mask)), x: f.mask.x / k, y: f.mask.y / k, w: f.mask.w / k, h: f.mask.h / k });
}
// (the page under a resting pointer may be another, or changed)
function lookAgain() {
  clearTimeout(again);
  again = setTimeout(look, 0);
}

// In the edit queue (app.js markDown): the mark at u is taken by remove(page, mask, keep).
async function click(page, u, near, remove) {
  const r = await inkOf(page), f = markOf(r, u, near);
  if (!f?.mask) return show(null, !!f?.tooMuch);
  const { fill, keep } = f.painted();
  await remove(page, fill, keep);
  // what the page shows now, unless the patch took more than its ink (an object baked into it)
  if (page.objects === r.objects && page.layers.at(-2) === r.layers.at(-1) && page.layers.length === r.layers.length + 1) {
    dropMark(r.map, f.mask);
    r.layers = page.layers;
    r.ocr = page.ocr;
  }
  show(null);
}
function setMode(mode) {
  app.opts.eraseMode = mode;
  changed();
  ctx.renderPanel();
  for (const v of app.views.values()) if (v.visible) v.drawOverlay();
}
function changed() {
  vp.dataset.erase = app.opts.eraseMode;
  if (!on()) read = null;
  look();
}

registerFeature({
  id: 'erasemark',
  keys: {
    'Shift+B': (c, e) => {
      if (!app.doc || e.repeat || app.drag) return;
      if (app.tool === 'heal') setMode(app.opts.eraseMode === 'mark' ? 'brush' : 'mark');
      else c.setTool('heal'); // (as before)
    },
  },
  init(c) {
    ctx = c;
    app = c.app;
    vp = document.getElementById('viewport');
    app.eraseMark = {
      setMode, click,
      hint: () => (!app.doc || !on() ? null : tooMuch ? TOO_MUCH : HINT),
      shown: () => shown, stats, // (tests)
    };
    window.addEventListener('pointermove', (e) => {
      if (app.tool !== 'heal' || app.opts.eraseMode !== 'mark') return;
      pointer = !e.buttons && e.target instanceof Node && vp.contains(e.target) ? { x: e.clientX, y: e.clientY } : null;
      look();
    }, { passive: true });
    vp.addEventListener('pointerleave', () => { pointer = null; if (on()) look(); });
    vp.addEventListener('scroll', () => on() && lookAgain(), { passive: true });
    for (const ev of ['tool', 'tab-switch', 'doc-close']) c.on(ev, changed);
    for (const ev of ['zoom', 'page-edited', 'ocr-page', 'pages-changed', 'drag', 'view-visible']) c.on(ev, () => on() && lookAgain());
  },
});
