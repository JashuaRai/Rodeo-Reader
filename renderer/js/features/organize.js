// Organize Pages (View > Organize Pages, ⇧⌘O): a grid of the front document's pages over the page
// view, its commands at the left where the tools are, the page box and the size at the right where the
// rail is. Its Pages field selects by typing (3-9, 14). It adds no page operation: every action runs one of app.js's
// (ctx.pageOps) on the grid's selection, which is the sidebar's page selection, so each is
// one Undo step and goes through the edit queue like the sidebar's. See
// docs/briefs/W3-G-organize-combine.md.
import { registerFeature, dialogOpen, pageMenu as openMenu, closeMenus } from '../features.js';
import { renderComposite } from '../render.js';
import { PageDrag, contextClick, gapRef as gapOf, place as placeOf, moveToGap, filesToGap } from './pagedrag.js';
import { pageField } from './gotopage.js';
import { parseRange, fileKey } from './combine.js';
import { ICONS } from '../icons.js';

const MIN_ACROSS = 4, MAX_ACROSS = 12, PAD = 16, GAP = 16, LABEL = 42, BOT = 4; // (a cell: 16 px around the picture, its 42 px foot, 4 px of the space between two plates)
const dpr = () => window.devicePixelRatio || 1;
let ctx, app, ops, origScroll, origGoTo;
let root, titleEl, hintEl, scroller, grid, countEl, plus, dnd, hover, field, rangeBox, rangeKind, rangeErr, clearBtn, words, sizeEl, smaller, bigger, prevBtn, nextBtn;
let doc = null; // the document shown (null: closed)
let across = 6;
let sel = new Set(), anchor = null, focus = null;
const cells = new Map(); // page -> { page, el, box, canvas, label, i, sig, failed }
let geo = null;
let returnTo = null; // the current page when it opened
let opened = null; // the page order and the selection when it opened (closing with neither changed: no navigation)
let press = null; // a pointer-down on a cell, before it is a click or a drag (the drag itself: dnd, pagedrag.js)
let renders = 0; // thumbnail renders running

const isOpen = () => !!doc;
const inDoc = (p) => !!doc && doc.pages.includes(p);
const ordered = () => (doc ? doc.pages.filter((p) => sel.has(p)) : []);

// ---------- open / close ----------
async function open() {
  if (doc || !app.doc) return;
  if (!(await ops.settleText())) return; // a pending or open text edit is settled before the view covers it
  if (doc || !app.doc) return;
  show(app.doc);
  scroller.focus({ preventScroll: true });
}
// per document: where the grid was (scroll, cursor), kept while the view is open and the
// user switches tabs (weak: it goes with the document)
const kept = new WeakMap();
function show(d) {
  closeMenu(); // (a menu, the "+", the hover controls or a drag of the document it leaves never acts on the next one)
  hideHover();
  if (plus) plus.hidden = true;
  endDrag();
  if (doc) kept.set(doc, { top: scroller.scrollTop, anchor, focus, returnTo, opened });
  const k = kept.get(d);
  kept.delete(d);
  doc = d;
  returnTo = k?.returnTo || app.current;
  // the tab's own selection (the sidebar's): the grid and the sidebar are one selection
  sel = new Set(app.selectedPages());
  opened = k?.opened || { pages: d.pages, sel: ordered().map((p) => p.id).join() };
  anchor = inDoc(k?.anchor) ? k.anchor : ordered()[0] || null;
  focus = inDoc(k?.focus) ? k.focus : ordered().at(-1) || null;
  dropCells();
  // Combine Files' staging tab (combine.js): Acrobat's page view, with Combine and Cancel
  root.classList.toggle('combining', !!d.combining);
  titleEl.textContent = d.combining ? 'Combine files' : 'Organize pages';
  hintEl.textContent = d.combining ? 'Drag pages into the order you want, then Combine.' : 'Drag pages to move them. Shift-click selects a range.';
  root.hidden = false;
  document.getElementById('organize-btn').classList.add('on');
  app.coverPages(true); // the page views leave the render window (view-hidden)
  layout();
  const i = d.pages.indexOf(app.current);
  scroller.scrollTop = k ? k.top : i > 0 ? Math.max(0, rowTop(i) - geo.rowH / 2) : 0;
  windowCells();
  updateCount();
}
// back to the page view: at `target`, else the first selected page, else the page that was
// current when it opened (scroll = false: the caller scrolls itself)
function close(target = null, scroll = true) {
  if (!doc) return;
  const d = doc;
  endDrag();
  closeMenu();
  hideHover();
  plus.hidden = true;
  // no navigation choice (no page given, the selection and the page order as they were when it
  // opened): the page view stays exactly where it was under the grid
  const chosen = target || d.pages !== opened?.pages || ordered().map((p) => p.id).join() !== opened?.sel;
  target ||= ordered()[0] || (inDoc(returnTo) ? returnTo : app.current);
  if (!chosen) scroll = false;
  doc = null;
  opened = null;
  // nothing of the document stays here (its pages and, through them, its bytes)
  sel = new Set();
  anchor = focus = returnTo = null;
  root.hidden = true;
  document.getElementById('organize-btn').classList.remove('on');
  dropCells();
  app.coverPages(false); // the views in the render window come back (view-visible)
  if (scroll && target && app.doc === d && d.pages.includes(target)) origScroll(target, false);
  app.focusView(); // (the keyboard goes back to the page view)
}
const toggle = () => (doc?.combining ? undefined : doc ? close() : open()); // (combining: Combine or Cancel ends it)
// the strip's page box: page i (1-based) scrolled to in the grid and selected
function gridGo(i) {
  if (!doc || !doc.pages[i - 1]) return;
  const p = doc.pages[i - 1];
  setSel([p], p, p);
  revealIndex(i - 1);
  windowCells();
}

