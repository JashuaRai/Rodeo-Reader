// Rodeo Reader renderer: views, tools, selection, objects, panels, files.
import { activation, lostRelease } from './activation.js';
import { openPdf, pdfIsProtected, editPage, holdPage, dropEditDoc, forgetPageHolds, sourceBytes, noteFile, pictureBytes } from './pdfengine.js';
import { keepWords, keptOf } from './scanwords.js';
import { Doc, Page, History, stepChanges, uid, imageDpi, placeScale, pageEdits } from './model.js';
import {
  makeCanvas, ctxOf, cloneCanvas, maskFromPolygons, maskFromRect, clipMask, combineMasks, maskCanvas,
  maskOutline, dilate, fillHole, knockout, wandMask, textureFill, inventedStructure, removeBackgroundAsync, knockoutAsync,
} from './raster.js';
import { renderPristine, renderFresh, renderComposite, forgetPages, drawLayers, drawObjects, rasterizeObject, objectBounds, paintBounds, workRegion, areaRegion, withBox, primaryStyle, layoutText, rasterInfo, analysis, rasterScaleAt, objectRaster, atSourceScale, runWidth, textInkBounds } from './render.js';
import { getTextModel, hitBlock, freshModel, buildTextEdit, newTextObject, isConsumed, rejustify, scanSoftness, scanLook, textModelFor, warmText, forgetWarmed, linesBox, editableRun } from './textmodel.js';
import { FONT_CHOICES, familyStyle, quote, preloadFonts, faceName, stackLabel } from './fonts.js';
import { TextEditor, keepAnchor, anchorOf, reflowLines, mapLines, asWrapped, insetAt, limits, wrapAt, untab } from './texteditor.js';
import { openSignatureModal } from './signature.js';
import { exportPdf, exportImage, canvasBytes, writeFileInPieces, fileSink } from './exporter.js';
import { PDFDict, PDFDocument, PDFName, PDFSignature } from '../vendor/pdf-lib.mjs';
import { decryptPdf } from './decrypt.js';
import { applyIcons, ICONS } from './icons.js';
import { PAPER } from './papercolors.js';
import { clearPageText, showPageText, pageTextSelection } from './pagetext.js';
import { liftedText } from './ocrpage.js';
import { startFeatures, emit, emitPageEdited, overlayPainters, featureKey, showDialog, dialogOpen, registerFeature, pageMenu, closeMenus } from './features.js';
import './features/index.js';
import { maskText } from './lifttext.js';
import { startGuides, edgeLines } from './features/guides.js';
import { moveDrag, keepOn, GRAB, boxDist, boundTo, boundStep, edgeOf } from './features/dragmove.js';

const host = window.host;
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, cls) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
};
const dpr = () => window.devicePixelRatio || 1;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const DISPLAY_CAP = 6000;

const app = {
  doc: null,
  history: null,
  views: new Map(),
  zoom: 1,
  tool: 'move',
  prevTool: 'move',
  sel: null, // pixel selection {page, mask}
  selObj: null, // {page, id}
  clip: null,
  drag: null,
  // current: the current page (an accessor, see noteCurrent)
  pointer: null, // {page, x, y}
  signatures: [],
  activeSig: null,
  opts: { wandTol: 32, wandContig: true, brush: 10, rectangleBlocks: false, eraseMode: 'brush', knockTol: 40 },
  lastTextStyle: null,
  version: 0,
  savedVersion: 0,
  spaceDown: false,
};
window.__ls = app; // test hook
app.toClient = (pageIndex, x, y) => {
  const v = app.views.get(app.doc.pages[pageIndex]);
  return unitsToClient(v, x, y);
};
const editor = new TextEditor(app);
// While a drag is live, the boxes it reads on every pointer move (the viewport's, the pages')
// are read once and kept until a scroll, zoom, resize, relayout or tab switch (w5-i r1).
let dragRects = null, dragRectsAt = '';
const dragRect = (key, read) => {
  if (!dragRects) return read();
  // (a scroll or zoom no event has reported yet, a jump in the same task: read again)
  const vp = document.getElementById('viewport'), at = vp ? `${vp.scrollLeft},${vp.scrollTop},${app.zoom}` : '';
  if (at !== dragRectsAt) (dragRects = new Map()), (dragRectsAt = at);
  let r = dragRects.get(key);
  if (!r) dragRects.set(key, (r = read()));
  return r;
};
function forgetDragRects() {
  if (dragRects) dragRects = new Map();
}
app.editor = editor;

// ---------- small UI helpers ----------
let busyCount = 0;
// tasks can overlap (a close waiting behind a text read): the indicator shows the newest one
// still running, and when that ends, the one under it again
const busyShown = [];
const showBusy = () => {
  const top = busyShown[busyShown.length - 1];
  if (top) $('#busy-text').textContent = top.text;
  $('#busy-bar').hidden = true; // (whoever knows the total shows it: pagenumbers.js)
  if (top) midView();
  $('#busy').hidden = !top;
};
async function busy(text, fn) {
  busyCount++;
  const entry = { text };
  const timer = setTimeout(() => (busyShown.push(entry), showBusy()), 150);
  try {
    return await fn();
  } finally {
    clearTimeout(timer);
    busyCount--;
    if (busyShown.includes(entry)) busyShown.splice(busyShown.indexOf(entry), 1);
    showBusy();
  }
}
// messages and progress stand in the middle of the page view (of the window, with no page in it)
const midView = () => { const r = viewport.getBoundingClientRect(); document.body.style.setProperty('--view-mid', app.doc && r.width && !document.querySelector('#organize:not([hidden])') ? r.left + r.width / 2 + 'px' : '50%'); };
let toastTimer, toastAt = 0;
function toast(msg, ms = 2600) {
  toastAt = performance.now();
  const t = $('#toast');
  t.textContent = msg;
  midView();
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}
app.toast = toast;
// a message stays with the tab it came up in (one about the switch itself comes with it), and over
// the middle of the page view as that moves
function moveToast(tab) {
  const t = $('#toast');
  if (t.hidden) return;
  if (tab && performance.now() - toastAt > 400) t.hidden = true;
  else midView();
}
function fail(e) {
  if (e?.refused) return toast(e.refused, 6000);
  console.error(e);
  toast('Something went wrong: ' + (e?.message || e), 5000);
}
app.pending = 0;
// Document edits run one at a time; undo/redo/save wait for them.
let queue = Promise.resolve();
let editsQueued = 0, busySeq = 0; // edits not finished yet (a provisional drag or a tab switch waits for 0)
// main is told the window is busy while edits or tab requests are pending, or a text click
// waits for its text (keys typed for it are unsaved work outside the queue): a close or quit
// waits for them (main.js); each report has a number, so main can tell an old one
let busyNow = false;
function reportBusy() {
  const b = editsQueued > 0 || tabsPending > 0 || textWaiting();
  if (b !== busyNow) host.setState({ busy: (busyNow = b), busySeq: ++busySeq });
}
// The edit queue is the only place the document, its pages or the active tab change. Each
// edit belongs to the tab (and page) the user acted in, captured when it is queued
// (`here(page)`; null for the queue's own tab bookkeeping). When its turn comes and that
// tab is closed or that page is no longer in its document, it is skipped: no checkpoint.
const here = (page) => ({ tab: activeTab, doc: app.doc, page });
function mutate(fn, owner = here()) {
  editsQueued++;
  reportBusy();
  // (a face still loading for the open text edit first: an edit that finishes it would be refused)
  const run = queue.then(() => editor.waitForFont()).then(() => {
    const gone = owner && ownerGone(owner);
    if (!gone) return fn();
    toast(gone);
    console.debug('edit skipped:', gone);
  });
  queue = run.catch(() => {});
  queue.then(() => {
    if (--editsQueued) return;
    reportBusy();
    if (currentPending) (currentPending = false), noteCurrent();
    wake();
  });
  return run;
}
function ownerGone({ tab, doc, page, any }) {
  // an explicit owner (a feature's background document): its tab need not be in front
  if (any) {
    if (!tab || !tabs.includes(tab) || tab.doc !== doc) return 'That document was closed; the edit was not applied.';
    return page && !doc.pages.includes(page) ? 'That page was removed; the edit was not applied.' : null;
  }
  if (!tab) return null; // queued with no document open
  if (!tabs.includes(tab) || tab.doc !== doc) return 'That document was closed; the edit was not applied.';
  if (page && !doc.pages.includes(page)) return 'That page was removed; the edit was not applied.';
  // tab switches wait for an idle queue (activate), so this can't happen; checked anyway
  if (tab !== activeTab) return 'Another document is in front; the edit was not applied.';
  return null;
}
app.mutate = mutate;
const guard = (fn) => (...a) => {
  app.pending++;
  return Promise.resolve()
    .then(() => fn(...a))
    .catch(fail)
    .finally(() => app.pending--);
};

// ---------- page views ----------
// Every page has a PageView, but only views inside the render window (viewport
// plus 600 px) are mounted: their layers are in the DOM and hold bitmaps. The
// rest are empty boxes of the right size, so a 1000-page file costs a 5-page one.
class PageView {
  constructor(page) {
    this.page = page;
    this.el = el('div', 'page');
    this.inner = el('div', 'inner');
    this.base = el('canvas', 'base');
    this.base.width = this.base.height = 1;
    this.objs = el('div', 'objs');
    this.overlay = el('canvas', 'overlay');
    this.overlay.width = this.overlay.height = 1;
    this.handles = el('div', 'handles');
    this.inner.append(this.base, this.objs, this.overlay, this.handles);
    this.el._view = this;
    this.objEls = new Map();
    this.renderedScale = 0;
    this.token = 0;
    this.pristine = null;
    this.visible = false; // in the render window (see setVisible)
    this.mounted = false;
    this.paintedAt = 0; // performance.now() of the last compose (tests, probes)
    this.size = '';
  }
  get W() { return this.page.width * app.zoom; }
  get H() { return this.page.height * app.zoom; }
  // box size only (cheap, every page); the layers too when mounted. True when
  // the box changed size.
  layout() {
    const r = this.page.userRotation, W = this.W, H = this.H;
    const swap = r % 180 !== 0;
    const size = `${swap ? H : W}x${swap ? W : H}`;
    this.bw = swap ? H : W;
    this.bh = swap ? W : H;
    const resized = size !== this.size;
    if (resized) {
      this.size = size;
      this.el.style.width = (swap ? H : W) + 'px';
      this.el.style.height = (swap ? W : H) + 'px';
    }
    if (!this.mounted) return resized;
    this.inner.style.width = W + 'px';
    this.inner.style.height = H + 'px';
    this.inner.style.setProperty('--page-zoom', app.zoom);
    this.inner.style.transform = { 0: '', 90: `translate(${H}px,0) rotate(90deg)`, 180: `translate(${W}px,${H}px) rotate(180deg)`, 270: `translate(0,${W}px) rotate(270deg)` }[r];
    this.positionObjects();
    this.drawHandles();
    this.drawOverlay();
    return resized;
  }
  mount() {
    if (this.mounted) return;
    this.mounted = true;
    this.el.append(this.inner);
    this.layout();
  }
  // Out of the render window: drop the bitmaps and the layers. A view with the
  // text editor open keeps its layers (the editor lives in them).
  unmount() {
    this.release();
    clearPageText(this);
    if (!this.mounted || editor.active?.page === this.page) return;
    this.mounted = false;
    for (const rec of this.objEls.values()) rec.el.remove();
    this.objEls.clear();
    this.handles.innerHTML = '';
    this.selBox = null;
    this.inner.remove();
  }
  toUnits(cx, cy) {
    const rect = pageRect(this);
    const lx = cx - rect.left, ly = cy - rect.top, W = this.W, H = this.H;
    let ix = lx, iy = ly;
    switch (this.page.userRotation) {
      case 90: ix = ly; iy = H - lx; break;
      case 180: ix = W - lx; iy = H - ly; break;
      case 270: ix = W - ly; iy = lx; break;
    }
    return { x: ix / app.zoom, y: iy / app.zoom };
  }
  displayScale() {
    return Math.min(app.zoom * dpr(), DISPLAY_CAP / Math.max(this.page.width, this.page.height));
  }
  async ensureRendered() {
    if (!this.visible) return;
    this.mount();
    const s = this.displayScale();
    const forms = this.page.formEdits;
    if (this.pristine && this.renderedForms === forms && Math.abs(this.renderedScale - s) < 1e-4) return;
    const t = ++this.token;
    this.unhold ||= holdPage(this.page.pdfPage); // (let go while the view rested: releaseAtRest)
    const pr = await renderFresh(this.page, s);
    if (t !== this.token || !this.visible || forms !== this.page.formEdits) return void (pr.width = pr.height = 0);
    const old = this.pristine;
    this.pristine = pr;
    this.renderedScale = s;
    this.renderedForms = forms;
    this.compose();
    if (forms) scheduleThumb(this.page);
    if (old && old !== this.base) old.width = old.height = 0;
    this.syncObjects();
    // analysis for every page as it shows (idle slices, nearest first), so a tool
    // almost never meets a page without it
    wantInfo(this.page);
  }
  // Far off-screen: drop the bitmaps (they re-render when scrolled back).
  release() {
    this.token++;
    // its own canvas (renderFresh): freed now, not at the next garbage collection
    this.dropPristine();
    this.renderedScale = 0;
    this.paintedAt = 0;
    // (a new canvas: the painted one's drawing context keeps the page's shaped text, ~0.1 MB)
    if (this.base.width > 1) {
      const c = el('canvas');
      c.width = c.height = 1;
      this.setBase(c);
    }
    this.overlay.width = this.overlay.height = 1;
  }
  // pristine: the untouched page. With no layers over it that canvas itself is the base shown (one
  // bitmap, not two, and nothing copied: copied, each page stayed in the GPU's image cache);
  // with layers, base is a canvas of its own, drawn from it.
  dropPristine() {
    if (this.pristine && this.pristine !== this.base) this.pristine.width = this.pristine.height = 0;
    this.pristine = null;
  }
  setBase(c) {
    if (c === this.base) return;
    c.className = 'base';
    this.base.replaceWith(c);
    if (this.base !== this.pristine) this.base.width = this.base.height = 0;
    this.base = c;
  }
  paintedObjects() {
    const preview = this.textPreview;
    if (!preview) return this.page.objects;
    return this.page.objects.flatMap((o) => o.id !== preview.id ? [o] : preview.obj ? [preview.obj] : []);
  }
  showTextPreview(preview) {
    if (this.textPreview === preview) return;
    this.textPreview = preview;
    this.compose();
    this.syncObjects();
  }
  compose() {
    const pr = this.pristine;
    if (!pr) return;
    const preview = this.textPreview;
    const layers = preview?.source ? this.page.layers.filter((l) => !preview.source.has(l)) : this.page.layers;
    if (!layers.length) this.setBase(pr);
    else {
      if (this.base === pr) this.setBase(el('canvas'));
      const c = this.base;
      if (c.width !== pr.width || c.height !== pr.height) {
        c.width = pr.width;
        c.height = pr.height;
      }
      const ctx = c.getContext('2d');
      ctx.drawImage(pr, 0, 0);
      const paper = preview ? { layers, objects: this.paintedObjects() } : this.page;
      drawLayers(ctx, paper, this.renderedScale, layers, this.wholeId);
    }
    this.paintedAt = performance.now();
  }
  syncObjects() {
    if (!this.mounted) return;
    const s = this.displayScale();
    const seen = new Set();
    for (const o of this.paintedObjects()) {
      seen.add(o.id);
      let rec = this.objEls.get(o.id);
      if (!rec || rec.obj !== o || Math.abs(rec.scale - s) > 1e-4) {
        const b = objectBounds(o);
        const sc = Math.min(s, 4096 / Math.max(1e-6, b.w, b.h));
        const { canvas, rect } = rasterizeObject(o, sc);
        const e = rec?.el || el('div', 'obj');
        e.replaceChildren(canvas);
        e.dataset.oid = o.id;
        rec = { el: e, obj: o, scale: s, rect };
        this.objEls.set(o.id, rec);
      }
      this.objs.appendChild(rec.el);
    }
    for (const [id, rec] of this.objEls) {
      if (!seen.has(id)) {
        rec.el.remove();
        this.objEls.delete(id);
      }
    }
    this.positionObjects();
    this.drawHandles();
  }
  positionObjects() {
    const z = app.zoom;
    for (const rec of this.objEls.values()) {
      Object.assign(rec.el.style, {
        left: rec.rect.x * z + 'px',
        top: rec.rect.y * z + 'px',
        width: rec.rect.w * z + 'px',
        height: rec.rect.h * z + 'px',
      });
    }
  }
  // (a scan's line open in the editor or under a drag: none of its words are the page's meanwhile;
  // true: no line's, several objects dragged together)
  setWhole(id) {
    if (this.wholeId === id) return;
    const was = this.wholeId;
    this.wholeId = id;
    if (this.page.layers.some((l) => l.scan && [id, was].some((q) => q === true || q === l.scan.of))) this.compose();
  }
  hideObject(id, hidden) {
    const rec = this.objEls.get(id);
    if (rec) rec.el.style.visibility = hidden ? 'hidden' : '';
    this.setWhole(hidden ? id : null);
    this.drawHandles();
  }
  previewTransform(id, css) {
    const rec = this.objEls.get(id);
    if (rec) rec.el.style.transform = css;
  }
  drawHandles() {
    if (!this.mounted) return;
    this.handles.innerHTML = '';
    this.selBox = null;
    const so = app.selObj;
    if (!so || so.page !== this.page || editor.active?.obj.id === so.id) return;
    const o = this.page.objects.find((x) => x.id === so.id);
    if (!o) return;
    const z = app.zoom, set = groupOf(this.page, o), b = set.length > 1 ? { ...boundsOf(set), rot: 0 } : o; // (lifted together: one box round them, its corners scale them all)
    // (a box too small to hold its handles has them outside it: it is grabbed from anywhere inside)
    const box = el('div', 'sel-box' + (Math.min(b.w, b.h) * z < 32 ? ' small' : ''));
    Object.assign(box.style, { left: b.x * z + 'px', top: b.y * z + 'px', width: b.w * z + 'px', height: b.h * z + 'px', transform: b.rot ? `rotate(${b.rot}deg)` : '' });
    for (const h of ['nw', 'ne', 'sw', 'se', ...(b === o ? ['rot', ...(o.kind === 'text' ? ['w', 'e'] : [])] : [])]) {
      const d = el('div', 'h ' + h);
      d.dataset.h = h;
      box.appendChild(d);
    }
    if (set.length > 1) for (const x of set) {
      const g = el('div', 'grp-box'); // (each of them)
      Object.assign(g.style, { left: x.x * z + 'px', top: x.y * z + 'px', width: x.w * z + 'px', height: x.h * z + 'px', transform: x.rot ? `rotate(${x.rot}deg)` : '', visibility: this.dragHidden === so.id ? 'hidden' : '' });
      this.handles.appendChild(g);
    }
    if (this.dragHidden === so.id) box.style.visibility = 'hidden'; // (its drag shows it elsewhere: a redraw mid-drag, a zoom, keeps them hidden, r4)
    this.handles.appendChild(box);
    this.selBox = box;
  }
  overlayCtx() {
    const s = Math.min(app.zoom * dpr(), DISPLAY_CAP / Math.max(this.page.width, this.page.height));
    const w = Math.round(this.page.width * s), h = Math.round(this.page.height * s);
    if (this.overlay.width !== w || this.overlay.height !== h) {
      this.overlay.width = w;
      this.overlay.height = h;
    }
    const ctx = this.overlay.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, s };
  }
  drawOverlay(phase = antsPhase) {
    const hasSel = app.sel && app.sel.page === this.page;
    const d = app.drag;
    const mine = d && d.view === this && d.paint;
    const cursor = app.tool === 'heal' && app.opts.eraseMode === 'brush' && app.pointer?.page === this.page;
    const painters = overlayPainters.length > 0;
    if (!hasSel && !mine && !cursor && !painters) {
      // nothing to show: free the overlay instead of allocating a blank one
      if (this.overlay.width > 1) this.overlay.width = this.overlay.height = 1;
      this._dirtyOverlay = false;
      return;
    }
    if ((!this.visible || !this.mounted) && !mine) return;
    const { ctx, s } = this.overlayCtx();
    this._dirtyOverlay = false;
    if (hasSel) {
      const ws = this.page.workScale;
      const k = s / ws;
      const sel = app.sel;
      if (!sel._outline || sel._outlineK !== k) {
        sel._outline = maskOutline(sel.mask, k);
        sel._outlineK = k;
      }
      const { pts } = sel._outline;
      const ox = Math.round(sel.mask.x * k), oy = Math.round(sel.mask.y * k);
      ctx.drawImage(selTint(sel), ox, oy, Math.round(sel.mask.w * k), Math.round(sel.mask.h * k));
      // (on a Retina screen 1.5 px wide and dashes twice as long: the white ones first, the black over them)
      const fine = dpr() >= 1.5, n = fine ? 3 : 1, o = fine ? 1 : 0, sh = fine ? 1 : 0, dash = (v) => ((v >> sh) & 7) < 4;
      for (const black of [false, true]) {
        ctx.beginPath();
        for (let i = 0; i < pts.length; i += 2) if (dash(pts[i] + pts[i + 1] + (phase << sh)) === black) ctx.rect(ox + pts[i] - o, oy + pts[i + 1] - o, n, n);
        ctx.fillStyle = black ? PAPER.ant : PAPER.antGap;
        ctx.fill();
      }
      this._dirtyOverlay = true;
      startAnts();
    }
    if (mine) {
      d.paint(ctx, s);
      this._dirtyOverlay = true;
    }
    if (cursor) {
      const p = app.pointer;
      ctx.strokeStyle = PAPER.brushRing;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(p.x * s, p.y * s, app.opts.brush * s, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = PAPER.brushRing2;
      ctx.lineWidth = 0.75;
      ctx.stroke();
      this._dirtyOverlay = true;
    }
    if (painters) {
      // feature painters draw in page units (see docs/ARCHITECTURE.md)
      for (const fn of overlayPainters) {
        ctx.save();
        ctx.setTransform(s, 0, 0, s, 0, 0);
        try {
          fn(ctx, this.page, this);
        } catch (e) {
          console.error(e);
        }
        ctx.restore();
      }
      this._dirtyOverlay = true;
    }
  }
}

function selTint(sel) {
  if (!sel._tint) {
    const c = maskCanvas(sel.mask);
    const ctx = c.getContext('2d');
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = PAPER.selTint;
    ctx.fillRect(0, 0, c.width, c.height);
    sel._tint = c;
  }
  return sel._tint;
}

// The selection's marching ants: a timer only while one is drawn in a window the user is in
// (drawOverlay starts it; in the back the outline stands still). perf: no timer runs at rest.
let antsPhase = 0, antsTimer = 0;
const antsMarch = () => !!app.sel && !document.hidden && document.hasFocus();
function startAnts() {
  if (antsTimer || !antsMarch()) return;
  antsTimer = setInterval(() => {
    if (!antsMarch()) return void (clearInterval(antsTimer), (antsTimer = 0));
    antsPhase = (antsPhase + 1) & 7;
    app.views.get(app.sel.page)?.drawOverlay(antsPhase);
  }, 180);
}
window.addEventListener('focus', startAnts);
document.addEventListener('visibilitychange', startAnts);

const viewport = $('#viewport');
const pagesEl = $('#pages');
const thumbsEl = $('#thumbs');

// Per document: its views, the box that holds them in #pages, the thumbnail
// list, and the pages array they were last built for. Kept while the tab is in
// the background, so switching back doesn't rebuild 1000 views.
const docUI = new WeakMap();
function uiOf(doc) {
  let u = docUI.get(doc);
  if (!u) {
    u = { views: new Map(), box: el('div', 'doc-pages'), thumbBox: el('div', 'thumb-list'), built: null, observed: false, sel: new Set(), anchor: null };
    docUI.set(doc, u);
  }
  return u;
}

// The one place a view enters or leaves the render window. Every view-visible
// is followed by exactly one view-hidden (scrolled away, page removed, tab
// switched or closed) before the next view-visible of that page.
const shown = new Set(); // visible views of the active document
function setVisible(v, on) {
  if (v.visible === on) return;
  v.visible = on;
  if (on) {
    shown.add(v);
    v.unhold = holdPage(v.page.pdfPage); // (pdfengine.js page holds)
    v.mount();
    wantRender(v);
    if (app.tool === 'move') showPageText(v).catch(fail);
    emit('view-visible', v.page, v);
  } else {
    shown.delete(v);
    renderWant.delete(v);
    infoWant.delete(v.page);
    v.unmount();
    v.unhold?.();
    v.unhold = null;
    emit('view-hidden', v.page, v);
  }
}
// A page with work in progress keeps its view (layers, bitmaps) when it leaves
// the render window: an open or loading text edit, the pixel selection, a drag,
// a gesture waiting for the page's analysis. refreshPins releases it once that
// ends and the page is still out of the window.
function isPinned(page) {
  const d = app.drag;
  return editor.active?.page === page || app.formPage === page || textPending === page || app.sel?.page === page || (!!d && (d.view?.page === page || d.carry?.page === page || d.page === page));
}
function refreshPins() {
  for (const v of [...shown]) if ((!v.inWindow || covered) && !isPinned(v.page)) setVisible(v, false);
}
// Organize Pages (features/organize.js) covers the page view: its views leave the render
// window while covered (view-hidden) and the ones in it come back after (view-visible)
let covered = false;
app.coverPages = (on) => {
  covered = !!on;
  if (covered) refreshPins();
  else for (const v of app.views.values()) if (v.inWindow) setVisible(v, true);
};
app.isPinned = isPinned; // tests
// tests: nothing rendering or queued (page renders, analysis, thumbnails)
app.quiet = () => !renderBusy && !idleBusy && !renderWant.size && !infoWant.size && ![...thumbWant].some((t) => t.visible);
const io = new IntersectionObserver(
  (entries) => {
    for (const en of entries) {
      const v = en.target._view;
      v.inWindow = en.isIntersecting;
      if (app.views.get(v.page) === v) setVisible(v, (en.isIntersecting && !covered) || isPinned(v.page));
    }
    // layout changes (a page deleted, zoom) keep a current page that is still on screen
    updateCurrentPage(false, true);
  },
  { root: viewport, rootMargin: '600px 0px' },
);

// Renders run one at a time, the page nearest the middle of the viewport first,
// so after a jump the page you land on paints before its neighbours.
const renderWant = new Set();
let renderBusy = false;
function wantRender(v) {
  renderWant.add(v);
  if (!renderBusy) queueMicrotask(pumpRender);
}
function nextRender() {
  const r = viewport.getBoundingClientRect(), mid = r.top + r.height / 2;
  let best = null, bd = Infinity;
  for (const v of renderWant) {
    if (!v.visible || app.views.get(v.page) !== v) {
      renderWant.delete(v);
      continue;
    }
    const b = pageRect(v);
    const d = b.top <= mid && b.bottom >= mid ? 0 : Math.min(Math.abs(b.top - mid), Math.abs(b.bottom - mid));
    if (d < bd) (bd = d), (best = v);
  }
  renderWant.delete(best);
  return best;
}
async function pumpRender() {
  if (renderBusy) return;
  renderBusy = true;
  try {
    for (let v; (v = nextRender()); ) {
      // a render that never answers (its file closed) mustn't stall every other page
      // (a render pdf.js cancelled, its file closing or its view torn down, is no error; integ)
      let late = 0; // (cleared: the timer, and the view its closure holds, lived 15 s past every render)
      await Promise.race([v.ensureRendered().then(() => overlayPainters.length && v.visible && v.drawOverlay()), new Promise((r) => (late = setTimeout(r, 15000)))]).catch((e) => e?.name === 'RenderingCancelledException' || fail(e));
      clearTimeout(late);
      // its thumbnail now, from the picture just painted: rendered by itself later it decodes the page
      // again (a task of its own: scaling the picture is a few ms)
      const th = thumbState.get(v.page);
      if (th?.visible && thumbWant.has(th)) await new Promise((r) => { const ch = new MessageChannel(); ch.port1.onmessage = r; ch.port2.postMessage(0); });
      if (th?.visible && v.visible && v.paintedAt && thumbWant.delete(th)) await renderThumb(th).catch(() => {});
    }
  } finally {
    renderBusy = false;
  }
  if (!userHere()) restSoon();
  pumpIdle();
}
// The user has left the window (it lost the focus, or is hidden) for a while: the shown pages'
// decoded pictures go (a 300 dpi scan page's is 33 MB, several are on screen). The views keep their
// own bitmaps; the next paint of such a page (a zoom) decodes it again, ~0.1 s. A page without
// pictures keeps its lists, and while the user is in the window every shown page keeps all.
const REST_MS = 30000;
let restTimer = 0;
const userHere = () => !document.hidden && document.hasFocus();
const restSoon = () => (clearTimeout(restTimer), (restTimer = setTimeout(releaseAtRest, REST_MS)));
function releaseAtRest() {
  if (userHere()) return;
  if (renderBusy || idleBusy || app.drag) return void restSoon();
  for (const v of shown) if (v.page.pdfPage && pictureBytes(v.page.pdfPage) > 4e6) v.unhold?.(), (v.unhold = null);
}
window.addEventListener('blur', restSoon);
window.addEventListener('focus', () => { for (const v of shown) v.unhold ||= holdPage(v.page.pdfPage); });
document.addEventListener('visibilitychange', () => document.hidden && restSoon());

// After the renders: the raster analysis of shown pages (work scale, scan or
// not; tools need it, painting doesn't), then thumbnails. One step at a time.
const infoWant = new Set();
function wantInfo(page) {
  if (!page._infoDone) infoWant.add(page);
}
// the wanted page nearest the middle of the viewport (shown pages first)
function nearestInfo() {
  let best = null, bd = Infinity;
  const r = viewport.getBoundingClientRect(), mid = r.top + r.height / 2;
  for (const p of infoWant) {
    const v = app.views.get(p);
    if (!v || p._infoDone || !v.visible) {
      infoWant.delete(p); // (scrolled past: asked for again when it shows. Analysing every page a scroll passed ran for minutes after it)
      continue;
    }
    const b = pageRect(v), d = b.top <= mid && b.bottom >= mid ? 0 : Math.min(Math.abs(b.top - mid), Math.abs(b.bottom - mid));
    if (d < bd) (bd = d), (best = p);
  }
  return best;
}
let idleBusy = false, scrolledAt = -1e9; // (the view's last scroll event)
async function pumpIdle() {
  if (idleBusy) return;
  idleBusy = true;
  try {
    while (!renderBusy && !renderWant.size) {
      const page = nearestInfo();
      // (once the view rests: a page a scroll only passes isn't analysed at all)
      const wait = page ? scrolledAt + 200 - performance.now() : 0;
      if (wait > 0) {
        clearTimeout(thumbTimer);
        thumbTimer = setTimeout(pumpIdle, wait);
      } else if (page) {
        infoWant.delete(page);
        await rasterInfo(page).catch(() => {});
        page._infoDone = true;
        continue;
      }
      const th = nextThumb();
      if (!th) break;
      await renderThumb(th).catch(() => {});
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    idleBusy = false;
  }
}

// pdf.js page objects (decoded images: GPU-backed bitmaps, 50+ MB for some
// scans) are freed when nobody holds the page any more: see holdPage in
// pdfengine.js. A shown view holds its page; so do analysis and thumbnail renders.

// Views exist for every page; this makes them match doc.pages (new pages get a
// view and a thumbnail, removed ones lose theirs, the order follows the array).
function buildViews() {
  const doc = app.doc, u = uiOf(doc), pages = doc.pages;
  if (u.built === pages) return;
  const prev = u.built;
  u.built = pages;
  // a new array with the same pages in the same order (undo of a text edit) changes nothing
  if (prev && prev.length === pages.length && prev.every((p, i) => p === pages[i])) return;
  if (prev) queueMicrotask(() => emit('pages-changed', doc));
  const keep = new Set(pages);
  for (const [p, v] of u.views) {
    if (keep.has(p)) continue;
    setVisible(v, false);
    io.unobserve(v.el);
    const th = thumbState.get(p);
    if (th) tio.unobserve(th.el), (th.observed = false), releaseThumb(th);
    u.views.delete(p);
    u.sel.delete(p);
  }
  const els = new Array(pages.length), thumbs = new Array(pages.length);
  pages.forEach((p, i) => {
    let v = u.views.get(p);
    if (!v) {
      v = new PageView(p);
      u.views.set(p, v);
      // (observed when its group is in the DOM: buildViews attaches every group, then windowChunks trims)
      if (u.observed) io.observe(v.el);
    }
    v.layout();
    els[i] = v.el;
    const th = thumbOf(p);
    if (u.observed && !th.observed) tio.observe(th.el), (th.observed = true);
    th.label.textContent = String(i + 1);
    thumbs[i] = th.el;
  });
  u.chunks = chunked(els, 'page-chunk');
  u.tchunks = chunked(thumbs, 'thumb-chunk');
  u.box.replaceChildren(...u.chunks);
  u.thumbBox.replaceChildren(...u.tchunks);
  if (u.anchor && !keep.has(u.anchor)) u.anchor = null;
  sizeChunks();
  // the groups left in the DOM (sizeChunks -> windowChunks) are observed box by box: a reused
  // view from a group that had been a spacer was taken off the observer then
  if (u.observed) {
    for (const c of u.chunks) if (c._attached) for (const e of c.children) io.observe(e);
    for (const c of u.tchunks) if (c._attached) for (const e of c.children) if (!e._thumb.observed) (tio.observe(e), (e._thumb.observed = true));
  }
}
// Boxes in groups of 8 with content-visibility: auto, so Chrome skips the
// groups that are off screen. Without that, every pointer event after any DOM
// change walks all 1000 page and thumbnail boxes (0.3 ms per event at 600 pages).
// Every group, spacer or not, gets its exact height here (in the gap and padding geometry
// of styles.css) as an explicit height: a skipped group otherwise keeps the size Chrome
// last laid it out at (a zoom that skips it on the way left it at the old zoom's height).
const PAGE_GAP = 28, THUMB_EXTRA = 37; // .page-chunk gap; .thumb's padding, label and margin
// Groups far from what is on screen are not in the DOM at all: a spacer of the
// same size stands in (windowChunks). Even skipped, 1000 page and thumbnail
// boxes cost every real pointer event ~1 ms in the browser's own work (hit
// testing, paint), about 60% more per lasso drag at 600 pages than at 5.
function sizeChunks() {
  const u = app.doc && uiOf(app.doc);
  if (!u?.chunks) return;
  u.geo = null; // (page geometry: sizes changed)
  for (const c of u.chunks) {
    let w = 0, h = 0;
    for (const e of c.children) (w = Math.max(w, e._view.bw)), (h += e._view.bh);
    h += PAGE_GAP * (c.children.length - 1);
    c._w = w;
    c._h = h;
    c.style.containIntrinsicSize = `${w}px ${h}px`;
    c.style.height = h + 'px';
    Object.assign(c._spacer.style, { width: w + 'px', height: h + 'px' });
  }
  u.tlay = null; // (the thumbnails' rows: sizes or columns changed)
  for (const c of u.tchunks) {
    let h = 0;
    const els = c.children;
    for (let k = 0; k < els.length; k += thumbCols) {
      let rh = 0;
      for (let j = k; j < Math.min(els.length, k + thumbCols); j++) rh = Math.max(rh, els[j]._thumb.h);
      h += rh + THUMB_EXTRA;
    }
    c._h = h;
    c.style.containIntrinsicSize = `auto ${h}px`;
    c.style.height = h + 'px';
    c._spacer.style.height = h + 'px';
  }
  layoutOf(u); // (the geometry as laid out now: a later layout change anchors on it)
  windowChunks();
}
const CHUNK = 8; // boxes per group (the groups near the screen are all that is in the DOM)
function chunked(els, cls) {
  const out = [];
  for (let i = 0; i < els.length; i += CHUNK) {
    const c = el('div', cls);
    c.append(...els.slice(i, i + CHUNK));
    c._spacer = el('div', cls + '-spacer');
    c._attached = true;
    out.push(c);
  }
  return out;
}
const PAGES_PAD = 32, THUMBS_PAD = 4; // #pages / #thumbs top padding (styles.css)
// A group out of the DOM has its boxes taken off the observers too (so they
// track the few groups near the screen, not every page): its shown views are
// hidden (a pinned page's group never leaves), its thumbnails released.
function setAttached(c, on) {
  if (c._attached === on) return;
  c._attached = on;
  if (on) c._spacer.replaceWith(c);
  else c.replaceWith(c._spacer);
  const observed = app.doc && uiOf(app.doc).observed;
  for (const e of c.children) {
    if (e._view) {
      const v = e._view;
      if (on) observed && io.observe(e);
      else {
        io.unobserve(e);
        v.inWindow = false;
        if (v.visible && !isPinned(v.page)) setVisible(v, false);
      }
    } else if (e._thumb) {
      const t = e._thumb;
      if (on) observed && !t.observed && (tio.observe(e), (t.observed = true));
      else {
        tio.unobserve(e);
        t.observed = false;
        t.visible = false;
        releaseThumb(t);
      }
    }
  }
}
// Keep the groups within a screen of what is shown (and any holding a
// page with work in progress) in the DOM; the rest become spacers.
function windowChunks() {
  const u = app.doc && uiOf(app.doc);
  if (!u?.chunks || !u.box.isConnected) return;
  const d = app.drag;
  const keep = new Set([editor.active?.page, textPending, app.sel?.page, d?.view?.page, d?.carry?.page, d?.page, app.current].filter(Boolean).map((p) => u.views.get(p)?.el.parentNode));
  const run = (chunks, scroller, pad, gap) => {
    const top = scroller.scrollTop, h = scroller.clientHeight || 1000;
    const lo = top - h, hi = top + 2 * h;
    let y = pad;
    for (const c of chunks) {
      setAttached(c, (y + c._h >= lo && y <= hi) || keep.has(c));
      y += c._h + gap;
    }
  };
  run(u.chunks, viewport, PAGES_PAD, PAGE_GAP);
  if (u.thumbBox.isConnected) run(u.tchunks, thumbsEl, THUMBS_PAD, 0);
}
// ---------- page geometry ----------
// Where every page box is, from the layout model: the pages' box sizes at this
// zoom stacked in the #pages column (32 px padding, 28 px gaps, each page
// centred). Page boxes far from view are out of the DOM (spacers stand in),
// and a box in a group the browser still skips can report a stale position,
// so positions, hit tests and anchors all come from here, never from a box.
function layoutOf(u) {
  if (u.geo) return u.geo;
  const pages = app.doc.pages, tops = new Float64Array(pages.length), hs = new Float64Array(pages.length), ws = new Float64Array(pages.length), index = new Map();
  let y = PAGES_PAD, maxW = 0;
  pages.forEach((p, i) => {
    const v = u.views.get(p);
    index.set(p, i);
    tops[i] = y;
    hs[i] = v.bh;
    ws[i] = v.bw;
    y += v.bh + PAGE_GAP;
    maxW = Math.max(maxW, v.bw);
  });
  return (u.geo = { pages, tops, hs, ws, index, maxW });
}
// ---------- layout changes ----------
// Every layout change (zoom by any means, Fit, rotate, reorder, delete, insert, undo/redo
// of those, a window or sidebar resize, coming back to a tab) goes through one rule:
// ANCHOR, before it, from the geometry as laid out: the anchor page A is the current page
// if any part of it is in the viewport, else the first page with any part in it (for a
// pointer zoom: the page under the pointer, so the point under it stays put; the page
// gaps don't scale). Its reference point: vertically the pointer, else the viewport's top
// edge if A's top is above it, else A's top edge (ay, from the viewport's top); across,
// the pointer, else the viewport's centre if A spans it, else the middle of A's visible
// part (ax, as a fraction of the viewport's width), and where that point falls in A
// (fx, fy). RESTORE, after the new layout (every group's height set): A's point (fx, fy)
// goes back to (ax, ay), clamped to the scroll range; a deleted A gives way to the nearest
// page left after its old place (else before), its top (fy = 0) at ay. Then, and only
// then, the current page is worked out from what is visible (the old one if still
// visible, else the page that took its place, else the page a third of the way down),
// a jump's page staying current only while it is visible; page-current is announced
// once. Nothing else sets the scroll position after a layout change.
function viewportRect() {
  const r = viewport.getBoundingClientRect();
  const left = r.left + viewport.clientLeft, top = r.top + viewport.clientTop;
  return { left, top, width: viewport.clientWidth, height: viewport.clientHeight, right: left + viewport.clientWidth, bottom: top + viewport.clientHeight };
}
// page i of geometry g in client coordinates (#pages' box: the column's centre and top)
function geoRect(g, i, pr = pagesEl.getBoundingClientRect()) {
  const left = pr.left + (pr.width - g.ws[i]) / 2, top = pr.top + g.tops[i];
  return { left, top, width: g.ws[i], height: g.hs[i], right: left + g.ws[i], bottom: top + g.hs[i] };
}
const meets = (b, vr) => b.bottom > vr.top && b.top < vr.bottom && b.right > vr.left && b.left < vr.right;
function captureAnchor(pointer) {
  const u = app.doc && uiOf(app.doc);
  if (!u?.chunks || !app.doc.pages.length) return null;
  const g = layoutOf(u), pr = pagesEl.getBoundingClientRect(), vr = viewportRect();
  let i = null;
  if (pointer) {
    const k = pageIndexIn(g, pointer.y - pr.top);
    if (k >= 0) {
      const b = geoRect(g, k, pr);
      if (pointer.y < b.bottom && pointer.x >= b.left && pointer.x < b.right) i = k;
    }
  }
  if (i == null) {
    const c = g.index.get(app.current);
    if (c != null && meets(geoRect(g, c, pr), vr)) i = c;
  }
  if (i == null) {
    let firstV = null;
    for (let k = Math.max(0, pageIndexIn(g, vr.top - pr.top)); k < g.pages.length && pr.top + g.tops[k] < vr.bottom; k++) {
      const b = geoRect(g, k, pr);
      if (b.bottom <= vr.top) continue;
      firstV ??= k; // (in the viewport's rows, maybe not across)
      if (meets(b, vr)) { i = k; break; }
    }
    i ??= firstV ?? Math.max(0, pageIndexIn(g, vr.top - pr.top));
  }
  const b = geoRect(g, i, pr);
  const ay = pointer ? pointer.y : Math.max(vr.top, b.top);
  let ax = pointer ? pointer.x : vr.left + vr.width / 2;
  if (!pointer && (ax < b.left || ax >= b.right)) ax = (Math.max(b.left, vr.left) + Math.min(b.right, vr.right)) / 2;
  return {
    g, i, page: g.pages[i], fy: (ay - b.top) / (b.height || 1), fx: (ax - b.left) / (b.width || 1), ay: ay - vr.top, ax: (ax - vr.left) / (vr.width || 1),
    // (where the page lay across the view, and the view's own box: placeBeside)
    gap: b.left - vr.left, pw: b.width, vw: vr.width, ow: viewport.offsetWidth, ol: vr.left,
  };
}
// returns the page that now holds the anchor (A, or the page that took its place)
function applyAnchor(a) {
  if (!a || !app.doc) return null;
  const live = new Set(app.doc.pages);
  let page = a.page, fy = a.fy;
  if (!live.has(page)) {
    let k = a.i + 1;
    while (k < a.g.pages.length && !live.has(a.g.pages[k])) k++;
    if (k >= a.g.pages.length) for (k = a.i - 1; k >= 0 && !live.has(a.g.pages[k]); k--);
    if (k < 0) return null;
    page = a.g.pages[k];
    fy = 0;
  }
  const u = uiOf(app.doc), g = layoutOf(u), i = g.index.get(page), vr = viewportRect();
  if (i == null) return null;
  const b = geoRect(g, i);
  const ay = vr.top + clamp(a.ay, 0, Math.max(0, vr.height - 1)), ax = vr.left + a.ax * vr.width;
  const dy = b.top + fy * b.height - ay, dx = b.left + a.fx * b.width - ax;
  const t0 = viewport.scrollTop, l0 = viewport.scrollLeft;
  ++scrollGen; // (this layout change owns the scroll position now)
  if (Math.abs(dy) >= 0.5) viewport.scrollTop = t0 + dy;
  if (Math.abs(dx) >= 0.5) viewport.scrollLeft = l0 + dx;
  windowChunks();
  return page;
}
// is any of the page in the viewport (layout model, both axes)?
function inViewport(v) {
  if (!v || !app.doc) return false;
  const u = uiOf(app.doc), i = u.views === app.views ? layoutOf(u).index.get(v.page) : null;
  return i != null && meets(geoRect(u.geo, i), viewportRect());
}
const visiblePage = (p) => !!p && !!app.doc?.pages.includes(p) && inViewport(app.views.get(p));
// the current page from what is visible (see above); announced by the caller (held)
function settleCurrent(cur0 = app.current, took = null) {
  if (!app.doc) return;
  if (jumpPage && !visiblePage(jumpPage)) jumpPage = null;
  const gone = cur0 && !app.doc.pages.includes(cur0);
  const c = jumpPage || (visiblePage(cur0) ? cur0 : null) || (gone && visiblePage(took) ? took : null);
  if (c) app.current = c;
  else {
    const p = currentFromView();
    if (p) app.current = p;
  }
}
// the page a third of the way down among those in view; none in view (on both axes): the
// current page stays while it is in the document
const currentFromView = () => {
  const vr = viewportRect();
  // (locked: from the vertical position alone; a narrow page off to the side is still the page at
  // that height, and the lock's rule brings it in)
  if (app.lockX) return pageNearY(vr.top + vr.height / 3);
  return visibleNearY(vr.top + vr.height / 3, false) || (app.doc.pages.includes(app.current) ? app.current : pageNearY(vr.top + vr.height / 3));
};
// The page a third of the way down, among the pages in the viewport on both axes (the one
// over that line, else the nearest to it; a tie to the earlier); none across: pageNearY.
function visibleNearY(y, orNear = true) {
  const u = app.doc && uiOf(app.doc);
  if (!u?.chunks || !app.doc.pages.length) return null;
  const g = layoutOf(u), pr = pagesEl.getBoundingClientRect(), vr = viewportRect();
  let best = null, bestD = Infinity;
  for (let k = Math.max(0, pageIndexIn(g, vr.top - pr.top)); k < g.pages.length && pr.top + g.tops[k] < vr.bottom; k++) {
    const b = geoRect(g, k, pr);
    if (!meets(b, vr)) continue;
    const d = y < b.top ? b.top - y : y >= b.bottom ? y - b.bottom : 0;
    if (d < bestD) (best = g.pages[k]), (bestD = d);
  }
  return best || (orNear ? pageNearY(y) : null);
}
let lastAnchor = null; // where the view was after the last scroll or layout change (a resize restores it)
const noteAnchor = () => (lastAnchor = captureAnchor());
// the change `fn` (it lays the pages out again), then the anchor, then the current page, once
// (`after(page)`: the change's own sideways placement of the page holding the anchor, before
// the current page is worked out: a locked zoom or Fit Width centring a page that fits)
function relayout(fn, pointer, a = captureAnchor(pointer), after = null) {
  forgetDragRects();
  const cur0 = app.current;
  holdCurrent++;
  try {
    fn();
    const took = applyAnchor(a);
    if (took && after) after(took);
    else if (took) placeBeside(took, a);
    settleCurrent(cur0, took);
  } finally {
    holdCurrent--;
  }
  if (!holdCurrent) noteCurrent();
  noteAnchor();
  settledAt = { t: viewport.scrollTop, l: (leftAt = viewport.scrollLeft) };
  app.clearTextHover?.(); // (what lies under a resting pointer may have changed)
}
// A page view's box in client coordinates. A view on screen (shown, mounted,
// its group in the DOM and laid out) answers from its own box, to the layout
// unit; any other page from the layout model.
function pageRect(v) {
  if (v.visible && v.mounted && v.el.isConnected) return dragRect(v, () => v.el.getBoundingClientRect());
  return modelRect(v);
}
function modelRect(v) {
  const u = app.doc && uiOf(app.doc), i = u && app.views === u.views ? layoutOf(u).index.get(v.page) : null;
  if (i == null) return v.el.getBoundingClientRect(); // (another document's view, mid tab switch)
  // (#pages itself is always laid out: its box gives the column's centre and top)
  const g = u.geo, r = pagesEl.getBoundingClientRect();
  const left = r.left + (r.width - v.bw) / 2;
  const top = r.top + g.tops[i];
  return { left, top, width: v.bw, height: v.bh, right: left + v.bw, bottom: top + v.bh };
}
app.pageRect = (i) => pageRect(app.views.get(app.doc.pages[i])); // tests
app.pageRectModel = (i) => modelRect(app.views.get(app.doc.pages[i])); // tests: the layout model alone
app.pageAtPoint = (x, y) => { const v = viewFromPoint(x, y); return v ? app.doc.pages.indexOf(v.page) : -1; }; // tests: the model's page under a point
const pageTop = (v) => pageRect(v).top;
// does any of the page show in the viewport?
function onScreen(v) {
  const b = pageRect(v), r = viewport.getBoundingClientRect();
  return b.bottom > r.top && b.top < r.bottom && b.right > r.left && b.left < r.right;
}
// index of the last page whose top is at or above content y `ys` (-1: above all)
function pageIndexAt(ys) {
  return pageIndexIn(layoutOf(uiOf(app.doc)), ys);
}
function pageIndexIn({ tops }, ys) {
  let lo = 0, hi = tops.length - 1, k = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (tops[mid] <= ys) (k = mid), (lo = mid + 1);
    else hi = mid - 1;
  }
  return k;
}
// content y (scroll coordinates) of a client y
const contentY = (y) => y - dragRect(viewport, () => viewport.getBoundingClientRect()).top - viewport.clientTop + viewport.scrollTop;
// the page nearest client y (in a gap: the closer neighbour; ties to the earlier)
function pageNearY(y) {
  if (!app.doc?.pages.length) return null;
  const ys = contentY(y), i = Math.max(0, pageIndexAt(ys)), pages = app.doc.pages;
  const v = app.views.get(pages[i]), g = layoutOf(uiOf(app.doc));
  if (ys <= g.tops[i] + v.bh || i === pages.length - 1) return pages[i];
  return ys - (g.tops[i] + v.bh) <= g.tops[i + 1] - ys ? pages[i] : pages[i + 1];
}
// the groups of `page` (view and thumbnail) in the DOM now
function ensureChunk(page) {
  const v = app.views.get(page), th = thumbState.get(page);
  if (v?.el.parentNode?._spacer) setAttached(v.el.parentNode, true);
  if (th?.el.parentNode?._spacer) setAttached(th.el.parentNode, true);
}
app.thumbsHeld = () => app.doc.pages.reduce((n, p) => n + ((thumbState.get(p)?.canvas.width || 0) > 1), 0); // tests: thumbnails holding pixels
app.thumbEl = (i) => { const p = app.doc.pages[i]; ensureChunk(p); return thumbOf(p).el; }; // tests
let windowQueued = false;
const windowSoon = () => windowQueued || ((windowQueued = true), requestAnimationFrame(() => ((windowQueued = false), windowChunks())));
thumbsEl.addEventListener('scroll', windowSoon);
// Attach / detach the active document's views (tab switches).
function attachDoc() {
  const u = uiOf(app.doc);
  app.views = u.views;
  pagesEl.replaceChildren(u.box);
  thumbsEl.replaceChildren(u.thumbBox);
  buildViews();
}
function observeDoc() {
  const u = uiOf(app.doc);
  if (u.observed) return;
  u.observed = true;
  // only the boxes in the DOM (windowChunks / setAttached keep that so)
  for (const c of u.chunks || []) if (c._attached) for (const e of c.children) io.observe(e);
  for (const c of u.tchunks || []) if (c._attached) for (const e of c.children) (tio.observe(e), (e._thumb.observed = true));
}
function detachDoc() {
  for (const v of [...shown]) setVisible(v, false);
  if (!app.doc) return;
  const u = uiOf(app.doc);
  u.observed = false;
  for (const v of u.views.values()) io.unobserve(v.el);
  for (const p of app.doc.pages) {
    const th = thumbState.get(p);
    if (!th) continue;
    tio.unobserve(th.el);
    th.observed = false;
    releaseThumb(th);
  }
  u.box.remove();
  u.thumbBox.remove();
}

function refresh(page) {
  const v = app.views.get(page);
  if (!v) return;
  if (v.renderedForms !== page.formEdits) wantRender(v);
  v.compose();
  v.syncObjects();
  v.drawOverlay();
  scheduleThumb(page);
}
// After an edit that may touch any page (undo, page operations): views follow
// doc.pages, boxes follow rotations, and the views on screen recompose.
function refreshAll() {
  relayout(() => {
    buildViews();
    let resized = false;
    for (const v of app.views.values()) resized = v.layout() || resized;
    if (resized) {
      for (const p of app.doc.pages) sizeThumb(thumbOf(p));
      sizeChunks();
    }
  });
  for (const v of shown) {
    if (v.renderedForms !== v.page.formEdits) wantRender(v);
    v.compose();
    v.syncObjects();
    v._dirtyOverlay = true;
    v.drawOverlay();
  }
  for (const p of app.doc.pages) scheduleThumb(p);
}

// ---------- thumbnails ----------
// One small box per page; only the thumbnails near the visible part of the
// sidebar hold pixels. A view already on screen is downscaled instead of
// rendering the page again.
const THUMB_PX = 224, THUMB_W = 112;
const thumbState = new WeakMap(); // page -> thumb; entries go away with closed files
const thumbWant = new Set();
const tio = new IntersectionObserver(
  (entries) => {
    for (const en of entries) {
      const th = en.target._thumb;
      th.visible = en.isIntersecting;
      if (th.visible) thumbWant.add(th);
      else releaseThumb(th);
    }
    pumpIdle();
  },
  { root: thumbsEl, rootMargin: '300px 0px' },
);
function thumbOf(p) {
  let t = thumbState.get(p);
  if (t) return sizeThumb(t);
  t = { page: p, el: el('div', 'thumb'), canvas: el('canvas'), label: el('span'), sig: null, visible: false, observed: false };
  t.el._thumb = t;
  t.canvas.width = t.canvas.height = 1;
  t.el.append(t.canvas, t.label);
  t.el.classList.toggle('current', p === app.current);
  t.el.addEventListener('click', (e) => thumbClick(e, p));
  t.el.addEventListener('contextmenu', (e) => thumbMenu(e, p));
  // (dragging thumbnails, and files dropped between them: features/sidebar.js, the page drag
  // shared with Organize Pages)
  thumbState.set(p, t);
  return sizeThumb(t);
}
function sizeThumb(t) {
  const p = t.page, swap = p.userRotation % 180 !== 0;
  if (t.h && t.rot === p.userRotation) return t;
  t.rot = p.userRotation;
  t.h = Math.round((THUMB_W * (swap ? p.width : p.height)) / (swap ? p.height : p.width));
  if (t.canvas.style.height !== t.h + 'px') t.canvas.style.height = t.h + 'px';
  return t;
}
function releaseThumb(t) {
  thumbWant.delete(t);
  t.sig = null;
  if (t.canvas.width > 1) t.canvas.width = t.canvas.height = 1;
}
let thumbTimer = 0;
function scheduleThumb(p) {
  const t = thumbState.get(p);
  if (!t) return;
  sizeThumb(t);
  if (!t.visible) return void (t.sig = null);
  thumbWant.add(t);
  clearTimeout(thumbTimer);
  thumbTimer = setTimeout(pumpIdle, 350);
}
function nextThumb() {
  for (const t of thumbWant) {
    thumbWant.delete(t);
    if (t.visible && app.views.has(t.page)) return t;
  }
  return null;
}
async function renderThumb(t) {
  const page = t.page;
  const sig = [page.layers, page.objects, page.userRotation, page.formEdits];
  const same = (a) => a && a.every((x, i) => x === sig[i]);
  if (same(t.sig)) return;
  const s = THUMB_PX / Math.max(page.width, page.height);
  const v = app.views.get(page);
  let c;
  if (v?.pristine && v.mounted && v.renderedForms === page.formEdits) {
    // the view's composed bitmap, downscaled, plus the objects
    c = makeCanvas(Math.max(1, Math.round(page.width * s)), Math.max(1, Math.round(page.height * s)));
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(v.base, 0, 0, c.width, c.height);
    drawObjects(ctx, page, s);
  } else {
    c = await renderComposite(page, s, { cache: false }).catch(() => null); // (holds the page while it renders)
  }
  // scrolled away or edited meanwhile: drop it (it's queued again if needed)
  if (!c || !t.visible || !same([page.layers, page.objects, page.userRotation, page.formEdits])) return;
  if (page.userRotation) {
    const r = makeCanvas(page.userRotation % 180 ? c.height : c.width, page.userRotation % 180 ? c.width : c.height);
    const rc = r.getContext('2d');
    rc.translate(r.width / 2, r.height / 2);
    rc.rotate((page.userRotation * Math.PI) / 180);
    rc.drawImage(c, -c.width / 2, -c.height / 2);
    c = r;
  }
  t.canvas.width = c.width;
  t.canvas.height = c.height;
  t.canvas.getContext('2d').drawImage(c, 0, 0);
  t.sig = sig;
}

// ---------- sidebar width ----------
// Drag the sidebar's right edge; the width is remembered. A sidebar tab can ask
// for more room while it shows (addSidebarTab minWidth sets --side-min).
const mainEl = $('#main'), sideGrip = $('#side-grip');
const SIDE_MIN = 100, SIDE_MAX = 560;
// Thumbnails in 1, 2 or 4 columns as the sidebar widens (counts that divide the groups of 8,
// so every group fills whole rows; THUMB_CELL is a thumbnail and its side margins)
const THUMB_CELL = 128;
let thumbCols = 1;
const colsFor = (w) => (w >= 4 * THUMB_CELL + 24 ? 4 : w >= 2 * THUMB_CELL + 16 ? 2 : 1);
// (never narrower than a thumbnail, its margins and the list's own scrollbar: no picture lies
// under the scrollbar or the edge grip at any width)
// The list's scrollbar is 9 px and its room is kept on both sides (styles.css #thumbs), whether or
// not it scrolls; the 1 is the sidebar's border.
const LIST_BAR = 2 * 9;
const sideMin = () => Math.max(SIDE_MIN, THUMB_CELL + 4 + LIST_BAR + 1);
function setSideWidth(w, remember = false) {
  w = Math.round(clamp(w, sideMin(), SIDE_MAX));
  const set = () => {
    mainEl.style.setProperty('--side-w', w + 'px');
    const cols = colsFor(w);
    if (cols === thumbCols) return;
    thumbCols = cols;
    mainEl.dataset.thumbCols = String(cols);
    sizeChunks();
  };
  if (app.doc) relayout(set); // (the anchor rule)
  else set();
  if (remember) try { localStorage.setItem('sideWidth', String(w)); } catch {}
  emit('sidebar-layout');
  return w;
}
// a change to the sidebar's place (features/sidebar.js: its side, shown or hidden) or the left
// panel's width (features/inspector.js), through the anchor rule
app.relayoutSide = (fn) => {
  if (app.doc) relayout(fn);
  else fn();
  emit('sidebar-layout');
};
// The thumbnails' rows from the layout model (groups stacked under #thumbs' padding, rows of
// thumbCols in a group): { tops, hs, first (page index of each row's first thumbnail), rowOf
// (page index -> row), cols, cell }. The sidebar follows the current page and places its drop
// marker with this, never with a thumbnail's box (a far one is in a spacer).
function thumbLayout(u) {
  if (u.tlay) return u.tlay;
  const n = app.doc.pages.length, tops = [], hs = [], first = [], rowOf = new Int32Array(n);
  let y = THUMBS_PAD, i = 0;
  for (const c of u.tchunks || []) {
    const els = c.children; // (a group out of the DOM keeps its boxes)
    for (let r = 0; r < els.length; r += thumbCols) {
      const end = Math.min(els.length, r + thumbCols);
      let rh = 0;
      for (let j = r; j < end; j++) rh = Math.max(rh, els[j]._thumb.h);
      for (let j = r; j < end; j++) rowOf[i + j] = tops.length;
      tops.push(y);
      hs.push(rh + THUMB_EXTRA);
      first.push(i + r);
      y += rh + THUMB_EXTRA;
    }
    i += els.length;
  }
  return (u.tlay = { tops, hs, first, rowOf, cols: thumbCols, cell: THUMB_CELL, n });
}
app.thumbLayout = () => (app.doc && uiOf(app.doc).tchunks ? thumbLayout(uiOf(app.doc)) : null);
// Scroll the sidebar so page's thumbnail is in view (a step: just enough; a jump: a third of
// the way down). Returns the scroll position it left, for the follower to know its own scroll.
app.revealThumb = (page) => {
  const L = app.thumbLayout(), i = app.doc?.pages.indexOf(page);
  if (!L || i == null || i < 0 || !thumbsEl.clientHeight) return null;
  const r = L.rowOf[i], top = L.tops[r], h = L.hs[r], st = thumbsEl.scrollTop, ch = thumbsEl.clientHeight;
  let to = st;
  if (top + h < st - ch || top > st + 2 * ch) to = top - ch / 3;
  else if (top < st + 6) to = top - 6;
  else if (top + h > st + ch - 6) to = top + h - ch + 6;
  to = clamp(Math.round(to), 0, Math.max(0, thumbsEl.scrollHeight - ch));
  if (to !== st) {
    thumbsEl.scrollTop = to;
    windowChunks();
  }
  return thumbsEl.scrollTop;
};
app.setSideWidth = setSideWidth;
try { const w = +localStorage.getItem('sideWidth'); if (w) setSideWidth(w); } catch {}
sideGrip.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  const side = sideGrip.previousElementSibling;
  const x0 = e.clientX, w0 = side.getBoundingClientRect().width, dir = mainEl.classList.contains('side-right') ? -1 : 1; // (docked right: its left edge)
  sideGrip.setPointerCapture?.(e.pointerId);
  const move = (ev) => setSideWidth(w0 + dir * (ev.clientX - x0));
  const up = (ev) => {
    sideGrip.removeEventListener('pointermove', move);
    sideGrip.removeEventListener('pointerup', up);
    setSideWidth(w0 + dir * (ev.clientX - x0), true);
  };
  sideGrip.addEventListener('pointermove', move);
  sideGrip.addEventListener('pointerup', up);
});
sideGrip.addEventListener('dblclick', () => setSideWidth(152, true));
// (the grip lies over the sidebar's edge: a wheel there scrolls the sidebar's shown pane)
sideGrip.addEventListener('wheel', (e) => {
  const pane = [...(sideGrip.previousElementSibling?.children || [])].find((c) => !c.hidden && c.scrollHeight > c.clientHeight);
  if (pane) pane.scrollTop += e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * pane.clientHeight : e.deltaY;
}, { passive: true });

// ---------- page selection (sidebar) ----------
// Click selects a thumbnail, Shift-click a range from the last click, Cmd-click
// toggles one. Page commands act on the selection, or on the current page when
// nothing is selected. A click in the document clears it.
function pageSelection() {
  const u = app.doc && uiOf(app.doc);
  if (!u) return [];
  const sel = u.sel.size ? app.doc.pages.filter((p) => u.sel.has(p)) : [];
  return sel.length ? sel : app.current ? [app.current] : [];
}
app.pageSelection = pageSelection;
function setPageSel(pages, anchor) {
  closeMenus(); // (a page menu was for the old selection)
  const u = uiOf(app.doc);
  for (const p of u.sel) thumbState.get(p)?.el.classList.remove('selected');
  u.sel = new Set(pages);
  for (const p of u.sel) thumbState.get(p)?.el.classList.add('selected');
  if (anchor !== undefined) u.anchor = anchor;
  emit('page-selection');
}
app.setPageSelection = (pages) => setPageSel(pages, pages.at(-1) || null);
app.selectedPages = () => (app.doc ? app.doc.pages.filter((p) => uiOf(app.doc).sel.has(p)) : []); // the sidebar's selection itself (none: [])
function thumbClick(e, p) {
  if (!app.doc?.pages.includes(p)) return;
  if (e.ctrlKey && /Mac/.test(navigator.platform)) return; // (a context click on macOS: the menu's, never a toggle)
  const u = uiOf(app.doc);
  if (e.shiftKey && u.anchor && app.doc.pages.includes(u.anchor)) {
    const i = app.doc.pages.indexOf(u.anchor), j = app.doc.pages.indexOf(p);
    setPageSel(app.doc.pages.slice(Math.min(i, j), Math.max(i, j) + 1));
  } else if (e.metaKey || e.ctrlKey) {
    const s = new Set(u.sel);
    if (s.has(p)) s.delete(p);
    else s.add(p);
    setPageSel(s, p);
  } else setPageSel([p], p);
  scrollToPage(p, false);
}

function thumbMenu(e, page) {
  e.preventDefault();
  if (!uiOf(app.doc).sel.has(page)) setPageSel([page], page);
  const pages = pageSelection();
  const n = pages.length, s = n > 1 ? `${n} pages` : 'page';
  pageMenu(e.clientX, e.clientY, [
    [`Rotate ${s} right`, () => rotatePages(pages, 90)],
    [`Rotate ${s} left`, () => rotatePages(pages, 270)],
    ['Insert blank page after', () => insertBlank(pages.at(-1)), { sep: true }],
    ['Insert pages from file after…', () => addPagesFromFile(pages.at(-1))],
    [`Extract ${s} to a new tab`, () => extractPages(pages)],
    ...(n === 1 ? [['Move up', () => movePage(page, -1), { sep: true, off: page === app.doc.pages[0] }], ['Move down', () => movePage(page, 1), { sep: true, off: page === app.doc.pages.at(-1) }]] : []),
    [`Delete ${s}`, () => deletePages(pages), { sep: true }],
  ]);
}

// ---------- zoom & scrolling ----------
// `now`: a zoom command (button, menu, key) repaints at once; wheel and pinch
// zooming waits until it settles.
let shownZoom = 0;
// a page that fits across the view, centred (the sideways lock and Fit Width; navigator.js)
function centreFitting(page) {
  const u = uiOf(app.doc), g = layoutOf(u), i = g.index.get(page), vr = viewportRect();
  if (i == null || g.ws[i] > vr.width) return;
  u.panned = false;
  const b = geoRect(g, i);
  const left = clamp(viewport.scrollLeft + (b.left - vr.left) - (vr.width - b.width) / 2, 0, Math.max(0, viewport.scrollWidth - viewport.clientWidth));
  if (Math.abs(left - viewport.scrollLeft) >= 0.5) (viewport.scrollLeft = left), windowChunks();
}
// a page across the view: centred if it fits, else its left edge at the view's left edge
function placeAcross(page) {
  const u = uiOf(app.doc), g = layoutOf(u), i = g.index.get(page);
  if (i == null) return;
  const vr = viewportRect(), b = geoRect(g, i);
  const x0 = viewport.scrollLeft + (b.left - vr.left);
  const left = b.width <= vr.width ? x0 - (vr.width - b.width) / 2 : x0;
  viewport.scrollLeft = clamp(left, 0, Math.max(0, viewport.scrollWidth - viewport.clientWidth));
}
// The view's own width or left edge changed (the left panel narrowed or widened, the sidebar shown,
// hidden, resized or moved, Find's results, the window): the anchor rule keeps the middle of the view, which cuts a
// page that no longer fits on both sides, and with the lock on its left part is then out of reach.
// So the page is placed across again (`a`: the anchor from before): centred if it fits; else its
// left edge where it was from the view's left edge (at most the usual margin if it fit before), or,
// if its left edge was not in view, the same point of the page at the view's left edge. What
// doesn't fit is cut off on the right. The vertical place stays the anchor's.
function placeBeside(page, a) {
  if (page !== a.page || (viewport.offsetWidth === a.ow && Math.abs(viewportRect().left - a.ol) < 0.5)) return;
  const u = uiOf(app.doc), g = layoutOf(u), i = g.index.get(page), vr = viewportRect(), b = geoRect(g, i);
  if (Math.abs(b.width - a.pw) > 0.5) return; // (zoomed or turned as well: not only the view's box)
  const gap = b.width <= vr.width ? (vr.width - b.width) / 2 : a.gap < 0 || a.pw > a.vw ? Math.min(a.gap, (vr.width * 2) / 3) : Math.min(a.gap, PAGES_PAD);
  const left = clamp(viewport.scrollLeft + (b.left - vr.left) - gap, 0, Math.max(0, viewport.scrollWidth - viewport.clientWidth));
  if (Math.abs(left - viewport.scrollLeft) >= 0.5) (viewport.scrollLeft = left), windowChunks();
  markProg();
  noteLocked(); // (placed: the lock's rule has nothing to add)
}
// (`centre`: the page holding the anchor is centred when it fits across; locked, every zoom)
function setZoom(z, anchor, now = false, fresh = false, centre = app.lockX) {
  forgetDragRects();
  z = clamp(z, 0.05, 16);
  if (!app.doc) return;
  if (!fresh) app.fit = null; // (any zoom but Fit's own ends Fit: zoomFit sets it again)
  if (waitingDrag) cancelDrag(); // a provisional drag waiting for the queue: dropped
  // the zoom on screen before (a tab switch has already loaded the tab's own
  // into app.zoom): listeners hear only a change of what is shown
  const changed = z !== shownZoom;
  shownZoom = z;
  const apply = () => {
    app.zoom = z;
    for (const v of app.views.values()) v.layout();
    sizeChunks();
    editor.updateZoom();
  };
  // (a tab switch lays a fresh view out: it puts its own anchor back afterwards)
  if (fresh) apply();
  else relayout(apply, anchor, undefined, centre ? centreFitting : null);
  $('#zoom-label').textContent = Math.round(z * 100) + '%';
  if (changed) emit('zoom', z);
  clearTimeout(setZoom.t);
  const repaint = () => {
    for (const v of shown) wantRender(v);
  };
  if (now) repaint();
  else setZoom.t = setTimeout(repaint, 140);
}
function unitsToClient(v, ux, uy, rect = pageRect(v)) {
  const z = app.zoom, W = v.W, H = v.H;
  const ix = ux * z, iy = uy * z;
  let lx = ix, ly = iy;
  switch (v.page.userRotation) {
    case 90: lx = H - iy; ly = ix; break;
    case 180: lx = W - ix; ly = H - iy; break;
    case 270: lx = iy; ly = W - ix; break;
  }
  return { x: rect.left + lx, y: rect.top + ly };
}
function fitZoom() {
  const page = app.current || app.doc?.pages[0];
  if (!page) return 1;
  const r = viewport.getBoundingClientRect();
  const swap = page.userRotation % 180;
  const w = swap ? page.height : page.width, h = swap ? page.width : page.height;
  return Math.min((r.width - 64) / w, (r.height - 64) / h);
}
// Fit Width: the current page's width fills the view (inside #pages' 32 px padding)
function fitWidthZoom() {
  const page = app.current || app.doc?.pages[0];
  if (!page) return 1;
  return (viewport.clientWidth - 2 * PAGES_PAD) / (page.userRotation % 180 ? page.height : page.width);
}
// Fit: a zoom like any other (the anchor rule); only a fitted page that was not on screen
// (a page command's target) is then brought in. page-current once, at the end. (`width`:
// Fit Width, the page centred across.) It stays in force (app.fit) until another zoom, so a
// window resize or full screen fits again.
function zoomFit(width = false, now = true) {
  const page = app.current;
  holdCurrent++;
  try {
    if (width === true) setZoom(fitWidthZoom(), null, now, false, true);
    else setZoom(fitZoom(), null, now);
    app.fit = width === true ? 'width' : 'page';
    if (page && !visiblePage(page) && app.doc.pages.includes(page)) scrollToPage(page, false);
  } finally {
    holdCurrent--;
  }
  noteCurrent();
}
// The page view under a client point (inside the viewport's client area), by
// the layout model: right after a jump the page there may not be shown yet,
// its group may be a spacer, and a hit test (elementFromPoint) costs ~4x more
// per pointer event on a 600-page document than on a 5-page one.
function viewFromPoint(x, y, overhang = true, event = null) {
  if (!app.doc) return null;
  const r = dragRect(viewport, () => viewport.getBoundingClientRect());
  const left = r.left + viewport.clientLeft, top = r.top + viewport.clientTop;
  if (x < left || y < top || x >= left + viewport.clientWidth || y >= top + viewport.clientHeight) return null;
  const i = pageIndexAt(contentY(y));
  const v = i >= 0 && app.views.get(app.doc.pages[i]);
  if (v) {
    const b = pageRect(v);
    if (x >= b.left && x < b.right && y >= b.top && y < b.bottom) return v;
  }
  // outside every page box: an object can overhang its page (it is drawn there and
  // takes clicks there), so the pages next to the point own what they hang out over
  if (!overhang) return null;
  if (event) {
    // a press's or a hover's (`event`): the grab band reaches into the gutter (a drop's page is
    // pageUnder's, which stops above)
    const selectionTool = ['lasso', 'marquee', 'wand'].includes(app.tool);
    if ((app.tool === 'move' || selectionTool) && !event.altKey && app.selObj) {
      const w = app.views.get(app.selObj.page);
      if (w?.visible && selGrab(w.page, w.toUnits(x, y))) return w;
    }
    if (isTextTool() && app.blockGrabs)
      for (const k of [i, i + 1, i - 1]) {
        const w = app.views.get(app.doc.pages[k]);
        if (!w?.visible) continue;
        const b = pageRect(w);
        if (Math.max(b.left - x, x - b.right, b.top - y, y - b.bottom) <= GRAB.out + 2 && app.blockGrabs(w, w.toUnits(x, y))) return w;
      }
    if (selectionTool && !event.altKey && !event.shiftKey && app.sel) {
      const w = app.views.get(app.sel.page);
      if (w?.visible && pixelGrab(w.page, w.toUnits(x, y))) return w;
    }
  }
  for (const k of [i, i + 1, i - 1]) {
    const w = k >= 0 && app.views.get(app.doc.pages[k]);
    if (w?.visible && w.page.objects.length && hitObject(w.page, w.toUnits(x, y))) return w;
  }
  return null;
}
// A jump, at once (no animated scroll: a layout change or another jump right after one
// must not be undone by it). The page comes into view on both axes; `at`: a point on the
// page (units) to bring a third of the way down the view (and across into view), or an area
// on it (it has `w` and `h`) to bring wholly into view: its top a third of the way down, if it
// fits, else its top at the view's; across, the page as for any jump, then only as far as the
// area needs; an axis it already lies in view on stays.
// Positions from the layout model. `smooth` is accepted and ignored.
let scrollGen = 0; // bumped by whoever sets the scroll position: a delayed correction runs only if nobody has since
function scrollToPage(p, smooth = false, at = null) {
  const v = app.views.get(p);
  if (!v) return;
  const aim = () => {
    const g = layoutOf(uiOf(app.doc)), i = g.index.get(p), b = modelRect(v), vr = viewportRect();
    let top = g.tops[i] - 24, left = viewport.scrollLeft;
    const area = at?.w != null ? at : null;
    if (at && !area) {
      const c = unitsToClient(v, at.x, at.y, b);
      top = g.tops[i] + (c.y - b.top) - viewport.clientHeight / 3;
      const x = viewport.scrollLeft + (c.x - vr.left);
      if (x < left + 40 || x > left + viewport.clientWidth - 40) left = x - viewport.clientWidth / 2;
    } else {
      // across: a page that fits and is cut is centred; a wider one that leaves part of the
      // view empty shows its nearer edge (sideways lock on: the lock's one rule, acrossLeft)
      const x0 = viewport.scrollLeft + (b.left - vr.left);
      if (app.lockX) left = acrossLeft(b, vr, lockedPage);
      else if (b.width <= vr.width) {
        if (b.left < vr.left || b.right > vr.right) left = x0 - (vr.width - b.width) / 2;
      } else if (b.left > vr.left || b.right < vr.right) {
        left = Math.abs(b.left - vr.left) <= Math.abs(b.right - vr.right) ? x0 : x0 + b.width - vr.width;
      }
    }
    if (area) {
      const r = areaRect(v, area, b);
      if (app.lockX && r.left >= vr.left - 1 && r.right <= vr.right + 1) left = viewport.scrollLeft; // (locked: no further sideways than the area needs)
      if (r.top >= vr.top - 1 && r.bottom <= vr.bottom + 1) top = viewport.scrollTop;
      else top = viewport.scrollTop + (r.top - vr.top) - (r.height > vr.height ? 24 : r.height + 24 <= (vr.height * 2) / 3 ? vr.height / 3 : (vr.height - r.height) / 2);
      const x = r.left - vr.left - (left - viewport.scrollLeft), m = clamp((vr.width - r.width) / 2, 0, 24);
      if (r.width > vr.width) left += x > 0 ? x : Math.min(0, x + r.width - vr.width);
      else if (x < 0) left += x - m;
      else if (x + r.width > vr.width) left += x + r.width - vr.width + m;
    }
    return { top: Math.max(0, Math.min(top, viewport.scrollHeight - viewport.clientHeight)), left: Math.max(0, Math.min(left, viewport.scrollWidth - viewport.clientWidth)) };
  };
  const { top, left } = aim();
  if (Math.abs(left - viewport.scrollLeft) >= 1) uiOf(app.doc).panned = false;
  viewport.scrollTo({ top, left, behavior: 'instant' });
  if (lastPress === 'outside' && !covered) focusView(); // (a jump a click outside the page view asked for)
  markProg(); // (the jump places itself, across too: its scroll event is the program's)
  lockedPage = p; // (the page the lock's rule was last applied for: the jump's own)
  const gen = ++scrollGen;
  const landed = viewport.scrollTop; // (#viewport has no scroll anchoring: only a scroll moves it)
  windowChunks();
  app.current = p;
  // p stays current until the user scrolls (the last pages can't reach the
  // top; layout may still settle); if the layout moved meanwhile and nothing else has set
  // the scroll position since, go again
  jumpPage = p;
  updateCurrentPage(true);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (gen !== scrollGen || jumpPage !== p || !app.doc?.pages.includes(p)) return;
    // scrolled since (code right after the jump, like Find's reveal or a test's
    // scrollBy): that scroll stands (integ)
    if (Math.abs(viewport.scrollTop - landed) > 1) return;
    const want = aim();
    if (Math.abs(viewport.scrollTop - want.top) > 1) viewport.scrollTo({ top: want.top, left: want.left, behavior: 'instant' }), markProg();
  }));
}
// ---------- where an undo or redo changed the document ----------
// (client box of a page area, kept to the page: an object can hang out over its edge)
function areaRect(v, a, b = modelRect(v)) {
  const W = v.page.width, H = v.page.height, x = clamp(a.x, 0, W), y = clamp(a.y, 0, H);
  const p = unitsToClient(v, x, y, b), q = unitsToClient(v, clamp(a.x + a.w, 0, W), clamp(a.y + a.h, 0, H), b);
  const left = Math.min(p.x, q.x), top = Math.min(p.y, q.y), right = Math.max(p.x, q.x), bottom = Math.max(p.y, q.y);
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}
const unionOf = (rs) => {
  const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y));
  return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y };
};
// The step's change is brought into view (the program's own jump, its page held like one; not
// while a press or drag is held) and marked for a moment. A change already in view moves nothing.
// `c`: stepChanges. Of several pages: the current page's own change, if it is one of them (a page
// operation's current page stays as it is), else the first not in view.
const MARK_MS = 600;
function showStep(c) {
  if (!c || !app.doc) return;
  const vr = viewportRect(), still = pressed || !!app.drag || !!app.pageHold?.();
  const inside = (r) => r.top >= vr.top - 1 && r.bottom <= vr.bottom + 1 && r.left >= vr.left - 1 && r.right <= vr.right + 1;
  // (a whole page larger than the view is in view when it fills it)
  const fills = (a0, a1, v0, v1) => (a0 >= v0 - 1 && a1 <= v1 + 1) || (a0 <= v0 + 1 && a1 >= v1 - 1);
  for (const it of c.items) {
    it.v = app.views.get(it.page);
    const b = modelRect(it.v);
    if (!it.groups) {
      it.seen = fills(b.top, b.bottom, vr.top, vr.bottom) && fills(b.left, b.right, vr.left, vr.right);
      continue;
    }
    const all = unionOf(it.groups.flat()), r = areaRect(it.v, all, b);
    it.area = r.width <= vr.width && r.height <= vr.height ? all : unionOf(it.groups[0]); // (too large together: what is there now first)
    it.seen = inside(areaRect(it.v, it.area, b));
  }
  const cur = c.items.find((it) => it.page === app.current && visiblePage(it.page));
  const it = (c.items.length > 1 && cur) || c.items.find((x) => !x.seen) || cur || c.items[0];
  if (!still && !(c.whole && c.items.length > 1 && cur)) {
    if (!it.seen) scrollToPage(it.page, false, it.area || null);
    else if (it !== cur) holdCurrentPage(it.page);
  }
  for (const m of document.querySelectorAll('.change-mark')) m.remove();
  for (const e of document.querySelectorAll('.changed')) e.classList.remove('changed');
  for (const { v, groups, page } of c.items) {
    if (!visiblePage(page)) continue;
    const b = modelRect(v);
    for (const a of groups ? (groups.flat().length > 40 ? [unionOf(groups.flat())] : groups.flat()) : [null]) {
      const r = a ? areaRect(v, a, b) : b, m = el('div', 'change-mark');
      // (percentages of the page: it stays on its place through a zoom)
      m.style.cssText = `left:${(100 * (r.left - b.left)) / b.width}%;top:${(100 * (r.top - b.top)) / b.height}%;width:${(100 * r.width) / b.width}%;height:${(100 * r.height) / b.height}%`;
      v.el.append(m);
      setTimeout(() => m.remove(), MARK_MS);
    }
  }
  // (after 'pages-changed', also a microtask: the sidebar and the grid are laid out for it)
  const doc = app.doc, step = { doc, page: it.page, pages: c.items.map((x) => x.page), whole: c.whole, still };
  queueMicrotask(() => app.doc === doc && emit('history-step', step));
}
// the same mark on a thumbnail or a grid cell
app.markChanged = (e) => {
  clearTimeout(e._changed);
  e.classList.remove('changed');
  void e.offsetWidth; // (a mark still fading starts over)
  e.classList.add('changed');
  e._changed = setTimeout(() => e.classList.remove('changed'), MARK_MS);
};
// The sideways lock's one rule (navigator.js), for a page that becomes current by scrolling or
// by a jump from page `prev`. `b` is its box (client coordinates) at the current scrollLeft;
// returns the scrollLeft to use. From a page of another width: one that fits the view and is cut
// is centred; a wider one shows its left edge (where every line starts), the usual margin from the
// view's. Unless the user's own sideways scroll left the view where it is (uiOf(doc).panned: a Hand
// pan, the scrollbar, keys; until something places a page across). Then, and from a page of the same
// width, the sideways position stays when the page shows across at least a third of the view's width
// (all of it, if it is narrower than that); otherwise the view moves sideways by the least amount
// that shows that much of it from its nearer edge.
function acrossLeft(b, vr, prev = null) {
  const u = uiOf(app.doc), to = (left) => clamp(left, 0, Math.max(0, viewport.scrollWidth - viewport.clientWidth));
  const pv = app.views.get(prev) || app.views.get(app.current);
  if (pv && !u.panned && Math.abs(modelRect(pv).width - b.width) > 0.5) {
    const gap = b.left - vr.left, fits = b.width <= vr.width;
    if (fits ? gap < -0.5 || b.right > vr.right + 0.5 : gap < -0.5 || gap > PAGES_PAD + 0.5) return to(viewport.scrollLeft + gap - (fits ? (vr.width - b.width) / 2 : PAGES_PAD));
    return viewport.scrollLeft;
  }
  const need = Math.min(b.width, vr.width / 3);
  const shown = Math.min(b.right, vr.right) - Math.max(b.left, vr.left);
  if (shown >= need - 0.5) return viewport.scrollLeft;
  const d = b.left > vr.left ? b.left - (vr.right - need) : b.right - (vr.left + need);
  return to(viewport.scrollLeft + d);
}
// Who moved the view. Code that sets the scroll position itself (a jump, Find's reveal, the
// lock's own correction; a layout change has `settledAt`) records where it left it (markProg); a
// scroll event at exactly that position is the program's. Every other scroll event is the user's,
// whatever made it: wheel, momentum, the scrollbar's thumb or track, keys, touch, a drag's edge
// scrolling, for as long as it lasts.
let progAt = null;
const markProg = () => ((progAt = { t: viewport.scrollTop, l: viewport.scrollLeft }), (leftAt = viewport.scrollLeft));
let leftAt = 0; // the sideways position last accounted for: another one on the user's scroll is their own (panned)
// Locked, on each of the user's scroll events: the page a third of the way down (from the vertical
// position alone); when it isn't the page the rule was last applied for, the rule for it (its box
// from the layout model), remembered. A jump sets that page to its target (scrollToPage).
let lockedPage = null;
// While the user's hand holds the view (a Hand or Space pan, a drag of the horizontal scrollbar:
// both axes are theirs) the rule waits and the remembered page follows silently, so nothing moves
// under the hand nor snaps at its release; the next scroll compares against where it left off.
let barHeld = false;
const thirdPage = () => {
  const vr = viewportRect();
  return pageNearY(vr.top + vr.height / 3);
};
const noteLocked = () => app.lockX && app.doc?.pages.length && (lockedPage = thirdPage());
viewport.addEventListener('pointerdown', (e) => {
  barHeld = e.button === 0 && e.target === viewport && e.offsetY >= viewport.clientTop + viewport.clientHeight; // (on the horizontal scrollbar)
}, true);
// (its last scroll event can come after the release, at the next frame; a release the window never
// saw shows as a move with no button down)
const barDone = () => barHeld && requestAnimationFrame(() => requestAnimationFrame(() => (noteLocked(), (barHeld = false))));
for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, barDone, true);
window.addEventListener('pointermove', (e) => barHeld && !e.buttons && barDone(), { passive: true, capture: true });
function lockAcross(program) {
  if (!app.lockX || !app.doc?.pages.length) return void (lockedPage = null);
  if (program) return;
  const p = thirdPage();
  if (!p || p === lockedPage) return;
  const was = lockedPage;
  lockedPage = p;
  if (app.drag?.pan || barHeld) return;
  const left = acrossLeft(modelRect(app.views.get(p)), viewportRect(), was);
  if (Math.abs(left - viewport.scrollLeft) >= 0.5) (viewport.scrollLeft = left), markProg(), (uiOf(app.doc).panned = false);
}
// Locked, with the text editor open: nothing done in it moves the view sideways (the browser's own
// scrolling while a selection drag is past the view's edge, or to bring the end of a selection or the
// caret into view); its vertical part stays. Put back in the scroll event, before anything is painted.
// The one exception: typing with the caret itself out of view, by the least that shows it.
const CARET_CLEAR = 16;
let typed = false, didAt = -1e9; // (the last thing done was typing; when the last thing was done)
for (const ev of ['keydown', 'pointerdown', 'pointerup', 'input']) {
  window.addEventListener(ev, (e) => {
    if (!editor.isOpen) return;
    if (ev !== 'pointerup') typed = ev === 'input' && !!e.target.closest?.('.text-editor');
    didAt = performance.now();
    setTimeout(editorStays); // (after the browser's own part of it)
  }, true);
}
function editorStays() {
  if (!app.lockX || !editor.isOpen || app.drag?.pan || barHeld || !(pressed || performance.now() - didAt < 300) || Math.abs(viewport.scrollLeft - leftAt) < 0.5) return;
  let to = leftAt;
  const sel = getSelection(), c = typed && sel.rangeCount && sel.isCollapsed && sel.getRangeAt(0).getClientRects()[0];
  if (c) {
    const vr = viewportRect(), x = c.left + (viewport.scrollLeft - leftAt) - vr.left;
    if (x < 0) to += x - CARET_CLEAR;
    else if (x + 2 > vr.width) to += x - vr.width + CARET_CLEAR;
  }
  viewport.scrollLeft = to;
  markProg();
}
// The keyboard goes to the page view after a jump a click outside it asked for (a thumbnail, the
// step buttons, Organize), so ↑/↓ scroll at once; not from a text field or the text editor, nor
// from Find's bar, nor under a dialog.
let lastPress = 'key'; // where the user's last input went: a press in the 'view' or 'outside', or a 'key'
window.addEventListener('pointerdown', (e) => (lastPress = viewport.contains(e.target) ? 'view' : 'outside'), true);
window.addEventListener('keydown', () => (lastPress = 'key'), true);
let pressed = false; // a button (or finger) is down somewhere in the window: the view is the hand's
window.addEventListener('pointerdown', () => (pressed = true), true);
for (const ev of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(ev, (e) => (ev !== 'blur' || e.target === window) && (pressed = false), true);
window.addEventListener('pointermove', (e) => !e.buttons && (pressed = false), { passive: true, capture: true });
function focusView() {
  const a = document.activeElement;
  if (!app.doc || a === viewport || isTyping(a) || a?.closest?.('#find-bar') || editor.isOpen || typeAhead || dialogOpen()) return;
  viewport.focus({ preventScroll: true });
}
app.focusView = focusView;
let jumpPage = null; // the page a jump asked for (scrollToPage), current until the user scrolls
const userScrolls = () => ((jumpPage = null), ++scrollGen);
// the user scrolling the document with the wheel: over the view, or over the navigator's rail
// (navigator.js calls this for its rail: a jump's page stops being held, as over the view)
app.userWheel = () => userScrolls();
viewport.addEventListener('pointerdown', userScrolls, true); // (scrollbar, pan, a click: which sets its own page)
viewport.addEventListener('wheel', (e) => !(e.ctrlKey || e.metaKey) && app.userWheel(), { passive: true });
viewport.addEventListener('touchstart', userScrolls, { passive: true });

// Moving away from the press raises the speed. A fast push holds a higher
// rate until the pointer moves back toward the press or the button comes up.
const autoscrollMarker = $('#autoscroll-marker');
let autoscroll = null;
let autoscrollId = 0;
function stopAutoscroll() {
  if (!autoscroll) return;
  const { frame, pointerId, id } = autoscroll;
  autoscroll = null;
  cancelAnimationFrame(frame);
  host.stopMiddleScroll(id);
  if (viewport.hasPointerCapture(pointerId)) viewport.releasePointerCapture(pointerId);
  autoscrollMarker.hidden = true;
  viewport.classList.remove('autoscrolling');
}
function scrollFrame(now) {
  const s = autoscroll;
  s.frame = 0;
  const first = !s.last;
  const elapsed = first ? 16 : Math.min(100, Math.max(0, now - s.last));
  s.last = now;
  const distance = s.rest + s.speed * elapsed / 1000;
  const step = Math.trunc(distance) || (first ? Math.sign(distance) : 0);
  s.rest = first && Math.abs(distance) < 1 ? 0 : distance - step;
  const top = viewport.scrollTop;
  if (step) viewport.scrollTop += step;
  if (!step || viewport.scrollTop !== top) s.frame = requestAnimationFrame(scrollFrame);
  else s.last = s.rest = 0;
}
function steerAutoscroll(y) {
  const s = autoscroll;
  if (y === s.lastY) return;
  const now = performance.now(), delta = y - s.y, dir = Math.sign(delta), distance = Math.max(0, Math.abs(delta) - 1);
  const previous = s.lastY - s.y, travel = dir * (y - s.lastY);
  if (!distance || dir !== Math.sign(previous) || travel < 0) s.push = 0;
  if (distance && travel > 0) {
    const motion = travel * 1000 / Math.max(8, now - s.inputAt);
    s.push = Math.max(s.push, Math.min(distance * 105, 16800, motion * 6));
  }
  s.lastY = y;
  s.inputAt = now;
  s.speed = dir * (Math.min(12800, distance * (36 + 0.32 * distance)) + s.push);
  if (!s.speed) {
    cancelAnimationFrame(s.frame);
    s.frame = s.last = s.rest = 0;
  } else if (!s.frame) scrollFrame(now);
}
const insideWindow = (e) => e.clientX >= 0 && e.clientX < innerWidth && e.clientY >= 0 && e.clientY < innerHeight;
function moveAutoscroll(e) {
  const s = autoscroll;
  if (e.pointerId !== s.pointerId || (s.native && (s.outside || !insideWindow(e)))) return;
  if (!(e.buttons & 4)) stopAutoscroll();
  else steerAutoscroll(e.screenY);
}
host.onMiddleScroll((id, y, state) => {
  const s = autoscroll;
  if (s?.id !== id) return;
  if (state === 'released' || (state === 'unavailable' && s.captureLost)) return stopAutoscroll();
  if (state === 'unavailable') return;
  const outside = state === 'outside', useSample = outside || s.outside;
  s.native = true;
  s.outside = outside;
  if (useSample) steerAutoscroll(y);
});
window.addEventListener('pointerdown', (e) => {
  const inView = viewport.contains(e.target);
  if (autoscroll) {
    stopAutoscroll();
    if (!inView) return;
  } else {
    if (!inView || e.button !== 1 || !app.doc || app.drag || waitingDrag || dialogOpen() || onScrollbar(e)) return;
    if (viewport.scrollHeight <= viewport.clientHeight) return;
    newGesture();
    userScrolls();
    autoscroll = { id: ++autoscrollId, pointerId: e.pointerId, y: e.screenY, lastY: e.screenY, inputAt: performance.now(), speed: 0, push: 0, frame: 0, last: 0, rest: 0 };
    viewport.setPointerCapture(e.pointerId);
    host.startMiddleScroll(autoscroll.id);
    autoscrollMarker.style.left = `${e.clientX}px`;
    autoscrollMarker.style.top = `${e.clientY}px`;
    autoscrollMarker.hidden = false;
    viewport.classList.add('autoscrolling');
  }
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);
window.addEventListener('pointerup', (e) => {
  const s = autoscroll;
  if (s?.pointerId === e.pointerId && !(e.buttons & 4) && (!s.native || (!s.outside && insideWindow(e)))) stopAutoscroll();
}, true);
window.addEventListener('mouseup', (e) => {
  if (e.button === 1 && (!autoscroll?.native || (!autoscroll.outside && insideWindow(e)))) stopAutoscroll();
}, true);
function waitForPhysicalHold(s) {
  if (s.captureLost) return;
  s.captureLost = true;
  // A capture can be lost before the native helper sends its first sample.
  if (!s.native) setTimeout(() => autoscroll === s && !s.native && stopAutoscroll(), 120);
}
function captureEnded(e) {
  if (autoscroll?.pointerId === e.pointerId) waitForPhysicalHold(autoscroll);
}
viewport.addEventListener('lostpointercapture', captureEnded);
window.addEventListener('keydown', (e) => {
  if (autoscroll && e.key === 'Escape') {
    stopAutoscroll();
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}, true);
window.addEventListener('blur', () => autoscroll && waitForPhysicalHold(autoscroll));
window.addEventListener('wheel', stopAutoscroll, { passive: true, capture: true });
window.addEventListener('pointercancel', captureEnded, true);
document.addEventListener('visibilitychange', () => document.hidden && stopAutoscroll());

// The current page: every assignment goes through here, and listeners hear
// once per real change (null included). showTab holds the news until it's done.
let currentPage = null, lastCurrent = null, holdCurrent = 0;
Object.defineProperty(app, 'current', {
  enumerable: true,
  get: () => currentPage,
  set(p) {
    currentPage = p || null;
    // (whatever route changed it, a click, a key, Go to Page, Find, a feature: a resize from
    // now on keeps this page, even while the announcement waits for the edit queue; held
    // changes refresh it when they're done, and scrolls refresh it too)
    if (!holdCurrent) noteAnchor(), noteCurrent();
  },
});
let currentPending = false;
function noteCurrent() {
  if (currentPage === lastCurrent) return;
  // while edits are queued, the news waits for the queue to be idle: an action and its Undo
  // pressed together give one answer (app.current itself is already up to date)
  if (editsQueued) return void (currentPending = true);
  if (currentPage && app.views.get(currentPage)?.paintedAt) {
    wantInfo(currentPage);
    if (!renderBusy) queueMicrotask(pumpIdle);
  }
  thumbState.get(lastCurrent)?.el.classList.remove('current');
  thumbState.get(currentPage)?.el.classList.add('current');
  emit('page-current', (lastCurrent = currentPage));
}
// The page nearest a third of the way down the viewport is current (by the
// layout model). A jump's page stays current until the user scrolls; layout
// changes (a page deleted, zoom) keep a current page that is still on screen.
function updateCurrentPage(force, keepOnScreen = false) {
  if (!app.doc) return;
  if (!force) {
    if (jumpPage && visiblePage(jumpPage)) app.current = jumpPage; // (a jump's page while it is in view, on both axes)
    else {
      jumpPage = null;
      if (!(keepOnScreen && visiblePage(app.current))) {
        const p = currentFromView();
        if (p) app.current = p;
      }
    }
  }
  if (!holdCurrent) noteCurrent(); // (a holder announces once, when done)
}
// where a layout change left the view: a scroll event reporting just that (its own scroll,
// or the browser clamping a shorter document) keeps the answer it settled on
let settledAt = null;
viewport.addEventListener('scroll', () => {
  scrolledAt = performance.now();
  windowSoon();
  refreshPins();
  const own = settledAt && viewport.scrollTop === settledAt.t && viewport.scrollLeft === settledAt.l;
  const prog = progAt && viewport.scrollTop === progAt.t && viewport.scrollLeft === progAt.l;
  settledAt = progAt = null;
  if (!own && !prog) {
    editorStays();
    jumpPage = null; // (the user's scroll, whatever made it: a jump's page is no longer held)
    if (app.doc && Math.abs(viewport.scrollLeft - leftAt) >= 1) uiOf(app.doc).panned = true;
  }
  leftAt = viewport.scrollLeft;
  lockAcross(own || prog);
  updateCurrentPage(false, own);
  noteAnchor();
});
// a window resize (or anything else that resizes the viewport): the view as it was after the last
// scroll or layout change, put back by the anchor rule; or, while Fit is in force and the window
// itself changed size (full screen), fitted again (a panel shown or resized keeps the zoom)
let windowSize = '';
new ResizeObserver(() => {
  const size = `${innerWidth}x${innerHeight}`, resized = size !== windowSize;
  windowSize = size;
  if (!app.doc) return;
  if (app.fit && resized) zoomFit(app.fit === 'width', false);
  else if (lastAnchor) relayout(() => {}, null, lastAnchor);
}).observe(viewport);
viewport.addEventListener(
  'wheel',
  (e) => {
    if (!app.doc) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      setZoom(app.zoom * Math.exp(-e.deltaY * (e.ctrlKey && !e.metaKey ? 0.01 : 0.002)), { x: e.clientX, y: e.clientY });
    }
  },
  { passive: false },
);

// ---------- page navigation ----------
// The page boxes (title bar and status bar) are features/gotopage.js; they jump through
// app.goToPage, as Go to Page and the navigation keys do.
function goToPage(i) {
  if (!app.doc) return false;
  const n = app.doc.pages.length;
  i = Math.round(Number(i));
  if (!Number.isFinite(i) || i < 1 || i > n) return false;
  scrollToPage(app.doc.pages[i - 1], false);
  return true;
}
app.goToPage = goToPage;
// a page made current and held like a jump's, without scrolling (Find's match already in view)
function holdCurrentPage(p) {
  if (!app.doc?.pages.includes(p)) return;
  jumpPage = p;
  lockedPage = p;
  app.current = p;
  updateCurrentPage(true);
}
app.scrollToPage = scrollToPage;
app.setZoom = (z) => setZoom(z, null, true); // test hook: a zoom command to any level
// Home/End, PageUp/PageDown, ⌘↑/⌘↓ (keyboard handler)
function navKey(e) {
  if (!app.doc) return false;
  const n = app.doc.pages.length, i = app.doc.pages.indexOf(app.current);
  const mod = e.metaKey || e.ctrlKey;
  let to = null;
  if (e.key === 'Home' || (mod && e.key === 'ArrowUp')) to = 0;
  else if (e.key === 'End' || (mod && e.key === 'ArrowDown')) to = n - 1;
  else if (e.key === 'PageDown' && !mod) to = Math.min(n - 1, i + 1);
  else if (e.key === 'PageUp' && !mod) to = Math.max(0, i - 1);
  if (to == null) return false;
  e.preventDefault();
  goToPage(to + 1);
  return true;
}

// ---------- documents ----------
async function openPath(path) {
  if (!(await app.openMarkdown?.(path))) await openAsPages(path);
}
async function openAsPages(path) {
  const f = await busy('Opening ' + path.split('/').pop() + '…', () => host.loadFile(path));
  await loadDocument(f);
}
app.openPath = (path) => guard(openPath)(path); // test hook
app.openAsPages = openAsPages; // (features/markdown.js: its text as pages)

async function pdfPagesFrom(bytes, key, pdf = null) { // (pdf: already opened by the caller, who keeps it)
  const given = !!pdf;
  try {
    pdf ??= await openPdf(bytes);
  } catch (e) {
    if (e?.name === 'PasswordException') {
      await untilFree(); // never over a live drag or another dialog
      const pw = await askText('This PDF is password protected. Enter the password:', '', true);
      if (pw == null) throw new Error('No password given.');
      pdf = await openPdf(bytes, { password: pw });
      pdf._lsPassword = pw; // the text-edit document (pdfengine.js editPage) opens the same bytes
    } else throw e;
  }
  // all page requests at once: the worker answers them back to back instead of
  // one round trip per page
  const source = { type: 'pdf', pdf, key };
  const pps = await Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1))).catch((e) => {
    if (!given) pdf.loadingTask?.destroy(); // (a reader opened here and not kept)
    throw e;
  });
  const pages = pps.map((pp, i) => {
    const vp = pp.getViewport({ scale: 1 });
    const page = new Page({ source: { ...source }, index: i, width: vp.width, height: vp.height });
    page.pdfPage = pp;
    return page;
  });
  return { pdf, pages };
}

async function imageFromBytes(bytes, mime) {
  const bmp = await createImageBitmap(new Blob([bytes], { type: mime }));
  const c = makeCanvas(bmp.width, bmp.height);
  c.getContext('2d').drawImage(bmp, 0, 0);
  return c;
}

// `sources`: where a PDF's source record goes (the document's, or a staging list)
async function pagesFromFile(f, doc, sources = doc.sources) {
  // own zero-offset bytes (IPC views can be offset); a whole-buffer view is used as is
  const whole = f.bytes instanceof Uint8Array && f.bytes.byteOffset === 0 && f.bytes.byteLength === f.bytes.buffer.byteLength;
  const bytes = whole ? f.bytes : new Uint8Array(f.bytes);
  if (f.kind === 'pdf') {
    const key = 'src' + uid();
    const { pdf, pages } = await pdfPagesFrom(bytes, key, f.pdf);
    // pages copied into another document (Insert Pages from File, Combine Files) from a
    // protected file: Save copies them from a decrypted copy, so they keep their links, fields
    // and rotation (decrypt.js); a protected file opened as a tab keeps its protection
    let src = bytes;
    if (sources !== doc?.sources && await pdfIsProtected(pdf))
      // never a silent fallback to the encrypted bytes (Save would flatten the pages): the insert fails, saying why
      src = await decryptPdf(bytes, pdf._lsPassword ?? '').catch((e) => {
        if (!f.pdf) pdf.loadingTask?.destroy(); // (its reader is not kept)
        throw new Error(`${f.name} is password protected and could not be unlocked for copying (${e.message}). Nothing was added.`);
      });
    // (pdf.js has the file: sourceBytes asks it; only an unlocked copy is kept here)
    noteFile(pdf, bytes, f.kind === 'pdf' && !f.convertedFrom ? f.path : null);
    const own = src === bytes ? null : src;
    for (const p of pages) p.source.bytes = own;
    sources.push({ key, bytes: own, pdf, path: f.path });
    return pages;
  }
  const canvas = await imageFromBytes(bytes, f.mime);
  return [new Page({ source: { type: 'image', canvas, bytes, mime: f.mime }, width: canvas.width, height: canvas.height, dpi: f.dpi ?? imageDpi(bytes) })];
}

async function loadDocument(f) {
  const doc = new Doc();
  doc.name = f.name;
  doc.path = f.path;
  doc.kind = f.kind;
  doc.convertedFrom = f.convertedFrom || null;
  doc.pages = await busy('Opening ' + f.name + '…', () => pagesFromFile(f, doc));
  // (pdf.js has the file; closures made below keep this scope, and with it the
  // bytes as read, alive for as long as the tab is open: let go, the memory too, at once)
  const read = f.bytes;
  f.bytes = null;
  if (f.kind === 'pdf' && read?.buffer?.transfer && doc.sources.every((s) => !s.bytes)) read.buffer.transfer(0);
  // Save writes back to the opened file if it's a format we can write
  if (!f.convertedFrom && /\.(pdf|png|jpe?g)$/i.test(f.path || '')) doc.savePath = f.path;
  const history = new History(doc, onHistory);
  // any new checkpoint while text is open finishes that edit first, so a later
  // "no change" rollback can't take other actions with it
  // (only the open editor of this document: the editor is only ever open in the front tab)
  history.beforePush = () => !(editor.isOpen && app.doc === doc && commitText() === false);
  const t = { doc, history, savedTop: 0, savedSnap: null, current: doc.pages[0], zoom: 0, sel: null, selObj: null, scroll: null };
  await placeTab(t);
  emit('doc-open', doc);
  warmEditCopy(doc);
  if (f.convertedFrom) toast(`Converted ${f.convertedFrom.toUpperCase()} to pages. Saving creates a PDF.`, 4200);
}
// An opened file's tab: it comes forward only when no drag is live and no dialog is open, checked
// again at the moment of the switch (one can start while the file loads)
const isNewTab = (t) => !!t && !t.doc && !t.md; // (an empty New Tab)
async function placeTab(t) {
  // one ordered tab request: inserted (an empty tab that's showing takes the file, else a new
  // tab, in the queue) and brought forward, after the tab requests made before it
  await tabRequest(async () => {
    await untilFree();
    await mutate(() => {
      const blank = isNewTab(activeTab) ? activeTab : null;
      if (blank) tabs[tabs.indexOf(blank)] = t;
      else tabs.push(t);
      renderTabs();
    }, null);
    await activateOpened(t);
  });
}
app.placeTab = placeTab;

// ---------- tabs ----------
// Each open file is a tab. The active tab's state lives on `app`; the others
// keep theirs in the tab record. Page views are rebuilt on every switch.
const tabs = [];
let activeTab = null;
app.tabs = tabs;
const TAB_STATE = ['doc', 'history', 'savedTop', 'savedSnap', 'current', 'zoom', 'fit', 'sel', 'selObj'];
function stashTab() {
  if (!activeTab) return;
  for (const k of TAB_STATE) activeTab[k] = app[k];
  activeTab.scroll = { l: viewport.scrollLeft, t: viewport.scrollTop };
  if (activeTab.doc) activeTab.anchor = captureAnchor(); // (coming back: the anchor rule, the layout may have changed)
}
function showTab(t) {
  stopAutoscroll();
  newGesture();
  if (editor.isOpen && commitText() === false) return false;
  if (app.drag && !app.drag.carry) cancelDrag();
  stashTab();
  holdCurrent++;
  try {
    detachDoc();
    app.pointer = app.pointerClient = null;
    removeGhost();
    activeTab = t || null;
    for (const k of TAB_STATE) app[k] = t ? t[k] : null;
    $('#empty').hidden = !!t && !isNewTab(t);
    mainEl.classList.toggle('has-md', !!t?.md);
    mainEl.classList.toggle('has-doc', !!t?.doc); // (the navigator's rail takes its room before the views are laid out)
    if (!t?.doc) {
      // no file, or an empty "new tab": the start screen (open or drop a file); or a Markdown tab
      app.views = new Map();
      $('#doc-title').textContent = 'Rodeo Reader';
      host.setState({ ...dirtyState(), title: t?.md?.name || (t ? 'New Tab' : 'Rodeo Reader'), representedFilename: t?.md?.path || '' });
      renderTabs();
      renderPanel();
    } else {
      if (app.selObj && !getObj()) app.selObj = null;
      attachDoc();
      if (!t.zoom) app.fit = 'page'; // (a document opens fitted)
      setZoom(t.zoom || fitZoom(), null, true, true); // (lays out every box whatever the zoom)
      if (t.anchor) {
        const took = applyAnchor(t.anchor);
        if (took) placeBeside(took, t.anchor); // (the sidebar or the window may have changed meanwhile)
      } else if (t.scroll) {
        viewport.scrollLeft = t.scroll.l;
        viewport.scrollTop = t.scroll.t;
      } else if (app.current) {
        const i = app.doc.pages.indexOf(app.current); // (its first page, or the one it was restored on: never where the tab before it was scrolled to)
        viewport.scrollTop = i > 0 ? layoutOf(uiOf(app.doc)).tops[i] - 24 : 0;
        placeAcross(app.current);
        lockedPage = app.current;
      } // (first shown: against the view as laid out now, the rail and the sidebar in place; placed, for the lock's rule too)
      windowChunks();
      observeDoc();
      updateCurrentPage(true);
      updateTitle();
      setTool(app.tool);
    }
  } finally {
    holdCurrent--;
  }
  noteCurrent();
  noteAnchor();
  if (t?.doc) settledAt = { t: viewport.scrollTop, l: (leftAt = viewport.scrollLeft) }; // (its scroll event keeps the tab's current page)
  emit('tab-switch', activeTab);
}
// Work bound to the current file (saving, OCR, importing, pasting) holds the
// tab lock; every tab switch waits for it, so nothing finishes against the
// wrong file. Holders never switch tabs themselves.
let tabLock = 0;
async function withTabLock(fn) {
  tabLock++;
  try {
    return await fn();
  } finally {
    tabLock--;
  }
}
async function whenTabFree() {
  while (tabLock) await new Promise((r) => setTimeout(r, 40));
}
// Show tab `t` (null = none) once the lock is free; re-checked inside the edit
// queue so a holder that started in between is waited for too. false: refused, the
// open editor may not be left (commitText); the caller leaves it at that.
async function activate(t, ok = () => true) {
  forgetDragRects();
  if (waitingDrag) cancelDrag(); // a tab switch asked for: a drag waiting to start is dropped
  for (;;) {
    await whenTabFree();
    // every edit queued before the switch lands in the tab it was made in; a drag started
    // meanwhile ends first (unless it is the carry this switch serves)
    await whenP(() => !editsQueued && !waitingDrag && !editor.active?.fontRefit && (!app.drag || !!app.drag.carry));
    const done = await mutate(() => {
      if (tabLock || editor.active?.fontRefit) return false;
      if (ok() && (t ? tabs.includes(t) && t !== activeTab : activeTab) && showTab(t) === false) return 'refused';
      return true;
    }, null);
    if (done) return done !== 'refused';
  }
}
// A tab just opened comes forward once no drag and no dialog is in the way; with an editor open
// that may not be left it stays behind, in the tab bar.
async function activateOpened(t) {
  while ((await activate(t, isFree)) && activeTab !== t && tabs.includes(t)) await untilFree();
}
// Tab requests (a tab click, next/previous, close, new tab, an opened file coming forward)
// take their turn in the order they were made; next/previous is resolved when its turn
// comes, so two presses move two tabs.
let tabChain = Promise.resolve(), tabsPending = 0;
function tabRequest(fn) {
  tabsPending++;
  reportBusy();
  const run = tabChain.then(fn);
  tabChain = run.catch(() => {});
  tabChain.then(() => {
    tabsPending--;
    reportBusy();
    wake();
  });
  return run;
}
const switchTab = (t) => tabRequest(() => activate(t));
app.showTab = (i) => switchTab(tabs[i]);
// Commands that write a file (Save, Save As, Export Flattened, Export Page as
// Image, and each save of save-and-close) run whole, file dialog included,
// one after another per window in the order they were invoked, so an older
// write can never land on disk after a newer one.
// ponytail: one chain for all tabs; per-document chains if parallel saves matter
let writing = Promise.resolve();
function inTurn(fn) {
  const run = writing.then(fn);
  writing = run.catch(() => {});
  return run;
}
function save(as) {
  return withTabLock(() => inTurn(() => (activeTab?.md ? activeTab.md.save(as) : saveNow(as))));
}
let textPending = null; // the page a text click is loading (pinned, see isPinned)
let textLoad = null; // that click's promise: page actions wait for it (textSettled)
// Text clicks form one first-in, first-out line. Only the click at the head
// is ever being opened, and its paragraph (which lines open) is worked out
// when its turn comes, from the point captured at the click: every earlier
// click has committed by then. While any click waits, keys go to the buffer of
// the latest click (the type-ahead field keeps the focus). An editor opened
// for an earlier click takes only its own buffer and commits at once; only
// the latest click's editor keeps the focus. A click with no keys is
// cancelled by a newer click, a tool change or Escape (what is typed then
// goes to the newer click). Every other click opens: its paragraph, or a
// box at the point on blank paper or a refused line, keys or no keys, so
// typing after the click is never lost; a box left empty goes unrecorded.
// Escape typed while a keyed click waits commits it once it opens.
const pendingText = new Set(); // { ops, doc, cancelled, urgent, prev, done }
function newTextRequest() {
  for (const r of pendingText) if (!r.ops.length) r.cancelled = true;
  const prev = [...pendingText].filter((r) => !r.cancelled).at(-1) || null;
  const r = { ops: [], doc: app.doc, cancelled: false, urgent: false, prev };
  r.done = new Promise((res) => (r.resolve = res));
  pendingText.add(r);
  reportBusy();
  return r;
}
const textWaiting = () => !!editor.active?.fontRefit || [...pendingText].some((r) => !r.cancelled);
// Wait for a pending font fit and for text clicks in this document. Clicks with
// keys open and apply their text, ready for the next checkpoint. The others
// are cancelled. A null lets the caller queue its edit immediately.
function settlePendingText(doc) {
  const mine = [...pendingText].filter((r) => r.doc === doc);
  const font = doc === app.doc ? editor.waitForFont() : null;
  if (!mine.length) return font;
  for (const r of mine) if (!r.ops.length) r.cancelled = true;
  else (r.urgent = true), r.press?.stop(); // no longer waits for a dialog, nor for its button (its release may never come)
  wake();
  return Promise.all([font, ...mine.map((r) => r.done)]);
}
app.settlePendingText = settlePendingText;
// Edit Text: a click that the page's model, already read, says opens nothing does nothing
// at all (no type-ahead, no request); one whose model is still being read finds out later
function editOpensNothing(hit, alt) {
  const { page, u } = hit, m = freshModel(page);
  if (app.tool !== 'text' || !m || !page._infoDone || textTarget(page, m, u, alt)) return false;
  // (a scan's click recognizes its line where there is ink: only a page that can't need that)
  return m.ocrDone || (page.source.type === 'pdf' && !page.images?.length && m.lines.length > 0);
}
async function textToolDown(e, hit, opts) {
  if (editOpensNothing(hit, e.altKey)) {
    if (editor.active?.fontRefit && await app.finishText() === false) return;
    return void clearSelection();
  }
  // (an edit whose face is still loading waits for this click to open other text; none opened, it ends)
  const refit = editor.active?.fontRefit ? editor.active : null;
  const req = newTextRequest();
  // (a cancelled press makes nothing; released: the button is already up, nothing of the press is
  // left to follow, a click on a selected block that didn't travel)
  const press = opts?.released ? { box: async () => null, stop() {} } : trackPress(e, hit, () => (req.cancelled = true));
  req.press = press;
  startTypeAhead(req.ops);
  textPending = hit.page;
  const run = withTabLock(() => textToolDownNow(e, hit, { ...opts, press, req }));
  textLoad = run;
  try {
    return await run;
  } finally {
    if (textLoad === run) textLoad = null;
    if (textPending === hit.page) textPending = null;
    press.stop();
    pendingText.delete(req);
    reportBusy();
    wake();
    req.resolve();
    endTypeAhead();
    refreshPins();
    if (refit && editor.active === refit && !refit.el.contains(document.activeElement)) app.finishText(); // (unless gone back to meanwhile)
  }
}
function addPagesFromFile(after, opts) { return withTabLock(() => addPagesFromFileNow(after, opts)); }
function insertImageFile() { return withTabLock(insertImageFileNow); }
function copySelection(cut, sel = null) {
  const block = app.blockSelection?.();
  if (sel && sel !== (block || app.sel)) return false;
  return withTabLock(async () => {
    const copied = block ? await app.copyBlocks(block, cut) : await copySelectionNow(cut);
    if (copied) toast(cut ? 'Cut. Press ⌘V to paste.' : 'Copied. Press ⌘V to paste.', 1600);
    return copied;
  });
}
function exportFlat() { return withTabLock(() => inTurn(exportFlatNow)); }
function exportPageImage() { return withTabLock(() => inTurn(exportPageImageNow)); }
const tabDirty = (t) => (t.md ? t.md.dirty : stateDirty(t === activeTab ? app : t));
const fileOf = (t) => t.doc || t.md;
// (the names: what main's close prompt says it would save or lose)
const dirtyState = () => { const d = tabs.filter(tabDirty); return { dirty: d.length > 0, dirtyNames: d.map((t) => fileOf(t)?.name || 'Untitled') }; };
// Dirty = not at the saved checkpoint, or at it but changed since the save
// (an edit that amended that checkpoint instead of pushing a new one).
// (Combine Files' staging tab: nothing to save or lose until Combine makes it the document)
const stateDirty = (s) => !!s.history && !s.doc?.combining && (s.history.stateId !== s.savedTop || (!!s.savedSnap && !s.history.matches(s.savedSnap)) || (s.doc?.sideChanges ?? 0) !== (s.doc?.sideSaved ?? 0));
const tabsEl = $('#tabs');
function renderTabs() {
  tabsEl.innerHTML = '';
  tabsEl.hidden = !tabs.length;
  $('#doc-title').hidden = !!tabs.length;
  for (const t of tabs) {
    const b = el('div', 'tab');
    b._tab = t;
    b.classList.toggle('active', t === activeTab);
    b.classList.toggle('dirty', tabDirty(t));
    const f = fileOf(t);
    b.title = f ? f.path || f.name : 'New tab: open or drop a file';
    const name = el('span', 'name');
    const full = f ? f.name : 'New Tab', end = f ? Math.max(1, full.replace(/\.[^.]*$/, '').length - 4) : full.length;
    name.append(Object.assign(el('b'), { textContent: full.slice(0, end) }), Object.assign(el('i'), { textContent: full.slice(end) })); // (a name too long is cut before its last letters and its type)
    const x = el('button', 'x');
    x.title = 'Close tab (⌘W)';
    x.setAttribute('aria-label', 'Close tab');
    x.innerHTML = ICONS.x;
    x.onpointerdown = (e) => e.stopPropagation();
    x.onclick = (e) => {
      e.stopPropagation();
      closeTab(t).catch(fail);
    };
    b.append(name, x);
    b.onpointerdown = (e) => {
      if (app.drag || waitingDrag) return; // another pointer during a drag: no tab change
      if (e.button === 1) return closeTab(t).catch(fail);
      switchTab(t).catch(fail);
    };
    tabsEl.appendChild(b);
  }
  if (tabs.length) {
    const add = el('button', 'tab-add');
    add.innerHTML = ICONS.plus;
    add.title = 'New tab (⌘T)';
    add.setAttribute('aria-label', 'New tab');
    add.onclick = () => runCommand('newTab');
    tabsEl.appendChild(add);
  }
  tabsEl.querySelector('.tab.active')?.scrollIntoView({ inline: 'nearest' });
  // Save is solid blue while there is something to save; undo and redo show whether they can
  const md = activeTab?.md;
  $('[data-cmd=save]').classList.toggle('unsaved', !!activeTab && tabDirty(activeTab));
  for (const b of document.querySelectorAll('[data-cmd=save], .inspector-btn, #find-q, #tb-edit .tb, #tb-doc .tb')) b.disabled = !app.doc && !(md && b.matches('[data-cmd=save], #tb-edit .tb'));
  $('#tb-edit [data-cmd=undo]').classList.toggle('off', md ? !md.canUndo : !app.history?.undoStack.length);
  $('#tb-edit [data-cmd=redo]').classList.toggle('off', md ? !md.canRedo : !app.history?.redoStack.length);
}
let closing = false;
function closeTab(t = activeTab) {
  return tabRequest(async () => {
    if (!t) return host.forceClose(); // nothing open: ⌘W closes the window
    if (closing || !tabs.includes(t)) return false;
    closing = true;
    try {
      return await closeTabNow(t);
    } finally {
      closing = false;
    }
  });
}
async function closeTabNow(t) {
  const back = t !== activeTab ? activeTab : null; // closing a background tab keeps you where you were
  if (t.doc) emit('doc-closing', t.doc); // (background work on it stops before the prompt)
  if (t.doc) settlePendingText(t.doc); // (a click of it that is still held ends now: the switch waits for it)
  await activate(t);
  if (t.doc) await settlePendingText(t.doc);
  // hold the lock through the prompt and save so no other tab can come forward
  const outcome = await withTabLock(async () => {
    if (t !== activeTab) return null;
    if (editor.isOpen && commitText() === false) return null;
    await queue;
    if (!tabDirty(t)) return 'clean';
    const choice = await host.confirmClose(fileOf(t).name);
    if (choice === 2) return null;
    if (choice === 1) return 'discard';
    return (await save(false)) ? 'saved' : null;
  });
  if (!outcome) return false;
  await whenTabFree();
  await queue;
  if (outcome !== 'discard' && (tabDirty(t) || (t === activeTab && editor.isOpen))) return toast('Changes were made while saving. Save again before closing.'), false;
  const i = await mutate(() => {
    const i = tabs.indexOf(t);
    if (i >= 0) tabs.splice(i, 1);
    return i;
  }, null);
  if (i < 0) return true;
  if (t.doc) emit('doc-close', t.doc);
  t.md?.close();
  if (activeTab === t) await activate(back && tabs.includes(back) ? back : tabs[Math.min(i, tabs.length - 1)] || null);
  // pdf.js documents are destroyed through their loading task (frees the worker's copy and decoded images)
  const inUse = new Set(tabs.flatMap((x) => x.doc?.sources.map((s) => s.pdf) || []));
  const destroyed = new Set();
  for (const src of t.doc?.sources || []) if (!inUse.has(src.pdf)) src.pdf?.loadingTask?.destroy?.(), dropEditDoc(src.pdf), destroyed.add(src.pdf);
  if (t.doc) forgetDoc(t.doc, t.history, destroyed);
  return true;
}
function cycleTab(step) {
  return tabRequest(() => {
    if (tabs.length < 2) return;
    const i = tabs.indexOf(activeTab);
    return activate(tabs[(i + step + tabs.length) % tabs.length]);
  });
}

// A closed document leaves nothing behind that keeps its pages (and through
// them its source bytes) alive: caches and queues that hold pages, page holds.
function forgetDoc(doc, history, destroyed) {
  const pages = new Set(doc.pages);
  for (const st of [history?.undoStack || [], history?.redoStack || []]) for (const sn of st) for (const p of sn.pages || []) pages.add(p);
  forgetPages(pages);
  // proxy holds only of readers destroyed now: a proxy another tab shares keeps that tab's holds
  forgetPageHolds([...pages].filter((p) => destroyed.has(p.source?.pdf)).map((p) => p.pdfPage).filter(Boolean));
  for (const p of pages) infoWant.delete(p);
  for (const t of [...thumbWant]) if (pages.has(t.page)) thumbWant.delete(t);
  for (const v of [...renderWant]) if (pages.has(v.page)) renderWant.delete(v);
  if (pages.has(jumpPage)) jumpPage = null;
  if (pages.has(textPending)) textPending = null;
  forgetWarmed(pages); // (f-textedit's warmed text models)
  if (pages.has(lastHover?.page)) textHoverOff(), hoverBox?.remove(), (hoverBox = null); // (its hover outline sits in a page view)
  if (pages.has(gesturePage)) gesturePage = null;
  if (pages.has(app.pointer?.page)) app.pointer = null;
}

// Dragging a moved piece over a tab opens that tab so it can be dropped into
// the other file: the drag's own preview goes on there (its move starts it again, tabMove).
let hoverTab = null, hoverTimer = 0;
// The tab under the pointer: a hit test only when the pointer is over the tab
// strip (on every move of a drag, elementFromPoint costs more the bigger the file).
function tabAt(e) {
  const r = dragRect(tabsEl, () => tabsEl.getBoundingClientRect());
  if (e.clientX < r.left || e.clientX >= r.right || e.clientY < r.top || e.clientY >= r.bottom) return null;
  return document.elementFromPoint(e.clientX, e.clientY)?.closest('.tab') || null;
}
function trackTabHover(e) {
  const tabEl = tabAt(e);
  const t = tabEl?._tab?.doc ? tabEl._tab : null;
  if (t === hoverTab) return;
  hoverTab = t;
  clearTimeout(hoverTimer);
  for (const x of tabsEl.querySelectorAll('.drop-hover')) x.classList.remove('drop-hover');
  if (!t || t === activeTab) return;
  tabEl.classList.add('drop-hover');
  hoverTimer = setTimeout(() => {
    const c = app.drag?.carry;
    if (!c) return;
    activate(t, () => app.drag?.carry === c).then(() => {
      if (app.drag?.carry !== c) return;
      app.drag.carriedTo = t; // carried there on purpose: the drop may commit into this tab
      app.drag.move?.(app.drag.ev || e, null); // (its preview in this tab, at the pointer's last place)
    }).catch(fail);
  }, 350);
}
function endTabHover() {
  clearTimeout(hoverTimer);
  hoverTab = null;
  for (const x of tabsEl.querySelectorAll('.drop-hover')) x.classList.remove('drop-hover');
}
// The move of a drag that can be carried to another tab (dragmove.js): one per tab it shows in.
function tabMove(start) {
  let md = null, tab = null;
  return {
    get now() { return md; },
    get() {
      if (md && tab !== activeTab) this.end();
      if (!md) (tab = activeTab), (md = start());
      return md;
    },
    end: () => (md?.end(), (md = null)),
  };
}
// Where a carried drag's release lands, or null (refused: nothing has changed anywhere yet):
// what its last frame showed; dropped on a tab itself (`over`): the middle of that document's
// current page.
function carryDrop(move, carry, box, ev, over) {
  if (over && over !== carry.tab) {
    move.end();
    const P = app.current, k = carry.page.ptPerUnit / P.ptPerUnit;
    return { page: P, k, rect: { x: (P.width - box.w * k) / 2, y: (P.height - box.h * k) / 2, w: box.w * k, h: box.h * k } };
  }
  return move.get().release(ev.clientX, ev.clientY, ev.ctrlKey, ev.shiftKey);
}
// Object `o` (its box r0 before the move) as it lies where L says: wholly inside that page (text
// laid out at another page's scale can come out a hair larger than its box), or null: refused.
function landed(o, r0, L) {
  const P = L.page, k = L.k;
  const n = L.page.objects.includes(o) ? translateObj(o, L.rect.x - r0.x, L.rect.y - r0.y) : placeAt(o, k, L.rect.x + (o.x - r0.x) * k, L.rect.y + (o.y - r0.y) * k);
  const d = boundTo(P, objectBounds(n), edgeOf(n)), dx = L.locked === 'x' ? 0 : d.dx, dy = L.locked === 'y' ? 0 : d.dy;
  const m = dx || dy ? translateObj(n, dx, dy) : n;
  return onPage(P, m) ? m : null;
}
const landedAll = (objs, r0, L) => {
  const n = objs.map((o) => landed(o, r0, L));
  return n.every(Boolean) ? n : null;
};
function hideEls(v, objs, on) {
  for (const o of objs) {
    const rec = v.objEls.get(o.id);
    if (rec) rec.el.style.visibility = on ? 'hidden' : '';
  }
}

function onHistory() {
  app.version++;
  updateTitle();
  emit('history');
}
// Clean = the newest undo checkpoint is the one that was saved, so undoing
// back to the saved state clears "Edited" again.
const historyTop = () => app.history?.stateId ?? 0;
function markClean(top, snap) {
  app.savedTop = top;
  app.savedSnap = snap;
  updateTitle();
}
// the window's edited flag and every tab's mark come from all documents, whatever is in front
function updateTitle() {
  const d = app.doc, f = d || activeTab?.md;
  if (d) $('#doc-title').innerHTML = `${escapeHtml(d.name)}${stateDirty(app) ? ' <span class="dim">— Edited</span>' : ''}`;
  host.setState({ ...dirtyState(), ...(f ? { title: f.name, representedFilename: f.path || '' } : {}) });
  renderTabs();
}
app.updateTitle = updateTitle;
const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---------- tools ----------
const HINTS = {
  move: 'Drag across text and press ⌘C to copy. Click an object to select it.',
  lasso: 'Drag around anything to select it. ⇧ adds to it, ⌥ takes away.',
  marquee: 'Drag a rectangle to select what is in it. ⇧ adds to it, ⌥ takes away.',
  wand: 'Click a color to select what is like it. ⇧ adds to it, ⌥ takes away.',
  heal: 'Paint over anything you want gone. The background takes its place.',
  text: 'Click text to edit it. Drag a box\u2019s edge to move it. Add Text (⇧T) makes a new box, ⌥ click edits one line.',
  addtext: 'Click to place a new text box, or drag to draw one. Esc goes back to Edit Text.',
  form: 'Click a highlighted blank and type. Tab goes to the next one. Click anywhere else to type there.',
  sign: 'Pick a signature, then click where it goes.',
  hand: 'Drag to scroll. Hold Space with any tool to pan.',
};
// Edit Text (`text`, T) and Add Text (`addtext`, ⇧T): both show the boxes, both open text objects (w5-i)
const isTextTool = (t = app.tool) => t === 'text' || t === 'addtext';
app.isTextTool = isTextTool;
const rectangleBlocks = (t = app.tool) => t === 'marquee' && app.opts.rectangleBlocks;
app.rectangleBlocks = rectangleBlocks;
function setTool(t) {
  if (t !== app.tool) {
    stopAutoscroll();
    newGesture();
  }
  if (editor.isOpen && (!isTextTool(t) || (t !== app.tool && isTextTool()))) {
    const font = editor.waitForFont();
    if (font) return font.then(() => setTool(t));
    if (commitText() === false) return;
  }
  app.prevTool = app.tool === 'hand' ? app.prevTool : app.tool;
  textToolChosen(t);
  if ((isTextTool(t) || rectangleBlocks(t) || t === 'sign' || t === 'form') && app.selObj) selectObject(null); // (its handles would take the new tool's clicks)
  if ((isTextTool(t) || rectangleBlocks(t)) && !isTextTool() && app.sel) clearSelection();
  const was = app.tool;
  app.tool = t;
  if (t !== was) {
    pageTextSelection()?.removeAllRanges();
    for (const v of shown) {
      if (t === 'move') showPageText(v).catch(fail);
      else clearPageText(v);
    }
    emit('tool', t);
  }
  for (const b of document.querySelectorAll('#tools .tool[data-tool]')) b.classList.toggle('active', b.dataset.tool === t);
  viewport.className = 'tool-' + t;
  if (t !== 'sign') removeGhost();
  if (t === 'sign' && !app.activeSig && app.signatures.length) app.activeSig = app.signatures[0];
  for (const v of shown) {
    v._dirtyOverlay = true;
    v.drawOverlay();
  }
  renderPanel();
}
app.setTool = setTool;
// (a field's own keys while it has the focus; else what is under way, features/inspector.js; else the tool's)
let fieldHint = null;
app.hint = (text) => {
  if (text !== undefined) fieldHint = text;
  const hint = rectangleBlocks() ? 'Drag across text blocks or objects to select them. Press ⌘C to copy or drag the selection to move it.' : app.inspector?.hint() ?? HINTS[app.tool];
  const t = fieldHint ?? hint ?? '', e = $('#status-hint');
  if (e.textContent !== t) e.textContent = t;
};

// ---------- pointer handling ----------
// The presses that go on when they also activate the window (activation.js): those that start
// something a deliberate gesture completes. Everything else only activates it.
const CONTROLS = 'button, input, select, textarea, label, a, [role="button"], [data-h], .ed-h, .bm-h';
// (a scrollbar's press lies on its element, outside the part that scrolls)
const onScrollbar = ({ target: t, offsetX: x, offsetY: y }) => t.clientWidth && /auto|scroll/.test(getComputedStyle(t).overflow) && (x >= t.clientWidth || y >= t.clientHeight);
activation.passes = (e) => {
  const at = (s) => e.target.closest?.(s), t = e.target;
  if (onScrollbar(e)) return true;
  if (dialogOpen() || e.ctrlKey || at(CONTROLS)) return false; // (Control: a context menu)
  if (at('.text-editor') || at('#tabs .tab') || at('#thumbs .thumb')) return true; // (a page drag doesn't start from it: pagedrag.js)
  if (!at('#viewport')) return false;
  if (app.spaceDown || ['hand', 'marquee', 'lasso', 'wand'].includes(app.tool)) return true;
  return app.tool === 'move' && !e.altKey; // (⌥ copies the object at the press)
};
viewport.addEventListener('pointerdown', guard(onPointerDown));
// Text tool: the click's own focus change (to the page) would come after the
// editor opened when the text was ready at once; the handlers focus instead
viewport.addEventListener('mousedown', (e) => (e.button === 1 || (isTextTool() && !e.target.closest('.text-editor, .form-fields')) ||
  ((app.drag || waitingDrag) && e.target.closest('.page-text'))) && e.preventDefault());
viewport.addEventListener('auxclick', (e) => e.button === 1 && e.preventDefault());
window.addEventListener('pointermove', (e) => autoscroll ? moveAutoscroll(e) : onPointerMove(e));
window.addEventListener('pointerup', guard(onPointerUp));
viewport.addEventListener('dblclick', guard(onDblClick));

function pagePoint(e) {
  const v = viewFromPoint(e.clientX, e.clientY, true, e);
  if (!v) return null;
  showNow(v);
  return { v, page: v.page, u: v.toUnits(e.clientX, e.clientY) };
}
// on screen but not reported yet (right after a jump): it is shown now
function showNow(v) {
  if (v.visible) return;
  ensureChunk(v.page);
  v.inWindow = true;
  setVisible(v, true);
}

// The gesture generation: a newer pointer-down, a real tool change, a tab switch
// or a dialog opening each start a new one. A click-type action that has to wait
// for the page's raster analysis (the wand) runs only if it is still current.
let gestureGen = 0;
const newGesture = () => gestureGen++;
// where a pointer event is, and what the view shows there: the place a drag last heard of
const eventAt = (e) => `${e.clientX},${e.clientY},${viewport.scrollLeft},${viewport.scrollTop},${app.zoom}`;
// a move's points, the release's too (a pointerup's own list of coalesced events is empty)
const eventPoints = (e) => {
  const l = e.getCoalescedEvents?.();
  return l?.length ? l : [e];
};
window.addEventListener('pointerdown', newGesture, true);
// A pure drag's release (or a text click) that needs the work scale: wait for the
// analysis, then go on only if it is still the same tab and document and the
// page is still in it.
async function analyzedFor(page) {
  if (page._infoDone) return true;
  const tab = activeTab, doc = app.doc;
  await rasterInfo(page).catch(() => {});
  return activeTab === tab && app.doc === doc && !!doc?.pages.includes(page);
}
// Run `fn` once `page`'s analysis is in, for the gesture that asked (tab, document,
// page, tool, no newer gesture); dropped otherwise. Nothing recorded, nothing replayed.
function whenAnalyzed(page, fn) {
  if (page._infoDone) return fn();
  const ctx = gestureNow();
  rasterInfo(page).then(wake, wake);
  when(() => page._infoDone || ctx.gen !== gestureGen, () => gestureLive(ctx, page) && guard(fn)());
}
// the gesture a click belongs to, and whether it is still the latest one, on the same
// tab, document and tool, its page still there
const gestureNow = () => ({ gen: gestureGen, tab: activeTab, doc: app.doc, tool: app.tool });
const gestureLive = (ctx, page) => ctx.gen === gestureGen && activeTab === ctx.tab && app.doc === ctx.doc && app.tool === ctx.tool && !!app.doc?.pages.includes(page);
// what a pointer-down is on: an object's handle `handle` (handles can stick out
// of the page: they belong to its page), else the page under the pointer
function downHit(e, handle) {
  const hv = handle && app.selObj && app.views.get(app.selObj.page);
  return hv ? { v: hv, page: hv.page, u: hv.toUnits(e.clientX, e.clientY) } : pagePoint(e);
}
// `live`: a waiting provisional drag starting now; its handle is whatever is under the point now
async function onPointerDown(e, live = false) {
  if (app.drag || waitingDrag || dialogOpen()) return; // a second pointer while one is down: ignored
  dragFrom = null;
  if (!app.doc || e.button !== 0) return;
  if (e.target.closest('.text-editor, .form-fields') || (app.tool === 'form' && !app.spaceDown)) return; // (features/form.js)
  if (!live && onScrollbar(e)) return; // (it only scrolls: nothing is deselected, committed or drawn)
  gesturePointer = e.pointerId;
  gestureAt = eventAt(e);
  const handle = (live ? document.elementFromPoint(e.clientX, e.clientY) : e.target)?.dataset?.h;
  const hit = downHit(e, handle);
  if (!e.target.closest('.page-text') || app.spaceDown) pageTextSelection()?.removeAllRanges();
  gesturePage = hit?.page || null; // what a pure drag belongs to
  if (app.spaceDown || app.tool === 'hand') return startPan(e);
  // the open editor's edge: its box moves, the editor stays open (blockmove.js)
  if (isTextTool() && hit && app.openPress?.(e, hit)) return;
  // between it and its text, where a click would only open that text again: a press in the text
  if (isTextTool() && hit && onOpenText(e, hit)) return editor.selectDrag(e, true);
  // a text block's outline or the selected block's side handle: select or move it (blockmove.js, w5-i)
  // (an object's own handle first)
  if ((isTextTool() || rectangleBlocks()) && hit && !(handle && app.selObj) && app.blockPress?.(e, hit)) return;
  if (editor.isOpen) {
    const pendingClick = editor.active.fontRefit && hit && isTextTool();
    if (!pendingClick && commitText() === false) return;
    // Text tools: the click is a Text click like any other (other text opens; Edit Text
    // makes nothing elsewhere, Add Text a box whose keys follow, gone again if none do)
    if (isTextTool()) {
      if (!hit) return;
      app.current = hit.page;
      viewport.focus({ preventScroll: true });
      return textToolDown(e, hit);
    }
  }
  if (!hit) {
    const draws = app.tool === 'lasso' || app.tool === 'marquee', mode = selectMode(e);
    // A drawing can start in the gutter. Its release decides what to deselect.
    if (draws) return startDrawing(mode, pagesBeside(e.clientX, e.clientY));
    if (!e.shiftKey) clearSelection();
    selectObject(null);
    return;
  }
  app.current = hit.page;
  if (uiOf(app.doc).sel.size) setPageSel([], null); // a click in the document ends the sidebar selection
  viewport.focus({ preventScroll: true });
  // a provisional drag (it changes the document while the button is down) is a transaction:
  // it begins only on an idle edit queue, with a snapshot to go back to (see "drags"), and
  // once the page's raster analysis (its work scale) is in: both through waitForQueue
  const kind = provisionalKind(e, hit, handle);
  if (app.tool === 'move' && !kind && app.sel && e.target.closest('.page-text span')) clearSelection();
  if (kind) {
    if (editsQueued || !hit.page._infoDone) return waitForQueue(e, hit, kind);
    dragFrom = dragStartState(hit.page);
    queueMicrotask(() => (dragFrom = null)); // a drag takes it synchronously; a plain click lets it go
  }
  if (handle && app.selObj) return startHandleDrag(e, hit, handle);
  switch (app.tool) {
    case 'move': return moveToolDown(e, hit);
    case 'lasso':
    case 'marquee':
      if (rectangleBlocks()) return startDrawing('new', [{ v: hit.v, pts: [[hit.u.x, hit.u.y]] }], true);
      return selectToolDown(e, hit);
    case 'wand': return selectToolDown(e, hit);
    case 'heal': return healDown(e, hit);
    case 'text':
    case 'addtext': return textToolDown(e, hit);
    case 'sign': return signDown(e, hit);
  }
}

function onPointerMove(e) {
  app.pointerClient = { x: e.clientX, y: e.clientY };
  if (waitingDrag?.pointerId === e.pointerId && !e.buttons) cancelDrag(); // a release we never saw
  const hit = app.doc && pagePoint(e), inView = e.target instanceof Node && viewport.contains(e.target);
  if (hit && !hit.page._infoDone && !infoWant.has(hit.page)) (wantInfo(hit.page), renderBusy || queueMicrotask(pumpIdle)); // hovered: analysis now
  if (hit) {
    const prevPage = app.pointer?.page;
    app.pointer = { page: hit.page, x: hit.u.x, y: hit.u.y };
    $('#status-pos').textContent = `${Math.round(hit.u.x)}, ${Math.round(hit.u.y)}`;
    if (app.tool === 'heal' && !app.drag) {
      if (prevPage && prevPage !== hit.page) app.views.get(prevPage)?.drawOverlay();
      hit.v.drawOverlay();
    }
    if (app.tool === 'sign') moveGhost(hit);
    if (rectangleBlocks() && !app.drag) app.blockHover?.(e, hit, !e.buttons && !app.spaceDown);
    else if (isTextTool() && !app.drag) {
      // (a button down, Space held: a press pans; a Text press may be drawing out a box; over a
      // block's outline: the move cursor and no hover, blockmove.js, which is told every time it
      // isn't asked so it drops the cursor, r1)
      const ok = !e.buttons && !app.spaceDown && !textPressing && !e.target?.dataset?.h && (pageSurfaceAt(e.clientX, e.clientY) || (inView && !app.pageUnder(e.clientX, e.clientY) && app.blockGrabs?.(hit.v, hit.u)));
      ok && !app.blockHover?.(e, hit, true) ? textHover(hit, e.altKey) : (ok || app.blockHover?.(e, hit, false), textHoverOff());
    } else app.blockHover?.(e, hit, false);
  } else if (!app.drag && (isTextTool() || rectangleBlocks())) textHoverOff(), app.blockHover?.(e, null, false);
  if (!app.drag) {
    const canGrab = hit && !app.spaceDown && inView && !e.target.closest?.(CONTROLS + ', .text-editor');
    viewport.classList.toggle('over-selection', !!canGrab && !!provisionalKind(e, hit, null));
  }
  // only the pointer that owns the drag moves it, carries it over tabs, or ends it
  if (app.drag && e.pointerId === app.drag.pointerId) {
    // the button came up where we never heard of it (another app took the release): cancelled, if
    // its release isn't right behind this move
    if (!e.buttons) return dragLost(e);
    app.drag.ev = e;
    if (app.drag.carry) trackTabHover(e);
    // captured: a release outside the window still ends the drag here
    if (!viewport.hasPointerCapture(e.pointerId)) viewport.setPointerCapture(e.pointerId);
    app.drag.at = eventAt(e);
    app.drag.move?.(e, hit);
  }
}

async function onPointerUp(e) {
  if (waitingDrag?.pointerId === e.pointerId) return cancelDrag(); // released before it could start: dropped
  const d = app.drag;
  if (!d || e.pointerId !== d.pointerId) return; // no drag, or another pointer
  const st = d.start;
  if (st && (!tabs.includes(st.tab) || (st.page && !st.doc?.pages.includes(st.page)))) return cancelDrag(true);
  // a pure drag whose page left its document (or whose tab closed): discarded
  if (!st && d.ownerPage && (!tabs.includes(d.ownerTab) || !d.ownerTab.doc?.pages.includes(d.ownerPage))) return cancelDrag();
  const overTab = (d.carry && tabAt(e)?._tab?.doc && tabAt(e)._tab) || null;
  // a drag commits into the document it started in, unless the user carried it to another
  // tab (hovered a tab, or released over one)
  if (overTab) d.carriedTo = overTab;
  if (st && !overTab && activeTab !== st.tab && d.carriedTo !== activeTab) return cancelDrag(true);
  // The release is the drag's last point: a quick flick's can lie past its last move, or come with
  // no move at all, and the page can have scrolled under a still pointer since.
  if (!overTab && d.at !== eventAt(e)) d.move?.(e, app.doc && pagePoint(e));
  app.drag = null;
  endTabHover();
  if (overTab && overTab !== activeTab) await activate(overTab);
  const h = app.doc && !overTab ? pagePoint(e) : null;
  // a provisional drag commits in the edit queue (its own lift is ahead of it there); a pure
  // drag queues its own edit (the brush) or only sets the selection
  await (st ? mutate(() => d.up?.(e, h, overTab)) : d.up?.(e, h));
  await new Promise((r) => setTimeout(r, 0));
  if (d.view) {
    d.view._dirtyOverlay = true;
    d.view.drawOverlay();
  }
  refreshPins();
}

function onDblClick(e) {
  if (app.tool !== 'move') return;
  const hit = pagePoint(e);
  if (!hit) return;
  const o = hitObject(hit.page, hit.u);
  if (o?.kind === 'text') editTextObject(hit.page, o);
}

function startPan(e) {
  const sx = e.clientX, sy = e.clientY, sl = viewport.scrollLeft, st = viewport.scrollTop;
  viewport.classList.add('panning');
  app.drag = {
    pan: true, // (the lock's rule waits while the hand holds the view: lockAcross)
    move: (ev) => {
      viewport.scrollLeft = sl - (ev.clientX - sx);
      viewport.scrollTop = st - (ev.clientY - sy);
      noteLocked(); // (now, not in the scroll event: the last one can come after the release)
    },
    up: () => (noteLocked(), viewport.classList.remove('panning')),
  };
}

// ---------- objects ----------
function objLocal(o, u) {
  if (!o.rot) return u;
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  const a = (-o.rot * Math.PI) / 180;
  const dx = u.x - cx, dy = u.y - cy;
  return { x: cx + dx * Math.cos(a) - dy * Math.sin(a), y: cy + dx * Math.sin(a) + dy * Math.cos(a) };
}
function hitObject(page, u, pred = () => true, pad = 3 / app.zoom) {
  for (let i = page.objects.length - 1; i >= 0; i--) {
    const o = page.objects[i];
    if (!pred(o)) continue;
    const p = objLocal(o, u);
    if (p.x >= o.x - pad && p.x <= o.x + o.w + pad && p.y >= o.y - pad && p.y <= o.y + o.h + pad) return o;
  }
  return null;
}
// Is the object visible within r units of u? Image objects check their own
// pixels, so a transparent background around ink doesn't catch clicks.
function visibleAt(o, u, r) {
  if (o.kind !== 'image') return true;
  const p = objLocal(o, u);
  const sx = o.canvas.width / o.w, sy = o.canvas.height / o.h;
  const cx = (p.x - o.x) * sx, cy = (p.y - o.y) * sy, rad = Math.max(1, Math.ceil(r * sx));
  const x0 = Math.max(0, Math.floor(cx - rad)), y0 = Math.max(0, Math.floor(cy - rad));
  const x1 = Math.min(o.canvas.width, Math.ceil(cx + rad)), y1 = Math.min(o.canvas.height, Math.ceil(cy + rad));
  if (x1 <= x0 || y1 <= y0) return false;
  const a = ctxOf(o.canvas).getImageData(x0, y0, x1 - x0, y1 - y0).data;
  for (let i = 3; i < a.length; i += 4) if (a[i] > 24) return true;
  return false;
}
function getObj(sel = app.selObj) {
  return sel ? sel.page.objects.find((o) => o.id === sel.id) : null;
}
function selectObject(page, o) {
  const prev = app.selObj?.page;
  app.selObj = o ? { page, id: o.id } : null;
  if (app.group && !(o && app.group.page === page && app.group.ids.has(o.id))) app.group = null;
  if (prev) app.views.get(prev)?.drawHandles();
  if (page) app.views.get(page)?.drawHandles();
  renderPanel();
}
app.selectObject = selectObject;
app.pagePointAt = (x, y) => pagePoint({ clientX: x, clientY: y }); // (guides.js: what is under a point, for a replayed move)
// the page whose own box is under a client point inside the view (no page in the gutter, none
// for an object hanging over it), its view and the point in its units: dragmove.js, w5-i r3
app.pageUnder = (x, y) => {
  const v = viewFromPoint(x, y, false);
  return v ? { v, page: v.page, u: v.toUnits(x, y) } : null;
};
app.unitsToClient = (v, x, y) => unitsToClient(v, x, y);
app.pageOnScreen = (p) => !!app.views.get(p) && onScreen(app.views.get(p));
function replaceObj(page, o) {
  page.objects = page.objects.map((x) => (x.id === o.id ? o : x));
}

// The selected object, if a press at page point u grabs it: anywhere in its box or within the
// grab band around it (dragmove.js GRAB), before anything else there. A press that doesn't
// travel does what a click there does anyway.
function selGrab(page, u) {
  const so = app.selObj?.page === page && getObj();
  if (!so) return null;
  const set = groupOf(page, so);
  return (set.length > 1 ? boxDist(boundsOf(set), u, app.zoom) : boxDist(so, objLocal(so, u), app.zoom)) <= GRAB.out ? so : null;
}
// A pixel selection, the same (the wand's: its own pixels only, its box can be the whole page and
// a click beside them selects elsewhere).
function pixelGrab(page, u) {
  if (inSelection(page, u)) return true;
  const s = app.sel;
  if (!s || s.page !== page || app.tool === 'wand') return false;
  const ws = page.workScale, m = s.mask;
  return boxDist({ x: m.x / ws, y: m.y / ws, w: m.w / ws, h: m.h / ws }, u, app.zoom) <= GRAB.out;
}
function moveToolDown(e, hit) {
  const so = !e.altKey && selGrab(hit.page, hit.u), under = hitObject(hit.page, hit.u);
  if (so) return startObjectDrag(e, hit, so, true, () => (under ? selectObject(hit.page, under) : selectObject(null)));
  const o = under;
  if (!o) {
    selectObject(null);
    return;
  }
  selectObject(hit.page, o);
  if (e.altKey) {
    // duplicate then drag the copy
    app.history.push();
    const set = groupOf(hit.page, o), copies = set.map((x) => ({ ...x, id: uid() })), copy = copies[set.indexOf(o)];
    hit.page.objects = [...hit.page.objects, ...copies];
    refresh(hit.page);
    selectGroup(hit.page, copies, copy);
    return startObjectDrag(e, hit, copy, false);
  }
  startObjectDrag(e, hit, o, true);
}

function startObjectDrag(e, hit, o, pushHistory, click = null) {
  let page = hit.page;
  const view = () => app.views.get(page) || hit.v; // views are rebuilt if the drag visits another tab
  const u0 = hit.u;
  let moved = false;
  const carry = { tab: activeTab, page, id: o.id, u0 };
  // the move across the pages (features/dragmove.js, w5-i r3): one frame per pointer move,
  // scroll or zoom; guides and the snap on the page under the pointer; the preview in one layer
  // over the pages; the last frame is what lands. (Arrows don't snap.)
  const set = groupOf(page, o), r0 = boundsOf(set);
  const mv = tabMove(() => moveDrag({
    page, view: view(), box: r0, grab: u0, base: set.length > 1 ? null : guideBaseline(o), skipIds: new Set(set.map((x) => x.id)), text: set.some((x) => x.kind === 'text'),
    picture: rasterizeAll(set, app.zoom * dpr()),
    hide: (on) => {
      const v = view();
      v.setWhole(on ? set.length > 1 || o.id : null);
      hideEls(v, set, on);
      v.dragHidden = on ? o.id : null;
      if (v.selBox) v.selBox.style.visibility = on ? 'hidden' : '';
      for (const b of v.handles.querySelectorAll('.grp-box')) b.style.visibility = on ? 'hidden' : '';
    },
  }));
  const drag = (app.drag = {
    carry,
    move: (ev) => {
      const v = view();
      const u = v.toUnits(ev.clientX, ev.clientY);
      if (!moved && Math.hypot(u.x - u0.x, u.y - u0.y) * app.zoom < GRAB.start) return;
      moved = true;
      mv.get().frame(ev.clientX, ev.clientY, ev.ctrlKey, ev.shiftKey);
    },
    up: (ev, h, over) => {
      // what the last frame showed is what lands (nothing is worked out again at release, unless
      // something changed since that no event reported: a jump in the same task)
      const L = moved ? carryDrop(mv, carry, r0, ev, over) : null;
      mv.end();
      if (!moved) return void click?.();
      // released where no page is (the gutter, outside the view): cancelled, an ⌥-copy too (r4)
      if (!L) return void cancelDrag(true, drag);
      const cur = set.map((s) => page.objects.find((x) => x.id === s.id)), to = L.page;
      if (!cur.every(Boolean)) return;
      // (its place is worked out and checked before anything changes, here or in another document)
      const away = carry.tab !== activeTab, n = landedAll(away ? cur.map((x) => ({ ...x, id: uid() })) : cur, r0, L);
      if (!n) return void cancelDrag(true, drag);
      if (pushHistory) carry.tab.history.push();
      if (to === page) for (const x of n) replaceObj(page, x);
      else {
        page.objects = page.objects.filter((x) => !cur.includes(x));
        if (away) app.history.push();
        else refresh(page);
        to.objects = [...to.objects, ...n];
      }
      refresh(to);
      selectGroup(to, n, n[set.findIndex((s) => s.id === o.id)]);
      if (away) renderTabs();
    },
    cancel: () => mv.end(),
  });
}
const getObjById = (page, id) => page.objects.find((o) => o.id === id);
// Every drop's placement (r4): an object put by a move lies on its page's box (wholly, boundTo, by
// what the drag hands over; here, not off it); any other placement is refused before anything
// changes (a drop where no page is is cancelled before this, dragmove.js release).
function onPage(page, o) {
  const b = objectBounds(o);
  return b.x < page.width && b.x + b.w > 0 && b.y < page.height && b.y + b.h > 0;
}
// The object wholly inside its page, moved no further than that takes (boundTo): a pasted, stamped,
// turned or resized one, as a drop's (`from`: its box before, if it was on this page).
function keepObj(page, o, from = null) {
  const d = boundTo(page, objectBounds(o), edgeOf(o), from);
  return d.dx || d.dy ? translateObj(o, d.dx, d.dy) : o;
}
// text: { from } (its box as it was on this page, if it was): the whole of it, as keepOn has it.
function assertOnPage(page, o, text = null) {
  const b = objectBounds(o), k = text && keepOn(page, b, text.from || null);
  if (!onPage(page, o) || (k && Math.hypot(k.x - b.x, k.y - b.y) > 0.01)) throw new Error(`A placement outside its page was refused (${b.x.toFixed(1)}, ${b.y.toFixed(1)} on ${page.width.toFixed(0)} x ${page.height.toFixed(0)})`);
}
// a text object's first baseline (page units) for the guides, else null
const guideBaseline = (o) => (o.kind === 'text' && !o.rot ? o.y + layoutText(o).baseOff : null);
function translateObj(o, dx, dy) {
  if (o.kind === 'text') return withBox({ ...o, ax: o.ax + dx, y: o.y + dy });
  return { ...o, x: o.x + dx, y: o.y + dy };
}
function placeAt(o, k, x, y) {
  return withBox(o.kind === 'text' ? scaleText({ ...o, kept: null, scan: null }, k, x, y) : { ...o, x, y, w: o.w * k, h: o.h * k });
}
function scaleText(o, k, x, y) {
  const lines = o.lines.map((l) => ({ ...l, dx: (l.dx || 0) * k, ...(l.gap ? { gap: l.gap * k } : {}), ...(l.held ? { held: l.held.map((h) => ({ ...h, gap: h.gap * k })) } : {}), ...(l.rest != null ? { rest: l.rest * k } : {}), ...(l.inset ? { inset: l.inset * k } : {}), ...(l.lh ? { lh: l.lh * k } : {}), ...(l.jw ? { jw: l.jw * k } : {}), ...(l.tw ? { tw: l.tw * k } : {}), runs: l.runs.map((r) => ({ ...r, style: { ...r.style, size: r.style.size * k, spacing: (r.style.spacing || 0) * k, wordSpacing: (r.style.wordSpacing || 0) * k, ...(r.style.stroke ? { stroke: r.style.stroke * k } : {}), ...(r.style.strike ? { strike: r.style.strike.map((d) => d.map((v) => v * k)) } : {}), ...(r.style.rise ? { rise: r.style.rise * k } : {}), ...(r.style.ulY != null ? { ulY: r.style.ulY * k, ulT: r.style.ulT * k } : {}) } })) }));
  const out = { ...o, lines, lineHeight: o.lineHeight * k, style: { ...o.style, size: o.style.size * k }, softness: (o.softness || 0) * k, ...(o.wrap ? { wrap: o.wrap * k } : {}) };
  const lay = layoutText({ ...out, y: 0, ax: 0 });
  const ax = o.align === 'right' ? x + lay.w : o.align === 'center' ? x + lay.w / 2 : x;
  return { ...out, ax, y };
}

// object x scaled by k about point F of its page
function scaledAbout(x, k, F) {
  const px = F.x + (x.x - F.x) * k, py = F.y + (x.y - F.y) * k;
  return x.kind === 'text' ? withBox({ ...scaleText({ ...x, kept: null, scan: null }, k, px, py), rot: x.rot }) : { ...x, x: px, y: py, w: x.w * k, h: x.h * k };
}
function startHandleDrag(e, hit, handle) {
  if ((handle === 'e' || handle === 'w') && getObj()?.kind === 'text') return startWrapDrag(e, hit, handle, app.selObj);
  const page = app.selObj.page, main = getObj();
  if (!main) return;
  const set = groupOf(page, main), group = set.length > 1, o = group ? { ...boundsOf(set), kind: 'group', rot: 0 } : main;
  const v = app.views.get(page);
  const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  const fixed = () => ({ x: handle.includes('w') ? o.x + o.w : o.x, y: handle.includes('n') ? o.y + o.h : o.y }); // (an unturned box's corner that stays)
  // (the corner keeps its distance from the pointer: a small box's handles are outside it)
  const p0 = objLocal(o, v.toUnits(e.clientX, e.clientY));
  const off = { x: p0.x - (handle.includes('w') ? o.x : o.x + o.w), y: p0.y - (handle.includes('n') ? o.y : o.y + o.h) };
  const angleAt = (u) => (Math.atan2(u.y - cy, u.x - cx) * 180) / Math.PI, ang0 = angleAt(v.toUnits(e.clientX, e.clientY));
  let result = null;
  // (guides: the moving corner of an unturned box snaps, w5-i)
  const g = handle !== 'rot' && !o.rot ? startGuides(page, v, objectBounds(o), new Set(set.map((x) => x.id))) : null;
  // how much of a resize from v0..v0+w0 to v1..v1+w1 stays on the page (0..1; a side that hung over already: no further out)
  const B0 = objectBounds(o), edge = edgeOfAll(set);
  const growth = (v0, w0, v1, w1, W) => {
    const lo = Math.min(edge, v0), hi = Math.max(W - edge, v0 + w0), end0 = v0 + w0, end1 = v1 + w1;
    return Math.min(1, v1 < lo ? (v0 - lo) / (v0 - v1) : 1, end1 > hi ? (hi - end0) / (end1 - end0) : 1);
  };
  const lines = handle !== 'rot' ? edgeLines() : null; // (the box's edges across the view, a turned one's bounding box)
  app.drag = {
    page, // (pins its view, see isPinned)
    move: (ev) => {
      const u = v.toUnits(ev.clientX, ev.clientY);
      if (handle === 'rot') {
        // (by as much as the pointer turned round the centre: a press off the handle's middle turns nothing)
        let ang = ((((o.rot || 0) + angleAt(u) - ang0) % 360) + 360) % 360;
        if (ev.shiftKey) ang = Math.round(ang / 15) * 15;
        else for (const snap of [0, 90, 180, 270, 360]) if (Math.abs(ang - snap) < 3) ang = snap;
        result = keepObj(page, { ...o, rot: ang % 360 }, B0);
        showRot(result.rot);
      } else {
        // scale about the opposite corner, in the object's local frame
        const q = objLocal(o, u), p = { x: q.x - off.x, y: q.y - off.y };
        const fx = handle.includes('w') ? o.x + o.w : o.x, fy = handle.includes('n') ? o.y + o.h : o.y;
        const keep = !ev.shiftKey || o.kind === 'text' || group, min = 4 / app.zoom;
        const size = (px, py) => {
          let w = Math.max(min, Math.abs(px - fx)), h = Math.max(min, Math.abs(py - fy));
          if (keep) {
            const k = Math.max(w / o.w, h / o.h);
            w = o.w * k;
            h = o.h * k;
          }
          return { w, h };
        };
        let { w, h } = size(p.x, p.y);
        if (g) {
          // guides (w5-i r1): the moving corner as the size rule leaves it is snapped, the size
          // rule applied again (aspect kept: the snap that moves the corner least sets the
          // scale), and only the edges of the final corner are shown as snapped
          const corner = (w, h) => ({ x: handle.includes('w') ? fx - w : fx + w, y: handle.includes('n') ? fy - h : fy + h });
          const c = corner(w, h), s = g.edges([c.x], [c.y], ev);
          if (!keep) ({ w, h } = size(c.x + s.dx, c.y + s.dy));
          else {
            const k0 = w / o.w, diag = Math.hypot(o.w, o.h), ks = [];
            if (s.dx) ks.push(Math.abs(c.x + s.dx - fx) / o.w);
            if (s.dy) ks.push(Math.abs(c.y + s.dy - fy) / o.h);
            const k = ks.filter((x) => x * Math.min(o.w, o.h) >= min && Math.abs(x - k0) * diag * app.zoom <= 7.5).sort((a, b) => Math.abs(a - k0) - Math.abs(b - k0))[0];
            if (k) (w = o.w * k), (h = o.h * k);
          }
        }
        // new box in the object's local frame, then rotate its center back so
        // the opposite corner stays put on the page
        const make = (w, h) => {
          const lx = handle.includes('w') ? fx - w : fx, ly = handle.includes('n') ? fy - h : fy;
          const a = ((o.rot || 0) * Math.PI) / 180;
          const dx = lx + w / 2 - cx, dy = ly + h / 2 - cy;
          const ncx = cx + dx * Math.cos(a) - dy * Math.sin(a), ncy = cy + dx * Math.sin(a) + dy * Math.cos(a);
          return { ...o, x: ncx - w / 2, y: ncy - h / 2, w, h };
        };
        // it grows as far as the page's edge (the sides move in proportion to the size)
        const full = objectBounds(make(w, h)), tx = growth(B0.x, B0.w, full.x, full.w, page.width), ty = growth(B0.y, B0.h, full.y, full.h, page.height);
        const free = !keep && !o.rot, kw = free ? tx : Math.min(tx, ty), kh = free ? ty : kw;
        w = o.w + (w - o.w) * kw;
        h = o.h + (h - o.h) * kh;
        result = make(w, h);
        const b = objectBounds(result);
        lines.place(v, b, g?.hits(b, ev, [handle.includes('w') ? 'l' : 'r', handle.includes('n') ? 't' : 'b']), true);
      }
      const z = app.zoom, r = result;
      const F = fixed();
      if (group) for (const x of set) {
        const rec = v.objEls.get(x.id);
        if (rec) Object.assign(rec.el.style, { transformOrigin: `${(F.x - rec.rect.x) * z}px ${(F.y - rec.rect.y) * z}px`, transform: `scale(${r.w / o.w})` });
      }
      for (const g of group ? v.handles.querySelectorAll('.grp-box') : []) g.style.visibility = 'hidden';
      const rec = !group && v.objEls.get(o.id);
      if (rec) {
        const sx = r.w / o.w, sy = r.h / o.h;
        const b0 = rec.rect;
        // preview: map old raster box through the scale/rotate
        rec.el.style.transformOrigin = `${(cx - b0.x) * z}px ${(cy - b0.y) * z}px`;
        const ncx = r.x + r.w / 2, ncy = r.y + r.h / 2;
        rec.el.style.transform = `translate(${(ncx - cx) * z}px, ${(ncy - cy) * z}px) rotate(${(r.rot || 0) - (o.rot || 0)}deg) scale(${sx}, ${sy})`;
      }
      if (v.selBox) Object.assign(v.selBox.style, { left: r.x * z + 'px', top: r.y * z + 'px', width: r.w * z + 'px', height: r.h * z + 'px', transform: r.rot ? `rotate(${r.rot}deg)` : '' });
    },
    cancel: () => (g?.end(), lines?.end(), handle === 'rot' && showRot(o.rot)),
    up: () => {
      g?.end();
      lines?.end();
      for (const x of set) {
        const rec = v.objEls.get(x.id);
        if (rec) rec.el.style.transform = rec.el.style.transformOrigin = '';
      }
      if (!result) return;
      app.history.push();
      if (group) {
        const n = set.map((x) => keepObj(page, scaledAbout(x, result.w / o.w, fixed()), objectBounds(x)));
        for (const x of n) replaceObj(page, x);
        refresh(page);
        return selectGroup(page, n, n[set.indexOf(main)]);
      }
      let n = result;
      if (o.kind === 'text' && handle !== 'rot') {
        n = keepObj(page, withBox({ ...scaleText(o, result.w / o.w, result.x, result.y), rot: o.rot }), B0);
      }
      replaceObj(page, n);
      refresh(page);
      selectObject(page, n);
    },
  };
}

function deleteSelectedObject() {
  return app.selObj ? deleteObject(app.selObj) : false;
}
function deleteObject(target) {
  return mutate(() => {
    const o = getObj(target);
    if (!o) return false;
    const page = target.page, gone = groupOf(page, o);
    app.history.push();
    page.objects = page.objects.filter((x) => !gone.includes(x));
    if (app.selObj?.id === o.id) selectObject(null);
    refresh(page);
    return true;
  }, here(target.page));
}

// baked at the resolution it would be saved at, not the page's work scale
function flattenObject(page, o) {
  const { canvas, rect } = objectRaster(o, page);
  const kept = keptOf(o);
  page.layers = [...page.layers, { kind: 'patch', id: uid(), ...rect, canvas, ...(kept && { baked: { of: o.id, kept } }) }]; // (the words it kept of the scan stay the scan's)
  page.objects = page.objects.filter((x) => x.id !== o.id);
}
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
// Objects' painted pixels against a mask, or against each other, at the page's work scale: an
// object merely inside a mask's bounding box, or whose box another's overlaps, isn't touched.
function inkAt(page) {
  const ws = page.workScale, cache = new Map();
  const ink = (o) => {
    let k = cache.get(o);
    if (!k) {
      const { canvas, rect } = rasterizeObject(o, ws), x = Math.floor(rect.x * ws), y = Math.floor(rect.y * ws);
      const c = makeCanvas(Math.max(1, Math.ceil((rect.x + rect.w) * ws) - x), Math.max(1, Math.ceil((rect.y + rect.h) * ws) - y));
      ctxOf(c).drawImage(canvas, rect.x * ws - x, rect.y * ws - y, rect.w * ws, rect.h * ws);
      const d = ctxOf(c).getImageData(0, 0, c.width, c.height).data, data = new Uint8ClampedArray(c.width * c.height);
      for (let n = 0; n < data.length; n++) data[n] = d[n * 4 + 3];
      cache.set(o, (k = { x, y, w: c.width, h: c.height, data }));
    }
    return k;
  };
  const meet = (a, b) => {
    const x0 = Math.max(a.x, b.x), x1 = Math.min(a.x + a.w, b.x + b.w), y0 = Math.max(a.y, b.y), y1 = Math.min(a.y + a.h, b.y + b.h);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (a.data[(y - a.y) * a.w + x - a.x] > 8 && b.data[(y - b.y) * b.w + x - b.x] > 8) return true;
    return false;
  };
  return { ink, meet };
}
// Bake the objects the mask covers into the page (any of their painted pixels; every other object
// stays as it is, its text too). Anything underneath a baked object whose pixels overlap it is baked
// too (first), so the stacking order looks the same.
// (`spare`: those among them that are left, unless something baked lies over them)
function bakedBy(page, mask, spare = null) {
  const objs = page.objects;
  const ws = page.workScale, r = { x: mask.x / ws, y: mask.y / ws, w: mask.w / ws, h: mask.h / ws }, { ink, meet } = inkAt(page);
  const bake = new Set(objs.filter((o) => !spare?.has(o) && overlaps(paintBounds(o), r) && meet(ink(o), mask)));
  for (let grew = true; grew; ) {
    grew = false;
    objs.forEach((o, i) => {
      if (bake.has(o)) return;
      const b = paintBounds(o);
      if (objs.slice(i + 1).some((up) => bake.has(up) && overlaps(paintBounds(up), b) && meet(ink(up), ink(o)))) {
        bake.add(o);
        grew = true;
      }
    });
  }
  return bake;
}
function flattenObjectsIn(page, mask, spare = null) {
  if (!page.objects.length) return;
  const bake = bakedBy(page, mask, spare);
  for (const o of page.objects) if (bake.has(o)) flattenObject(page, o);
}
// the placed text whose painted pixels all lie inside the mask, and that nothing baked lies over
function textsHeld(page, mask) {
  const held = new Set(page.objects.filter((o) => o.kind === 'text' && (o.opacity ?? 1) > 0));
  if (!held.size) return held;
  const { ink } = inkAt(page);
  for (const o of held) {
    const k = ink(o.kept ? { ...o, kept: null } : o); // (the scan's words it keeps are its ink too)
    let on = 0, off = 0;
    for (let y = 0; y < k.h; y++) for (let x = 0; x < k.w; x++) if (k.data[y * k.w + x] > 60) {
      const X = k.x + x - mask.x, Y = k.y + y - mask.y;
      X >= 0 && Y >= 0 && X < mask.w && Y < mask.h && mask.data[Y * mask.w + X] > 100 ? on++ : off++;
    }
    if (off || !on) held.delete(o);
  }
  for (const o of held.size ? bakedBy(page, mask, held) : []) held.delete(o);
  return held;
}

// ---------- pixel selection ----------
function clearSelection() {
  const p = app.sel?.page;
  app.sel = null;
  if (p) {
    const v = app.views.get(p);
    v._dirtyOverlay = true;
    v.drawOverlay();
  }
  viewport.classList.remove('over-selection');
  renderPanel();
  refreshPins();
}
// `make` (a selection drawn before its page's analysis is in): the mask at the work scale of the
// moment; it is made again when the analysis brings the page's own (below).
function setSelection(page, mask, make = null) {
  const prev = app.sel?.page;
  app.sel = mask ? { page, mask, make } : null;
  if (prev && prev !== page) {
    const v = app.views.get(prev);
    v._dirtyOverlay = true;
    v.drawOverlay();
  }
  const v = app.views.get(page);
  if (mask && !v.visible) setVisible(v, true); // a selection pins its page
  v._dirtyOverlay = true;
  v.drawOverlay();
  renderPanel();
}
app.setSelection = setSelection;
function remakeMask(s) {
  if (!s?.make || !s.page._infoDone) return;
  // (never null from a drawing over the page; if it were: one pixel, nothing selected in it)
  s.mask = s.make() || { x: 0, y: 0, w: 1, h: 1, data: new Uint8ClampedArray(1) };
  s.make = s._outline = s._tint = null;
}
analysis.done = (page) => [app.sel, ...tabs.map((t) => t.sel)].forEach((s) => s?.page === page && remakeMask(s));
// What acts on a selection's pixels waits for its page's analysis first: its mask and the work
// scale belong together (the selection asked about may no longer be the one on screen).
async function selAnalyzed(sel) {
  await rasterInfo(sel.page).catch(() => {});
  remakeMask(sel);
}
function inSelection(page, u) {
  const s = app.sel;
  if (!s || s.page !== page) return false;
  const ws = page.workScale;
  const x = Math.floor(u.x * ws - s.mask.x), y = Math.floor(u.y * ws - s.mask.y);
  return x >= 0 && y >= 0 && x < s.mask.w && y < s.mask.h && s.mask.data[y * s.mask.w + x] > 100;
}
const pageWork = (page) => ({ W: Math.round(page.width * page.workScale), H: Math.round(page.height * page.workScale) });

function selectToolDown(e, hit) {
  const { page, u, v } = hit;
  const pick = !e.shiftKey && !e.altKey, nothing = () => (selectObject(null), clearSelection()); // (a click beside what is selected)
  if (pick && pixelGrab(page, u)) return startSelectionMove(e, hit, false, inSelection(page, u) ? null : nothing);
  if (e.altKey && !e.shiftKey && inSelection(page, u) && app.tool !== 'wand') {
    // ⌥ inside selection = duplicate-drag (⌥ outside = subtract)
    return startSelectionMove(e, hit, true);
  }
  const object = selectionToolObject(e, hit);
  if (object) {
    const selected = app.selObj?.page === page && app.selObj.id === object.id;
    if (!selected) {
      clearSelection();
      selectObject(page, object);
    }
    const beside = selected && !hitObject(page, u, (o) => o.id === object.id);
    return startObjectDrag(e, hit, object, true, beside ? nothing : null);
  }
  const mode = selectMode(e);
  if (app.tool === 'wand') {
    selectObject(null);
    return whenAnalyzed(page, () => wandClick(page, u, mode));
  }
  startDrawing(mode, [{ v, pts: [[u.x, u.y]] }], true);
}
// Shift at the press can lock the move of a selected object. Everywhere else it adds pixels.
function selectionToolObject(e, { page, u }) {
  if (e.altKey) return null;
  return selGrab(page, u) || (!e.shiftKey && hitObject(page, u, (o) => visibleAt(o, u, 4 / app.zoom)));
}
const selectMode = (e) => (e.shiftKey ? 'add' : e.altKey ? 'sub' : 'new');

// the pages next to a point of the view that is on none of them, the nearest first, with the
// point in their units; none on the scrollbars
function pagesBeside(x, y) {
  const r = viewport.getBoundingClientRect(), i = Math.max(0, pageIndexAt(contentY(y)));
  if (x >= r.left + viewport.clientLeft + viewport.clientWidth || y >= r.top + viewport.clientTop + viewport.clientHeight) return [];
  const out = [];
  for (const k of [i - 1, i, i + 1]) {
    const v = app.views.get(app.doc.pages[k]);
    if (!v) continue;
    const b = pageRect(v), u = v.toUnits(x, y);
    out.push({ v, pts: [[u.x, u.y]], d: Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom)) });
  }
  return out.sort((a, b) => a.d - b.d);
}

// Test only the newly appended segments of a lasso started outside the page.
function strokeReached(c) {
  const { v, pts } = c;
  if (app.views.get(v.page) !== v) return false;
  for (let i = c.tested || 1; i < pts.length; i++) {
    let from = 0, to = 1;
    for (const [axis, limit] of [v.page.width, v.page.height].entries()) {
      const start = pts[i - 1][axis], d = pts[i][axis] - start;
      if (d) {
        const a = -start / d, b = (limit - start) / d;
        from = Math.max(from, Math.min(a, b));
        to = Math.min(to, Math.max(a, b));
      } else if (start <= 0 || start >= limit) {
        to = 0;
      }
    }
    if (from < to) return true;
  }
  c.tested = pts.length;
  return false;
}

// Draws a marquee or lasso. `on`: the page pressed on, as [{ v, pts }] with the press point in its
// units; pressed off every page (`known` false): the pages next to the point, and the drawing is on
// the first one it reaches over.
function startDrawing(mode, on, known = false) {
  if (!on.length) return;
  viewport.focus({ preventScroll: true });
  const block = rectangleBlocks(), marquee = app.tool === 'marquee', candidates = on;
  let v = null, page = null, pts = null;
  const take = (c) => {
    ({ v, pts } = c);
    page = v.page;
    if (known || marquee) on = [c];
  };
  if (known) take(on[0]);
  const reached = ({ v, pts }) => {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return app.views.get(v.page) === v && Math.min(...xs) < v.page.width && Math.max(...xs) > 0 && Math.min(...ys) < v.page.height && Math.max(...ys) > 0;
  };
  const drag = (app.drag = {
    view: v,
    paint: (ctx, s) => {
      ctx.save();
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (marquee) {
        const [a, b] = [pts[0], pts[pts.length - 1]];
        ctx.rect(Math.min(a[0], b[0]) * s + 0.5, Math.min(a[1], b[1]) * s + 0.5, Math.abs(b[0] - a[0]) * s, Math.abs(b[1] - a[1]) * s);
      } else {
        pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * s, y * s) : ctx.moveTo(x * s, y * s)));
      }
      ctx.strokeStyle = PAPER.antGap;
      ctx.setLineDash([]);
      ctx.stroke();
      ctx.strokeStyle = PAPER.ant;
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.restore();
    },
    move: (ev) => {
      for (const { v, pts } of on)
        for (const ce of eventPoints(ev)) {
          const p = v.toUnits(ce.clientX, ce.clientY);
          if (marquee) pts[1] = [p.x, p.y];
          else {
            const last = pts[pts.length - 1];
            if (Math.hypot(p.x - last[0], p.y - last[1]) * app.zoom >= 1.5) pts.push([p.x, p.y]);
          }
        }
      const first = !v && on.find(marquee ? reached : strokeReached);
      if (first) {
        take(first);
        drag.view = v;
        drag.ownerPage = page;
        showNow(v);
        app.current = page;
        if (uiOf(app.doc).sel.size) setPageSel([], null);
      }
      v?.drawOverlay();
    },
    up: () => {
      selectObject(null);
      if (block) {
        if (!v || app.views.get(page) !== v) return;
        if (app.sel) clearSelection();
        const [[x0, y0], [x1, y1] = [x0, y0]] = pts;
        const area = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
        const gesture = gestureNow();
        return app.selectBlockRange?.(v, area, () => gestureLive(gesture, page));
      }
      const makeFor = ({ v, pts }) => () => {
        const page = v.page, ws = page.workScale, { W, H } = pageWork(page);
        if (!marquee) {
          if (pts.length < 3) return null;
          return clipMask(maskFromPolygons([pts.map(([x, y]) => [x * ws, y * ws])]), W, H);
        }
        if (pts.length < 2) return null;
        const [a, b] = pts;
        const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]), w = Math.abs(b[0] - a[0]), h = Math.abs(b[1] - a[1]);
        if (w * app.zoom < 3 || h * app.zoom < 3) return null;
        return clipMask(maskFromRect(x * ws, y * ws, Math.max(1, w * ws), Math.max(1, h * ws)), W, H);
      };
      const first = candidates.find((c) => c.v === v);
      const choices = known || marquee ? (first ? [first] : []) : [first, ...candidates.filter((c) => c !== first)].filter(Boolean);
      for (const c of choices) {
        if (app.views.get(c.v.page) !== c.v || !reached(c)) continue;
        const make = makeFor(c), mask = make();
        if (!mask) continue;
        const P = c.v.page;
        app.current = P;
        applySelection(P, mask, mode, P._infoDone ? null : make);
        if (!P._infoDone) rasterInfo(P).then(wake, wake);
        return;
      }
      if (mode === 'new') clearSelection();
    },
  });
}

function applySelection(page, m, mode, make = null) {
  const cur = app.sel?.page === page ? app.sel : null, was = cur?.make;
  const join = (a, b) => (mode === 'add' ? combineMasks(a, b, 'add') : mode === 'sub' ? a && combineMasks(a, b, 'sub') : b);
  const out = join(cur?.mask || null, m);
  if (!out) return clearSelection();
  setSelection(page, out, make && (() => join(was ? was() : cur?.mask || null, make())));
}
app.applySelection = applySelection;

async function wandClick(page, u, mode) {
  const ws = page.workScale, ctx = gestureNow(), { wandTol, wandContig } = app.opts;
  const { W, H } = pageWork(page);
  const comp = await workRegion(page, { x: 0, y: 0, w: W, h: H }, { objects: true });
  if (!gestureLive(ctx, page)) return; // a newer gesture, another tab or tool, or the page left meanwhile
  const img = ctxOf(comp).getImageData(0, 0, W, H);
  const m = wandMask(img, u.x * ws, u.y * ws, wandTol, wandContig);
  applySelection(page, m, mode);
}

// Region (work px) around a mask with some margin, clipped to the page.
function marginRect(page, mask, frac = 0.25, min = 10, max = 90) {
  const { W, H } = pageWork(page);
  const m = Math.round(clamp(Math.max(mask.w, mask.h) * frac, min, max));
  const x0 = Math.max(0, mask.x - m), y0 = Math.max(0, mask.y - m);
  const x1 = Math.min(W, mask.x + mask.w + m), y1 = Math.min(H, mask.y + mask.h + m);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// Fill a mask with the surrounding background -> patch layer. (`keep(x, y)`: work pixels it never paints)
async function fillPatch(page, mask, keep = null) {
  const ws = page.workScale;
  const r = keep ? marginRect(page, mask, 0.1, 24, 48) : marginRect(page, mask, 0.6, 24, 220); // (a mark's own pixels: its paper is right beside them)
  const region = await workRegion(page, r);
  const img = ctxOf(region).getImageData(0, 0, r.w, r.h);
  let fill = new Uint8ClampedArray(r.w * r.h);
  for (let y = 0; y < mask.h; y++) {
    const ry = y + mask.y - r.y;
    if (ry < 0 || ry >= r.h) continue;
    for (let x = 0; x < mask.w; x++) {
      const rx = x + mask.x - r.x;
      if (rx >= 0 && rx < r.w) fill[ry * r.w + rx] = mask.data[y * mask.w + x];
    }
  }
  // grow 1px so anti-aliased edges of what was cut don't leave a halo
  const grown = dilate(fill, r.w, r.h, 1);
  for (let i = 0; i < fill.length; i++) fill[i] = keep?.((i % r.w) + r.x, Math.floor(i / r.w) + r.y) ? 0 : Math.max(fill[i], grown[i] > 128 ? 255 : 0);
  let { image, uniform, avoid } = fillHole(img, fill, { asPatch: true, grain: true });
  // textured surroundings (photos): synthesize from nearby patches, unless that
  // invents structure the smooth fill says isn't there
  if (!uniform) {
    const smooth = fillHole(img, fill, { asPatch: true, grain: false }).image;
    const tex = await textureFill(img, fill, { asPatch: true, avoid });
    image = inventedStructure(tex, smooth, fill, r.w, r.h) ? smooth : tex;
  }
  const c = makeCanvas(r.w, r.h);
  ctxOf(c).putImageData(image, 0, 0);
  return atSourceScale(page, { kind: 'patch', id: uid(), x: r.x / ws, y: r.y / ws, w: r.w / ws, h: r.h / ws, canvas: c });
}

// Transparent-background version of a lifted piece, or null for photo-like
// pieces with no clear background (and anything too big to do quickly).
async function cutBackground(canvas, page) {
  if (canvas.width * canvas.height > 12e6) return null;
  const r = await removeBackgroundAsync(canvas).catch(() => null);
  if (!r?.ok) return null;
  // automatic only for document backgrounds: paper (white, cream, scans) or a
  // flat tint (colored box/panel); photos and strong gradients keep their pixels
  // and the panel checkbox can still remove them
  const [R, G, B] = r.bg;
  const paper = 0.299 * R + 0.587 * G + 0.114 * B >= 165 && Math.max(R, G, B) - Math.min(R, G, B) <= 45;
  return paper || r.bgSpread <= 30 ? r.canvas : null;
}
// Pieces are rendered fresh at the finest resolution the content under them
// has: a raster source's own resolution, vector content up to twice the
// page's vector work scale (576 dpi on letter pages, scans included), within
// PIECE_PX pixels (never below work scale for vector content).
const PIECE_PX = 3e6;
function pieceScale(page, rect, n) {
  const ws = page.workScale;
  const cap = rasterScaleAt(page, rect) ?? 2 * page.baseScale;
  return Math.min(cap, Math.max(ws, ws * Math.sqrt(PIECE_PX / Math.max(1, n))));
}
async function selectionPiece({ objects = true } = {}, sel = app.sel) {
  if (sel.make) await selAnalyzed(sel);
  const { page, mask } = sel;
  const ws = page.workScale;
  const rect = { x: mask.x / ws, y: mask.y / ws, w: mask.w / ws, h: mask.h / ws };
  const s = pieceScale(page, rect, mask.w * mask.h);
  const region = sel.bare || Math.abs(s - ws) > 1e-3 ? await areaRegion(page, rect, s, { objects }) : await workRegion(page, mask, { objects });
  return { canvas: maskPicture(region, mask), ...rect };
}

// (`shown`: only to be drawn; a piece's pixels are read)
function maskPicture(region, mask, shown = false) {
  const piece = makeCanvas(region.width, region.height);
  const ctx = shown ? piece.getContext('2d') : ctxOf(piece);
  ctx.drawImage(region, 0, 0);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(maskCanvas(mask), 0, 0, piece.width, piece.height);
  return piece;
}

function paintedSelection(v, rect, mask) {
  const s = Math.min(v.renderedScale, Math.sqrt(PIECE_PX / (rect.w * rect.h)));
  if (!mask || !s) return null;
  const canvas = makeCanvas(rect.w * s, rect.h * s), ctx = canvas.getContext('2d'), z = v.renderedScale;
  ctx.drawImage(v.base, rect.x * z, rect.y * z, rect.w * z, rect.h * z, 0, 0, canvas.width, canvas.height);
  ctx.translate(-rect.x * s, -rect.y * s);
  drawObjects(ctx, v.page, s);
  return { canvas: maskPicture(canvas, mask, true), rect };
}

// Turn the pixel selection into floating objects (cutting a hole unless copy): the text it holds as
// text (lifttext.js; placed text too), everything else as one picture, below it.
function liftSelection(copy, sel = app.sel) {
  return mutate(() => liftSelectionNow(sel, copy), here(sel?.page));
}
// What was lifted, by the object that stands for it (the picture, else its first text):
// { objs, picture (all of it, for the drag), state (the history's, right after its checkpoint) }
const lifts = new WeakMap();
// A picture with nothing on it: one even colour wherever it is opaque.
function isBlank(canvas) {
  const d = ctxOf(canvas).getImageData(0, 0, canvas.width, canvas.height).data, lo = [255, 255, 255], hi = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 250) for (let c = 0; c < 3; c++) {
    if (d[i + c] < lo[c]) lo[c] = d[i + c];
    if (d[i + c] > hi[c]) hi[c] = d[i + c];
  }
  return hi.every((v, c) => v - lo[c] <= 12);
}
// The parts of a selection; nothing on the page changes. { picture: all of it, as the drag shows it;
// piece: its picture object (null: only text in it); texts; patches, taken: what a move puts over and
// takes from the page }. (objects false: only the page's own picture, the scan and the pixel edits;
// placed objects under it stay as they are: a recognized block's move, w5-i r1)
async function selectionParts(sel, copy, { objects = true } = {}) {
  if (sel.make) await selAnalyzed(sel);
  const { page, mask } = sel;
  // captured before objects under it are baked into the page, so they stay sharp too
  const all = await selectionPiece({ objects }, sel);
  // the piece leaves its background behind
  const pieceOf = async (p) => {
    const knocked = await cutBackground(p.canvas, page);
    return { kind: 'image', id: uid(), x: p.x, y: p.y, w: p.w, h: p.h, rot: 0, opacity: 1, canvas: knocked || p.canvas, orig: p.canvas, knock: !!knocked, fromSelection: true };
  };
  const whole = pieceOf(all);
  whole.catch(() => {});
  // (text that can't be taken as text fails the whole: never a picture in its place)
  const text = objects ? await maskText(app, page, mask) : null;
  const held = objects ? textsHeld(page, mask) : new Set();
  if (!text && !held.size) return { picture: await whole, piece: await whole, texts: [], patches: [], taken: held };
  const patches = text?.patches || [];
  // what is left of it without that text
  const bare = { ...page, layers: [...page.layers, ...patches], objects: page.objects.filter((o) => !held.has(o)) };
  const rest = await selectionPiece({ objects }, { page: bare, mask, bare: true });
  const moved = page.objects.filter((o) => held.has(o)).map((o) => (copy ? { ...o, id: uid() } : o));
  return { picture: await whole, piece: isBlank(rest.canvas) ? null : await pieceOf(rest), texts: [...moved, ...(text?.objs || [])], patches, taken: held };
}
async function liftSelectionNow(sel, copy, { objects = true } = {}) {
  if (!sel) throw new Error('Nothing selected');
  if (sel.make) await selAnalyzed(sel);
  const { page, mask } = sel;
  if (!finishEdit()) throw Object.assign(new Error('the open text edit must be finished first'), { refused: 'Finish or cancel the open text edit first.' });
  // everything is made first, on a copy of the page's lists, and lands in one step: a part that
  // fails (the fill, a render) leaves the page, its text included, and the history as they were
  const { picture, piece, texts, patches, taken } = await selectionParts(sel, copy, { objects });
  const next = { ...page, layers: [...page.layers, ...(copy ? [] : patches)], objects: page.objects.filter((o) => copy || !taken.has(o)) };
  if (!copy) {
    if (objects) flattenObjectsIn(next, mask);
    // (only text in it: the page under it is as it is)
    if (piece) next.layers = [...next.layers, await fillPatch(next, mask)];
  }
  const objs = [...(piece ? [piece] : []), ...texts];
  app.history.push();
  lifts.set(objs[0], { objs, picture, state: app.history.stateId });
  page.layers = next.layers;
  page.objects = [...next.objects, ...objs];
  if (app.sel === sel) clearSelection();
  refresh(page);
  return objs[0];
}
app.liftSelection = liftSelection;
// What was lifted together stays together, for a move, an arrow, Duplicate, Copy and Delete, while
// one of it is selected (app.group: { page, ids }, ended by selectObject).
function selectGroup(page, objs, main = objs[0]) {
  app.group = objs.length > 1 ? { page, ids: new Set(objs.map((o) => o.id)) } : null;
  selectObject(page, main);
}
const groupOf = (page, o) => (app.group?.page === page && app.group.ids.has(o.id) ? page.objects.filter((x) => app.group.ids.has(x.id)) : [o]);
function boundsOf(objs) {
  const bs = objs.map(objectBounds), x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y));
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y };
}
const edgeOfAll = (objs) => Math.max(...objs.map(edgeOf));
// the objects' picture at `scale`, as rasterizeObject gives one's
function rasterizeAll(objs, scale) {
  objs = objs.map((o) => (o.kept ? { ...o, kept: null } : o)); // (a scan's words too, not only those redrawn)
  if (objs.length === 1) return rasterizeObject(objs[0], scale);
  const rs = objs.map((o) => rasterizeObject(o, scale)), x = Math.min(...rs.map((r) => r.rect.x)), y = Math.min(...rs.map((r) => r.rect.y));
  const rect = { x, y, w: Math.max(...rs.map((r) => r.rect.x + r.rect.w)) - x, h: Math.max(...rs.map((r) => r.rect.y + r.rect.h)) - y };
  const canvas = makeCanvas(Math.max(1, Math.round(rect.w * scale)), Math.max(1, Math.round(rect.h * scale))), ctx = canvas.getContext('2d');
  for (const r of rs) ctx.drawImage(r.canvas, (r.rect.x - x) * scale, (r.rect.y - y) * scale, r.rect.w * scale, r.rect.h * scale);
  return { canvas, rect };
}

function startSelectionMove(e, hit, copy, click = null) {
  const { page } = hit;
  const view = () => app.views.get(page) || hit.v;
  const u0 = hit.u;
  let lifting = null, lift = null, preview = null, copying = copy;
  const carry = { tab: activeTab, page, id: null, u0 };
  // the move across the pages (features/dragmove.js, w5-i r3): the selection's bounds are the box
  // that snaps (what lies inside them never counts); the lifted piece is the preview once lifted
  const ws = page.workScale, m = app.sel?.page === page ? app.sel.mask : null;
  const r0 = m ? { x: m.x / ws, y: m.y / ws, w: m.w / ws, h: m.h / ws } : { x: u0.x, y: u0.y, w: 0, h: 0 };
  const mv = tabMove(() => {
    const d = moveDrag({
      page, view: view(), box: r0, grab: u0,
      picture: lift ? { canvas: lift.picture.canvas, rect: lift.picture } : (preview ||= paintedSelection(view(), r0, m)),
      hide: (on) => lift && (hideEls(view(), lift.objs, on), view().setWhole((on && !copying) || null)),
    });
    return d;
  });
  const drag = (app.drag = {
    carry,
    move: (ev) => {
      const u = view().toUnits(ev.clientX, ev.clientY);
      if (!lifting && Math.hypot(u.x - u0.x, u.y - u0.y) * app.zoom < GRAB.start) return;
      if (!lifting) {
        lifting = liftSelection((copying = copy || ev.altKey));
        lifting.then((o) => {
          lift = lifts.get(o);
          if (mv.now && app.drag === drag) mv.now.setPicture({ canvas: lift.picture.canvas, rect: lift.picture });
        }, () => {});
      }
      mv.get().frame(ev.clientX, ev.clientY, ev.ctrlKey, ev.shiftKey);
    },
    up: async (ev, h, over) => {
      // what the last frame showed is what lands (r3)
      const shown = !lift && mv.now?.hold(); // (dropped before the lift was in)
      const L = lifting ? carryDrop(mv, carry, r0, ev, over) : null;
      mv.end();
      if (!lifting) return void click?.();
      const { objs, state } = lifts.get(await lifting.finally(() => shown && shown()));
      hideEls(view(), objs, false);
      if (!objs.every((o) => page.objects.some((x) => x.id === o.id))) return; // undone mid-drag
      // released where no page is (the gutter, outside the view): cancelled, the lift goes back (r4)
      if (!L) return void cancelDrag(true, drag);
      // (its place is worked out and checked before anything changes, here or in another document)
      const to = L.page, n = landedAll(to === page ? objs : objs.map((o) => ({ ...o, id: uid() })), r0, L);
      if (!n) return void cancelDrag(true, drag);
      if (to !== page) {
        // landing on another page or file copies it: undo the lift so the
        // original stays where it was, then add the piece where it was dropped
        if (carry.tab.history.stateId === state) carry.tab.history.revertLast();
        else {
          // something else was checkpointed mid-drag; fall back to moving the piece
          carry.tab.history.push();
          page.objects = page.objects.filter((x) => !objs.some((o) => o.id === x.id));
        }
        refresh(page);
        app.history.push();
        to.objects = [...to.objects, ...n];
        refresh(to);
        selectGroup(to, n);
        return renderTabs();
      }
      // saved (or being saved) mid-drag: the move gets its own checkpoint so it
      // never counts as part of what was written
      if (app.history.stateId === app.savedTop || app.history.stateId === app.savingTop) app.history.push();
      for (const o of n) replaceObj(page, o);
      refresh(page);
      selectGroup(page, n);
    },
    cancel: () => mv.end(),
  });
}

async function eraseSelection(sel = app.sel) {
  if (!sel) return;
  if (sel.make) await selAnalyzed(sel);
  const { page, mask } = sel;
  if (!finishEdit()) return;
  const next = { ...page }; // (made first, as a lift: a fill that fails changes nothing)
  flattenObjectsIn(next, mask);
  const layers = [...next.layers, await fillPatch(next, mask)];
  app.history.push();
  page.layers = layers;
  page.objects = next.objects;
  if (app.sel?.page === page && app.sel.mask === mask) clearSelection();
  refresh(page);
}
app.eraseSelection = () => {
  const sel = app.sel;
  return mutate(() => eraseSelection(sel), here(sel.page));
};

// ---------- remove brush ----------
// (inside the edit queue: one step of the history)
async function removeNow(page, m, keep = null) {
  if (!finishEdit()) return;
  const next = { ...page };
  flattenObjectsIn(next, m);
  const layers = [...next.layers, await fillPatch(next, m, keep)];
  app.history.push();
  page.layers = layers;
  page.objects = next.objects;
  refresh(page);
}
// Whole mark (features/erasemark.js): the picture or signature clicked on, else the page's ink there
function markDown({ page, u }) {
  const o = app.markObjectAt(page, u);
  if (o) return o.kind === 'image' ? guard(() => deleteObject({ page, id: o.id }))() : undefined;
  const near = 3 / app.zoom;
  return guard(() => mutate(() => busy('Removing…', () => app.eraseMark.click(page, u, near, removeNow)), here(page)))();
}
app.markObjectAt = (page, u) => hitObject(page, u, (o) => visibleAt(o, u, 4 / app.zoom));
function healDown(e, hit) {
  if (app.opts.eraseMode === 'mark') return markDown(hit);
  const { page, v } = hit;
  const pts = [[hit.u.x, hit.u.y]];
  const r = app.opts.brush;
  app.drag = {
    view: v,
    paint: (ctx, s) => {
      ctx.save();
      ctx.strokeStyle = ctx.fillStyle = PAPER.brush;
      ctx.lineWidth = r * 2 * s;
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * s, y * s) : ctx.moveTo(x * s, y * s)));
      if (pts.length === 1) {
        ctx.arc(pts[0][0] * s, pts[0][1] * s, r * s, 0, Math.PI * 2);
        ctx.fill();
      } else ctx.stroke();
      ctx.restore();
    },
    move: (ev) => {
      for (const ce of eventPoints(ev)) {
        const p = v.toUnits(ce.clientX, ce.clientY);
        pts.push([p.x, p.y]);
      }
      v.drawOverlay();
    },
    up: async () => {
      if (!page._infoDone && !(await analyzedFor(page))) return; // (the stroke is drawn at the work scale)
      const ws = page.workScale;
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const x0 = Math.floor((Math.min(...xs) - r) * ws) - 2, y0 = Math.floor((Math.min(...ys) - r) * ws) - 2;
      const w = Math.ceil((Math.max(...xs) + r) * ws) + 2 - x0, h = Math.ceil((Math.max(...ys) + r) * ws) + 2 - y0;
      const c = makeCanvas(w, h);
      const ctx = ctxOf(c);
      ctx.strokeStyle = ctx.fillStyle = '#000';
      ctx.lineWidth = r * 2 * ws;
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * ws - x0, y * ws - y0) : ctx.moveTo(x * ws - x0, y * ws - y0)));
      if (pts.length === 1) {
        ctx.arc(pts[0][0] * ws - x0, pts[0][1] * ws - y0, r * ws, 0, Math.PI * 2);
        ctx.fill();
      } else ctx.stroke();
      const d = ctx.getImageData(0, 0, w, h).data;
      const data = new Uint8ClampedArray(w * h);
      for (let i = 0; i < data.length; i++) data[i] = d[i * 4 + 3];
      const { W, H } = pageWork(page);
      const m = clipMask({ x: x0, y: y0, w, h, data }, W, H);
      if (!m) return;
      await mutate(() => busy('Removing…', () => removeNow(page, m)), here(page)); // dropped if the page left its document first
    },
  };
  v.drawOverlay();
}

// ---------- text ----------
async function textToolDownNow(e, hit, { press = null, req = newTextRequest() } = {}) {
  const { page, u } = hit;
  // Add Text makes boxes; Edit Text only opens what is there (w5-i: the user's two buttons)
  const add = app.tool === 'addtext';
  // (type-ahead is already taking keys: textToolDown starts it before anything waits)
  if (!page._infoDone && !(await analyzedFor(page))) return;
  const owner = here(page); // the tab and page the click was in, whatever happens while it loads
  const live = () => !req.cancelled;
  const textAt = () => hitObject(page, u, (x) => x.kind === 'text');
  // opening happens in the edit queue, after the click before it finished, and
  // not under a dialog (its keys wait for it) unless something must settle it
  const blocked = () => dialogOpen() && !req.urgent;
  // the object the click just before made, untouched since: this click adds to
  // that same edit (one box, one undo step)
  const burst = (o) => !!req.prev && req.prev.madeId === o.id && req.prev.stateAfter === app.history.stateId;
  const openNow = async (fn) => {
    for (;;) {
      await req.prev?.done;
      await whenP(() => req.cancelled || (!editor.active?.fontRefit && (!dialogOpen() || req.urgent)));
      // (a control outside the page holding the keyboard when the editor opens keeps it:
      // the editor commits at once and gives the focus back, w4-h)
      stolenControl = null;
      const r = await mutate(() => {
        if (!live()) return null;
        if (blocked() || editor.active?.fontRefit) return 'wait';
        return editor.isOpen && commitText() === false ? 'none' : fn();
      }, owner);
      // (the control the editor took the focus from as it opened, captured at that moment,
      // whatever stage the click was in: stolenControl)
      const ctl = stolenControl;
      stolenControl = null;
      if (r === 'wait') continue;
      if (!editor.isOpen || !live() || r === 'none') return r;
      // a newer click is waiting (or the Text tool was left): this one has its
      // keys, it commits now and the focus goes back to the latest click's keys
      const latest = [...pendingText].at(-1) === req;
      if (!latest || !isTextTool() || req.escaped || ctl) {
        req.madeId = editor.active.obj.id;
        req.madeFresh = editor.active.fresh || !!editor.active.amendFresh;
        lastMadeFresh = req.madeFresh ? req.madeId : null;
        commitText();
        req.stateAfter = app.history.stateId;
        if (ctl) ctl.restore();
        else if (!latest && !req.ops.sealed) typeAhead?.ta.focus({ preventScroll: true });
      } else if (!inView(page)) toast(`Text added on page ${app.doc.pages.indexOf(page) + 1}.`);
      return r;
    }
  };
  // Add Text: a click makes a box that grows as you type; a drag, a box of that width
  // that wraps (decided once the button is up)
  const newBoxAt = async () => {
    const box = press ? await press.box() : null;
    const base = app.lastTextStyle || defaultTextStyle(page);
    const { obj } = await newTextLike(page, box ? box.x : u.x, box ? box.y + base.size * 0.9 : u.y, base);
    if (box) Object.assign(obj, withBox({ ...obj, wrap: Math.max(box.w, 2 * base.size) }));
    await openNow(() => {
      if (!app.views.get(page)) return;
      // its turn: an earlier click may have made a text box here meanwhile:
      // open that one, the caret at this click's point (its keys go there)
      if (textAt()) return openTextObject(page, textAt(), req.ops, u, burst(textAt()));
      app.history.push(null, { provisional: true });
      page.objects = [...page.objects, obj];
      refresh(page);
      editor.open(page, editView(page), obj, { fresh: true });
      flushTypeAhead(req.ops);
    });
  };
  // (a click on a text object that was there already: as always, the caret at
  // its end; gone by its turn (an earlier click deleted it), a click on
  // whatever is there now)
  // (an object right under the point, no margin: opened before anything is read; one
  // whose margin only covers the point waits for the page's boxes, textTarget)
  const openObject = async (o0) => openNow(() => { const o = page.objects.find((x) => x.id === o0.id); return o ? openTextObject(page, o, req.ops, u, burst(o)) : 'gone'; });
  const onObject = hitObject(page, u, (x) => x.kind === 'text', add ? undefined : 0);
  if (onObject) {
    const r = await openObject(onObject);
    if (r !== 'gone') return r;
  }
  if (app.textDelay) await busy('Reading text…', () => new Promise((r) => setTimeout(r, app.textDelay))); // tests: a slow load
  if (add) return newBoxAt();
  let model = await busy('Reading text…', () => textModelFor(app, page, { ocr: page.source.type !== 'pdf' }));
  let tgt = live() && textTarget(page, model, u, e.altKey);
  // (it paints text, and none was read: read again before anything takes it for a scan; fleet D)
  if (live() && !tgt && !model.lines.length && !model.ocrDone && paintsText(page)) {
    page._textModel = null;
    model = await busy('Reading text…', () => textModelFor(app, page, { ocr: false }));
    tgt = live() && textTarget(page, model, u, e.altKey);
  }
  // A click on a scan that no line answers recognizes the page: one that wasn't yet, or ink its text
  // misses (a printed stamp or page number over it, words an old layer left out). A miss on a printed
  // page, its marks, pictures and logos too, never does, whenever the click came; only one whose own
  // text could not be read either time.
  const unread = async () => !model.lines.length || ((await rasterInfo(page).catch(() => page)).scan && (await inkNear(page, u)));
  if (live() && !tgt && !model.ocrDone && (await unread()) && live()) {
    model = await busy('Reading text with OCR…', () => textModelFor(app, page, { ocr: true }));
    tgt = live() && textTarget(page, model, u, e.altKey);
  }
  if (tgt?.obj) {
    const r = await openObject(tgt.obj);
    if (r !== 'gone') return r;
  }
  let ln = tgt?.line;
  if (!live() || textGone(page, req.ops)) return;
  // after each wait: the page is still here and nobody took these lines
  // meanwhile (a second click on the same paragraph)
  const holds = (lines) => app.doc?.pages.includes(page) && app.views.get(page) && !lines.some((l) => isConsumed(page, l));
  if (ln) {
    // its turn: what is under the click point now (an earlier click may have
    // made it an object), and the untouched lines around it: a line taken by
    // an earlier edit, erased or covered is a boundary (none of its words come
    // back, and the paragraph never reaches past it)
    await openNow(async () => {
      // (an earlier click made it an object while this one waited: the caret at this click's point)
      const now = textTarget(page, model, u, e.altKey);
      if (now?.obj) return openTextObject(page, now.obj, req.ops, u, burst(now.obj));
      const at = now?.line, lines = at && editableRun(page, at, e.altKey);
      // (no editable text here any more: Edit Text makes nothing, w5-i; what was typed for
      // this click is dropped)
      if (!lines) return req.ops.splice(0), clearSelection(), 'none';
      if (!holds(lines)) return 'none';
      app.history.push(null, { provisional: true });
      try {
        const { patches, obj } = await busy('Matching the font…', async () => (app.textMatchDelay && (await new Promise((r) => setTimeout(r, app.textMatchDelay))), buildTextEdit(page, lines, e.altKey ? null : at))); // (tests: a slow match)
        if (!live() || !holds(lines)) return app.history.revertLast();
        // a dialog opened while the font was matched: wait for it, then again
        if (blocked()) return app.history.revertLast(), 'wait';
        page.layers = [...page.layers, ...patches];
        page.objects = [...page.objects, obj];
        refresh(page);
        editor.open(page, editView(page), obj, { source: new Set(patches) });
        caretAt(page, u); // (the caret where the click was, as in Acrobat; its keys go there)
        flushTypeAhead(req.ops);
      } catch (err) {
        app.history.revertLast();
        throw err;
      }
    });
    return;
  }
  // (Edit Text, nothing under the click: nothing is made, w5-i; keys typed while it was read
  // go; a pixel selection ends, r1)
  req.ops.splice(0);
  if (live()) clearSelection();
}
// A Text tool press: follows its pointer until it comes up, showing the box
// being dragged out. box() resolves when the button is up: null for a click,
// else the dragged rectangle (page units, at least 6 CSS px wide).
// cancelled(): Escape, a pointer cancel or a move with no button down (a release we never
// saw) ended the press: no box is made, and the release, when it comes, does nothing.
function trackPress(e, hit, cancelled = () => {}) {
  const { v, u } = hit, id = e.pointerId;
  // (the frame only shows once the press is known to make a new box, not
  // while it may still turn out to be a click on text)
  let last = u, done = false, frame = null, resolve, showing = false;
  const up = new Promise((r) => (resolve = r));
  // (while the button is down no hover is made, and drawing a box out counts as a drag)
  textPressing = true;
  clearTextHover();
  const rect = () => ({ x: Math.min(u.x, last.x), y: Math.min(u.y, last.y), w: Math.abs(last.x - u.x), h: Math.abs(last.y - u.y) });
  const dragged = () => Math.abs(last.x - u.x) * app.zoom >= 6;
  const move = (ev) => {
    if (ev.pointerId !== id || done) return;
    if (ev.type === 'pointermove' && !(ev.buttons & 1)) return lost(ev); // (the release was missed, or is right behind)
    if (ev.clientX != null) last = v.toUnits(ev.clientX, ev.clientY);
    if (!showing || !dragged() || !v.inner.isConnected) return;
    if (!frame) emit('drag', { page: v.page, textBox: true });
    frame ||= v.inner.appendChild(Object.assign(document.createElement('div'), { className: 'text-drag-box' }));
    const r = rect();
    Object.assign(frame.style, { left: r.x * app.zoom + 'px', top: r.y * app.zoom + 'px', width: r.w * app.zoom + 'px', height: Math.max(r.h, 1) * app.zoom + 'px' });
  };
  const end = (ev) => {
    if (ev && ev.pointerId !== id) return;
    if (ev?.type === 'pointercancel') return cancel();
    if (ev?.type === 'pointerup') move(ev);
    stop();
  };
  const cancel = () => {
    if (done) return;
    last = u;
    cancelled();
    stop();
  };
  const onKey = (ev) => ev.key === 'Escape' && !done && (ev.preventDefault(), ev.stopImmediatePropagation(), cancel());
  const lost = (ev) => ev.pointerId === id && lostRelease(ev, stop, cancel); // (as a pointer cancel)
  const stop = () => {
    if (done) return;
    done = true;
    textPressing = false;
    if (frame) emit('drag', null);
    frame?.remove();
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', end, true);
    window.removeEventListener('pointercancel', end, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('lostpointercapture', lost, true);
    resolve();
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end, true);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('lostpointercapture', lost, true);
  // (a press whose button is no longer down when we look is over)
  if (!(e.buttons & 1)) stop();
  return {
    stop,
    box: async () => {
      showing = true;
      if (!done) move({ pointerId: id });
      await up;
      return dragged() ? rect() : null;
    },
  };
}

// The Text tool resting over a page warms its text (see warmText), and the
// paragraph or text object under the pointer gets its box outlined before
// the click, from the page's text model (only pages the tool rested on have
// one: nothing is computed for pages off screen).
let textHoverTimer = 0, hoverBox = null, lastHover = null, textPressing = false;
let hoverAlt = false;
function textHover(hit, alt = hoverAlt) {
  clearTimeout(textHoverTimer);
  const page = hit.page;
  lastHover = hit;
  hoverAlt = alt;
  showTextHover(hit);
  textHoverTimer = setTimeout(() => {
    if (lastHover !== hit || !isTextTool() || app.drag || !app.doc?.pages.includes(page) || !hit.v.inner.isConnected) return;
    warmText(app, page)?.then(() => lastHover === hit && showTextHover(hit));
  }, 120);
}
function showTextHover(hit) {
  const { page, u, v } = hit;
  let r = null;
  if (isTextTool() && !app.drag && app.doc?.pages.includes(page) && v.inner.isConnected) {
    // exactly what a click here would open (nothing, if it would open nothing; with Add Text
    // only a text object opens, anywhere else a click makes a new box, w5-i)
    const ed = editor.active, ao = app.tool === 'addtext' && hitObject(page, u, (x) => x.kind === 'text');
    const t = app.tool === 'addtext' ? ao && { obj: ao } : textTarget(page, freshModel(page), u, hoverAlt);
    if (t?.obj) r = ed?.obj.id === t.obj.id ? null : objectBounds(t.obj);
    else if (t?.line) {
      const run = editableRun(page, t.line, hoverAlt);
      if (run) r = linesBox(run);
    }
  }
  if (!r) return hideTextHover();
  hoverBox ||= el('div', 'text-hover');
  if (hoverBox.parentNode !== v.inner) v.inner.appendChild(hoverBox);
  const z = app.zoom, pad = 2 / z;
  Object.assign(hoverBox.style, { left: (r.x - pad) * z + 'px', top: (r.y - pad) * z + 'px', width: (r.w + 2 * pad) * z + 'px', height: (r.h + 2 * pad) * z + 'px' });
  hoverBox.hidden = false;
}
// The hover comes only from a pointer move, as in the release. Anything that can change
// what lies under a resting pointer only clears it (every registry event, a viewport
// scroll, a relayout, the editor opening or closing, any key pressed or released but ⌥, a
// paste, a tool change); it comes back with the next pointer move. (w4-h: a
// hover recomputed for a resting pointer could show where a press does something else.)
// page: a model was installed for it. That changes nothing under the pointer: a hover the
// pointer's last move made on that page (every other change has cleared it already) is
// drawn again from the new model at the same point, as the release does when its warm-up
// has read the page; a cleared hover stays cleared.
function clearTextHover(page) {
  if (!page) return textHoverOff();
  if (lastHover?.page === page) showTextHover(lastHover);
}
app.clearTextHover = clearTextHover;
for (const type of ['keydown', 'keyup', 'paste']) window.addEventListener(type, (e) => e.key !== 'Alt' && clearTextHover(), true);
// ⌥ changes what a click opens (one line): the outline follows the key (as released: the
// hover the pointer made, at the same point; a scroll or any change has cleared it already)
for (const type of ['keydown', 'keyup']) window.addEventListener(type, (e) => {
  if (e.key !== 'Alt' || !lastHover || !isTextTool()) return;
  hoverAlt = type === 'keydown';
  showTextHover(lastHover);
}, true);
// Is the element under client point (x, y) the page's own surface, what a press there
// hands to the tool? Not the open editor or its handles (.text-box), not a selection's
// handles (data-h: the press resizes; the .handles layer itself is page), and not anything over or beside the
// pages (a dialog, a menu, the Find bar, the sidebar: outside #viewport or no .page).
function pageSurfaceAt(x, y) {
  const el = document.elementFromPoint(x, y);
  return !!el && viewport.contains(el) && !!el.closest('.page') && !el.closest('.text-box, [data-h]');
}
// (and what a Text click at a point opens, in the click's order: { obj } or { run } (the
// lines), or null)
app.textHitAt = (page, u, alt = false) => {
  const t = textTarget(page, freshModel(page), u, alt);
  if (t?.obj) return { obj: t.obj };
  const run = t?.line && editableRun(page, t.line, alt);
  return run ? { run } : null;
};
// What a Text click at page point u opens, in one order for the click and the hover: a
// text object right under the point (no margin); an editable line under the point or the
// nearest line of the boxes that contain it (hitBlock); only then a text object's outside
// margin, then a line's. { obj }, { line } or null. model: the page's text model, or null.
function textTarget(page, model, u, alt) {
  const isText = (x) => x.kind === 'text';
  const on = hitObject(page, u, isText, 0);
  if (on) return { obj: on };
  const near = () => hitObject(page, u, isText);
  const line = model && hitBlock(page, model, u.x, u.y, alt, 3 / app.zoom, 2 / app.zoom, near);
  if (line) return { line };
  const o = near();
  return o ? { obj: o } : null;
}
function onOpenText(e, hit) {
  const a = editor.active;
  if (!a || a.page !== hit.page || !editor.onBox(e.clientX, e.clientY)) return false;
  const o = app.tool === 'addtext' ? hitObject(hit.page, hit.u, (x) => x.kind === 'text') : textTarget(hit.page, freshModel(hit.page), hit.u, e.altKey)?.obj;
  return o?.id === a.obj.id;
}
// An editor's handles and outline can cross nearby text. A drag still moves or resizes
// the open box. A click there can open the other text.
app.openOtherTextAt = (e, a) => {
  if (app.tool !== 'text' || editor.active !== a) return;
  const hit = pagePoint(e);
  if (!hit || hit.page !== a.page) return;
  const t = textTarget(hit.page, freshModel(hit.page), hit.u, e.altKey);
  if (!t || t.obj?.id === a.obj.id) return;
  if (!a.fontRefit && commitText() === false) return false;
  app.current = hit.page;
  viewport.focus({ preventScroll: true });
  return textToolDown(e, hit, { released: true });
};
function hideTextHover() {
  if (hoverBox) hoverBox.hidden = true;
}
function textHoverOff() {
  clearTimeout(textHoverTimer);
  lastHover = null;
  hideTextHover();
}
viewport.addEventListener('pointerleave', textHoverOff);
// ⌥ changes what a click opens (one line): the outline follows the key
viewport.addEventListener('scroll', () => {
  clearTimeout(textHoverTimer);
  lastHover = null;
  hideTextHover();
}, { passive: true });

// spelling is checked in the text editor only (it sets its own spellcheck)
document.documentElement.spellcheck = false;

// Text boxes that run past their page's edge (the file keeps the text, but a
// reader shows only what is on the page): a line for the save message.
function offPageText(doc) {
  const out = doc.pages.map((p, i) => p.objects.some((o) => o.kind === 'text' && textOffPage(p, o)) && i + 1).filter(Boolean);
  return out.length ? [`Text runs past the edge of page${out.length > 1 ? 's' : ''} ${out.join(', ')}: make the box or the type smaller to show all of it.`] : [];
}
function textOffPage(p, o) {
  const b = objectBounds(o);
  return b.x < -0.5 || b.y < -0.5 || b.x + b.w > p.width + 0.5 || b.y + b.h > p.height + 0.5;
}
app.textOffPage = textOffPage;

// The first text click should already be warm: the PDF's edit copy opens in
// idle time after a document opens with the Text tool chosen (nothing else is
// kept for a document whose text is never edited), and choosing the Text tool
// reads the current page (which opens the copy). (integ: the copy is a second
// parse of the file, ~150 MB more for a 120 MB packet, so a document opened
// with another tool doesn't get one until the Text tool is chosen; a-perf's
// memory budget, p111.)
function warmEditCopy(doc) {
  if (!isTextTool()) return;
  const page = doc?.pages.find((p) => p.source.type === 'pdf');
  if (page) requestIdleCallback(() => app.doc === doc && editPage(page).catch(() => {}), { timeout: 3000 });
}
function textToolChosen(t) {
  if (t === app.tool) return;
  if (!isTextTool(t)) {
    for (const r of pendingText) if (!r.ops.length) r.cancelled = true; // ones with keys still open
    clearTimeout(textHoverTimer);
    return hideTextHover();
  }
  const page = app.current;
  if (page) requestIdleCallback(() => isTextTool() && app.doc?.pages.includes(page) && warmText(app, page), { timeout: 1000 });
}

// Move tool: a text object's side handles set its wrap width. A paragraph
// re-wraps; a box of fixed lines turns a line end into a wrap where the next
// line's first word now fits. A provisional drag: the new layout is shown
// over the page while the button is down (the document is unchanged) and
// committed on release, one undo step; a cancel just drops the preview.
// (target { page, id }: the Move tool's selected object, or a block the Text tools selected,
// whose `done(page, result)` follows the commit instead of the Move tool's selection, w5-i)
// The width of a text box: `side` ('w', 'e') dragged moves that edge, the text re-wrapped live, the
// other edge stays; one undo step at the release. target: { page, id }, a text object; or src, for a
// block of the page's own lines: { box, load(): Promise<{ obj, patches }> (what opening it takes, not
// yet on the page), cover(on), commit(result, built) }.
function startWrapDrag(e, hit, side, target, done = (page, r) => selectObject(page, r), src = null) {
  const page = target.page, v = app.views.get(page);
  let o = src ? null : getObj(target), built = null, k = null;
  if (!v || (!src && !o)) return;
  const g = src || !o.rot ? startGuides(page, v, src ? src.box : objectBounds(o), new Set(o ? [o.id] : [])) : null; // (guides: the moving side snaps)
  const lines = edgeLines();
  const u0 = hit.u, rec = o && v.objEls.get(o.id);
  const know = () => {
    const w = asWrapped(o), W0 = w.wrap, L0 = w.align === 'right' ? w.ax - W0 : w.align === 'center' ? w.ax - W0 / 2 : w.ax;
    k = { L0, R0: L0 + W0, minW: 3 * (primaryStyle(o).size || 10), x0: objLocal(o, u0).x, at0: anchorOf(o) };
  };
  if (o) know();
  let result = null, frame = 0, last = null, preview = null, moved = false, over = false;
  const show = () => {
    frame = 0;
    const u = v.toUnits(last.clientX, last.clientY);
    if (!o) {
      // (the block's text isn't read yet: its box's edge)
      const b = { ...src.box };
      let x = side === 'e' ? b.x + b.w + u.x - u0.x : b.x + u.x - u0.x;
      if (g) x += g.edges([x], [], last).dx;
      if (side === 'e') b.w = Math.max(4, x - b.x);
      else (b.w = Math.max(4, b.x + b.w - x)), (b.x = src.box.x + src.box.w - b.w);
      return lines.place(v, b, g?.hits(b, last, [side === 'w' ? 'l' : 'r']), true);
    }
    let x = (side === 'e' ? k.R0 : k.L0) + objLocal(o, u).x - k.x0;
    if (g) x += g.edges([x], [], last).dx;
    const lim = (x) => limits(side, x, x, { ...k, page: o.rot ? null : page, zoom: app.zoom });
    const floor = o.rot ? Infinity : Math.max(page.height, objectBounds(o).y + objectBounds(o).h) + 0.01, fits = (r) => r.y + r.h <= floor;
    let [L, R] = lim(x);
    let next = rewrapped(o, L, R, k.at0);
    if (!fits(next)) {
      // (narrower makes it taller: the narrowest width whose text still ends on the page)
      let good = side === 'e' ? k.R0 : k.L0, bad = x;
      for (let i = 0; i < 8; i++) {
        const m = (good + bad) / 2, [l, r] = lim(m);
        if (fits(rewrapped(o, l, r, k.at0))) good = m;
        else bad = m;
      }
      [L, R] = lim(good);
      next = rewrapped(o, L, R, k.at0);
    }
    result = next;
    const b = o.rot ? objectBounds(result) : { x: L, y: result.y, w: R - L, h: result.h };
    lines.place(v, b, g?.hits(b, last, [side === 'w' ? 'l' : 'r']), true); // (snapped: only the edge, as it ends up, r1)
    if (rec) rec.el.style.visibility = 'hidden';
    src?.cover(true);
    v.setWhole(o.id);
    preview?.remove();
    const z = app.zoom, { canvas, rect } = rasterizeObject(result, z * dpr());
    // (its own copy: a cached bitmap stays with its element)
    preview = canvas.cloneNode();
    preview.getContext('2d').drawImage(canvas, 0, 0);
    preview.className = 'wrap-preview';
    Object.assign(preview.style, { position: 'absolute', left: rect.x * z + 'px', top: rect.y * z + 'px', width: rect.w * z + 'px', height: rect.h * z + 'px', pointerEvents: 'none' });
    v.objs.appendChild(preview);
    if (v.selBox) Object.assign(v.selBox.style, { left: result.x * z + 'px', top: result.y * z + 'px', width: result.w * z + 'px', height: result.h * z + 'px' });
  };
  const clear = () => {
    over = true;
    cancelAnimationFrame(frame);
    lines.end();
    g?.end();
    preview?.remove();
    src?.cover(false);
    if (rec) rec.el.style.visibility = '';
    v.setWhole(null);
  };
  const loaded = src && src.load().then((b) => {
    (built = b), (o = b.obj);
    know();
    if (moved && !over) frame ||= requestAnimationFrame(show);
  });
  loaded?.catch((err) => !over && (cancelDrag(), fail(err)));
  const d = (app.drag = {
    ...(src ? { page } : {}),
    move: (ev) => {
      const u = v.toUnits(ev.clientX, ev.clientY);
      if (!moved && Math.abs((o ? objLocal(o, u).x - objLocal(o, u0).x : u.x - u0.x)) * app.zoom < GRAB.start) return; // (a click changes nothing)
      moved = true;
      last = { clientX: ev.clientX, clientY: ev.clientY, ctrlKey: ev.ctrlKey };
      frame ||= requestAnimationFrame(show);
    },
    up: async () => {
      if (!moved) return clear();
      if (frame && o) show(); // the last move, not yet shown
      const late = src && !o;
      clear();
      if (late) {
        await loaded;
        show();
        clear();
      }
      if (!result) return;
      if (!o.rot) {
        const b = objectBounds(o), x = Math.min(b.x, result.x); // (down the page: `fits`)
        assertOnPage(page, result, { from: { x, w: b.x + b.w - x, y: result.y, h: result.h } });
      }
      if (src) return src.commit(result, built);
      if (!page.objects.some((x) => x.id === o.id)) return;
      app.history.push();
      replaceObj(page, result);
      refresh(page);
      done(page, result);
    },
    cancel: clear,
  });
  void d;
}
// `o` re-wrapped between L and R (its own frame); its first baseline only
// moves along itself (a turned box turns about its new centre)
function rewrapped(o, L, R, at0) {
  const w = asWrapped(o), ax = o.align === 'right' ? R : o.align === 'center' ? (L + R) / 2 : L;
  const n = { ...w, ax, wrap: wrapAt(o, R - L) };
  // (hard lines stay hard; each paragraph wraps within the limits, its indent from the left kept)
  n.lines = w.lines.map(({ inset, ...l }) => (inset ? { ...l, ...((x) => (x ? { inset: x } : {}))(insetAt(inset, w.wrap, R - L)) } : l));
  n.lines = mapLines(o.lines, reflowLines(n)); // (lines that still start at the same word keep their own place, w5-i r3)
  const d = ax - o.ax, a = ((o.rot || 0) * Math.PI) / 180;
  return keepAnchor(withBox(n), { x: at0.x + d * Math.cos(a), y: at0.y + d * Math.sin(a) });
}

// The page of a text click left the document while its text loaded (deleted,
// undone): nothing opens and what was typed meanwhile is dropped, with a message.
function textGone(page, ops = typeAhead?.ops) {
  if (app.doc?.pages.includes(page)) return false;
  const typed = ops?.splice(0).length;
  toast(`That page was removed while its text loaded${typed ? '; what you typed was not applied' : ''}.`, 4200);
  return true;
}
// The page view an edit opens in: it must hold its layers (a page that was
// never on screen is brought into the render window, and the editor pins it).
function editView(page) {
  ensureChunk(page);
  const v = app.views.get(page);
  if (v && !v.visible) setVisible(v, true);
  return v;
}

// Typing while the text loads ("Reading text…", "Matching the font…"): a
// hidden field takes the keys, paste, IME input and caret moves as an ordered
// list of edits (it stays empty itself) and they're replayed on the text once
// the editor opens, so they act on the existing text just like after loading.
let typeAhead = null;
// A control outside the page holding the keyboard: a page field, the Find bar, a sidebar
// input, a dialog's field or button, a toolbar button. The Text tool's waiting clicks and
// their type-ahead belong to the page: when such a control takes the focus, as when another
// command starts, a waiting click with no keys is cancelled and one with keys commits as
// soon as it opens, without taking the focus (the dialogs' rule; Escape's too). (w4-h)
// The focused control as it is now (its value and selection), and a restore() that puts it
// back exactly: the focus, the value (announced by an input event, so a field's draft
// follows) and the selection. For a commit made in the background (sealPendingText).
function keepControl(el = document.activeElement) {
  // (a control with its own state, a page field's DRAFT: it snapshots and puts back itself)
  const own = el._keepState?.();
  if (own) return { el, restore: own };
  const value = 'value' in el ? el.value : null;
  let s0 = null, s1 = null, dir = 'none';
  try { (s0 = el.selectionStart), (s1 = el.selectionEnd), (dir = el.selectionDirection || 'none'); } catch {}
  return {
    el,
    restore() {
      if (!el.isConnected) return;
      el.focus({ preventScroll: true });
      if (value != null && el.value !== value) {
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
      try { if (s0 != null) el.setSelectionRange(s0, s1, dir); } catch {}
    },
  };
}
// The moment the text editor takes the focus from a control outside the page (a sealed
// click's editor opening in the background), that control's state is kept, before its own
// blur handlers run (capture phase): the commit puts it back (openNow). A control the user
// leaves by their own action loses an unfinished draft, as any field does.
let stolenControl = null;
document.addEventListener('blur', (e) => {
  if (outsideControl(e.target) && e.relatedTarget?.closest?.('.text-editor')) stolenControl = keepControl(e.target);
}, true);
function outsideControl(el = document.activeElement) {
  if (!el || el === document.body || el === viewport || el === typeAhead?.ta || el.closest('.text-editor, .text-box')) return false;
  return el.matches('input, textarea, select, button, [contenteditable="true"]') || !!el.closest('.modal-bg');
}
// Seal on leaving the page: the moment a press lands outside the pages (a toolbar control,
// the sidebar, the panel, a menu), the focus moves into a control outside them, or a command
// comes from the menu bar, every waiting click's keys are closed: one without keys is
// cancelled; one with keys opens (off screen if need be), takes its keys at its click point,
// commits, and leaves the focused control as it was (focus, value, selection). No later
// key goes into it, whatever has the focus. Under a dialog the released rule stays: a click
// with keys waits for it and opens afterwards (the dialog owns the keyboard meanwhile).
function sealPendingText(dialog = false) {
  for (const r of pendingText) {
    if (!r.ops.length) r.cancelled = true;
    else if (!dialog) (r.escaped = true), (r.ops.sealed = true);
  }
  wake();
}
document.addEventListener('focusin', (e) => outsideControl(e.target) && sealPendingText(!!e.target.closest('.modal-bg')));
// (a press seals unless it lands on a page's own surface, where it is a new Text click:
// the gutter, the gaps between pages and the scrollbar seal too)
window.addEventListener('pointerdown', (e) => pendingText.size && !e.target.closest?.('[data-keep]') && !(viewport.contains(e.target) && e.target.closest?.('.page')) && sealPendingText(!!e.target.closest?.('.modal-bg')), true);
function startTypeAhead(buf = []) {
  if (!typeAhead) {
    const ta = document.createElement('textarea');
    ta.className = 'type-ahead';
    Object.assign(ta.style, { position: 'fixed', left: '-200px', top: '0', width: '100px', height: '20px', opacity: 0 });
    document.body.appendChild(ta);
    // the keys go to the buffer of the latest click (typeAhead.buf)
    const ops = { push: (op) => !typeAhead.buf.sealed && typeAhead.buf.push(op) }; // (sealed: sealPendingText)
    ta.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      // Escape while clicks load: the ones nothing was typed for open nothing
      // (and one that has keys commits as soon as it opens)
      if (e.key === 'Escape') for (const r of pendingText) if (!r.ops.length) r.cancelled = true; else r.escaped = true;
      const op = typeAheadOp(e);
      if (!op) return;
      e.preventDefault();
      if (!op.swallow) ops.push(op);
    });
    ta.addEventListener('paste', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const text = app.hiddenMode ? app.testClip.text : e.clipboardData?.getData('text/plain');
      if (text) ops.push({ paste: text, clip: app.textClip ?? null });
    });
    ta.addEventListener('beforeinput', (e) => {
      const t = e.inputType;
      if (t === 'insertCompositionText') return; // the IME shows it here until compositionend
      e.preventDefault();
      if (t.startsWith('delete')) ops.push({ back: t.includes('Backward'), unit: t.includes('Word') ? 'word' : t.includes('Line') ? 'lineboundary' : 'character' });
      else {
        const text = e.data ?? e.dataTransfer?.getData('text/plain') ?? (/Line|Paragraph/.test(t) ? '\n' : '');
        if (text) ops.push({ text });
      }
    });
    // text that got in without a beforeinput (execCommand, as test pastes do)
    ta.addEventListener('input', (e) => {
      if (e.isComposing || !ta.value) return;
      ops.push({ text: ta.value });
      ta.value = '';
    });
    ta.addEventListener('compositionend', (e) => {
      if (e.data) ops.push({ text: e.data });
      ta.value = '';
    });
    typeAhead = { ta, depth: 0, buf };
  }
  typeAhead.buf = buf;
  typeAhead.depth++;
  const ta = typeAhead.ta;
  ta.focus({ preventScroll: true });
  // again once the click that started it has moved focus to the page
  setTimeout(() => typeAhead?.ta === ta && !editor.isOpen && ta.focus({ preventScroll: true }));
  return buf;
}
// What a key does to a contentEditable (Chromium on macOS, measured): caret
// moves and selections for Selection.modify, deletes, select all. Keys with
// no effect there (PageUp/PageDown, ⌘Home/End, ⌃↑/↓, ⌘Delete) are swallowed,
// and so is any other ⌃ combination or modified navigation/editing key not
// listed here (⌃T transpose, ⌃O open line, ⌃Y yank: not replayed, a known
// limit). ⌥ with a letter types a character, other ⌘ keys go to the menu.
const ARROWS = { ArrowLeft: ['backward', 'character'], ArrowRight: ['forward', 'character'], ArrowUp: ['backward', 'line'], ArrowDown: ['forward', 'line'] };
const EMACS = { a: ['backward', 'paragraphboundary'], e: ['forward', 'paragraphboundary'], b: ['backward', 'character'], f: ['forward', 'character'], p: ['backward', 'line'], n: ['forward', 'line'] };
const EDIT_KEYS = /^(Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown|Backspace|Delete)$/;
const SWALLOW = { swallow: true };
function typeAheadOp(e) {
  const nav = e.shiftKey ? 'extend' : 'move', k = e.key, low = k.toLowerCase();
  if (e.ctrlKey && !e.metaKey && !e.altKey) {
    if (EMACS[low]) return { nav, dir: EMACS[low][0], unit: EMACS[low][1] };
    if (low === 'h' || low === 'd') return { back: low === 'h', unit: 'character' };
    if (low === 'k') return { back: false, unit: 'paragraphboundary' };
    if (k === 'ArrowLeft' || k === 'ArrowRight') return { nav, dir: k === 'ArrowLeft' ? 'backward' : 'forward', unit: 'lineboundary' };
    return SWALLOW;
  }
  if (e.metaKey && !e.ctrlKey && low === 'a') return { selectAll: true };
  if (!EDIT_KEYS.test(k)) return e.ctrlKey ? SWALLOW : null;
  if (e.ctrlKey) return SWALLOW;
  // Home/End go to the line's ends; with ⇧ they select to the document's;
  // PageUp/PageDown only select (with ⇧) to the document's ends
  if (k === 'Home' || k === 'End' || k === 'PageUp' || k === 'PageDown') {
    const dir = k === 'Home' || k === 'PageUp' ? 'backward' : 'forward';
    if (e.metaKey || e.altKey || (!e.shiftKey && k.startsWith('Page'))) return SWALLOW;
    return { nav, dir, unit: e.shiftKey ? 'documentboundary' : 'lineboundary' };
  }
  if (ARROWS[k]) {
    let [dir, unit] = ARROWS[k];
    if (e.metaKey && e.altKey) return SWALLOW;
    if (e.metaKey) unit = unit === 'line' ? 'documentboundary' : 'lineboundary';
    else if (e.altKey) unit = unit === 'line' ? (e.shiftKey ? 'paragraph' : 'paragraphboundary') : 'word';
    return { nav, dir, unit };
  }
  // Backspace / Delete; ⌘Delete does nothing natively
  if (k === 'Delete' && e.metaKey) return SWALLOW;
  if (e.metaKey && e.altKey) return SWALLOW;
  return { back: k === 'Backspace', unit: e.altKey ? 'word' : e.metaKey ? 'lineboundary' : 'character' };
}
// The keys typed for one click, replayed in the editor that just opened for it
// (focused, the selection in it). The view stays where the user is: an
// editor on a page scrolled away doesn't bring it back.
function flushTypeAhead(ops) {
  if (!editor.isOpen || !ops) return;
  const ta = typeAhead?.ta;
  if (ta?.value && typeAhead.buf === ops) ops.push({ text: ta.value }); // a composition the editor's focus ended
  if (ta && typeAhead.buf === ops) ta.value = '';
  const scroll = [viewport.scrollLeft, viewport.scrollTop];
  try {
    replayKeys(ops);
  } finally {
    [viewport.scrollLeft, viewport.scrollTop] = scroll;
  }
}
const inView = (page) => {
  const r = app.views.get(page)?.el.getBoundingClientRect(), v = viewport.getBoundingClientRect();
  return !!r && r.bottom > v.top && r.top < v.bottom;
};
function replayKeys(ops) {
  editor.refocus();
  editor.step('keys');
  editor.endStep();
  const sel = getSelection();
  for (const op of ops.splice(0)) {
    if (op.paste) {
      editor.pasteText(op.paste, op.clip);
      continue;
    }
    if (op.text) {
      editor.typeText(op.text);
      continue;
    }
    if (op.nav) {
      sel.modify(op.nav, op.dir, op.unit);
      continue;
    }
    if (op.selectAll) {
      document.execCommand('selectAll');
      continue;
    }
    // nothing to delete (forward at the end) is nothing
    if (sel.isCollapsed) sel.modify('extend', op.back ? 'backward' : 'forward', op.unit);
    if (!sel.isCollapsed) document.execCommand('delete');
  }
}
function endTypeAhead() {
  if (!typeAhead || --typeAhead.depth > 0) return;
  const { ta } = typeAhead;
  typeAhead = null;
  if (document.activeElement === ta) viewport.focus({ preventScroll: true });
  ta.remove();
}

// does the PDF page paint text of its own (its analysis, which the click has waited for: not an
// invisible layer, not an annotation's)?
const paintsText = (page) => page.source.type === 'pdf' && page.vectorText?.length > 0;
async function inkNear(page, u) {
  const ws = page.workScale;
  const rad = 10 * ws * (page.source.type === 'image' ? 1 / ws : 1);
  const r = { x: Math.max(0, Math.round(u.x * ws - rad)), y: Math.max(0, Math.round(u.y * ws - rad)), w: Math.round(rad * 2), h: Math.round(rad * 2) };
  const c = await workRegion(page, r);
  const d = ctxOf(c).getImageData(0, 0, r.w, r.h).data;
  let min = 255, max = 0;
  for (let i = 0; i < d.length; i += 4) {
    const l = (d[i] + d[i + 1] + d[i + 2]) / 3;
    if (l < min) min = l;
    if (l > max) max = l;
  }
  return max - min > 60;
}

// New text on raster content looks like the scan around it (resolution,
// blur, grain, ink tone unless a color was chosen), so it isn't pasted on.
async function newTextLike(page, x, y, base) {
  const look = await scanLook(page, { x, y }, base);
  const style = look.color && base.color === '#000000' ? { ...base, color: look.color } : base;
  const obj = newTextObject(x, y, style);
  Object.assign(obj, { rasterScale: look.rasterScale ?? null, softness: look.softness || 0, texture: look.texture ?? null, bilevel: look.bilevel ?? null, ...(look.grid && { grid: look.grid, gridAligned: look.gridAligned, rag: look.rag }) });
  return { obj, style };
}

function defaultTextStyle(page) {
  const size = page.source.type === 'image' ? Math.max(14, page.width / 50) : 12;
  return { ...familyStyle('Helvetica'), size, color: '#000000' };
}

// Its checkpoint is an edit: it waits for earlier edits (the keys typed meanwhile wait in
// the type-ahead), so Cancel Text only ever rolls back the text edit itself.
// (in the queue) the editor on a text object as it is now
// (the box an amending click continues was made new by the click before it)
let lastMadeFresh = null;
const req0Fresh = (id) => lastMadeFresh === id;
function openTextObject(page, o, ops, at = null, amend = false) {
  const cur = o && page.objects.find((x) => x.id === o.id);
  if (!cur || !app.views.get(page)) return;
  // (amend: it continues the edit before it, under that edit's checkpoint)
  if (!amend) app.history.push(null, { provisional: true });
  selectObject(null);
  editor.open(page, app.views.get(page), { ...cur, original: JSON.stringify(cur.lines) });
  if (amend) Object.assign(editor.active, { amend: true, amendFrom: cur, amendFresh: !!req0Fresh(o.id) });
  if (at) caretAt(page, at, amend); // the caret where the click was (its keys go there)
  flushTypeAhead(ops);
}
// The open editor's caret at page point `at`: the nearest place in its text (a point in
// blank space inside the box: the end of the nearest line). Stays where the editor put it
// when the point isn't on the editor.
function caretAt(page, at, always = false) {
  const v = app.views.get(page), el = editor.active?.el;
  // (textCaretAtEnd: scenarios written for the caret at the end; a click into the box an
  // earlier click of the same burst made always had its caret at the click. Turned text,
  // not a multiple of 90 degrees, keeps the caret at its end, as before w4-h: a point
  // beside a turned line has no nearest place the browser can find)
  const rot = editor.active.obj.rot || 0;
  if (!v || !el || (app.textCaretAtEnd && !always) || (Math.abs(Math.sin((rot * Math.PI) / 90)) > 0.02 && !always)) return;
  // (from the editor's own laid-out text, not a hit test of the screen: the page may have
  // scrolled away before the click's text was ready, w4-h)
  const c = unitsToClient(v, at.x, at.y), best = caretFromPoint(el, c.x, c.y);
  if (best) getSelection().collapse(best.node, best.offset);
}
// The place in el's text nearest a client point: the nearest line first, then the nearest
// character boundary along it. Measured from the text's own ranges, which have their layout
// whether or not they are on screen.
function caretFromPoint(el, x, y) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), range = document.createRange();
  let best = null, bd = Infinity;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    for (let i = 0; i < n.data.length; i++) {
      range.setStart(n, i);
      range.setEnd(n, i + 1);
      const r = range.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0, dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      const d = dy * 1e4 + dx;
      // (a right-to-left letter's start is its right side)
      const rtl = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(n.data[i]);
      if (d < bd) (bd = d), (best = { node: n, offset: (x > (r.left + r.right) / 2) !== rtl ? i + 1 : i });
    }
  }
  return best;
}
function editTextObject(page, o) {
  const ops = startTypeAhead([]);
  return mutate(() => {
    const cur = page.objects.find((x) => x.id === o.id);
    if (!cur || (editor.isOpen && commitText() === false)) return;
    app.history.push(null, { provisional: true });
    selectObject(null);
    editor.open(page, editView(page), { ...cur, original: JSON.stringify(cur.lines) });
    flushTypeAhead(ops);
  }, here(page)).finally(endTypeAhead);
}

// How far an object's painted text reaches past each edge of its page (left, top, right, bottom).
function pastEdges(o, page) {
  const b = textInkBounds(o);
  return b ? [-b.x, -b.y, b.x + b.w - page.width, b.y + b.h - page.height] : [0, 0, 0, 0];
}
const OFF_PAGE = 'The text runs past the edge of the page. Drag a side handle to wrap it, or use smaller type or less text; Cancel drops the edit.';
// may object `o`, the open editor `a`'s text, be committed? (text that ran past the edge as it was
// printed may go on doing so, no further)
function textFits(o, a) {
  const past = pastEdges(o, a.page), was = a.past0 || pastEdges(a.opened, a.page);
  return past.every((v, i) => v <= Math.max(0, was[i]) + 0.5);
}
app.textFits = textFits;
// (in the queue) the editor on a draft a restore brought back (features/recovery.js): text a commit
// refused, over what the page had before that edit
app.openDraft = (page, obj) => {
  if (!app.views.get(page)) return false;
  const was = page.objects.find((o) => o.id === obj.id);
  app.history.push(null, { provisional: true });
  if (!was) (page.objects = [...page.objects, obj]), refresh(page);
  selectObject(null);
  editor.open(page, editView(page), { ...obj, original: JSON.stringify(was ? was.lines : []) }, { fresh: !was });
  Object.assign(editor.active, { past0: was ? pastEdges(was, page) : [0, 0, 0, 0], dirtyProps: true });
  getSelection().selectAllChildren(editor.active.el);
  getSelection().collapseToEnd(); // (nothing selected: the next key must not replace it)
  commitText(); // (refused again, with the warning; a page that can hold it after all has it)
  return true;
};
// Finish the open text edit. If its font is still loading or its text would
// land outside the page, return false and keep the editor open.
function layOutDraft(obj, anchor) {
  const next = withBox(rejustify(obj));
  return anchor ? keepAnchor(next, anchor) : next;
}
app.rasterDraft = (obj, anchor) => keepWords(layOutDraft(obj, anchor));
function commitText() {
  if (editor.active?.fontRefit) return false;
  let next;
  const res = editor.close(true, (obj, a) => {
    next = layOutDraft(obj, a.anchor);
    if (textFits(next, a)) return true;
    a.offPage = true;
    a.el.classList.add('offpage');
    renderPanel();
    editor.refocus();
    toast(OFF_PAGE, 6000);
    return false;
  });
  if (!res) return res;
  const { obj, changed, empty, page } = res;
  if (changed && !res.amend) app.history.finishPush();
  if (!changed) {
    if (!res.amend) app.history.revertLast(); // (an amending edit has no checkpoint of its own)
  } else if (empty && res.amend && res.amendFresh) {
    // a new box that a later click of the same burst emptied: as if never made
    app.history.revertLast();
  } else if (empty) {
    page.objects = page.objects.filter((o) => o.id !== obj.id);
  } else {
    next = keepWords(next); // (a scan's line: the words it didn't change stay the scan's)
    replaceObj(page, next);
    app.lastTextStyle = { ...primaryStyle(next) };
  }
  refresh(page);
  renderPanel();
  refreshPins();
}
app.textFontChanged = () => { reportBusy(); wake(); };
app.commitText = commitText;
app.finishText = () => {
  const a = editor.active, font = editor.waitForFont();
  return font ? font.then(() => editor.active === a && commitText()).catch(fail) : commitText();
};
function cancelText() {
  const res = editor.close(false);
  if (!res) return;
  if (res.amend) replaceObj(res.page, res.amendFrom);
  else app.history.revertLast();
  refresh(res.page);
  renderPanel();
  refreshPins();
}

function replaceText(page, target, replacement) {
  return mutate(async () => {
    const existing = target.object;
    const opened = existing ? { obj: existing, patches: [] } : await buildTextEdit(page, [target.line]);
    const { obj, patches } = opened;
    const line = obj.lines[existing ? target.index : 0];
    const before = obj.lines.slice(0, existing ? target.index : 0).flatMap((l) => l.runs).map((r) => r.text).join('');
    const actual = line?.runs.map((r) => r.text).join('');
    if (actual !== target.text) throw new Error('The editor could not map this match to its original text.');

    app.history.push(null, { provisional: true });
    try {
      if (!existing) {
        page.layers = [...page.layers, ...patches];
        page.objects = [...page.objects, obj];
        refresh(page);
      }
      editor.open(page, editView(page), { ...obj, original: JSON.stringify(obj.lines) }, { source: new Set(patches) });
      const start = before.length + target.offset;
      editor.setSelOffsets([start, start + target.match.length]);
      if (getSelection().toString() !== target.match) throw new Error('The editor could not select this match.');
      const changed = replacement ? document.execCommand('insertText', false, replacement) : document.execCommand('delete');
      if (!changed) throw new Error('The editor could not replace this match.');
      await editor.waitForFont();
      if (commitText() === false) throw new Error('The replacement does not fit on this page.');
    } catch (error) {
      if (editor.isOpen) cancelText();
      else app.history.revertLast();
      throw error;
    }
  }, here(page));
}

// ---------- signatures ----------
let sigGen = 0;
async function loadSignatures() {
  const gen = ++sigGen;
  const list = (await host.sigLoad()) || [];
  const activeId = app.activeSig?.id;
  const loaded = await Promise.all(
    list.map(async (s) => {
      const img = new Image();
      img.src = s.png;
      await img.decode().catch(() => {});
      const c = makeCanvas(img.naturalWidth || 1, img.naturalHeight || 1);
      c.getContext('2d').drawImage(img, 0, 0);
      return { ...s, canvas: c };
    }),
  );
  if (gen !== sigGen) return; // a newer reload is in flight
  app.signatures = loaded;
  app.activeSig = app.signatures.find((s) => s.id === activeId) || (app.tool === 'sign' ? app.signatures[0] : null) || null;
  if (app.tool === 'sign') renderPanel();
}
host.onSignatures?.(() => loadSignatures().catch(fail));
async function newSignature() {
  const c = await openSignatureModal({
    pickImage: async () => {
      const [p] = await host.openDialog({ images: true });
      if (!p) return null;
      const f = await host.loadFile(p);
      return imageFromBytes(f.bytes, f.mime);
    },
  });
  if (!c) return;
  const sig = { id: 'sig' + Date.now(), png: c.toDataURL('image/png'), canvas: c, widthPt: 150 };
  app.signatures = [sig, ...app.signatures];
  app.activeSig = sig;
  await host.sigAdd({ id: sig.id, png: sig.png, widthPt: sig.widthPt });
  setTool('sign');
  toast('Signature saved. Click on the page to stamp it.');
}
app.newSignature = newSignature;

function sigSize(sig, page) {
  const wUnits = (sig.widthPt || 150) / page.ptPerUnit;
  return { w: wUnits, h: (wUnits * sig.canvas.height) / sig.canvas.width };
}
let ghost = null;
function moveGhost(hit) {
  const sig = app.activeSig;
  if (!sig) return removeGhost();
  const v = hit.v;
  if (!ghost || ghost.parentNode !== v.inner) {
    removeGhost();
    ghost = el('img', 'ghost');
    ghost.src = sig.png;
    v.inner.appendChild(ghost);
  }
  if (ghost.dataset.sig !== sig.id) {
    ghost.src = sig.png;
    ghost.dataset.sig = sig.id;
  }
  const { w, h } = sigSize(sig, hit.page);
  const z = app.zoom;
  const at = keepObj(hit.page, { kind: 'image', x: hit.u.x - w / 2, y: hit.u.y - h / 2, w, h }); // (as signDown places it)
  Object.assign(ghost.style, { left: at.x * z + 'px', top: at.y * z + 'px', width: w * z + 'px', height: h * z + 'px' });
}
function removeGhost() {
  ghost?.remove();
  ghost = null;
}
// On raster content a placed image or signature comes in at the source's
// resolution (never enlarged), softened by `blur` (units) to match the scan.
function atSource(page, o, blur = 0) {
  const s = rasterScaleAt(page, o);
  if (!s) return o;
  const k = Math.min(1, s / (o.canvas.width / o.w));
  if (k > 0.98 && !blur) return o;
  const fit = (src) => {
    const c = makeCanvas(Math.max(1, Math.round(src.width * k)), Math.max(1, Math.round(src.height * k)));
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    if (blur) ctx.filter = `blur(${blur * (c.width / o.w)}px)`;
    ctx.drawImage(src, 0, 0, c.width, c.height);
    return c;
  };
  const canvas = fit(o.canvas);
  return { ...o, canvas, orig: o.orig === o.canvas ? canvas : o.orig && fit(o.orig) };
}
function signDown(e, hit) {
  const sig = app.activeSig;
  if (!sig) return newSignature();
  const { w, h } = sigSize(sig, hit.page);
  const placed = keepObj(hit.page, { kind: 'image', id: uid(), x: hit.u.x - w / 2, y: hit.u.y - h / 2, w, h, rot: 0, opacity: 1, canvas: sig.canvas, orig: sig.canvas, signature: sig.id });
  // once: the click disarms the tool (a second one, even while this waits for its turn, is Select's);
  // the ghost stays where it is until the signature is there
  const owner = here(hit.page), shown = ghost;
  ghost = null;
  setTool('move');
  return mutate(async () => {
    const o = atSource(hit.page, placed, await scanSoftness(hit.page, placed));
    app.history.push();
    hit.page.objects = [...hit.page.objects, o];
    refresh(hit.page);
    if (app.tool === 'move') selectObject(hit.page, o);
  }, owner).finally(() => shown?.remove());
}

// ---------- copy / paste ----------
async function copySelectionNow(cut = false) {
  if (editor.isOpen) return false;
  let item = null;
  const sel = app.sel, selObj = app.selObj && { ...app.selObj };
  if (sel) {
    const { picture: p, piece, texts } = await selectionParts(sel, true);
    item = { kind: 'image', canvas: p.canvas, orig: p.orig, knock: p.knock, w: p.w, h: p.h, x: p.x, y: p.y, page: sel.page };
    if (texts.length) item = { ...item, kind: 'object', objs: [...(piece ? [piece] : []), ...texts] };
  } else if (getObj()) {
    const o = getObj(), objs = groupOf(app.selObj.page, o);
    item = objectClip(app.selObj.page, objs);
  } else return false;
  await writeSelectionClip(item, sel ? undefined : clipboardText(item.objs));
  if (cut) {
    if (sel) await mutate(() => eraseSelection(sel), here(sel.page));
    else if (selObj) deleteObject(selObj);
  }
  return true;
}

function objectClip(page, objs) {
  const canvas = objs.length === 1 && objs[0].kind === 'image' ? objs[0].canvas : rasterizeAll(objs, 4).canvas;
  return { kind: 'object', objs, page, canvas };
}

function clipboardText(objs) {
  return objs.flatMap((o) => o.kind === 'text'
    ? [o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('\n')]
    : liftedText(o).map((l) => l.text)).join('\n') || undefined;
}

async function writeSelectionClip(item, text) {
  // the system clipboard gets the piece at the page's work scale (its pixels
  // map back to the same size when pasted later), the sharp copy stays in app.clip
  let sys = item.canvas;
  const pw = item.w || (item.objs.length === 1 && item.objs[0].kind === 'image') ? Math.round((item.w || item.objs[0].w) * item.page.workScale) : 0;
  if (pw && pw < sys.width) {
    sys = makeCanvas(pw, (sys.height * pw) / sys.width);
    const x = sys.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(item.canvas, 0, 0, sys.width, sys.height);
  }
  item.sig = pixelSig(sys);
  const data = { png: await canvasBytes(sys), text };
  if (app.hiddenMode) app.testClip = data;
  else await host.clipboardWrite(data);
  item.clipW = sys.width;
  item.clipH = sys.height;
  app.clip = item;
}
app.copySelection = copySelection;

// `at`: the point read when the user acted (pasteAnchor), so a later pointer move or
// scroll can't send the piece elsewhere
function pasteTarget(w, h, at) {
  const t = at ? { page: at.page, x: at.x - w / 2, y: at.y - h / 2 } : rawPasteTarget(w, h);
  // keep it on the page (as much as fits)
  t.x = clamp(t.x, Math.min(0, t.page.width - w), Math.max(0, t.page.width - w));
  t.y = clamp(t.y, Math.min(0, t.page.height - h), Math.max(0, t.page.height - h));
  return t;
}
// Under the pointer if it is over a page now (where it last was, against the
// current scroll: after End or Go to Page the page it hovered is gone), else
// in the middle of the current page's part of the viewport.
function rawPasteTarget(w, h) {
  const pc = app.pointerClient, pv = pc && viewFromPoint(pc.x, pc.y);
  if (pv) {
    const u = pv.toUnits(pc.x, pc.y);
    return { page: pv.page, x: u.x - w / 2, y: u.y - h / 2 };
  }
  const page = app.current;
  const v = app.views.get(page);
  const r = viewport.getBoundingClientRect();
  const u = v.toUnits(r.left + r.width / 2, r.top + r.height / 2);
  return { page, x: clamp(u.x, 0, page.width) - w / 2, y: clamp(u.y, 0, page.height) - h / 2 };
}

const pasteAnchor = () => app.doc && rawPasteTarget(0, 0);
// Runs inside the edit queue (its slot taken at the paste event), at the anchor read then.
async function pasteFrom({ imageBlob, text }, at, clip) {
  if (!app.doc || !at) return;
  let canvas = null;
  if (imageBlob) {
    const bmp = await createImageBitmap(imageBlob);
    canvas = makeCanvas(bmp.width, bmp.height);
    canvas.getContext('2d').drawImage(bmp, 0, 0);
  }
  const ours = clip && (canvas ? canvas.width === clip.clipW && canvas.height === clip.clipH && sameSig(pixelSig(canvas), clip.sig) : !text);
  if (ours) {
    if (clip.kind === 'object') {
      const b = clip.objs.length === 1 ? clip.objs[0] : boundsOf(clip.objs);
      const k = clip.page.ptPerUnit / at.page.ptPerUnit;
      const t = pasteTarget(b.w * k, b.h * k, at);
      app.history.push();
      const n = clip.objs.map((o) => {
        const x = t.x + (o.x - b.x) * k, y = t.y + (o.y - b.y) * k;
        return keepObj(t.page, o.kind === 'text' ? withBox({ ...scaleText(o, k, x, y), id: uid() }) : { ...o, id: uid(), x, y, w: o.w * k, h: o.h * k });
      });
      t.page.objects = [...t.page.objects, ...n];
      refresh(t.page);
      if (!app.selectPastedBlocks?.(t.page, n)) selectGroup(t.page, n);
      return;
    }
    const k = clip.page.ptPerUnit / at.page.ptPerUnit;
    return addImageObjectNow(clip.canvas, clip.w * k, clip.h * k, pasteTarget(clip.w * k, clip.h * k, at), clip.orig ? { orig: clip.orig, knock: clip.knock } : {});
  }
  if (canvas) {
    const page = at.page;
    let w = canvas.width / page.baseScale, h = canvas.height / page.baseScale;
    const k = Math.min(1, (page.width * 0.9) / w, (page.height * 0.9) / h);
    return addImageObjectNow(canvas, w * k, h * k, pasteTarget(w * k, h * k, at));
  }
  if (text && text.trim()) {
    const base = app.lastTextStyle || defaultTextStyle(at.page);
    const t = pasteTarget(0, base.size, at);
    const { obj, style } = await newTextLike(t.page, t.x, t.y + base.size, base);
    obj.lines = untab(text).replace(/\r\n?/g, '\n').split('\n').map((s) => ({ dx: 0, runs: [{ text: s, style }] }));
    const available = t.page.width - obj.ax - 0.5;
    const minWidth = Math.min(t.page.width, 3 * style.size);
    if (layoutText(obj).w > Math.max(available, minWidth)) {
      obj.wrap = Math.max(available, minWidth);
      obj.ax = Math.min(obj.ax, t.page.width - obj.wrap - 0.5);
      obj.lines = reflowLines(obj);
    }
    app.history.push();
    const n = keepObj(t.page, withBox(obj));
    t.page.objects = [...t.page.objects, n];
    refresh(t.page);
    if (!app.selectPastedBlocks?.(t.page, [n])) selectObject(t.page, n);
  }
}
// a paste: where it goes is read now, its place in the edit queue taken now
function pasteNow(data) {
  const at = pasteAnchor(), clip = app.clip; // a copy made before the paste runs can't change it
  if (!at) return Promise.resolve();
  return mutate(() => withTabLock(() => pasteFrom(data, at, clip)), here(at.page));
}
app.pasteFrom = pasteNow;

// Tiny thumbnail fingerprint: tells our own clipboard image apart from a
// different image that happens to have the same size.
function pixelSig(c) {
  const t = makeCanvas(8, 8);
  const x = t.getContext('2d', { willReadFrequently: true });
  x.drawImage(c, 0, 0, 8, 8);
  return x.getImageData(0, 0, 8, 8).data;
}
const sameSig = (a, b) => !!a && !!b && a.every((v, i) => Math.abs(v - b[i]) <= 12);

// Turn background removal on/off for the selected image (big ones take a
// moment, so it runs in the worker and is dropped if the object changed meanwhile).
let knockSeq = 0;
function setKnockout(on, tol = app.opts.knockTol) {
  const o = getObj();
  if (!o || o.kind !== 'image') return Promise.resolve();
  const page = app.selObj.page, id = o.id, seq = ++knockSeq;
  return mutate(async () => {
    if (seq !== knockSeq) return; // a newer click or slider change replaces this one
    const start = getObjById(page, id);
    if (!start) return;
    const base = start.orig || start.canvas;
    const canvas = on ? await busy('Removing background…', () => knockoutAsync(base, tol)) : base;
    const cur = getObjById(page, id);
    if (seq !== knockSeq || !cur || (cur.orig || cur.canvas) !== base) return;
    app.history.push();
    replaceObj(page, { ...cur, knock: on, canvas });
    refresh(page);
    renderPanel();
  }, here(page));
}
// resolves the new object (or undefined if its page went away first)
function addImageObject(canvas, w, h, at, extra = {}) {
  const t = at || pasteTarget(w, h);
  return mutate(() => addImageObjectNow(canvas, w, h, t, extra), here(t.page));
}
// the edit itself, for code already running in the edit queue
function addImageObjectNow(canvas, w, h, t, extra = {}) {
  app.history.push();
  const o = atSource(t.page, keepObj(t.page, { kind: 'image', id: uid(), x: t.x, y: t.y, w, h, rot: 0, opacity: 1, canvas, orig: canvas, ...extra }));
  t.page.objects = [...t.page.objects, o];
  refresh(t.page);
  if (!['move', 'lasso', 'marquee'].includes(app.tool)) setTool('move');
  selectObject(t.page, o);
  return o;
}

// Hidden test runs keep text copied from editable fields off the real clipboard too.
// The private clipboard lives right here (app.testClip) so reads are synchronous.
host.isHidden().then((h) => (app.hiddenMode = h));
app.testClip = {};
app.addImageObject = addImageObject; // test hooks
app.placeScale = placeScale;
function typingClipboard(e) {
  if (!app.hiddenMode) return;
  e.preventDefault();
  if (e.type === 'paste') return document.execCommand('insertText', false, app.testClip.text || '');
  const t = e.target;
  app.testClip = { text: /^(INPUT|TEXTAREA)$/.test(t.tagName) ? t.value.slice(t.selectionStart, t.selectionEnd) : getSelection().toString() };
  if (e.type === 'cut') document.execCommand('delete');
}
document.addEventListener('copy', (e) => {
  if (isTyping(e.target)) return typingClipboard(e);
  e.preventDefault();
  const selection = pageTextSelection();
  if (selection) {
    const text = selection.getRangeAt(0).toString();
    if (app.hiddenMode) app.testClip = { text };
    else e.clipboardData?.setData('text/plain', text);
    return;
  }
  guard(copySelection)(false);
});
document.addEventListener('cut', (e) => {
  if (isTyping(e.target)) return typingClipboard(e);
  e.preventDefault();
  if (pageTextSelection()) return;
  if (!isFree()) return;
  guard(copySelection)(true);
});
document.addEventListener('paste', (e) => {
  if (isTyping(e.target)) return typingClipboard(e);
  e.preventDefault();
  if (!isFree()) return;
  const items = [...(e.clipboardData?.items || [])];
  const img = items.find((i) => i.type.startsWith('image/'));
  const text = e.clipboardData?.getData('text/plain');
  const imageBlob = img?.getAsFile() || null;
  // hidden test runs paste from the private clipboard, never the real one
  const fake = app.hiddenMode ? app.testClip : null;
  guard(() => pasteNow(fake ? { imageBlob: fake.png ? new Blob([fake.png], { type: 'image/png' }) : null, text: fake.text } : { imageBlob, text }))();
});
const isTyping = (t) => t && (t.closest?.('.text-editor') || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
// an editable control outside the page (not the text editor or its type-ahead): edit
// commands (undo, redo, select all; cut/copy/paste are native) belong to it
const editableField = (t) => !!t && !t.closest?.('.text-editor, .form-fields') && t !== typeAhead?.ta
  && (t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName) || (t.tagName === 'INPUT' && /^(text|search|url|tel|email|password|number)$/.test(t.type)));

async function insertImageFileNow() {
  const paths = await host.openDialog({ images: true });
  if (!paths.length) return;
  // the place is the view as it is when the file is chosen; the edit's slot is taken then
  const page = app.current;
  const r = viewport.getBoundingClientRect();
  const u = app.views.get(page).toUnits(r.left + r.width / 2, r.top + r.height / 2);
  return mutate(async () => {
    const f = await host.loadFile(paths[0]);
    const canvas = await imageFromBytes(f.bytes, f.mime);
    const sc = placeScale(page, f.dpi ?? imageDpi(new Uint8Array(f.bytes)));
    let w = canvas.width / sc, h = canvas.height / sc;
    const k = Math.min(1, (page.width * 0.8) / w, (page.height * 0.8) / h);
    addImageObjectNow(canvas, w * k, h * k, { page, x: clamp(u.x, 0, page.width) - (w * k) / 2, y: clamp(u.y, 0, page.height) - (h * k) / 2 });
  }, here(page));
}

// ---------- pages ----------
// Page edits go through the edit queue like every other edit, so each is its
// own Undo step. By the time one runs, its page may be gone (undone, other tab).
// Page actions first wait for a text click that is still loading (what was
// typed meanwhile goes into its editor), then finish the open text edit, so
// what they copy or move is the edited page (its own undo step, before the
// action's). The pages are rechecked after the wait.
const finishEdit = () => !editor.isOpen || commitText() !== false;
// (f-textedit's pending clicks first: those with keys open and take them, the
// others are dropped; see settlePendingText)
const textSettled = async () => {
  await settlePendingText(app.doc);
  while (textLoad) await textLoad.catch(() => {});
};
// A page action takes its queue slot at the user's action (owner: the tab and document it
// was asked in), so the document is busy from then on (Close and Quit wait for it) and a
// later Undo or page edit queues behind it. Only a text click still loading goes first: it
// was the earlier action, and its open needs a slot of its own.
const pageSlot = (fn, owner) => (textLoad || editor.active?.fontRefit ? textSettled().then(() => mutate(fn, owner)) : mutate(fn, owner));
const pageOp = (fn) => (page, ...a) => pageSlot(() => (finishEdit() && app.doc?.pages.includes(page) && fn(page, ...a)), here(page));
// the same for a list of pages: the ones still in the document, in document order
const pagesOp = (fn) => (pages, ...a) =>
  pageSlot(() => {
    if (!finishEdit()) return;
    if (!app.doc) return;
    const set = new Set(pages);
    const live = app.doc.pages.filter((p) => set.has(p));
    return live.length && fn(live, ...a);
  }, here());
const rotatePages = pagesOp((pages, deg) => {
  app.history.push();
  relayout(() => {
    for (const page of pages) {
      page.userRotation = (page.userRotation + deg) % 360;
      app.views.get(page)?.layout();
      sizeThumb(thumbOf(page));
      scheduleThumb(page);
    }
    sizeChunks();
  });
});
const rotatePage = (page, deg) => rotatePages([page], deg);
// A deleted anchor page gives way to the first page left after it (else the last before
// it), which takes its place on screen and, if the current page went, becomes current
// (refreshAll: the anchor rule); page-current is announced once.
const deletePages = pagesOp((pages) => {
  if (pages.length >= app.doc.pages.length) return toast(pages.length > 1 ? "Can't delete every page." : "Can't delete the only page.");
  app.history.push();
  const gone = new Set(pages);
  app.doc.pages = app.doc.pages.filter((p) => !gone.has(p));
  if (gone.has(app.sel?.page)) app.sel = null;
  if (gone.has(app.selObj?.page)) app.selObj = null;
  refreshAll();
});
const deletePage = (page) => deletePages([page]);
const movePage = pageOp((page, dir) => {
  const i = app.doc.pages.indexOf(page), j = i + dir;
  if (j < 0 || j >= app.doc.pages.length) return;
  app.history.push([page]);
  const pages = app.doc.pages.slice();
  [pages[i], pages[j]] = [pages[j], pages[i]];
  app.doc.pages = pages;
  refreshAll();
});
// move `pages` (in document order) in front of `before` (null: to the end)
const movePagesTo = (pages, before) =>
  pageSlot(() => {
    if (!finishEdit()) return;
    if (!app.doc || !pages.every((p) => app.doc.pages.includes(p)) || (before && !app.doc.pages.includes(before))) return;
    const moving = new Set(pages);
    if (moving.has(before)) return;
    const rest = app.doc.pages.filter((p) => !moving.has(p));
    const at = before ? rest.indexOf(before) : rest.length;
    const next = [...rest.slice(0, at), ...pages, ...rest.slice(at)];
    if (next.every((p, i) => p === app.doc.pages[i])) return;
    app.history.push(pages);
    app.doc.pages = next;
    refreshAll();
  }, here());
app.movePagesTo = movePagesTo;
// After a page in view, the blank page is shown and current (the command's own navigation,
// like Go to Page); after a page elsewhere the view doesn't move (the anchor rule).
// (`before`: in front of ref instead, for the start of the document; Organize Pages)
const insertBlank = pageOp((ref, before = false) => {
  const go = visiblePage(ref);
  app.history.push();
  const p = new Page({ source: { type: 'blank' }, width: ref.source.type === 'image' ? 612 : ref.width, height: ref.source.type === 'image' ? 792 : ref.height });
  const pages = app.doc.pages.slice();
  pages.splice(pages.indexOf(ref) + (before ? 0 : 1), 0, p);
  app.doc.pages = pages;
  refreshAll();
  if (go) scrollToPage(p);
  return p;
});
// A copy of a page for another document: same source, same edits, its own id.
function copyPage(p) {
  const n = new Page({ source: p.source, index: p.index, width: p.width, height: p.height });
  // a copy for a new tab is not an edit: its content goes in without page-edited
  const hook = pageEdits.beforeChange;
  pageEdits.beforeChange = null;
  try {
    n.layers = p.layers;
    n.objects = p.objects;
  } finally {
    pageEdits.beforeChange = hook;
  }
  for (const k of ['userRotation', 'pdfPage', 'ptPerUnit', 'baseScale', 'workScale', 'formEdits']) n[k] = p[k];
  // its recognized text too (c-ocr's page._ocr: replaced, never changed, so the
  // two pages go on independently from here; integ)
  if (p._ocr) n._ocr = p._ocr;
  if (p._infoDone || p.source.type !== 'pdf') {
    for (const k of ['images', 'vectorText', 'vectorInk', 'ocrWords', 'hasOtherText', 'scan', 'scanScale']) if (k in p) n[k] = p[k];
    n._infoDone = !!p._infoDone;
    if (p._infoDone) n._raster = Promise.resolve(n);
  }
  return n;
}
// Extract pages to a new tab (an unsaved PDF; the original is unchanged).
// It is built and added in the edit queue, for the tab it was asked in, and comes
// forward like an opened file: when no drag is live and no dialog is open.
async function extractPages(pages) {
  const t = await pageSlot(() => {
    if (!finishEdit()) return;
    const doc = app.doc;
    const live = doc ? doc.pages.filter((p) => pages.includes(p)) : [];
    if (!live.length) return null;
    const nd = new Doc();
    const first = doc.pages.indexOf(live[0]) + 1, last = doc.pages.indexOf(live.at(-1)) + 1;
    nd.name = `${baseName()} (${live.length > 1 ? `pages ${first}-${last}` : `page ${first}`}).pdf`;
    nd.kind = 'pdf';
    nd.pages = live.map(copyPage);
    const keys = new Set(nd.pages.map((p) => p.source.key).filter(Boolean));
    nd.sources = doc.sources.filter((s) => keys.has(s.key));
    // added here, in the slot, not in a later tab request: a close of the original asked
    // for meanwhile then sees this tab share its reader and keeps it
    return addBuiltTab(nd);
  }, here());
  if (!t) return;
  await bringForward(t);
  toast(`Extracted ${t.doc.pages.length} page${t.doc.pages.length > 1 ? 's' : ''} to a new tab.`);
}
// A new unsaved tab for a document built in an edit slot (Extract, Combine Files): call it
// inside the slot; bringForward(t) then shows it like an opened file.
function addBuiltTab(nd) {
  const history = new History(nd, onHistory);
  history.beforePush = () => !(editor.isOpen && app.doc === nd && commitText() === false); // (as loadDocument: only this document's editor)
  // savedTop -1: never saved, so closing it asks first
  const t = { doc: nd, history, savedTop: -1, savedSnap: null, current: nd.pages[0], zoom: 0, sel: null, selObj: null, scroll: null };
  tabs.push(t);
  renderTabs();
  return t;
}
async function bringForward(t) {
  await untilFree();
  await tabRequest(async () => {
    await activateOpened(t);
  });
  emit('doc-open', t.doc);
}
// All chosen files are read first, then inserted in one edit (one undo step). The edit's
// slot is taken when the file picker returns and the files load inside it.
// (Organize Pages: `before` puts them in front of `after`, the start of the document;
// `paths`, files dropped on its grid, skip the picker; resolves the pages added; `replace`:
// those pages go in the same step, Organize's Replace, one Undo step)
async function addPagesFromFileNow(after = app.current, { before = false, paths = null, replace = null } = {}) {
  if (!app.doc) return;
  // the target and its neighbours as they are at the command (the picker can stay open
  // while queued edits change the pages)
  const doc = app.doc, order = doc.pages.slice(), owner = here(); // (the command's: another tab can come in front of the picker)
  paths ??= await host.openDialog({ multi: true });
  if (!paths.length) return;
  app.testPicked?.(); // tests: the picker's answer is in
  // read into a staging list: the document gets the pages and their sources
  // together, or (a file failed, the edit was skipped) neither, and the staged
  // readers are destroyed
  const added = [], staged = [];
  const drop = () => staged.forEach((src) => src.pdf?.loadingTask?.destroy?.());
  const done = await pageSlot(async () => {
    try {
      for (const path of paths) {
        const f = await busy('Adding pages…', () => host.loadFile(path));
        if (app.insertDelay) await busy('Adding pages…', () => new Promise((r) => setTimeout(r, app.insertDelay))); // tests: a slow load
        added.push(...(await pagesFromFile(f, doc, staged)));
      }
    } catch (err) {
      app.lastStaged = staged.map((src) => new WeakRef(src.pdf.loadingTask)); // tests (weak: closing must free them)
      drop();
      throw err;
    }
    if (!finishEdit()) return drop();
    // after the target; if it is gone by now, after the nearest of its earlier neighbours
    // (at the command) that is left, else before the nearest later one, else at the end
    const all = doc.pages.slice(), t = order.indexOf(after);
    let at = all.length, how = 'after';
    if (all.includes(after)) at = all.indexOf(after) + (before ? 0 : 1);
    else {
      let k = t - 1;
      while (k >= 0 && !all.includes(order[k])) k--;
      if (k >= 0) at = all.indexOf(order[k]) + 1;
      else {
        for (k = t + 1; k < order.length && !all.includes(order[k]); k++);
        if (k < order.length) (at = all.indexOf(order[k])), (how = 'before');
      }
    }
    const moved = !all.includes(after) && { how, ref: at === all.length && how === 'after' ? all.length : how === 'after' ? at : at + 1 };
    app.history.push();
    doc.sources.push(...staged);
    all.splice(at, 0, ...added);
    const gone = new Set(replace || []), replaced = all.filter((p) => gone.has(p)).length;
    doc.pages = replaced ? all.filter((p) => !gone.has(p)) : all;
    if (gone.has(app.sel?.page)) app.sel = null;
    if (gone.has(app.selObj?.page)) app.selObj = null;
    refreshAll();
    return { at, moved, replaced };
  }, owner);
  if (!done) return drop();
  const n = `${added.length} page${added.length > 1 ? 's' : ''}`;
  // where they went, numbered as before the insert; and why, if not where asked
  const m = done.moved;
  const where = m && (m.how === 'after' ? (m.ref ? `after page ${m.ref}` : 'at the start') : `before page ${m.ref}`);
  if (done.replaced) toast(`Replaced ${done.replaced} page${done.replaced > 1 ? 's' : ''} with ${n}.`);
  else toast(m ? `Added ${n} ${where}: the page they were to follow was removed first.` : `Added ${n}.`, m ? 4200 : undefined);
  return added;
}

// ---------- saving ----------
function baseName() {
  const n = app.doc.name.replace(/\.[^.]+$/, '');
  return n;
}
function dirOf(p) {
  return p ? p.slice(0, p.lastIndexOf('/') + 1) : '';
}
// Save writes back to the open file (or the last Save As target). Save As, and
// Save on a file we can't write back (Office/HEIC conversions, a now multi-page
// image, an encrypted PDF), ask where to save.
async function saveNow(as = false) {
  if (!app.doc) return;
  await settlePendingText(app.doc);
  if (editor.isOpen && commitText() === false) return false;
  const d = app.doc;
  let path = !as && d.savePath, asked = false;
  for (;;) {
    if (!path) {
      await queue;
      path = await askSavePath(d, as);
      if (!path) return false;
      asked = true;
    }
    // the file gets exactly this state (a frozen copy), and it's what gets marked
    // clean: edits that land while it's written make the tab dirty again
    await queue;
    const font = editor.waitForFont();
    if (font) await font;
    if (editor.isOpen && commitText() === false) return false; // its object is edited in place while open
    const top = historyTop(), snap = app.history.snap(), side = d.sideChanges ?? 0;
    const frozen = frozenDoc(d, snap);
    // checked against that state, not the one before the dialog (pages can be
    // imported while it's open): if the target can't hold it, ask (again)
    const why = await cantHold(path, frozen);
    if (why) {
      if (asked) toast(why, 6000);
      path = null;
      continue;
    }
    // (the file is no longer the one this tab read or saved: asked, never replaced without a word)
    const go = asked ? null : await app.diskConflict?.(d, path);
    if (go === 'cancel') return false;
    if (go === 'as') {
      path = null;
      as = true;
      continue;
    }
    app.savingTop = top;
    let warnings;
    try {
      warnings = await writeDoc(path, { doc: frozen, page: frozen.pages[snap.pages.indexOf(app.current)] || frozen.pages[0] });
    } catch (e) {
      console.warn(e);
      toast(`Couldn't save ${path.split('/').pop()}: ${String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`, 6000);
      return false;
    } finally {
      app.savingTop = null;
    }
    d.savePath = path;
    // after Save As the tab is that file
    if (path !== d.path) {
      d.path = path;
      d.name = path.split('/').pop();
      if (d === app.doc) renderPanel(); // (its name is shown there)
    }
    d.sideSaved = side; // (work kept outside the history, like OCR results, saved up to here)
    markClean(top, snap);
    emit('saved', d, path);
    toast('Saved ' + d.name);
    if (warnings?.length) note(`Saved ${d.name}. ${warnings.join(' ')}`);
    return true;
  }
}
// Where to save; the document as it is now only picks the dialog's defaults.
async function askSavePath(d, as) {
  const imageDoc = d.kind === 'image' && d.pages.length === 1 && d.pages[0].source.type === 'image';
  const ext = as && imageDoc ? (/\.jpe?g$/i.test(d.name) ? 'jpg' : 'png') : 'pdf';
  const img = [{ name: 'PNG image', extensions: ['png'] }, { name: 'JPEG image', extensions: ['jpg', 'jpeg'] }];
  if (ext === 'jpg') img.reverse();
  const pdf = { name: 'PDF', extensions: ['pdf'] };
  const filters = !imageDoc ? [pdf] : ext === 'pdf' ? [pdf, ...img] : [...img, pdf];
  const base = dirOf(d.path) + baseName();
  const path = `${base}.${ext}`;
  const defaultPath = await cantHold(path, d) ? `${base} copy.${ext}` : path;
  return host.saveDialog({ defaultPath, filters });
}
// Why `path` can't take document `doc`, or '' if it can.
async function cantHold(path, doc) {
  const file = path.split('/').pop();
  if (/\.(png|jpe?g)$/i.test(path) && doc.pages.length > 1) return `${file} can hold one page, and this document has ${doc.pages.length}. Save it as a PDF.`;
  const sources = doc.sources.filter((s) => s.path);
  const src = sources.find((s) => s.path === path) ?? sources[await host.sourceFileIndex(path, sources.map((s) => s.path))];
  if (src && !(await pdfRewritable(src))) return `${file} is encrypted or damaged, so it can't be saved over without flattening it. Choose another name.`;
  return '';
}
// Overwriting a PDF this document was opened from copies its pages. pdf-lib
// can't copy encrypted or broken files (they'd be flattened), so those ask.
async function pdfRewritable(src) {
  src.rewritable ??= sourceBytes(src).then((b) => PDFDocument.load(b, { ignoreEncryption: true, parseSpeed: 2000, updateMetadata: false })).then((x) => !x.isEncrypted, () => false);
  return src.rewritable;
}
// The document as it was in history snapshot `snap`, detached from later edits
// and undo (layer/object arrays are never changed in place, so copying the page
// records is enough).
function frozenDoc(d, snap) {
  const pages = snap.states.map(([p, layers, objects, userRotation, formEdits]) => Object.assign(Object.create(Object.getPrototypeOf(p)), p, { layers, objects, userRotation, formEdits }));
  return Object.assign(Object.create(Object.getPrototypeOf(d)), d, { pages, sources: d.sources.slice() });
}
// Encode and write one file, in its command's turn (inTurn). One that stops
// making progress for app.writeStall ms fails (its tab stays edited) and lets
// the next command go; it writes nothing after that, and main is told, so a
// write already waiting there for its destination never lands either.
app.writeStall = 60000;
async function writeDoc(path, { flatten = false, doc, page } = {}) {
  await queue;
  doc ??= app.doc;
  page ??= app.current;
  const ext = path.split('.').pop().toLowerCase();
  const job = { id: crypto.randomUUID(), cancelled: false, at: Date.now(), tick: () => (job.at = Date.now()), warnings: [] };
  let timer;
  // (given up on: main is told; a write it had already committed is a save
  // that happened, settled as one, with the export's warnings)
  const stalled = new Promise((done, fail) => {
    timer = setInterval(() => {
      if (job.cancelled || Date.now() - job.at < app.writeStall) return;
      job.cancelled = true;
      clearInterval(timer);
      host.feat('save-cancel', job.id).catch(() => 'cancelled').then((r) => {
        if (r === 'committed') done(job.warnings);
        else fail(new Error(`it stopped making progress for ${Math.round(app.writeStall / 1000)} seconds`));
      });
    }, Math.min(1000, app.writeStall / 4));
  });
  const work = async () => {
    if (ext === 'png' || ext === 'jpg' || ext === 'jpeg') {
      await writeFileInPieces(path, await exportImage(page, ext === 'png' ? 'image/png' : 'image/jpeg'), job);
      return [];
    }
    // (streamed to the file as it is made: never the whole file in memory)
    return [...(await exportPdf(doc, { flatten, onProgress: job.tick, sink: fileSink(path, job), warnings: job.warnings })).warnings, ...offPageText(doc)];
  };
  try {
    return await busy('Saving…', () => {
      const w = work();
      w.catch(() => {}); // (once given up on, how it ends doesn't matter)
      return Promise.race([w, stalled]);
    });
  } finally {
    clearInterval(timer);
  }
}
app.writeDoc = (path, opts) => inTurn(() => writeDoc(path, opts)); // test hook
// A message that stays until dismissed.
function note(message) {
  const bg = el('div', 'modal-bg');
  bg.innerHTML = `<div class="modal" style="width:460px"><h2>${escapeHtml(message)}</h2>
    <div class="modal-actions"><button class="btn primary" data-ok>OK</button></div></div>`;
  const close = showDialog(bg, () => {});
  bg.querySelector('[data-ok]').onclick = () => close(null);
}
app.note = note; // test hook
async function exportFlatNow() {
  const font = editor.waitForFont();
  if (font) await font;
  if (editor.isOpen && commitText() === false) return false;
  const doc = app.doc;
  const path = await host.saveDialog({ defaultPath: dirOf(doc.path) + `${baseName()} (flattened).pdf`, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (!path) return;
  const protectedSources = (await Promise.all(doc.sources.map(async (source) => await pdfIsProtected(source.pdf) ? source : null))).filter(Boolean);
  const name = path.split('/').pop();
  const originals = protectedSources.map((source) => source.path).filter(Boolean);
  if (originals.length && (await host.sourceFileIndex(path, originals)) >= 0) {
    return toast(`Can't replace ${name} with a flattened PDF because the original is encrypted. Choose another name.`, 6000);
  }
  if (await writeOrSay(path, { flatten: true, doc })) {
    if (protectedSources.length) note(`Exported ${name} without the original PDF password protection.`);
    else toast('Exported ' + name);
  }
}
// writeDoc for exports: false (and said) when it fails
async function writeOrSay(path, opts) {
  try {
    await writeDoc(path, opts);
    return true;
  } catch (e) {
    console.warn(e);
    toast(`Couldn't export ${path.split('/').pop()}: ${String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`, 6000);
    return false;
  }
}
async function exportPageImageNow() {
  const font = editor.waitForFont();
  if (font) await font;
  if (editor.isOpen && commitText() === false) return false;
  const idx = app.doc.pages.indexOf(app.current) + 1;
  const path = await host.saveDialog({ defaultPath: dirOf(app.doc.path) + `${baseName()} page ${idx}.png`, filters: [{ name: 'PNG image', extensions: ['png'] }, { name: 'JPEG image', extensions: ['jpg'] }] });
  if (!path) return;
  if (await writeOrSay(path)) toast('Exported ' + path.split('/').pop());
}

// ---------- commands ----------
async function saveAllForClose() {
  for (const t of tabs) if (t.doc) emit('doc-closing', t.doc);
  for (const t of [...tabs]) {
    if (!tabDirty(t)) continue;
    if (t !== activeTab) await activate(t);
    if (t !== activeTab || !(await save(false))) return false;
  }
  await whenTabFree();
  await writing;
  await queue;
  // only close if nothing changed while the files were being written
  if (tabs.some(tabDirty) || editor.isOpen) return toast('Changes were made while saving. Save again before closing.'), false;
  return true;
}
const commands = {
  open: async () => {
    const paths = await host.openDialog({ multi: true });
    for (const p of paths) await openPath(p);
  },
  save: () => save(false),
  saveAs: () => save(true),
  'save-and-close': async () => {
    let ok = false;
    try {
      ok = await saveAllForClose();
    } finally {
      // if the window stays open, a ⌘Q waiting on this close is over: a later close must not quit the app
      if (ok) host.forceClose();
      else host.saveCloseFailed();
    }
  },
  closeTab: () => closeTab(),
  // the Paste button: the mouse is on the button, so paste mid-view, not at an old pointer spot
  paste: () => {
    app.pointer = app.pointerClient = null;
    host.paste();
  },
  // empty tab with the start screen; reuses one that's already open
  newTab: () => tabRequest(() => {
    const t = tabs.find(isNewTab) || { doc: null, history: null, savedTop: 0, current: null, zoom: 0, sel: null, selObj: null, scroll: null };
    return mutate(() => {
      if (!tabs.includes(t)) tabs.push(t);
      renderTabs();
    }, null).then(() => activate(t));
  }),
  nextTab: () => cycleTab(1),
  prevTab: () => cycleTab(-1),
  exportImage: exportPageImage,
  exportFlat,
  undo: async () => {
    const sel = app.sel;
    const pending = settlePendingText(app.doc);
    if (pending) await pending; // (then ⌘Z undoes the keys typed for it, in its editor)
    if (editor.isOpen && document.activeElement?.closest('.text-editor')) return editor.undo();
    if (editor.isOpen && commitText() === false) return false;
    return historyStep('undo', sel);
  },
  redo: async () => {
    const sel = app.sel;
    const pending = settlePendingText(app.doc);
    if (pending) await pending;
    if (editor.isOpen && document.activeElement?.closest('.text-editor')) return editor.undo(true);
    return historyStep('redo', sel);
  },
  delete: async () => {
    const block = app.blockSelection?.();
    if (block) return app.blockAction('delete', block);
    // (with a text tool a pixel selection is never erased: choosing one ends it, and one made
    // meanwhile (Select All) isn't the text tools' to erase, w5-i r2)
    if (app.sel && isTextTool()) return;
    if (app.sel) {
      const sel = app.sel;
      return mutate(() => eraseSelection(sel), here(sel.page));
    }
    deleteSelectedObject();
  },
  duplicate: async () => {
    const block = app.blockSelection?.();
    if (block) return app.blockAction('duplicate', block);
    if (app.sel) return duplicateSelection(app.sel);
    const page = app.selObj?.page, id = app.selObj?.id;
    return mutate(() => {
      const o = page?.objects.find((x) => x.id === id);
      if (!o) return;
      app.history.push();
      const set = groupOf(page, o), d = boundStep(page, boundsOf(set), 10, 10, edgeOfAll(set)), n = set.map((x) => translateObj({ ...x, id: uid() }, d.dx, d.dy));
      page.objects = [...page.objects, ...n];
      refresh(page);
      selectGroup(page, n, n[set.indexOf(o)]);
    }, here(page));
  },
  selectAll: () => app.doc && selectPage(app.current, true),
  deselect: () => {
    app.blockClear?.();
    clearSelection();
    selectObject(null);
  },
  zoomIn: () => setZoom(app.zoom * 1.25, null, true),
  zoomOut: () => setZoom(app.zoom / 1.25, null, true),
  zoomFit: () => zoomFit(),
  zoomFitWidth: () => zoomFit(true),
  zoom100: () => setZoom(1, null, true),
  signature: () => setTool('sign'),
  insertImage: insertImageFile,
  addPages: () => addPagesFromFile(pageSelection().at(-1)),
  rotatePage: () => rotatePages(pageSelection(), 90),
  rotatePageLeft: () => rotatePages(pageSelection(), 270),
  deletePage: () => deletePages(pageSelection()),
  blankPage: () => app.current && insertBlank(pageSelection().at(-1)),
  extractPages: () => extractPages(pageSelection()),
  tutorial: () => host.openTutorial(),
};
app.commands = commands;
// ---------- drags ----------
// docs/ARCHITECTURE.md "Drags and dialogs". Pure drags (drawing, brush, pan) only paint until
// release. Provisional ones (move, copy, handles, lift, carry) change the document while the
// button is down: a transaction that begins on an idle edit queue, with a snapshot to restore.
let dragNow = null, dragFrom = null, gesturePointer = null, gestureAt = '', gesturePage = null, waitingDrag = null;
app._held = () => ({ from: !!dragFrom, drag: !!dragNow, waiting: !!waitingDrag, waiters: waiters.size }); // test hook
// The provisional drag a pointer-down at `hit` would start, as a key naming what is under it,
// else null. ponytail: mirrors moveToolDown / selectToolDown / startHandleDrag; keep in step
function provisionalKind(e, hit, handle) {
  const { page, u } = hit;
  if (handle && app.selObj) return `${page.id}:handle:${handle}:${app.selObj.id}`;
  if (app.tool === 'move') {
    const o = (!e.altKey && selGrab(page, u)) || hitObject(page, u);
    return o ? `${page.id}:obj:${o.id}` : null;
  }
  if (!['lasso', 'marquee', 'wand'].includes(app.tool)) return null;
  if (!e.shiftKey && (e.altKey ? inSelection(page, u) && app.tool !== 'wand' : pixelGrab(page, u))) return `${page.id}:sel`;
  const o = selectionToolObject(e, hit);
  return o ? `${page.id}:obj:${o.id}` : null;
}
// Busy queue (or the page's analysis not in yet) at a provisional pointer-down: wait, then start
// only if the same pointer is down on the same tab, document and tool, over the same thing;
// otherwise drop it. No replay. Any scroll or zoom while it waits drops it too (scroll
// listener, setZoom).
function waitForQueue(e, hit, kind) {
  const w = { pointerId: e.pointerId, tab: activeTab, doc: app.doc, tool: app.tool, kind, page: hit.page, u: hit.u, sel: app.sel, selObj: app.selObj?.id };
  waitingDrag = w;
  viewport.classList.add('waiting');
  try { viewport.setPointerCapture(e.pointerId); } catch {} // its release reaches us and drops the wait
  const captured = viewport.hasPointerCapture(e.pointerId);
  // the page's analysis is asked for now; its arrival wakes the waiters too
  if (!hit.page._infoDone) rasterInfo(hit.page).then(wake, wake);
  w.waiter = when(() => !editsQueued && hit.page._infoDone, () => {
    if (waitingDrag !== w) return;
    waitingDrag = null;
    viewport.classList.remove('waiting');
    queueMicrotask(wake); // whatever waited for no waiting drag (a tab switch), started or not
    if (captured && !viewport.hasPointerCapture(e.pointerId)) return; // (its release went elsewhere)
    // the live target: the page point under the original screen point, the handle there now
    const handle = document.elementFromPoint(e.clientX, e.clientY)?.dataset?.h, h = downHit(e, handle);
    // (a tab being closed goes idle on the way: closeTab activates it first, then closes it)
    if (closing || !tabs.includes(w.tab) || activeTab !== w.tab || app.doc !== w.doc || app.tool !== w.tool || app.spaceDown || dialogOpen()) return;
    if (!h || h.page !== w.page || Math.hypot(h.u.x - w.u.x, h.u.y - w.u.y) > 0.5 || app.sel !== w.sel || app.selObj?.id !== w.selObj) return;
    if (provisionalKind(e, h, handle) !== kind) return;
    // started right here (not a microtask later), so nothing else sees "no drag" in between
    app.pending++;
    Promise.resolve(onPointerDown(e, true)).catch(fail).finally(() => app.pending--);
  });
}
// Everything that waits: woken when the queue goes idle, a drag ends or a dialog closes.
const waiters = new Set(); // { ready, run }
function when(ready, run) {
  if (ready()) return void run();
  const w = { ready, run };
  waiters.add(w);
  return w;
}
const whenP = (ready) => new Promise((r) => when(ready, r));
function wake() {
  for (const w of [...waiters]) {
    if (!waiters.has(w) || !w.ready()) continue;
    waiters.delete(w);
    w.run();
  }
  if (app.hiddenMode) setTimeout(checkWaiters);
}
// test runs: with the queue idle, no drag and no dialog, no waiter may be left behind
function checkWaiters() {
  if (!editsQueued && !app.drag && !waitingDrag && !dialogOpen() && waiters.size) console.error(`stuck waiters: ${waiters.size} with nothing to wait for`);
}
app._checkWaiters = checkWaiters;
Object.defineProperty(app, 'drag', {
  get: () => dragNow,
  set(d) {
    if (d) {
      d.pointerId ??= gesturePointer;
      d.at ??= gestureAt; // where it last heard of the pointer (onPointerUp: the release past it)
      d.ownerTab ??= activeTab; // pure drags: checked at release (onPointerUp)
      d.ownerPage ??= gesturePage;
      if (!d.start && dragFrom) d.start = dragFrom; // provisional: the snapshot from pointer-down
    }
    dragFrom = null;
    const was = dragNow;
    dragNow = d;
    dragRects = d ? new Map() : null;
    if (!d) queueMicrotask(wake);
    // (every drag's start and end, cancels included: the registry hears it as 'drag'; Show
    // Editable Boxes hides the boxes while one is in progress, the hover is cleared: w4-h)
    if (!!was !== !!d) queueMicrotask(() => emit('drag', dragNow));
  },
});
function dragStartState(page) {
  const h = app.history;
  return {
    tab: activeTab, doc: app.doc, page, history: h, pointerId: gesturePointer,
    snap: h?.snap(), undo: h?.undoStack.slice(), redo: h?.redoStack, topRedo: h?.undoStack.at(-1)?.redo, stateId: h?.stateId,
    sel: app.sel, selObj: app.selObj && { ...app.selObj },
  };
}
// back to the start: content, both stacks, state id, source tab's selection. Queued now (not a
// microtask later, as guard would) so it precedes whatever cancelled the drag; counted pending.
function restoreDragStart(s) {
  app.pending++;
  return mutate(() => {
    if (!tabs.includes(s.tab) || !s.history) return;
    const h = s.history;
    const same = h.matches(s.snap) && h.stateId === s.stateId && h.redoStack === s.redo && h.undoStack.length === s.undo.length && h.undoStack.every((x, i) => x === s.undo[i]);
    if (!same) {
      h.restore(s.snap);
      h.undoStack = s.undo.slice();
      h.redoStack = s.redo;
      if (h.undoStack.length) h.undoStack.at(-1).redo = s.topRedo;
      h.stateId = s.stateId;
    }
    if (s.tab !== activeTab) {
      s.tab.sel = s.sel;
      s.tab.selObj = s.selObj;
      return updateTitle(); // the tab strip and the window's edited state
    }
    if (!same) {
      refreshAll();
      h.onChange?.();
    }
    if (app.sel && app.sel !== s.sel && app.doc.pages.includes(app.sel.page)) return; // (a selection drawn since the drag ended stays)
    clearSelection();
    remakeMask(s.sel);
    if (isTextTool()) return selectObject(null); // (chosen since: they keep no such selection, setTool)
    if (s.sel && app.doc.pages.includes(s.sel.page)) setSelection(s.sel.page, s.sel.mask, s.sel.make);
    const o = s.selObj && app.doc.pages.includes(s.selObj.page) && s.selObj.page.objects.find((x) => x.id === s.selObj.id);
    selectObject(o ? s.selObj.page : null, o || null);
  }, null).catch(fail).finally(() => app.pending--);
}
// End a live (or waiting) drag; restore also puts a provisional one back as it started.
function cancelDrag(restore = false, d = app.drag) {
  if (waitingDrag) {
    // a provisional drag still waiting for the queue: it never starts, no waiter left
    waiters.delete(waitingDrag.waiter);
    waitingDrag = null;
    viewport.classList.remove('waiting');
    queueMicrotask(wake);
  }
  if (!d) return;
  if (app.drag === d) app.drag = null;
  d.cancel?.(); // a drag's own preview (text width handles)
  endTabHover();
  for (const v of shown) {
    for (const rec of v.objEls.values()) rec.el.style.transform = '';
    if (v.selBox) v.selBox.style.translate = '';
    v._dirtyOverlay = true;
    v.drawOverlay();
  }
  if (app.selObj) app.views.get(app.selObj.page)?.drawHandles(); // a resize preview
  viewport.classList.remove('panning');
  refreshPins();
  if (restore && d.start) return restoreDragStart(d.start);
}
// (not on window blur: a menu, dialog or DevTools can blur; a missed release shows as a move with no button)
viewport.addEventListener('scroll', () => waitingDrag && cancelDrag());
viewport.addEventListener('scroll', forgetDragRects, { capture: true, passive: true });
window.addEventListener('resize', forgetDragRects);
const dragPointer = (e) => e.pointerId === (app.drag?.pointerId ?? waitingDrag?.pointerId);
window.addEventListener('pointercancel', (e) => dragPointer(e) && cancelDrag(true));
window.addEventListener('lostpointercapture', (e) => dragPointer(e) && dragLost(e), true); // (wherever the capture was; pointerup clears app.drag first)
function dragLost(e) {
  if (waitingDrag) return cancelDrag(); // (nothing done yet, and its release would only drop it: it never starts)
  const d = app.drag;
  lostRelease(e, d, () => d === app.drag && cancelDrag(true));
}
// external opens (open-path IPC, dropped files) wait for no drag and no dialog, then run in order
let externalChain = Promise.resolve();
const isFree = () => !app.drag && !waitingDrag && !dialogOpen();
// resolves when free, rechecked at the end (a waiter woken at the same time may start a drag)
async function untilFree() {
  do await whenP(isFree);
  while (!isFree());
}
function external(fn) {
  const run = externalChain.then(untilFree).then(fn);
  externalChain = run.catch(() => {});
  return run;
}
// (`sel`: the selection there when it was asked for; one drawn since, while it waited, stays)
const historyStep = (way, sel) => mutate(() => {
  const h = app.history, before = h?.snap();
  if (!h?.[way]()) return;
  const moved = h[way === 'undo' ? 'redoStack' : 'undoStack'].at(-1).moved;
  holdCurrent++;
  try {
    if (app.sel === sel || !app.doc.pages.includes(app.sel?.page)) clearSelection();
    if (app.selObj && !getObj()) app.selObj = null;
    // undo/redo can take the current page away (an inserted page): the anchor rule picks
    // its replacement from what is visible (refreshAll), then the view goes to the change;
    // the current page is announced once
    refreshAll();
    renderPanel();
    showStep(stepChanges(before, h.snap(), moved));
  } finally {
    holdCurrent--;
  }
  noteCurrent();
  noteAnchor();
});
// A close or quit asked (main.js, question `ask`) while edits or tab requests run: answer
// once both are done, checked again a macrotask later (finishing one can queue another), with
// the edited state they leave. Escape cancels the close or quit; main cancels the wait when
// that quit ends elsewhere (another window's Cancel, a failed save): `wait-cancel`.
let closeWait = null;
// main.js asks here first while the open editor's text reaches past its page
function tellOffPage(off) {
  if (off !== !!tellOffPage.told) host.setState({ offPage: (tellOffPage.told = off) });
}
async function waitIdleForClose(ask) {
  if (closeWait) closeWait.cancelled = 'replaced';
  const w = (closeWait = { ask, cancelled: false });
  const settled = () => !editsQueued && !tabsPending && !textWaiting();
  // (the keys typed for a text click still loading are in the editor, or committed, before the
  // question; a click with none is dropped)
  for (const t of tabs) if (t.doc) settlePendingText(t.doc);
  app.commitForm?.();
  reportBusy();
  await busy('Finishing edits… (Esc to cancel)', async () => {
    for (;;) {
      await whenP(() => w.cancelled || settled());
      if (w.cancelled) return;
      await new Promise((r) => setTimeout(r, 0));
      if (settled()) return;
    }
  });
  if (closeWait !== w) return; // a newer question took over
  closeWait = null;
  if (w.cancelled === 'user') return host.cancelClose(ask);
  if (w.cancelled) return; // main ended it
  // text open in the editor that would land outside its page: the close stops here with that
  // warning, before any question about saving, and the editor stays open
  if (editor.isOpen && editor.active.offPage && commitText() === false) return host.cancelClose(ask);
  updateTitle(); // the edited state the close decides on
  host.setState({ offPage: (tellOffPage.told = false) });
  host.idleForClose(ask, busySeq);
}
// commands that run with no file open (features add theirs with `noDoc`)
const noDocCommands = new Set(['open', 'tutorial', 'save-and-close']);
// the switches of the interface itself (their buttons: data-keep): nothing the user is doing ends
const KEEP = new Set(['view.light', 'view.inspector']);
let lastCmd = { cmd: '', at: 0 };
function runCommand(cmd, arg, bar = false) {
  // a close or quit is waiting for pending edits (main.js): finish them, then report back
  if (cmd.startsWith('wait-idle:')) return void waitIdleForClose(+cmd.split(':')[1]);
  if (cmd.startsWith('wait-cancel:')) {
    if (closeWait?.ask === +cmd.split(':')[1]) (closeWait.cancelled = 'main'), wake();
    return;
  }
  emit('stage', cmd); // (a page drag in the sidebar or the Organize grid is over, pagedrag.js)
  if (app.pageHold?.() && cmd !== 'save-and-close') return; // (a page of a list is held down: a command only cancels that; the close prompt's save goes on)
  // the same shortcut can arrive from the menu and from keydown; run it once
  const now = performance.now();
  if ((cmd === 'undo' || cmd === 'redo') && lastCmd.cmd === cmd && now - lastCmd.at < 60) return;
  lastCmd = { cmd, at: now };
  // a dialog is open: edit commands act on its field, nothing reaches the document
  if (dialogOpen() && cmd !== 'save-and-close') {
    if (['undo', 'redo', 'selectAll'].includes(cmd) && editableField(document.activeElement)) document.execCommand(cmd);
    return;
  }
  // a drag is live: undo/redo only cancel it, like Escape; the close prompt's save cancels
  // it and goes on; everything else is refused
  if (app.drag) {
    if (cmd === 'undo' || cmd === 'redo') return void cancelDrag(true);
    if (cmd !== 'save-and-close') return;
    cancelDrag(true);
  }
  if (!KEEP.has(cmd) && !(['delete', 'duplicate'].includes(cmd) && app.blockSelection?.())) app.blockClear?.();
  if (activeTab?.md?.command(cmd)) return;
  // typing in a field outside the page (a find bar, a panel field, a feature's editable):
  // undo/redo are the field's, never the document's
  // (`bar`: the title bar's own buttons, the document's; they leave the focus in the field)
  if ((cmd === 'undo' || cmd === 'redo') && !bar && editableField(document.activeElement)) {
    document.execCommand(cmd);
    return;
  }
  if (isTyping(document.activeElement) && ['selectAll', 'deselect', 'delete'].includes(cmd)) {
    // ⌘A while text loads (the menu takes the key): select all once it opens
    if (cmd === 'selectAll' && typeAhead && document.activeElement === typeAhead.ta) typeAhead.buf.push({ selectAll: true });
    else if (cmd === 'selectAll') document.execCommand('selectAll');
    return;
  }
  if (cmd.startsWith('tool:')) return setTool(cmd.slice(5));
  if (cmd === 'nextTab' || cmd === 'prevTab' || cmd === 'closeTab' || cmd === 'newTab') return Promise.resolve(commands[cmd]()).catch(fail);
  // save-and-close answers a close prompt, so it must run even from an empty New Tab
  if (!app.doc && !noDocCommands.has(cmd)) return;
  const fn = commands[cmd];
  if (fn) guard(fn)(arg);
}
app.run = runCommand;
host.onMenu((cmd) => (KEEP.has(cmd) || sealPendingText(), runCommand(cmd))); // (a menu command leaves the page: sealPendingText)
app.openExternal = (p) => external(() => openPath(p)); // (a file opened from outside the page: Finder, the start screen)
host.onOpenPath((p) => guard(() => app.openExternal(p))());
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-cmd]');
  if (b && !b.closest('#panel')) runCommand(b.dataset.cmd, undefined, !!b.closest('#titlebar'));
  const t = e.target.closest('[data-tool]');
  if (t) setTool(t.dataset.tool);
});

// A press on the title bar (Find in it), the rail or the left panel's heading (fields apart; a disabled
// button lets the press through to its bar, styles.css) leaves the focus
// where it is (the editor, Find, a page box: typing goes on); by the keyboard they take it as ever.
// From a field of the inspector it moves, so a value typed there is taken (but for the switches).
document.addEventListener('mousedown', (e) => {
  const bar = e.target.closest?.('#titlebar, #page-rail, .in-head');
  if (bar && !e.target.closest('input, [contenteditable]') && (e.target.closest('[data-keep]') || !document.activeElement?.closest('#panel'))) e.preventDefault();
});

// ---------- keyboard ----------
const TOOL_KEYS = { v: 'move', l: 'lasso', m: 'marquee', w: 'wand', b: 'heal', t: 'text', f: 'form', s: 'sign', h: 'hand' };
// the tool a key press chooses, if any (⇧T: Add Text)
const toolKey = (e) => {
  const k = e.key.toLowerCase();
  return !e.metaKey && !e.ctrlKey && !e.altKey && TOOL_KEYS[k] ? (k === 't' && e.shiftKey ? 'addtext' : TOOL_KEYS[k]) : null;
};
window.addEventListener('keydown', (e) => {
  // keys that scroll end a jump's hold on the current page (navigation keys jump again)
  if (/^(Arrow|Page|Home$|End$| $)/.test(e.key) && !isTyping(e.target)) userScrolls();
  if (e.isComposing || e.keyCode === 229) return; // IME composition keys aren't shortcuts
  if (e.key === 'Escape' && closeWait && !dialogOpen()) {
    closeWait.cancelled = 'user'; // the close or quit waiting for edits: cancelled
    return wake();
  }
  if (e.key === 'Escape' && waitingDrag) return cancelDrag();
  if (app.drag) {
    // during a drag: Escape (and ⌘Z / ⇧⌘Z, via runCommand) cancel it, a tool's key cancels it and
    // chooses the tool, every other key waits (one held since before isn't a choice made
    // now, and with an editor open letters are typing)
    const tool = !e.repeat && !editor.isOpen && toolKey(e);
    if (e.key === 'Escape' || tool) {
      e.preventDefault();
      cancelDrag(true);
      return tool ? setTool(tool) : undefined;
    }
    if (!((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z')) return e.preventDefault();
  }
  if (e.ctrlKey && e.key === 'Tab') {
    e.preventDefault();
    return runCommand(e.shiftKey ? 'prevTab' : 'nextTab');
  }
  if (isTyping(e.target)) return;
  if ((e.key === ' ' || e.key === 'Enter') && e.target.matches?.('button, [role="button"]')) return; // (a focused button gets its own keys: Space presses it)
  // feature shortcuts (plain keys stay typing while text is being edited)
  const fk = featureKey(e);
  if (fk && ((e.metaKey || e.ctrlKey) || !(editor.isOpen || typeAhead))) {
    e.preventDefault();
    return typeof fk === 'function' ? fk(featureCtx, e) : runCommand(fk);
  }
  if (!app.doc) return;
  const k = e.key.toLowerCase();
  // Editing text: plain keys are typing even if the box lost focus, so send
  // them back to it instead of switching tools.
  if (editor.isOpen && !e.metaKey && !e.ctrlKey) {
    if (e.key === 'Escape') return app.finishText();
    editor.refocus();
    return;
  }
  if (typeAhead && !typeAhead.buf.sealed && !e.metaKey && !e.ctrlKey) return typeAhead.ta.focus({ preventScroll: true });
  // Text still loading ("Reading text…", "Matching the font…"): a typed
  // letter must not switch tools out from under it.
  if (busyCount && TOOL_KEYS[k]) return e.preventDefault();
  if (!e.altKey && !e.shiftKey && navKey(e)) return;
  if (e.key === ' ' && !app.spaceDown) {
    app.spaceDown = true;
    viewport.classList.add('panning');
    e.preventDefault();
    return;
  }
  if (e.metaKey || e.ctrlKey) {
    if (k === 'enter' && editor.isOpen) app.finishText();
    if (k === 'z') {
      e.preventDefault();
      runCommand(e.shiftKey ? 'redo' : 'undo');
    }
    return;
  }
  if (toolKey(e)) {
    setTool(toolKey(e));
    e.preventDefault();
    return;
  }
  if (e.key === 'Escape') {
    pageTextSelection()?.removeAllRanges();
    if (uiOf(app.doc).sel.size) setPageSel([], null);
    if (app.tool === 'sign' || app.tool === 'form') setTool('move');
    if (app.tool === 'addtext') setTool('text'); // (Add Text: Escape with nothing open goes back to Edit Text)
    clearSelection();
    selectObject(null);
    return;
  }
  if (e.key === 'Backspace' || e.key === 'Delete') {
    e.preventDefault();
    runCommand('delete');
    return;
  }
  if (e.key === 'Enter') {
    const o = getObj();
    if (o?.kind === 'text') editTextObject(app.selObj.page, o);
    return;
  }
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (arrows[e.key]) {
    if (!getObj()) return;
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1, [dx, dy] = arrows[e.key], page = app.selObj.page, id = app.selObj.id;
    mutate(() => {
      const o = page.objects.find((x) => x.id === id);
      if (!o) return;
      // (it stops at the page's edge)
      const set = groupOf(page, o), d = boundStep(page, boundsOf(set), dx * step, dy * step, edgeOfAll(set));
      if (!d.dx && !d.dy) return;
      app.history.push();
      for (const x of set) replaceObj(page, translateObj(x, d.dx, d.dy));
      refresh(page);
      app.views.get(page)?.drawHandles();
      renderPanel();
    }, here(page));
  }
});
window.addEventListener('keyup', (e) => {
  if (e.key === ' ') {
    app.spaceDown = false;
    viewport.classList.remove('panning');
  }
});
// (Space let go in another window never reaches this one; a pan under way keeps its cursor)
window.addEventListener('blur', () => {
  app.spaceDown = false;
  if (!app.drag?.pan) viewport.classList.remove('panning');
});

// ---------- drag & drop files ----------
viewport.addEventListener('dragover', (e) => {
  if (e.dataTransfer.types.includes('Files')) {
    e.preventDefault();
    viewport.classList.add('drag-over');
  }
});
viewport.addEventListener('dragleave', () => viewport.classList.remove('drag-over'));
viewport.addEventListener('drop', guard(async (e) => {
  viewport.classList.remove('drag-over');
  const files = [...e.dataTransfer.files];
  if (!files.length) return;
  e.preventDefault();
  const paths = files.map((f) => host.pathForFile(f)).filter(Boolean);
  const hit = pagePoint(e);
  const images = files.filter((f) => f.type.startsWith('image/'));
  // images dropped on a page: placed there, their slot in the edit queue taken at the drop
  if (app.doc && hit && images.length) {
    return mutate(async () => {
    for (const f of images) {
      const bmp = await createImageBitmap(f);
      const c = makeCanvas(bmp.width, bmp.height);
      c.getContext('2d').drawImage(bmp, 0, 0);
      const sc = placeScale(hit.page, imageDpi(new Uint8Array(await f.arrayBuffer())));
      let w = c.width / sc, h = c.height / sc;
      const k = Math.min(1, (hit.page.width * 0.8) / w, (hit.page.height * 0.8) / h);
      addImageObjectNow(c, w * k, h * k, { page: hit.page, x: hit.u.x - (w * k) / 2, y: hit.u.y - (h * k) / 2 });
    }
    }, here(hit.page));
  }
  // other files are external opens: after a live drag or an open dialog, in order
  return external(async () => {
    for (const p of paths) await openPath(p);
  });
}));

// ---------- the properties in the left panel (#panel; features/inspector.js has the rest of the panel) ----------
const panel = $('#panel');
function renderPanel() {
  tellOffPage(!!editor.active?.offPage);
  const o = !editor.isOpen && app.doc && getObj();
  if (!app.doc) panel.innerHTML = '';
  else if (editor.isOpen) textPanel();
  else if (o) objectPanel(o);
  else if (app.tool === 'wand') wandPanel();
  else if (app.tool === 'heal') healPanel();
  else if (app.tool === 'sign') signPanel();
  else if (isTextTool()) idleTextPanel();
  else {
    if (app.blockSelection?.() || (app.sel && (app.tool === 'lasso' || app.tool === 'marquee'))) app.inspector?.selection();
    else app.inspector?.page();
    bindPanel();
  }
  if (app.doc && !editor.isOpen && app.tool === 'marquee') rectangleModePanel();
  app.hint();
  app.selBar?.(); // (the commands under a lasso, marquee or wand selection: features/selbar.js)
}
app.renderPanel = renderPanel;

function rectangleModePanel() {
  const btn = (mode, label) => {
    const on = rectangleBlocks() === (mode === 'wrap');
    return `<button class="btn${on ? ' on' : ''}" data-rect-mode="${mode}" aria-pressed="${on}">${label}</button>`;
  };
  panel.insertAdjacentHTML('afterbegin', `<div class="in-sec rectangle-mode"><h4>Rectangle</h4><div class="seg" role="group" aria-label="Rectangle selection mode">${btn('pixels', 'Pixels')}${btn('wrap', 'Wrap Rectangle')}</div></div>`);
  for (const button of panel.querySelectorAll('[data-rect-mode]')) button.onclick = () => {
    const mode = button.dataset.rectMode;
    if (app.opts.rectangleBlocks === (mode === 'wrap')) return;
    app.opts.rectangleBlocks = mode === 'wrap';
    newGesture();
    app.blockClear?.();
    app.blockHover?.(null, null, false);
    if (app.sel) clearSelection();
    if (app.selObj) selectObject(null);
    renderPanel();
    panel.querySelector(`[data-rect-mode="${mode}"]`)?.focus({ preventScroll: true });
  };
}

const inHead = (title, note = '') => `<div class="in-head"><h3>${title}</h3>${note ? `<span>${note}</span>` : ''}</div>`;
app.panelKit = { head: inHead };
const inSec = (html) => `<div class="in-sec">${html}</div>`;
const inRow = (label, html) => `<div class="row"><label>${label}</label>${html}</div>`;
// a slider and the number it stands for (`k`: shown = value × k); the range carries the attribute
const inSlider = (attr, { min, max, step = 1, value, unit = '', k = 1, off = false }) => `<div class="slide"><input type="range" min="${min}" max="${max}" step="${step}" value="${value}" ${attr} ${off ? 'disabled' : ''}><span class="field"><input class="plain val" type="number" step="any" data-scale="${k}" value="${+(value * k).toFixed(1)}" ${off ? 'disabled' : ''}>${unit ? `<span class="unit">${unit}</span>` : ''}</span></div>`;

function bindPanel() {
  for (const b of panel.querySelectorAll('[data-pcmd]')) b.onclick = () => panelCmd(b.dataset.pcmd, b);
  // a slider and its number follow each other (the number's change is the slider's)
  for (const d of panel.querySelectorAll('.slide')) {
    const r = d.querySelector('input[type=range]'), n = d.querySelector('.val'), k = +n.dataset.scale;
    const show = () => (n.value = +(+r.value * k).toFixed(1));
    r.addEventListener('input', show);
    n.addEventListener('change', () => {
      if (n.value.trim() === '' || !Number.isFinite(+n.value)) return show();
      r.value = String(+n.value / k);
      r.dispatchEvent(new Event('input', { bubbles: true }));
      r.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
}
// The whole of a page selected (`key`: the keyboard's, the current page: dropped if that changed
// while the page was analyzed).
async function selectPage(page, key = false) {
  const tab = activeTab;
  if (rectangleBlocks()) {
    const view = app.views.get(page), gesture = gestureNow();
    if (view) return app.selectBlockRange(view, { x: 0, y: 0, w: page.width, h: page.height },
      () => gestureLive(gesture, page) && rectangleBlocks() && (!key || app.current === page));
    return;
  }
  if (!page._infoDone) {
    await rasterInfo(page);
    // another tab, page or document by now: the key press is dropped
    if (activeTab !== tab || (key && app.current !== page) || !app.doc?.pages.includes(page)) return;
  }
  const { W, H } = pageWork(page);
  if (!['lasso', 'marquee', 'wand'].includes(app.tool)) setTool('marquee');
  setSelection(page, maskFromRect(0, 0, W, H));
}
async function floatSelection(sel) {
  const o = await liftSelection(false, sel);
  const page = o && app.doc?.pages.find((p) => p.objects.some((x) => x.id === o.id));
  if (page) selectGroup(page, lifts.get(o).objs); // (another tab in front by now: nothing to select here)
}
async function duplicateSelection(sel) {
  const o = await liftSelection(true, sel);
  return mutate(() => {
    const page = app.doc.pages.find((p) => p.objects.some((x) => x.id === o.id));
    if (!page) return;
    const { objs } = lifts.get(o), d = boundStep(page, boundsOf(objs), 10 / app.zoom, 10 / app.zoom, edgeOfAll(objs)), n = objs.map((x) => translateObj(x, d.dx, d.dy));
    for (const x of n) replaceObj(page, x);
    refresh(page);
    selectGroup(page, n);
  });
}
// The selection bar's commands (selbar.js): on the selection it was shown for and on that
// selection's page, whichever page is current; nothing once that selection is gone.
const selActions = {
  liftMove: floatSelection,
  duplicate: duplicateSelection,
  copy: (sel) => copySelection(false, sel),
  cut: (sel) => copySelection(true, sel),
  delete: (sel) => mutate(() => eraseSelection(sel), here(sel.page)),
  selectAll: (sel) => selectPage(sel.page),
};
app.selCmd = (cmd, sel) => {
  if (app.drag || waitingDrag || dialogOpen() || !sel) return; // (as panelCmd)
  if (app.blockSelection?.() === sel) {
    if (['copy', 'cut', 'selectAll'].includes(cmd)) guard(() => selActions[cmd](sel))();
    else guard(() => app.blockAction(cmd, sel))();
  } else if (app.sel === sel) guard(() => selActions[cmd](sel))();
};
function panelCmd(cmd, b) {
  if (app.drag || waitingDrag || dialogOpen()) return; // same guard as runCommand
  const fn = panelActions[cmd] || commands[cmd];
  if (fn) guard(fn)(b);
}
// a panel edit of the selected object, in the edit queue (the selection read when it runs)
function editSelected(fn) {
  const page = app.selObj?.page, id = app.selObj?.id; // read at the click
  return mutate(() => {
    const o = page?.objects.find((x) => x.id === id);
    if (o) fn(o, page);
  }, here(page));
}

function wandPanel() {
  const own = inSec(inRow('Tolerance', inSlider('data-opt="wandTol"', { min: 1, max: 120, value: app.opts.wandTol }))
    + `<label class="check"><input type="checkbox" data-opt="wandContig" ${app.opts.wandContig ? 'checked' : ''}>Contiguous only</label>`);
  if (app.sel) app.inspector?.selection(own);
  else panel.innerHTML = inHead('Magic wand') + own;
  for (const inp of panel.querySelectorAll('[data-opt]')) inp.oninput = () => (app.opts[inp.dataset.opt] = inp.type === 'checkbox' ? inp.checked : +inp.value);
  bindPanel();
}
const panelActions = {
  liftMove: () => floatSelection(app.sel),
  copy: () => copySelection(false),
  cut: () => copySelection(true),
  newSig: () => newSignature(),
  textDone: () => app.finishText(),
  textCancel: () => cancelText(),
  objDelete: () => deleteSelectedObject(),
  objFlatten: () => editSelected((o, page) => {
    app.history.push();
    flattenObject(page, o);
    selectObject(null);
    refresh(page);
  }),
  objAllPages: () => editSelected((o, page) => {
    app.history.push();
    let n = 0;
    for (const p of app.doc.pages) {
      if (p === page) continue;
      const k = page.ptPerUnit / p.ptPerUnit;
      const c = o.kind === 'text' ? withBox({ ...scaleText(o, k, o.x * k, o.y * k), id: uid() }) : { ...o, id: uid(), x: o.x * k, y: o.y * k, w: o.w * k, h: o.h * k };
      p.objects = [...p.objects, keepObj(p, c)];
      refresh(p);
      n++;
    }
    toast(`Placed on ${n} other page${n === 1 ? '' : 's'}.`);
  }),
  objFront: () => editSelected((o, page) => {
    app.history.push();
    page.objects = [...page.objects.filter((x) => x.id !== o.id), o];
    refresh(page);
  }),
  objBack: () => editSelected((o, page) => {
    app.history.push();
    page.objects = [o, ...page.objects.filter((x) => x.id !== o.id)];
    refresh(page);
  }),
  objKnockout: (b) => guard(() => setKnockout(b ? b.checked : !getObj()?.knock))(),
  objEdit: () => {
    const o = getObj();
    editTextObject(app.selObj.page, o);
  },
};

// the panel's Rotate, as -180..180
const rotShown = (rot = 0) => Math.round(rot > 180 ? rot - 360 : rot);
function showRot(rot) {
  const r = panel.querySelector('[data-f=rot]');
  if (r) r.value = r.closest('.slide').querySelector('.val').value = rotShown(rot);
}
const act = (cmd, icon, name, title = '', cls = '') => `<button class="ac ${cls}" data-pcmd="${cmd}" ${title ? `title="${title}"` : ''}>${ICONS[icon]}<span>${name}</span></button>`;
function objectPanel(o) {
  const page = app.selObj.page;
  const unit = page.source.type === 'image' ? 'px' : 'pt';
  const r1 = (v) => Math.round(v * 10) / 10;
  const num = (f, lead, v) => `<input class="plain" type="number" step="1" data-f="${f}" value="${r1(v)}" title="${lead}, in ${unit}" aria-label="${lead}">`;
  panel.innerHTML = inHead(o.kind === 'text' ? 'Text' : o.signature ? 'Signature' : 'Image')
    + inSec(inRow('Position', `<div class="pair">${num('x', 'Left', o.x)}${num('y', 'Top', o.y)}</div>`)
      + inRow('Size', `<div class="pair">${num('w', 'Width', o.w)}${num('h', 'Height', o.h)}</div>`)
      + inRow('Rotate', inSlider('data-f="rot"', { min: -180, max: 180, value: rotShown(o.rot), unit: '°' }))
      + inRow('Opacity', inSlider('data-f="opacity"', { min: 0.05, max: 1, step: 0.05, value: o.opacity ?? 1, unit: '%', k: 100 })))
    + inSec(`<div class="acts">
      ${o.kind === 'text' ? act('objEdit', 'text', 'Edit text') : ''}
      ${act('duplicate', 'copy', 'Duplicate')}
      ${act('copy', 'paste', 'Copy')}
      ${act('objAllPages', 'pages', 'All pages', 'Copy to all pages')}
      ${act('objFront', 'front', 'To front', 'Bring to front')}
      ${act('objBack', 'back', 'To back', 'Send to back')}
      ${act('objFlatten', 'merge', 'Merge', 'Bake into the page so it moves with lasso')}
      ${act('objDelete', 'trash', 'Delete', '', 'danger')}
    </div>`)
    + (o.kind === 'image' ? inSec(`<label class="check"><input type="checkbox" data-pcmd="objKnockout" ${o.knock ? 'checked' : ''}>Remove background</label>`
      + inRow('Tolerance', inSlider('data-k="knockTol"', { min: 5, max: 120, value: app.opts.knockTol }))) : '');
  for (const inp of panel.querySelectorAll('[data-f]')) {
    const live = inp.type === 'range';
    inp.addEventListener(live ? 'input' : 'change', () => {
      // the object this panel was made for, by id (a click elsewhere may deselect it first)
      const f = inp.dataset.f, v = +inp.value, first = !panel._pushed || !live, id = o.id;
      panel._pushed = live;
      mutate(() => {
      const cur = page.objects.find((x) => x.id === id);
      if (!cur) return;
      if (first) app.history.push();
      let n;
      if (f === 'x' || f === 'y') n = translateObj(cur, f === 'x' ? v - cur.x : 0, f === 'y' ? v - cur.y : 0);
      else if (f === 'w' || f === 'h') {
        if (v <= 0) return;
        const B = objectBounds(cur), k = Math.min(f === 'w' ? v / cur.w : v / cur.h, Math.max(1, Math.min(page.width / B.w, page.height / B.h)));
        n = scaledAbout(cur, k, cur);
        for (const x of groupOf(page, cur)) if (x !== cur) replaceObj(page, keepObj(page, scaledAbout(x, k, cur), objectBounds(x)));
      } else if (f === 'rot') n = { ...cur, rot: (v + 360) % 360 };
      else n = { ...cur, [f]: v };
      n = keepObj(page, n, objectBounds(cur));
      // (what was lifted with it goes along)
      if (f === 'x' || f === 'y') for (const x of groupOf(page, cur)) if (x !== cur) replaceObj(page, keepObj(page, translateObj(x, n.x - cur.x, n.y - cur.y), objectBounds(x)));
      replaceObj(page, n);
      refresh(page);
      }, here(page));
    });
    if (live) inp.addEventListener('change', () => (panel._pushed = false));
  }
  const kt = panel.querySelector('[data-k=knockTol]');
  if (kt) {
    kt.onchange = () => {
      app.opts.knockTol = +kt.value;
      if (getObj()?.knock) guard(() => setKnockout(true, app.opts.knockTol))();
    };
  }
  bindPanel();
}

function healPanel() {
  const mark = app.opts.eraseMode === 'mark', btn = (m, name) => `<button class="btn ${app.opts.eraseMode === m ? 'on' : ''}" data-erase="${m}" aria-pressed="${app.opts.eraseMode === m}" title="${name} (⇧B switches)">${name}</button>`;
  panel.innerHTML = inHead('Remove brush') + inSec(`<div class="seg">${btn('brush', 'Brush')}${btn('mark', 'Whole mark')}</div>`
    + (mark ? '<div class="note">Point at a signature or other mark: what turns red goes with one click.</div>'
      : inRow('Size', inSlider('data-opt="brush"', { min: 1, max: 80, value: app.opts.brush })) + '<div class="note">For larger areas, lasso them and press Delete.</div>'));
  for (const b of panel.querySelectorAll('[data-erase]')) b.onclick = () => app.eraseMark.setMode(b.dataset.erase);
  if (!mark) panel.querySelector('[data-opt]').oninput = (e) => (app.opts.brush = +e.target.value);
  bindPanel();
}

function signPanel() {
  panel.innerHTML = inHead('Signatures') + inSec(`<div class="sig-list">${app.signatures.map((s) => `<div class="sig-item ${s === app.activeSig ? 'active' : ''}" data-sid="${s.id}"><img src="${s.png}"><button class="x" data-del="${s.id}" title="Delete" aria-label="Delete">${ICONS.x}</button></div>`).join('')}</div>
    <button class="btn full" data-pcmd="newSig">${ICONS.plus}New signature…</button>`)
    + (app.activeSig ? inSec(inRow('Width', inSlider('data-sw', { min: 30, max: 400, value: app.activeSig.widthPt || 150, unit: 'pt' }))) : '')
    + inSec(`<div class="note">${app.signatures.length ? 'Click the page where the selected signature goes. Then move, resize or rotate it, or copy it to every page.' : 'Draw one, import a photo of your signature, or type it.'}</div>`);
  for (const it of panel.querySelectorAll('[data-sid]')) {
    it.onclick = (e) => {
      if (e.target.dataset.del) return;
      app.activeSig = app.signatures.find((s) => s.id === it.dataset.sid);
      removeGhost();
      renderPanel();
    };
  }
  for (const x of panel.querySelectorAll('[data-del]')) {
    x.onclick = async () => {
      app.signatures = app.signatures.filter((s) => s.id !== x.dataset.del);
      if (app.activeSig?.id === x.dataset.del) app.activeSig = app.signatures[0] || null;
      await host.sigRemove(x.dataset.del);
      removeGhost();
      renderPanel();
    };
  }
  const sw = panel.querySelector('[data-sw]');
  if (sw) {
    sw.oninput = () => (app.activeSig.widthPt = +sw.value);
    sw.onchange = () => host.sigUpdate(app.activeSig.id, { widthPt: app.activeSig.widthPt });
  }
  bindPanel();
}

// the text controls: `t`/`al`/`ind` give each its attribute (none in the idle form, nothing open)
const segBtn = (icon, title, attr, on, off) => `<button class="btn ${on === 'mixed' ? 'mixed' : on ? 'on' : ''}" ${on === 'mixed' ? 'aria-pressed="mixed"' : ''} ${attr} title="${title}" aria-label="${title.replace(/ \(.*/, '')}" ${off ? 'disabled' : ''}>${ICONS[icon]}</button>`;
function textForm({ options, size, color, bold, italic, underline, align, lh, lhX = '', sb = 0, sbOff = false, spacing, soft, unit, off = false, fontTitle = '' }) {
  const t = (k) => (off ? 'disabled' : `data-t="${k}"`), step = (k, v) => `<span class="field"><input type="number" min="1" step="0.5" value="${v}" ${t(k)}><span class="unit">${unit}</span></span>`;
  return inSec(`<div class="row full"><select ${t('family')} aria-label="Font" ${fontTitle ? `title="${fontTitle}"` : ''}>${options}</select></div>`
      + inRow('Size', `<div class="pair swatch-pair">${step('size', size)}<input type="color" value="${color}" ${t('color')} title="Text color"></div>`)
      + inRow('Style', `<div class="seg toggles">${segBtn('bold', 'Bold (⌘B)', t('bold'), bold, off)}${segBtn('italic', 'Italic (⌘I)', t('italic'), italic, off)}${segBtn('underline', 'Underline (⌘U)', t('underline'), underline, off)}</div>`))
    + inSec(inRow('Align', `<div class="seg">${[['left', 'Left'], ['center', 'Center'], ['right', 'Right'], ['justify', 'Justify']].map(([al, name]) => segBtn('align' + name, name, off ? '' : `data-align="${al}"`, align === al, off)).join('')}</div>`)
      + inRow('Indent', `<div class="seg toggles">${segBtn('outdent', 'Decrease indent', off ? '' : 'data-indent="-1"', false, off)}${segBtn('indent', 'Increase indent', off ? '' : 'data-indent="1"', false, off)}</div>`)
      + inRow('Line', `<div class="pair line-pair"><span class="field"><input type="number" min="0" step="0.5" value="${lh ?? ''}" placeholder="Mixed" ${t('lh')} aria-label="Line spacing"><span class="unit">${unit}</span></span><span class="note">${lhX ? lhX + '×' : ''}</span></div>`)
      + inRow('Space before', `<span class="field"><input type="number" min="0" step="0.5" value="${sb ?? ''}" placeholder="Mixed" ${sbOff ? 'disabled' : ''} ${t('sb')}><span class="unit">${unit}</span></span>`)
      + inRow('Letters', inSlider(t('spacing'), { min: -0.1, max: 0.4, step: 0.005, value: spacing, unit: '%', k: 100, off }))
      + inRow('Scan blur', inSlider(t('soft'), { min: 0, max: 1.5, step: 0.05, value: soft, off })));
}
// Edit Text or Add Text with no box open: the same controls, off, and one line
function idleTextPanel() {
  const add = app.tool === 'addtext';
  panel.innerHTML = inHead(add ? 'Add text' : 'Edit text')
    + textForm({ options: '<option>Helvetica</option>', size: 12, color: '#000000', align: 'left', lh: 14, spacing: 0, soft: 0, unit: 'pt', off: true })
    + inSec(`<div class="btn-grid"><button class="btn" disabled>Cancel</button><button class="btn" disabled>Done</button></div><div class="note">${add ? 'Click to place a text box, or drag to draw one. The font and size follow the text you typed last.' : 'Click text to edit it. Drag a box’s edge to move it.'}</div>`);
  bindPanel();
}

// the two spacing fields' values: null where the lines chosen differ
function spacingFields({ lh, sb, size, first }) {
  const r = (v) => (v == null ? null : Math.round(v * 10) / 10);
  return { lh: r(lh), lhX: lh && size ? (lh / size).toFixed(2) : '', sb: r(sb), sbOff: first };
}
function textPanel() {
  const a = editor.active;
  const st = editor.currentStyle() || a.obj.style;
  const famLabel = stackLabel(st.family) || (a.obj.matched ? a.obj.style.label || 'Matched font' : faceName(st.family));
  const families = [...FONT_CHOICES];
  const curFam = st.family;
  const isChoice = families.some((f) => curFam.replace(/"/g, '').split(',')[0].trim() === f);
  // with the caret in the text, what the next character gets (the browser's typing style)
  const states = document.activeElement === a.el ? editor.styleStates() : null, on = (cmd, fallback) => (states ? states[cmd] : fallback);
  const unit = a.page.source.type === 'image' ? 'px' : 'pt';
  panel.innerHTML = inHead('Text')
    + textForm({
      fontTitle: a.obj.matched ? `Matched ${escapeHtml(famLabel)} at ${Math.round(a.obj.style.size * 10) / 10} ${unit}` : '',
      options: (!isChoice ? `<option value="${escapeHtml(curFam)}" selected>${escapeHtml(famLabel || curFam.replace(/"/g, '').split(',')[0])} (matched)</option>` : '')
        + families.map((f) => `<option value="${escapeHtml(familyStyle(f).family)}" ${isChoice && curFam.replace(/"/g, '').split(',')[0].trim() === f ? 'selected' : ''}>${f}</option>`).join(''),
      size: Math.round(st.size * 10) / 10, color: st.color,
      bold: on('bold', st.weight >= 600), italic: on('italic', st.italic), underline: on('underline', st.underline),
      align: a.obj.align, ...spacingFields(editor.spacingState()), spacing: (st.spacing || 0) / st.size, soft: a.obj.softness || 0, unit,
    })
    + inSec(`<div class="btn-grid"><button class="btn" data-pcmd="textCancel">Cancel</button><button class="btn" data-pcmd="textDone">Done</button></div>
    ${a.offPage ? `<div class="note warn" data-offpage>${OFF_PAGE}</div>` : ''}`);
  const q = (s) => panel.querySelector(s);
  // keep the editor's selection when using the panel
  panel.querySelectorAll('button').forEach((b) => b.addEventListener('mousedown', (e) => e.preventDefault()));
  // each applies to the selection, or with none to what is typed next, in the
  // paragraph this panel was drawn for (a field's change can arrive after the
  // editor moved on to another paragraph: then it does nothing)
  for (const f of panel.querySelectorAll('[data-t], [data-align], [data-indent]')) {
    for (const k of ['onchange', 'oninput', 'onclick']) {
      Object.defineProperty(f, k, { configurable: true, set(fn) { f.addEventListener(k.slice(2), (ev) => editor.active === a && fn(ev)); } });
    }
  }
  q('[data-t=family]').onchange = (e) => editor.applyStyle({ family: e.target.value });
  q('[data-t=size]').onchange = (e) => +e.target.value > 0 && editor.applyStyle({ size: +e.target.value });
  q('[data-t=color]').oninput = (e) => editor.applyStyle({ color: e.target.value });
  q('[data-t=bold]').onclick = () => (editor.applyStyle({ bold: 1 }), renderPanel());
  q('[data-t=italic]').onclick = () => (editor.applyStyle({ italic: 1 }), renderPanel());
  q('[data-t=underline]').onclick = () => (editor.applyStyle({ underline: 1 }), renderPanel());
  panel.querySelectorAll('[data-align]').forEach((b) => (b.onclick = () => { editor.setObjProps({ align: b.dataset.align }); renderPanel(); }));
  panel.querySelectorAll('[data-indent]').forEach((b) => (b.onclick = () => editor.indent(+b.dataset.indent * a.page.width * 0.03)));
  for (const k of ['lh', 'sb']) q(`[data-t=${k}]`).onchange = (e) => {
    if (e.target.value.trim() !== '' && Number.isFinite(+e.target.value)) editor.setSpacing(k, +e.target.value);
    renderPanel(); // (the value as it was set: nothing under the least, or the old one back)
  };
  q('[data-t=spacing]').oninput = (e) => editor.applyStyle({ all: true, toggle: (s) => ({ spacing: +e.target.value * s.size }) });
  // (a slider's or the colour well's drag is one step of the editor's Undo)
  for (const f of panel.querySelectorAll('[data-t]')) f.addEventListener('change', () => editor.active === a && editor.endStep());
  q('[data-t=soft]').oninput = (e) => editor.setObjProps({ softness: +e.target.value });
  bindPanel();
}

// ---------- misc ----------
function askText(message, value = '', password = false) {
  return new Promise((resolve) => {
    const bg = el('div', 'modal-bg');
    bg.innerHTML = `<div class="modal" style="width:420px"><h2>${escapeHtml(message)}</h2>
      <div class="row"><input type="${password ? 'password' : 'text'}" value="${escapeHtml(value)}" data-in></div>
      <div class="modal-actions"><button class="btn" data-x>Cancel</button><button class="btn primary" data-ok>OK</button></div></div>`;
    const inp = bg.querySelector('[data-in]');
    const close = showDialog(bg, resolve, { onEnter: () => inp.value });
    bg.querySelector('[data-x]').onclick = () => close(null);
    bg.querySelector('[data-ok]').onclick = () => close(inp.value);
  });
}

window.addEventListener('resize', () => {
  if (app.doc) for (const v of shown) wantRender(v);
});

applyIcons();
preloadFonts();
loadSignatures().catch(fail);
setTool('move');

// ---------- features ----------
// ctx.mutate(fn, owner?). Without an owner the edit belongs to the tab in front when it was
// asked for, like any edit, and a live drag there is cancelled (put back) first. With
// `{ doc, page }` it belongs to that document, which may be in a background tab: it runs in
// the edit queue against that document (fn({ history, doc, page }); ctx.history() is that
// history until fn settles), and is skipped only if that tab closed or the page left it.
let editHistory = null;
function featureMutate(fn, o) {
  const tab = o?.doc ? tabs.find((t) => t.doc === o.doc) : activeTab;
  // a live drag is cancelled only by an edit to its source or its current (front) document
  if (!o?.doc || o.doc === app.doc || o.doc === app.drag?.start?.doc) cancelDrag(true);
  const owner = o?.doc ? { tab, doc: o.doc, page: o.page, any: true } : here(o?.page);
  return mutate(async () => {
    const history = owner.tab?.history || app.history;
    editHistory = history;
    try {
      return await fn({ history, doc: owner.doc, page: owner.page });
    } finally {
      editHistory = null;
    }
  }, owner);
}
// fn now, or after a live drag has been cancelled and put back
const afterCancel = (fn) => {
  const restoring = cancelDrag(true);
  return restoring ? restoring.then(fn) : fn();
};
// The one object every feature gets (renderer/js/features.js adds on, addOverlayPainter,
// addSidebarTab, showSidebarTab, modal, registerFeature). By reference: nothing is copied.
// what the Text tools' block selection and moves use (features/blockmove.js, w5-i)
app.guideKit = { startGuides, edgeLines }; // (the open editor's width handles, texteditor.js)
app.blockOps = { mutate, here, refresh, replaceObj, translateObj, placeAt, keepOn, boundStep, assertOnPage, liftSelectionNow, selectionParts, fillPatch, textTarget, textToolDown, startWrapDrag, busy, pageWork, pagePoint, onScrollbar,
  copyObjects: (page, objects) => writeSelectionClip(objectClip(page, objects), clipboardText(objects)),
};
const featureCtx = {
  app, host, runCommand, setTool, guard, busy, toast, fail, withTabLock,
  agent: {
    async openPdf(path) {
      const file = await host.loadFile(path);
      const parsed = await PDFDocument.load(file.bytes, { ignoreEncryption: true, updateMetadata: false });
      if (parsed.isEncrypted) throw new Error('Password-protected PDFs are unsupported.');
      const hasSignature = parsed.context.enumerateIndirectObjects().some(([, obj]) =>
        obj instanceof PDFDict && (obj.get(PDFName.of('Type')) === PDFName.of('Sig') || (obj.has(PDFName.of('ByteRange')) && obj.has(PDFName.of('Contents')))));
      const signedField = () => parsed.getForm().getFields().some((field) => field instanceof PDFSignature && field.acroField.dict.get(PDFName.of('V')));
      if (hasSignature || signedField()) {
        throw new Error('Digitally signed PDFs are unsupported.');
      }
      await loadDocument(file);
    },
    saveCopy: (path) => inTurn(() => writeDoc(path, { doc: frozenDoc(app.doc, app.history.snap()) })),
    replaceText,
  },
  // a feature's edit; see featureMutate (an explicit owner may be a background document)
  mutate: (fn, owner) => featureMutate(fn, owner),
  editTextObject: (page, o) => afterCancel(() => editTextObject(page, o)),
  addImageObject: (...a) => afterCancel(() => addImageObject(...a)),
  _beforeDialog: () => (emit('stage', 'dialog'), stopAutoscroll(), newGesture(), cancelDrag(true)), // features.js showDialog: a dialog never opens over a drag, nor a waiting click under one
  _dialogClosed: () => wake(), // waiters for "no dialog open"
  refresh, refreshAll, scrollToPage, holdCurrentPage, unitsToClient, askText, renderPanel,
  getTextModel, newTextObject, newTextLike, commitText,
  history: () => editHistory || app.history, // inside a feature edit: its document's history
  docDirty: (doc) => tabs.some((t) => t.doc === doc && tabDirty(t)),
  // unsaved work outside the undo history (OCR results): the tab is Edited until saved
  sideChange(doc) {
    doc.sideChanges = (doc.sideChanges ?? 0) + 1;
    if (app.doc) updateTitle();
    else renderTabs();
    host.setState(dirtyState()); // the window's flag, which closing reads, for any tab
  },
  interactionBusy: (editorToo = true) => !!(app.drag || waitingDrag || dialogOpen() || (editorToo && editor.isOpen)), // a drag (live, or waiting for the edit queue), a dialog or (editorToo) the text editor owns the interaction
  redrawOverlays(page) {
    for (const v of page ? [app.views.get(page)].filter(Boolean) : shown) v.drawOverlay();
  },
  _tables: { commands, noDocCommands },
  // the page operations and readers, for Organize Pages and Combine Files (features/organize.js, combine.js)
  pageOps: {
    rotatePages, deletePages, movePagesTo, insertBlank, addPagesFromFile, extractPages, copyPage,
    pagesFromFile, addBuiltTab, bringForward,
    replacePages: (pages, paths = null) => addPagesFromFile(pages.at(-1), { paths, replace: pages }),
    // pages built in the edit's slot by `build` (Combine Files' open documents: { pages, sources })
    // at the end of `doc`, if it is still the front document: one Undo step
    appendPages: (doc, build) => pageSlot(() => {
      if (!finishEdit() || app.doc !== doc) return;
      const { pages, sources } = build();
      if (!pages.length) return;
      app.history.push();
      const have = new Set(app.doc.sources.map((s) => s.key));
      app.doc.sources.push(...sources.filter((s) => !have.has(s.key)));
      app.doc.pages = [...app.doc.pages, ...pages];
      refreshAll();
      return pages;
    }, here()),
    settleText: async () => (await textSettled(), finishEdit()),
  },
};
app.features = featureCtx; // test hook
// page-edited (page, doc): a microtask after a page's objects/layers changed (model.js
// setters), for pages in an open tab. Whether a subscriber is told is decided per
// subscriber (features.js emitPageEdited): whenever the page's arrays differ from what
// that subscriber last saw, or from the page's state before its first change if it never
// saw it. Nothing can hold a flush back; writes made during a flush get the next one.
let editedPages = new Set();
const base = new WeakMap(); // page -> [layers, objects] before its first change
pageEdits.beforeChange = (p) => {
  if (!base.has(p)) base.set(p, [p.layers, p.objects]);
  if (!editedPages.size) queueMicrotask(flushEdits);
  editedPages.add(p);
};
function flushEdits() {
  const batch = editedPages;
  editedPages = new Set();
  const out = [];
  for (const t of tabs) for (const p of t.doc?.pages || []) if (batch.has(p)) out.push([p, t.doc]);
  for (const [p, d] of out) emitPageEdited(p, d, base.get(p));
}
startFeatures(featureCtx);
for (const event of ['page-edited', 'ocr-page']) featureCtx.on(event, (page) => {
  const view = app.views.get(page);
  if (app.tool === 'move' && view?.visible) showPageText(view, event === 'ocr-page').catch(fail);
});
// (every registry event may change what lies under a resting pointer: its hover is cleared)
for (const ev of ['tab-switch', 'view-visible', 'view-hidden', 'pages-changed', 'page-current', 'zoom', 'history', 'page-edited', 'ocr-page', 'doc-open', 'doc-close', 'tool']) featureCtx.on(ev, () => clearTextHover());
featureCtx.on('tab-switch', () => moveToast(true));
featureCtx.on('sidebar-layout', () => moveToast(false));
featureCtx.on('pages-changed', (doc) => {
  // a page back in the document (undo of a delete) may hold arrays it got while it was
  // out: every page that has ever changed is checked again, per subscriber
  for (const p of doc.pages) {
    if (!base.has(p)) continue;
    if (!editedPages.size) queueMicrotask(flushEdits);
    editedPages.add(p);
  }
  // a drag whose page left its document is over
  const d = app.drag, page = d?.start?.page || d?.ownerPage, owner = d?.start?.doc || d?.ownerTab?.doc;
  if (page && owner === doc && !doc.pages.includes(page)) cancelDrag(true);
});
// Page menu items beyond main.js's (they act on the sidebar selection)
registerFeature({
  id: 'pages',
  menu: [
    { menu: 'Page', label: 'Rotate Page Left', cmd: 'rotatePageLeft' },
    { menu: 'Page', label: 'Insert Pages from File…', cmd: 'addPages' },
    { menu: 'Page', label: 'Extract Pages to New Tab', cmd: 'extractPages', separatorBefore: true },
  ],
});