// ---------- geometry ----------
function layout() {
  hideHover(); // (placed for the old geometry)
  const n = doc.pages.length, W = Math.max(200, scroller.clientWidth - 2 * PAD);
  // (never narrower than a 48 px picture: fewer across in a narrow window)
  const cols = Math.max(1, Math.min(across, Math.floor(W / (2 * GAP + 48))));
  const cellW = Math.floor(W / cols), boxW = cellW - 2 * GAP, boxH = Math.round(boxW * 1.3);
  geo = { cols, cellW, boxW, boxH, rowH: GAP + boxH + LABEL + BOT, x0: PAD + Math.floor((W - cellW * cols) / 2), n };
  showAcross();
  grid.classList.toggle('tight', cellW - 8 < HOVER_W);
  grid.style.height = 2 * PAD + Math.ceil(n / cols) * geo.rowH + 'px';
}
const rowTop = (i) => PAD + Math.floor(i / geo.cols) * geo.rowH;
const colLeft = (c) => geo.x0 + c * geo.cellW;
// the gap under a grid point: 0 (before the first page) .. n (after the last)
function gapAt(x, y) {
  const row = Math.max(0, Math.floor((y - PAD) / geo.rowH));
  const col = Math.max(0, Math.min(geo.cols, Math.round((x - geo.x0) / geo.cellW)));
  return Math.min(geo.n, row * geo.cols + col);
}
// where the marker of gap g goes: the left edge of page g, or the right edge of the page
// before it at the end of a row (atEnd)
function gapPos(g, atEnd) {
  const end = g === geo.n ? g > 0 : atEnd && g % geo.cols === 0 && g > 0;
  const i = end ? g - 1 : g, c = end ? (i % geo.cols) + 1 : i % geo.cols;
  return { x: colLeft(c), y: rowTop(i) };
}
const gridPoint = (e) => {
  const r = grid.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
};
// the page whose box is under a grid point (null: empty space)
function pageAt(x, y) {
  const row = Math.floor((y - PAD) / geo.rowH), col = Math.floor((x - geo.x0) / geo.cellW);
  if (row < 0 || col < 0 || col >= geo.cols) return null;
  const i = row * geo.cols + col, dx = x - colLeft(col), dy = y - PAD - row * geo.rowH;
  if (i >= geo.n || dx < GAP || dx > geo.cellW - GAP || dy < GAP || dy > geo.rowH - BOT) return null;
  return doc.pages[i];
}

// ---------- cells (only rows within a screen of the viewport are in the DOM) ----------
function makeCell(p) {
  const c = { page: p, el: document.createElement('div'), box: document.createElement('div'), canvas: document.createElement('canvas'), label: document.createElement('span'), num: document.createElement('u'), check: document.createElement('i'), sig: null, failed: null };
  c.el.className = 'org-cell';
  c.box.className = 'org-box';
  c.canvas.width = c.canvas.height = 1;
  c.check.className = 'org-check';
  c.check.innerHTML = ICONS.check;
  c.box.appendChild(c.canvas);
  c.label.append(c.num);
  c.el.append(c.box, c.label, c.check);
  c.el._page = p;
  grid.appendChild(c.el);
  cells.set(p, c);
  return c;
}
function releaseCell(c) {
  c.canvas.width = c.canvas.height = 1; // its pixels go with it
  c.sig = null;
  c.el._page = null;
  c.el.remove();
}
function dropCells() {
  for (const c of cells.values()) releaseCell(c);
  cells.clear();
}
function windowCells() {
  if (!doc) return;
  const top = scroller.scrollTop, h = scroller.clientHeight || 800, { cols, rowH } = geo;
  const r0 = Math.max(0, Math.floor((top - h - PAD) / rowH)), r1 = Math.floor((top + 2 * h) / rowH);
  const i0 = r0 * cols, i1 = Math.min(doc.pages.length - 1, (r1 + 1) * cols - 1);
  const want = new Set(doc.pages.slice(i0, i1 + 1));
  for (const [p, c] of cells) if (!want.has(p)) (releaseCell(c), cells.delete(p));
  for (let i = i0; i <= i1; i++) {
    const p = doc.pages[i], c = cells.get(p) || makeCell(p);
    c.i = i;
    c.el.style.cssText = `left:${colLeft(i % cols)}px;top:${rowTop(i)}px;width:${geo.cellW}px;height:${rowH}px`;
    c.box.style.cssText = `width:${geo.boxW}px;height:${geo.boxH}px`;
    placeCheck(c);
    const label = labelOf(i);
    if (c.num.textContent !== label) c.num.textContent = label;
    c.num.classList.toggle('file', !!doc.combining && label !== String(p.index + 1));
    c.label.title = doc.combining ? `${fileName(p)}${p.source.type === 'pdf' ? `, page ${p.index + 1}` : ''}` : '';
    markCell(c);
  }
  pump();
}
// combining: a file's name under the first page of each run of its pages, then its own page numbers (Acrobat's)
function fileName(p) {
  const src = p.source.key && doc.sources.find((s) => s.key === p.source.key);
  return doc.combining.names.get(fileKey(p)) ?? src?.path?.split('/').pop() ?? (p.source.type === 'blank' ? 'Blank page' : p.source.type === 'image' ? 'Image' : 'Page');
}
function labelOf(i) {
  if (!doc.combining) return String(i + 1);
  const p = doc.pages[i], prev = doc.pages[i - 1];
  return prev && fileKey(prev) === fileKey(p) && p.source.type === 'pdf' ? String(p.index + 1) : fileName(p);
}
function markCell(c) {
  c.el.classList.toggle('selected', sel.has(c.page));
  c.el.classList.toggle('current', c.page === app.current);
  c.el.classList.toggle('focus', c.page === focus);
  c.el.classList.toggle('moving', !!dnd.pages?.includes(c.page));
}
const markAll = () => cells.forEach(markCell);

// ---------- thumbnails: the sidebar's renderer (renderComposite, edits included) ----------
const sigOf = (p) => [p.layers, p.objects, p.userRotation, geo.boxW, dpr()];
const same = (a, b) => !!a && !!b && a.every((x, i) => x === b[i]);
function nextCell() {
  const mid = scroller.scrollTop + scroller.clientHeight / 2;
  let best = null, bd = Infinity;
  for (const c of cells.values()) {
    const s = sigOf(c.page);
    if (same(c.sig, s) || same(c.failed, s) || c.busy) continue;
    const d = Math.abs(rowTop(c.i) + geo.rowH / 2 - mid);
    if (d < bd) (bd = d), (best = c);
  }
  return best;
}
// two at a time, nearest the middle of the viewport first
function pump() {
  while (doc && renders < 2) {
    const c = nextCell();
    if (!c) return;
    renders++;
    c.busy = true;
    renderCell(c).finally(() => {
      c.busy = false;
      renders--;
      pump();
    });
  }
}
// the check, at its picture's top left corner
function placeCheck(c) {
  const p = c.page, rot = p.userRotation % 180 !== 0, w = rot ? p.height : p.width, h = rot ? p.width : p.height, k = Math.min(geo.boxW / w, geo.boxH / h);
  c.check.style.left = Math.round((geo.cellW - w * k) / 2) - 13 + 'px';
  c.check.style.top = GAP + Math.round((geo.boxH - h * k) / 2) - 13 + 'px';
}
async function renderCell(c) {
  const p = c.page, sig = sigOf(p), rot = p.userRotation % 180 !== 0;
  const pw = rot ? p.height : p.width, ph = rot ? p.width : p.height;
  const k = Math.min(geo.boxW / pw, geo.boxH / ph);
  let cv = await renderComposite(p, Math.min(k * dpr(), 4), { cache: false }).catch(() => null); // (holds the page while it renders)
  if (cells.get(p) !== c) return void (cv && (cv.width = 0)); // scrolled away meanwhile
  if (!cv) return void (c.failed = sig);
  if (!same(sigOf(p), sig)) return void (cv.width = 0); // edited meanwhile: wanted again
  if (p.userRotation) {
    const r = document.createElement('canvas');
    r.width = rot ? cv.height : cv.width;
    r.height = rot ? cv.width : cv.height;
    const g = r.getContext('2d');
    g.translate(r.width / 2, r.height / 2);
    g.rotate((p.userRotation * Math.PI) / 180);
    g.drawImage(cv, -cv.width / 2, -cv.height / 2);
    cv.width = 0;
    cv = r;
  }
  c.canvas.width = cv.width;
  c.canvas.height = cv.height;
  c.canvas.getContext('2d').drawImage(cv, 0, 0);
  c.canvas.style.width = Math.round(pw * k) + 'px';
  c.canvas.style.height = Math.round(ph * k) + 'px';
  cv.width = 0;
  c.sig = sig;
}

// ---------- selection ----------
function setSel(pages, a = anchor, f = focus) {
  closeMenu(); // (a menu opened for other pages, or another cursor, never outlives the change)
  sel = new Set(pages);
  anchor = a;
  focus = f;
  app.setPageSelection(ordered()); // the sidebar's selection: the Page menu acts on it too
  markAll();
  updateCount();
}
const needSel = []; // the buttons that act on the selection
const plural = (n) => `${n} page${n === 1 ? '' : 's'}`;
function updateCount() {
  field?.f?.show();
  if (!doc) return;
  const n = ordered().length, N = doc.pages.length;
  for (const b of needSel) b.disabled = !n;
  words.extract.textContent = n ? `Extract ${plural(n)}` : 'Extract';
  words.delete.textContent = n ? `Delete ${plural(n)}` : 'Delete';
  countEl.textContent = n ? `${n} of ${N} selected` : plural(N);
  clearBtn.hidden = !n;
  const i = field.f ? Number(field.f.num()) : 0;
  prevBtn.disabled = i <= 1;
  nextBtn.disabled = i >= N;
  if (document.activeElement !== rangeBox) showRange();
}
// ---------- the Pages field ----------
// Typing selects: what is a list of pages and ranges of this document is the selection at once, anything
// else changes nothing, and Return on it says why, in place. Out of it, it says what is selected.
const rangeText = (list) => {
  const out = [];
  for (let k = 0; k < list.length; k++) {
    const a = list[k];
    while (list[k + 1] === list[k] + 1) k++;
    out.push(a === list[k] ? String(a) : `${a}-${list[k]}`);
  }
  return out.join(', ');
};
function showRange() {
  const at = new Map(doc.pages.map((p, i) => [p, i + 1]));
  rangeBox.value = rangeText(ordered().map((p) => at.get(p)));
  rangeError('');
  const n = sel.size, N = doc.pages.length, odd = ordered().filter((p) => at.get(p) % 2).length;
  rangeKind.value = n && n === N ? 'all' : n && odd === n && n === Math.ceil(N / 2) ? 'odd' : n && !odd && n === Math.floor(N / 2) ? 'even' : 'range';
}
function rangeError(text) {
  rangeErr.textContent = text;
  rangeErr.hidden = !text;
  countEl.hidden = !!text;
  rangeBox.classList.toggle('bad', !!text);
}
// (empty or complete: the pages; else why not)
function typedPages() {
  const t = rangeBox.value.trim();
  return t ? parseRange(t, doc.pages.length) : { pages: [] };
}
function typeRange() {
  const r = typedPages();
  if (r.error) return;
  rangeError('');
  pick([...new Set(r.pages)]);
}
function pick(list) {
  const pages = list.map((i) => doc.pages[i]);
  setSel(pages, pages[0] || null, pages.at(-1) || null);
}
function endRange() {
  if (!doc) return;
  const r = typedPages();
  if (r.error) return rangeError(r.error.replace(/ \(use forms.*/, '. Use forms like 3-9, 14.'));
  showRange();
  scroller.focus({ preventScroll: true });
  if (r.pages.length) revealIndex(Math.min(...r.pages)), windowCells();
}
function clickPage(e, p) {
  if (e.target.closest?.('.org-check')) {
    // (its check: this page in or out, the others as they are)
    const s = new Set(sel);
    s.has(p) ? s.delete(p) : s.add(p);
    return setSel(s, p, p);
  }
  if (e.shiftKey && inDoc(anchor)) {
    const i = doc.pages.indexOf(anchor), j = doc.pages.indexOf(p);
    setSel(doc.pages.slice(Math.min(i, j), Math.max(i, j) + 1), anchor, p);
  } else if (e.metaKey || e.ctrlKey) {
    const s = new Set(sel);
    s.has(p) ? s.delete(p) : s.add(p);
    setSel(s, p, p);
  } else setSel([p], p, p);
}
function moveFocus(dx, extend) {
  const n = doc.pages.length;
  if (!n) return;
  const i0 = inDoc(focus) ? doc.pages.indexOf(focus) : -1;
  const i = i0 < 0 ? 0 : Math.max(0, Math.min(n - 1, i0 + dx));
  const p = doc.pages[i];
  if (extend && inDoc(anchor)) {
    const a = doc.pages.indexOf(anchor);
    setSel(doc.pages.slice(Math.min(a, i), Math.max(a, i) + 1), anchor, p);
  } else setSel([p], p, p);
  revealIndex(i);
}
function revealIndex(i) {
  const y = rowTop(i), h = scroller.clientHeight;
  if (y < scroller.scrollTop) scroller.scrollTop = y - PAD;
  else if (y + geo.rowH > scroller.scrollTop + h) scroller.scrollTop = y + geo.rowH - h + PAD;
}
// after an action: the result is selected; the scroll position stays unless none of it shows
function showResult(pages) {
  if (!doc) return;
  pages = (pages || []).filter(inDoc);
  setSel(pages, pages[0] || null, pages.at(-1) || null);
  const idx = pages.map((p) => doc.pages.indexOf(p));
  const top = scroller.scrollTop, h = scroller.clientHeight;
  if (idx.length && !idx.some((i) => rowTop(i) + geo.rowH > top && rowTop(i) < top + h)) revealIndex(idx[0]);
}

// ---------- actions (each an existing page operation) ----------
// a gap by the pages on either side of it, and where it is now (pagedrag.js, shared with the sidebar)
const gapRef = (g) => gapOf(doc, g);
const place = (ref) => placeOf(doc, ref);
function need() {
  const pages = ordered();
  if (!pages.length) ctx.toast('Select pages first.');
  return pages;
}
const act = {
  // (`pages`: the ones a menu was opened for, those still in the document; else the selection)
  rotate: async (deg, list = null) => {
    const pages = list ? list.filter(inDoc) : need();
    if (pages.length) await ops.rotatePages(pages, deg), showResult(pages);
  },
  delete: async (list = null) => {
    const pages = list ? list.filter(inDoc) : need();
    if (!pages.length) return;
    await ops.deletePages(pages);
    if (doc && !pages.some(inDoc)) setSel([], null, null); // (refused: every page; the selection stays)
  },
  extract: async (list = null) => {
    const pages = list ? list.filter(inDoc) : need();
    if (pages.length) await ops.extractPages(pages);
  },
  // pages from a file (picked, or `paths`) in place of `list`: one Undo step
  replace: async (list, paths = null) => {
    const pages = list.filter(inDoc);
    if (!pages.length) return;
    const added = await ops.replacePages(pages, paths);
    if (added?.length) showResult(added);
  },
  // move `pages` into gap g (0..n)
  move: async (pages, g) => {
    if (!doc) return;
    await moveToGap(ops, doc, pages, g);
    showResult(pages);
  },
  // a blank page into a gap (gapRef: the pages on either side, so an Undo or another edit
  // before it runs doesn't send it elsewhere)
  blank: async (gap) => {
    if (!doc) return;
    const { page, before } = place(gap);
    const p = await ops.insertBlank(page, before);
    if (p) showResult([p]);
  },
  // pages from files (picked, or `paths`) into a gap, in the order given
  files: async (gap, paths = null) => {
    if (!doc) return;
    const added = await filesToGap(ops, doc, gap, paths);
    if (added?.length) showResult(added);
  },
  // the strip's inserts: after the last selected page, or at the end
  afterSel: () => {
    const last = ordered().at(-1);
    return gapRef(last ? doc.pages.indexOf(last) + 1 : doc.pages.length);
  },
};

// ---------- menus ----------
const closeMenu = closeMenus;
const menu = (x, y, items, above = null) => openMenu(x, y, items, { cls: 'org-menu', above });
function pageMenu(e, p) {
  e.preventDefault();
  if (!sel.has(p)) setSel([p], p, p);
  // its items act on the pages it was opened for (and the gap after them), whatever happens next
  const pages = ordered(), after = act.afterSel();
  const n = pages.length, s = n > 1 ? `${n} pages` : 'page';
  menu(e.clientX, e.clientY, [
    [`Rotate ${s} right`, () => act.rotate(90, pages)],
    [`Rotate ${s} left`, () => act.rotate(270, pages)],
    ['Insert blank page after', () => act.blank(after), { sep: true }],
    ['Insert pages from file after…', () => act.files(after)],
    [`Extract ${s} to a new tab`, () => act.extract(pages)],
    [`Delete ${s}`, () => act.delete(pages), { sep: true }],
  ]);
}
function gapMenu(x, y, g, above = y) {
  g = gapRef(g);
  menu(x, y, [
    ['Blank Page', () => act.blank(g)],
    ['Pages from File…', () => act.files(g)],
  ], above);
}

// ---------- hover controls (Acrobat's): rotate left, rotate right, delete, more ----------
// On the thumbnail under the pointer. They act on that page, or on the whole selection when
// the page is part of it, read at the click (the "more" menu: when it opens, as every menu).
const HOVER_ICONS = { left: ICONS.rotateLeft, right: ICONS.rotateRight, del: ICONS.trash, more: ICONS.more };
const hoverPages = (p) => (inDoc(p) ? (sel.has(p) ? ordered() : [p]) : []);
function buildHover() {
  hover = document.createElement('div');
  hover.className = 'org-hover';
  hover.hidden = true;
  const b = (k, title, fn) => {
    const x = document.createElement('button');
    x.dataset.act = k;
    x.title = title;
    x.className = 'ib';
    x.setAttribute('aria-label', title);
    x.innerHTML = HOVER_ICONS[k];
    x.onclick = (e) => {
      e.stopPropagation();
      const p = hover._page, d = doc, armed = hover._armed;
      hover._armed = null;
      // (only for a press that began on this control while it showed for this page)
      // (or a key on it: no press comes before its click)
      if ((armed === p || (e.detail === 0 && e.isTrusted)) && d && app.doc === d && inDoc(p)) {
        ctlActs++;
        Promise.resolve(fn(p, e)).finally(() => setTimeout(() => ctlActs--, 0)); // (its own page change keeps lastCtl)
      }
    };
    hover.appendChild(x);
  };
  b('left', 'Rotate left', (p) => ctx.guard(() => act.rotate(270, hoverPages(p)))());
  b('right', 'Rotate right', (p) => ctx.guard(() => act.rotate(90, hoverPages(p)))());
  hover.append(Object.assign(document.createElement('i'), { className: 'mid' })); // (the cell's own number shows between them)
  b('del', 'Delete', (p) => ctx.guard(() => act.delete(hoverPages(p)))());
  b('more', 'More', (p, e) => moreMenu(p, e.currentTarget));
  hover.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    lastTap = null; // (a press on a control is no half of an "open this page")
    hover._armed = !hover.hidden && e.button === 0 && !contextClick(e) && e.target.closest('button') ? hover._page : null;
    // (the second press of a double-click whose first press was on a control for another page,
    // which the first press removed or moved, Delete: no press at all, and no start of a new one;
    // Undo, Redo and any page change the control itself didn't make end it: forgetCtl)
    const t = performance.now(), prev = lastCtl;
    if (prev && t - prev.t < 500 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) <= 4 && prev.page !== hover._page) hover._armed = null;
    else lastCtl = hover._armed ? { page: hover._page, t, x: e.clientX, y: e.clientY } : null;
  });
  grid.appendChild(hover);
}
function moreMenu(p, at) {
  const pages = hoverPages(p);
  if (!pages.length) return;
  const n = pages.length, s = n > 1 ? `${n} pages` : 'page';
  const i0 = doc.pages.indexOf(pages[0]), i1 = doc.pages.indexOf(pages.at(-1));
  const beforeGap = gapRef(i0), afterGap = gapRef(i1 + 1);
  const r = at.getBoundingClientRect();
  menu(r.left, r.bottom + 2, [
    ['Insert blank page before', () => act.blank(beforeGap), { sep: true }],
    ['Insert pages from file before…', () => act.files(beforeGap)],
    ['Insert blank page after', () => act.blank(afterGap), { sep: true }],
    ['Insert pages from file after…', () => act.files(afterGap)],
    [`Extract ${s} to a new tab`, () => act.extract(pages)],
    [`Replace ${s} with pages from a file…`, () => act.replace(pages)],
  ], r.top);
}
// the controls on the thumbnail under a resting pointer
function hoverCell(e) {
  if (!doc || !geo || !hover) return;
  if (e.target.closest?.('.org-hover')) return; // (on its own controls: never retargeted)
  const { x, y } = gridPoint(e), p = pageAt(x, y);
  if (!p) return hideHover();
  if (hover._page === p && !hover.hidden) return;
  // The thumbnail itself is for selecting and dragging, at every size: the controls go in the
  // strip under it, two on each side of its number, which stays where it is; in a narrow cell under
  // the number (organize.css .tight); never over the picture. Too narrow for the four: none show (the
  // strip's buttons, the menus and the keys do the same).
  const i = doc.pages.indexOf(p), room = geo.cellW - 8, small = room < HOVER_W, size = small ? Math.min(22, Math.floor(room / 4)) : 32, W = small ? 4 * size : HOVER_W;
  if (size < 18) return hideHover();
  hover._page = p;
  hover._armed = null;
  hover.hidden = false;
  for (const x of cells.values()) x.el.classList.toggle('hovering', x.page === p); // (combining: a file's name gives way to the controls)
  hover.classList.toggle('small', small);
  hover.style.setProperty('--b', size + 'px');
  hover.style.left = colLeft(i % geo.cols) + Math.round((geo.cellW - W) / 2) + 'px';
  hover.style.top = rowTop(i) + GAP + geo.boxH + (small ? LABEL - size : (LABEL - size) / 2) + 'px';
}
const HOVER_W = 36 + 4 * 32; // the number's room and four 32 px buttons
function hideHover() {
  if (!hover) return;
  hover.hidden = true;
  hover._page = hover._armed = null; // (nothing of a page stays on it)
  for (const x of cells.values()) x.el.classList.remove('hovering');
}

// ---------- pointer: click, double-click, move drag (pure until release), the "+" ----------
// "Open this page" is two presses on the picture of the same page (the same page, whatever slid
// under the pointer), the second within 500 ms and 4 px of the first (about the system's own), neither on a control, and
// the first a plain click (no drag). Tracked here, not with the browser's dblclick, which a
// control that vanished after the first click would hand to the picture behind it.
let lastTap = null; // { page, t, x, y } of the last plain click on a picture
let lastCtl = null; // { page, t, x, y } of the last press on a hover control
let ctlActs = 0; // hover controls' actions running
const forgetCtl = () => ctlActs || (lastCtl = null);
// after an "open this page", the rest of that click sequence (a third press at the same spot within
// 500 ms) lands on the page view or the sidebar now under it: it is swallowed there
let tail = null;
function swallowTail(e) { tail = { t: performance.now(), x: e.clientX, y: e.clientY }; }
for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick']) {
  window.addEventListener(type, (e) => {
    if (!tail) return;
    if (performance.now() - tail.t > 500 || Math.hypot(e.clientX - tail.x, e.clientY - tail.y) > 4) return void (type === 'pointerdown' && (tail = null));
    if (type === 'pointerdown' || type === 'mousedown') tail.t = performance.now(); // (each press of the tail keeps it going)
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
}
const pageOfCheck = (e) => e.target.closest('.org-check')?.parentElement._page || null; // (a little of it is outside the picture)
function pictureAt(x, y) {
  const p = pageAt(x, y);
  if (!p) return null;
  const dy = y - PAD - Math.floor((y - PAD) / geo.rowH) * geo.rowH;
  return dy >= GAP && dy <= GAP + geo.boxH ? p : null;
}
function onDown(e) {
  if (e.button !== 0 || contextClick(e) || !doc || dnd.dragging || e.target.closest('.org-plus, .org-hover') || e.offsetX >= scroller.clientWidth) return void (lastTap = null); // (a control, the scrollbar)
  closeMenu();
  const { x, y } = gridPoint(e), p = pageAt(x, y) || pageOfCheck(e), pic = e.target.closest('.org-check') ? null : pictureAt(x, y), t = performance.now();
  const plain = !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey; // (a modified press is the selection's alone)
  const second = plain && !!pic && lastTap?.page === pic && t - lastTap.t < 500 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) <= 4;
  lastTap = null;
  press = { p, pic, second, t, x: e.clientX, y: e.clientY, pointerId: e.pointerId, e };
  dnd.down(e, p);
  scroller.setPointerCapture?.(e.pointerId);
}
function onMove(e) {
  if (dnd.move(e)) return;
  if (press && e.pointerId === press.pointerId) {
    if (!e.buttons) { const p = press; lostRelease(e, p, () => press === p && (press = null)); }
    return;
  }
  if (!e.buttons) (hoverPlus(e), hoverCell(e));
}
function onUp(e) {
  if (dnd.up(e)) return (lastTap = null), undefined;
  if (!press || e.pointerId !== press.pointerId) return;
  const p = press.p, ev = press.e, { pic, second, t } = press;
  press = null;
  if (second && inDoc(pic) && !doc.combining) return swallowTail(ev), close(pic); // (the second press of an "open this page")
  if (pic && !ev.shiftKey && !ev.metaKey && !ev.ctrlKey && !ev.altKey) lastTap = { page: pic, t, x: ev.clientX, y: ev.clientY }; // (t: its pointerdown; the 500 ms run from press to press)
  if (p && inDoc(p)) clickPage(ev, p);
  else if (!ev.shiftKey && !ev.metaKey && !ev.ctrlKey) setSel([], null, null); // empty space clears
}
// the shared page drag (pagedrag.js) on the grid's geometry
function makeDrag() {
  dnd = new PageDrag({
    scroller, layer: grid, markerClass: 'org-marker', host: ctx.host, ctx,
    gapAt: (cx, cy) => {
      const { x, y } = gridPoint({ clientX: cx, clientY: cy });
      return gapAt(x, y);
    },
    markerAt: (g, cx) => {
      const { x } = gridPoint({ clientX: cx, clientY: 0 });
      const pos = gapPos(g, Math.round((x - geo.x0) / geo.cellW) >= geo.cols);
      return { left: pos.x - 1, top: pos.y + GAP, width: 2, height: geo.boxH };
    },
    pagesFor: (p) => (sel.has(p) ? ordered() : [p]),
    label: (pages, p) => (pages.length > 1 ? `${pages.length} pages` : `Page ${doc.pages.indexOf(p) + 1}`),
    drop: (pages, g) => ctx.guard(() => act.move(pages, g))(),
    files: (paths, g) => ctx.guard(() => act.files(gapRef(g), paths))(),
    active: () => !!doc,
    onStage: () => ((press = null), (lastTap = null)),
    onChange: () => {
      press = null;
      plus.hidden = true;
      hideHover();
      root.classList.toggle('dragging', dnd.dragging);
      markAll();
    },
  });
}
// Escape, a lost pointer, closing the view: nothing was changed, so nothing to put back
function endDrag() {
  press = null;
  dnd.end();
}
// the "+" in the gap nearest the pointer, when it is close to one
function hoverPlus(e) {
  if (!doc || !geo) return;
  const { x, y } = gridPoint(e);
  const row = Math.floor((y - PAD) / geo.rowH), dy = y - PAD - row * geo.rowH;
  const col = Math.round((x - geo.x0) / geo.cellW), dx = Math.abs(x - colLeft(col));
  const g = row * geo.cols + col;
  if (row < 0 || dy < GAP || dy > GAP + geo.boxH || dx > 18 || g > geo.n) return void (plus.hidden = true);
  const pos = gapPos(g, col >= geo.cols);
  plus.dataset.gap = String(g);
  plus.hidden = false;
  plus.style.left = pos.x - 14 + 'px'; // (28 px wide: inside the 32 px gap between two pictures)
  plus.style.top = pos.y + GAP + geo.boxH / 2 - 14 + 'px';
  plus.style.setProperty('--arm', geo.boxH / 2 - 14 + 'px'); // (its line, the height of the pictures)
}

// ---------- keys (while open; a dialog owns the keyboard, a field keeps its own keys) ----------
function onKey(e) {
  if (!doc || dialogOpen() || e.isComposing) return;
  const typing = e.target.closest?.('input, textarea, select, [contenteditable]');
  if (typing) return;
  const mod = e.metaKey || e.ctrlKey, k = e.key;
  const stop = () => (e.preventDefault(), e.stopPropagation());
  if (document.querySelector('.org-menu') && !mod) return; // (its keys: features.js menuKeys)
  if (k === 'Escape') return stop(), dnd.dragging ? endDrag() : doc.combining || close();
  const arrows = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -geo.cols, ArrowDown: geo.cols };
  if (arrows[k] && !mod && !e.altKey) return stop(), moveFocus(arrows[k], e.shiftKey);
  if ((k === 'Backspace' || k === 'Delete') && !mod) return stop(), ctx.guard(act.delete)();
  if (mod && k.toLowerCase() === 'a') return stop(), setSel(doc.pages, doc.pages[0], doc.pages.at(-1));
  const h = scroller.clientHeight;
  const jumps = { Home: () => 0, End: () => scroller.scrollHeight, PageUp: () => scroller.scrollTop - h, PageDown: () => scroller.scrollTop + h };
  if (jumps[k] && !mod) return stop(), (scroller.scrollTop = jumps[k]());
  // (from the grid itself: Enter on a focused button is the button's)
  const home = e.target === document.body || (scroller.contains(e.target) && !e.target.closest('button'));
  if (k === 'Enter' && home && inDoc(focus) && !doc.combining) return stop(), close(focus);
}

// (files from Finder: inserted at the gap under the pointer, by the shared drag, pagedrag.js)

// ---------- build ----------
function build() {
  root = document.createElement('div');
  root.id = 'organize';
  root.hidden = true;
  const bar = document.createElement('aside');
  bar.className = 'org-bar';
  const el = (tag, cls, parent = bar) => parent.appendChild(Object.assign(document.createElement(tag), { className: cls }));
  titleEl = el('h3', 'org-title');
  // which pages: typed, or one of the usual sets
  const which = el('div', 'in-sec');
  const lab = el('label', 'org-label', which);
  lab.textContent = 'Pages';
  lab.htmlFor = 'org-range';
  const two = el('div', 'org-which', which);
  rangeBox = el('input', '', two);
  Object.assign(rangeBox, { id: 'org-range', type: 'text', placeholder: '3-9, 14', spellcheck: false, autocomplete: 'off', title: 'Type pages and ranges to select them, like 3-9, 14' });
  rangeKind = el('select', '', two);
  rangeKind.innerHTML = '<option value="range">Range</option><option value="all">All</option><option value="odd">Odd</option><option value="even">Even</option>';
  rangeKind.setAttribute('aria-label', 'Which pages');
  const row = el('div', 'note org-info', which);
  countEl = el('span', 'org-count', row);
  rangeErr = el('span', 'org-error', row);
  rangeErr.setAttribute('role', 'alert');
  rangeErr.hidden = true;
  clearBtn = el('button', 'link', row);
  clearBtn.textContent = 'Clear';
  clearBtn.onclick = () => (setSel([], null, null), showRange(), scroller.focus({ preventScroll: true }));
  rangeBox.addEventListener('input', typeRange);
  rangeBox.addEventListener('blur', () => doc && showRange());
  rangeBox.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Enter') e.preventDefault(), endRange();
    else if (e.key === 'Escape') e.preventDefault(), showRange(), scroller.focus({ preventScroll: true });
  });
  rangeKind.addEventListener('change', () => {
    const N = doc.pages.length, k = rangeKind.value;
    if (k === 'range') return rangeBox.focus(), rangeBox.select();
    pick([...Array(N).keys()].filter((i) => k === 'all' || (i % 2 === 0) === (k === 'odd')));
    showRange();
  });
  // its commands, with what they will act on
  words = {};
  const btn = (parent, label, text, fn, title, icon, cls = '', key = '') => {
    const b = el('button', 'ac ' + cls, parent);
    b.innerHTML = ICONS[icon];
    const word = el('span', '', b);
    word.textContent = text;
    if (key) el('kbd', '', b).innerHTML = key;
    b.setAttribute('aria-label', label);
    b.title = title;
    b.onclick = () => ctx.guard(fn)();
    return [b, word];
  };
  const section = () => el('div', 'acts one', el('div', 'in-sec', bar));
  const a1 = section(), a2 = section();
  const add = (k, [b, word]) => (needSel.push(b), (words[k] = word));
  add('left', btn(a1, 'Rotate Left', 'Rotate left', () => act.rotate(270), 'Rotate the selected pages left', 'rotateLeft'));
  add('right', btn(a1, 'Rotate Right', 'Rotate right', () => act.rotate(90), 'Rotate the selected pages right', 'rotateRight'));
  add('extract', btn(a1, 'Extract', 'Extract', () => act.extract(), 'The selected pages to a new tab', 'extract', 'org-only'));
  add('delete', btn(a1, 'Delete', 'Delete', () => act.delete(), 'Delete the selected pages (Delete)', 'trash', 'danger', ICONS.backspace));
  btn(a2, 'Insert Blank Page', 'Insert blank page', () => act.blank(act.afterSel()), 'After the last selected page, or at the end', 'filePlus', 'org-only');
  btn(a2, 'Insert from File…', 'Insert from file', () => act.files(act.afterSel()), 'After the last selected page, or at the end', 'fileDown', 'org-only');
  btn(a2, 'Combine Files…', 'Combine files', () => ctx.runCommand('combine.open'), 'Combine files into one PDF', 'stackPlus', 'org-only');
  btn(a2, 'Add Files…', 'Add files', () => act.files(act.afterSel()), 'After the last selected page, or at the end', 'fileDown', 'cb-only');
  btn(a2, 'Add Open Documents', 'Add open documents', () => ctx.runCommand('combine.addOpen'), 'Every other open document, at the end', 'stackPlus', 'cb-only');
  const foot = el('div', 'org-foot');
  const done = el('button', 'btn full org-only', foot);
  done.textContent = 'Done';
  done.title = 'Back to the page view (Esc)';
  done.onclick = () => ctx.guard(() => close())();
  const pair = el('div', 'org-two cb-only', foot);
  const cancel = el('button', 'btn', pair), combine = el('button', 'btn primary', pair);
  cancel.textContent = 'Cancel';
  cancel.title = 'Close without combining';
  cancel.onclick = () => ctx.runCommand('combine.cancel');
  combine.textContent = 'Combine';
  combine.title = 'Make these pages one new PDF';
  combine.onclick = () => ctx.runCommand('combine.finish');
  hintEl = el('div', 'org-hint');
  // go to a page and the size, where the rail has them: the same page box (PageField), here it scrolls
  // the grid there and selects it; the zoom is how many pages are across
  const side = document.createElement('aside');
  side.className = 'org-rail';
  const nav = el('div', 'org-nav', side);
  const group = (cls) => el('div', 'nav-group' + cls, nav);
  const nb = (parent, html, title, fn) => {
    const b = el('button', 'nav-btn', parent);
    b.innerHTML = html;
    b.title = title;
    b.setAttribute('aria-label', title);
    if (fn) b.onclick = fn;
    else b.disabled = true;
    return b;
  };
  const go = group(' org-go');
  const input = el('input', '', go);
  Object.assign(input, { id: 'org-page-box', type: 'text', inputMode: 'numeric', spellcheck: false, autocomplete: 'off', title: 'Go to page: type a number, Enter' });
  const of = el('span', '', go);
  const stepTo = (d) => doc && gridGo(Math.max(1, Math.min(doc.pages.length, field.f.num() + d)));
  prevBtn = nb(go, ICONS.up, 'Previous page', () => stepTo(-1));
  nextBtn = nb(go, ICONS.down, 'Next page', () => stepTo(1));
  field = { input, of, go };
  const size = group(' org-size');
  nb(size, ICONS.fitWidth, 'Fit width');
  bigger = nb(size, ICONS.plus, 'Bigger pages', () => setAcross(geo.cols - 1));
  sizeEl = el('span', '', size);
  smaller = nb(size, ICONS.minus, 'Smaller pages', () => setAcross(geo.cols + 1));
  nb(group(''), ICONS.lockOn, 'Lock sideways scrolling');
  // (a press on a button leaves the focus where it is, in the Pages field or the page box)
  for (const x of [bar, side]) x.addEventListener('mousedown', (e) => !e.target.closest('input, select') && e.preventDefault());
  try { across = Math.max(MIN_ACROSS, Math.min(MAX_ACROSS, +localStorage.getItem('organizeAcross') || across)); } catch {}
  scroller = document.createElement('div');
  scroller.className = 'org-scroll';
  scroller.tabIndex = -1;
  grid = document.createElement('div');
  grid.className = 'org-grid';
  plus = document.createElement('button');
  plus.className = 'org-plus';
  plus.innerHTML = ICONS.plusBold;
  plus.title = 'Insert pages here';
  plus.hidden = true;
  plus.onclick = (e) => {
    const r = plus.getBoundingClientRect();
    gapMenu(r.left, r.bottom + 2, +plus.dataset.gap, r.top);
    e.stopPropagation();
  };
  grid.append(plus);
  buildHover();
  scroller.appendChild(grid);
  root.append(bar, scroller, side);
  showAcross();
  document.body.appendChild(root);
  // (a menu stays through it: whatever the user scrolls with, the wheel, a key, a press on the bar, has
  // closed it; a scroll of the program's own may be reported after the menu came up)
  scroller.addEventListener('scroll', () => (hideHover(), windowCells()));
  scroller.addEventListener('pointerdown', onDown);
  scroller.addEventListener('pointermove', onMove);
  scroller.addEventListener('pointerup', onUp);
  scroller.addEventListener('pointercancel', () => endDrag());
  scroller.addEventListener('lostpointercapture', (e) => dnd.lost(e));
  scroller.addEventListener('pointerleave', () => !dnd.dragging && ((plus.hidden = true), hideHover()));
  // (no dblclick listener: "open this page" is tracked by presses, onDown / onUp)
  scroller.addEventListener('contextmenu', (e) => {
    const { x, y } = gridPoint(e), p = pageAt(x, y);
    if (p) pageMenu(e, p);
    else e.preventDefault();
  });
  makeDrag();
  window.addEventListener('keydown', onKey, true);
  new ResizeObserver(() => doc && relayoutKeepingTop()).observe(scroller);
  // the title-bar button
  const b = document.createElement('button');
  b.className = 'tb text icon org-tb';
  b.id = 'organize-btn';
  b.title = 'Organize Pages: move, rotate, delete and insert pages (⇧⌘O)';
  b.innerHTML = ICONS.organize + '<span>Organize</span>';
  b.onclick = () => ctx.runCommand('organize.toggle');
  document.getElementById('tb-doc').prepend(b);
}
function relayoutKeepingTop() {
  const i = Math.max(0, Math.floor((scroller.scrollTop - PAD) / geo.rowH)) * geo.cols;
  layout();
  scroller.scrollTop = i ? rowTop(i) - PAD : 0;
  windowCells();
}
function showAcross() {
  const n = geo?.cols ?? across;
  sizeEl.textContent = `${n} wide`;
  bigger.disabled = n <= MIN_ACROSS;
  smaller.disabled = n >= MAX_ACROSS || n < across;
}
function setAcross(n) {
  across = Math.max(MIN_ACROSS, Math.min(MAX_ACROSS, n));
  showAcross();
  try { localStorage.setItem('organizeAcross', String(across)); } catch {}
  if (doc) relayoutKeepingTop();
}

registerFeature({
  id: 'organize',
  css: true,
  menu: [{ menu: 'View', label: 'Organize Pages', accelerator: 'CmdOrCtrl+Shift+O', cmd: 'organize.toggle', separatorBefore: true }],
  commands: { 'organize.toggle': () => toggle() },
  init(c) {
    ctx = c;
    app = c.app;
    ops = c.pageOps;
    build();
    field.f = pageField(field.input, field.of, field.go, (n) => String(n), {
      num: () => (doc && inDoc(focus) ? doc.pages.indexOf(focus) + 1 : app.doc ? app.doc.pages.indexOf(app.current) + 1 : 0),
      go: (i) => gridGo(i),
      // (↑/↓ in it: the previous or next page in the grid, which stays open)
      step: (d) => doc && gridGo(Math.max(1, Math.min(doc.pages.length, field.f.num() + d))),
      home: () => scroller,
    });
    // a feature (Find's hits, Header & Footer's preview) or Go to Page going to a page
    // leaves the grid for the page view first
    origScroll = c.scrollToPage;
    // (Combine's grid stays: the page is selected and shown in it; only Combine or Cancel ends it)
    c.scrollToPage = (p, ...a) => (doc?.combining ? inDoc(p) && gridGo(doc.pages.indexOf(p) + 1) : (doc && close(null, false), origScroll(p, ...a)));
    origGoTo = app.goToPage;
    app.goToPage = (i) => (doc?.combining ? (gridGo(Math.round(Number(i))), !!doc.pages[i - 1]) : (doc && close(null, false), origGoTo(i)));
    // while the grid shows, the menu's Select All, Deselect, Erase (Backspace) and the Page
    // menu's commands act on its selection (none selected: nothing, not the current page)
    const t = c._tables.commands;
    const over = (name, fn) => {
      const orig = t[name];
      t[name] = (arg) => (doc ? fn(arg) : orig(arg));
    };
    over('selectAll', () => setSel(doc.pages, doc.pages[0], doc.pages.at(-1)));
    over('deselect', () => setSel([], null, null));
    over('delete', () => act.delete());
    over('deletePage', () => act.delete());
    over('rotatePage', () => act.rotate(90));
    over('rotatePageLeft', () => act.rotate(270));
    // (the Page menu's inserts need a selection here; the strip's append without one)
    over('blankPage', () => need().length && act.blank(act.afterSel()));
    over('addPages', () => need().length && act.files(act.afterSel()));
    over('extractPages', () => act.extract());
    // (Undo / Redo during a move drag only end it: pagedrag.js, the sidebar's too)
    for (const name of ['undo', 'redo']) {
      const orig = t[name];
      t[name] = (arg) => ((lastCtl = null), orig(arg));
    }
    c.on('pages-changed', (d) => {
      if (d !== doc) return;
      forgetCtl();
      // the page order changed: an open gap or page menu, the "+" and a move drag were for the old one
      closeMenu();
      plus.hidden = true;
      hideHover();
      endDrag();
      const live = ordered();
      if (live.length !== sel.size) setSel(live, inDoc(anchor) ? anchor : null, inDoc(focus) ? focus : null);
      layout();
      windowCells();
      updateCount();
    });
    c.on('history', () => doc && queueMicrotask(() => doc && windowCells())); // (undo of a rotation: after the restore)
    // an undo or redo: the page it changed shows in the grid, marked for a moment, and is where
    // closing the grid without another choice goes
    c.on('history-step', (s) => {
      if (s.doc !== doc || !inDoc(s.page)) return;
      returnTo = s.page;
      if (!s.still) revealIndex(doc.pages.indexOf(s.page));
      windowCells();
      for (const p of s.pages) if (cells.has(p)) app.markChanged(cells.get(p).el);
    });
    c.on('page-edited', (p) => cells.has(p) && pump());
    c.on('page-current', () => doc && markAll());
    // the grid follows the front tab
    // a tab closing, or the window losing focus, closes any menu of the grid too
    c.on('doc-close', () => (closeMenu(), hideHover(), plus && (plus.hidden = true)));
    window.addEventListener('blur', () => (closeMenu(), hideHover(), plus && (plus.hidden = true)));
    c.on('combine-done', (d) => d === doc && close(d.pages[0]));
    c.on('tab-switch', () => {
      if (!doc) return void (app.doc?.combining && (show(app.doc), scroller.focus({ preventScroll: true })));
      if (app.doc === doc) return;
      if (doc.combining && !app.doc?.combining) close(null, false); // (the grid was Combine's: the other tab shows as it was)
      else if (app.doc) show(app.doc);
      else close();
    });
    window.__lsOrganize = {
      // tests
      isOpen, open, close, act, setSel: (idx) => setSel(idx.map((i) => doc.pages[i]), doc.pages[idx[0]], doc.pages[idx.at(-1)]),
      sel: () => ordered().map((p) => doc.pages.indexOf(p)),
      geo: () => geo, cells: () => cells.size, held: () => [...cells.values()].filter((x) => x.canvas.width > 1).length,
      painted: () => [...cells.values()].filter((x) => x.sig).map((x) => x.i),
      gapRef: (g) => gapRef(g), refs: () => ({ sel: sel.size, anchor: !!anchor, focus: !!focus, returnTo: !!returnTo, doc: !!doc }),
      quiet: () => !renders && !nextCell(), sync: () => windowCells(), scroller: () => scroller, gapPos, setAcross,
      hover: () => (hover.hidden ? -1 : doc.pages.indexOf(hover._page)), hoverEl: () => hover, dnd: () => dnd,
      // client points: the middle of page i's thumbnail (scrolled into view), the middle of gap g
      cellPoint: (i) => {
        revealIndex(i);
        windowCells();
        const r = grid.getBoundingClientRect();
        return { x: r.left + colLeft(i % geo.cols) + geo.cellW / 2, y: r.top + rowTop(i) + GAP + geo.boxH / 2 };
      },
      gapPoint: (g, atEnd = false) => {
        const r = grid.getBoundingClientRect(), pos = gapPos(g, atEnd);
        return { x: r.left + pos.x + (atEnd || g === geo.n ? -3 : 3), y: r.top + pos.y + GAP + geo.boxH / 2 };
      },
    };
  },
});
