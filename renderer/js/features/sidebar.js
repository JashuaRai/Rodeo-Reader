// The page sidebar (docs/briefs/W5-J-nav.md): a head at its top (its title, the grip that drags it
// to the other side; Organize pages; hide), View ▸ Page Sidebar ▸ Show (⌥⌘S) / Left / Right and a title-bar
// toggle, all through the anchor rule (app.relayoutSide) and remembered; it follows the current
// page; thumbnails are dragged and Finder files dropped between them with the page drag shared
// with Organize Pages (pagedrag.js). The width and the 1/2/4 columns are app.js's
// (setSideWidth, its edge grip).
import { registerFeature, sidebarBox } from '../features.js';
import { ICONS } from '../icons.js';
import { PageDrag, gapRef, moveToGap, filesToGap } from './pagedrag.js';

let ctx, app, ops, mainEl, thumbs, head, dnd;
let side = 'left', shown = true;
try {
  side = localStorage.getItem('sideSide') === 'right' ? 'right' : 'left';
  shown = localStorage.getItem('sideHidden') !== '1';
} catch {}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- side and shown ----------
// Two settings for the app, each written only by its own command: the side and whether it shows.
// A window that changes one tells the others through the shared storage's event (as the width,
// app.js). `temp`: shown for Find's results while the user's setting is hidden (not remembered).
let temp = false;
const visible = () => shown || temp;
function apply() {
  app.relayoutSide(() => {
    mainEl.classList.toggle('side-right', side === 'right');
    mainEl.classList.toggle('side-hidden', !visible());
  });
  ctx.setMenuChecked('sidebar.toggle', shown); // (the shared setting: Find's temporary showing in one window doesn't check it for all)
  ctx.setMenuChecked('sidebar.left', side === 'left');
  ctx.setMenuChecked('sidebar.right', side === 'right');
  const hb = head.querySelector('.side-hide');
  hb.innerHTML = side === 'right' ? ICONS.right : ICONS.left;
  for (const b of document.querySelectorAll('.side-toggle')) b.setAttribute('aria-pressed', String(visible()));
  if (visible()) requestAnimationFrame(() => follow(true));
}
const store = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
function setSide(s) {
  side = s;
  store('sideSide', side);
  apply();
}
function setShown(on) {
  shown = !!on;
  temp = false;
  store('sideHidden', shown ? '0' : '1');
  apply();
}

// ---------- following the document ----------
// The current thumbnail is scrolled into view on page-current, unless the pointer is over
// the sidebar, or the user scrolled the sidebar and has not come back to the document (a
// wheel, press or key there) at least 2 s after that scroll.
let over = false, userAt = 0, docAt = 0, ownTop = null;
const HOLD = 2000, RAPID = 250;
const held = () => over || (userAt > 0 && (performance.now() - userAt < HOLD || docAt < userAt + HOLD));
function follow(force = false) {
  if (!app.doc || !app.current || !visible() || (!force && held())) return;
  ownTop = app.revealThumb(app.current);
}
function onThumbScroll() {
  if (dnd.dragging || thumbs.scrollTop === ownTop) return;
  userAt = performance.now();
  ownTop = null;
}
const docBack = () => (docAt = performance.now());

// ---------- dragging thumbnails, files dropped between them ----------
function rowAt(L, y) {
  let lo = 0, hi = L.tops.length - 1, k = 0;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (L.tops[m] <= y) (k = m), (lo = m + 1);
    else hi = m - 1;
  }
  return k;
}
const rowCount = (L, k) => (k + 1 < L.first.length ? L.first[k + 1] : L.n) - L.first[k];
const rowX0 = (L, k) => (thumbs.clientWidth - rowCount(L, k) * L.cell) / 2;
function local(cx, cy) {
  const r = thumbs.getBoundingClientRect();
  return { x: cx - r.left - thumbs.clientLeft, y: cy - r.top - thumbs.clientTop + thumbs.scrollTop };
}
function gapAt(cx, cy) {
  const L = app.thumbLayout();
  if (!L || !L.n) return null;
  const { x, y } = local(cx, cy), k = rowAt(L, y), i0 = L.first[k];
  if (L.cols === 1) return Math.min(L.n, i0 + (y > L.tops[k] + 6 + (L.hs[k] - 30) / 2 + 2 ? 1 : 0)); // (over a thumbnail's lower half: after it; the picture starts 6 px down its box)
  return i0 + clamp(Math.round((x - rowX0(L, k)) / L.cell), 0, rowCount(L, k));
}
function markerAt(g) {
  const L = app.thumbLayout();
  if (!L) return null;
  const end = g >= L.n, k = L.rowOf[end ? L.n - 1 : g];
  if (L.cols === 1) {
    const top = end ? L.tops[k] + L.hs[k] - 2 : L.tops[k] - 2; // (in the 2 px between two plates)
    return { left: (thumbs.clientWidth - 96) / 2, top, width: 96, height: 2 };
  }
  const col = (end ? L.n : g) - L.first[k];
  return { left: rowX0(L, k) + col * L.cell - 1, top: L.tops[k] + 6, width: 2, height: L.hs[k] - 12 };
}
function makeDrag() {
  dnd = new PageDrag({
    scroller: thumbs, layer: thumbs, host: ctx.host, ctx, gapAt, markerAt,
    pagesFor: (p) => {
      const sel = app.selectedPages();
      return sel.includes(p) ? sel : [p];
    },
    label: (pages, p) => (pages.length > 1 ? `${pages.length} pages` : `Page ${app.doc.pages.indexOf(p) + 1}`),
    drop: (pages, g) => {
      const doc = app.doc;
      ctx.guard(async () => {
        await moveToGap(ops, doc, pages, g);
        if (app.doc === doc) app.setPageSelection(pages.filter((p) => doc.pages.includes(p)));
      })();
    },
    files: (paths, g) => {
      const doc = app.doc;
      ctx.guard(async () => {
        const added = await filesToGap(ops, doc, gapRef(doc, g), paths);
        if (added?.length && app.doc === doc) app.setPageSelection(added);
      })();
    },
    active: () => !!app.doc && visible() && !thumbs.hidden,
    onChange: () => thumbs.classList.toggle('dragging', dnd.dragging),
  });
  thumbs.addEventListener('pointerdown', (e) => app.doc && dnd.down(e, e.target.closest?.('.thumb')?._thumb?.page || null));
  thumbs.addEventListener('pointermove', (e) => dnd.move(e));
  thumbs.addEventListener('pointerup', (e) => dnd.up(e));
  thumbs.addEventListener('pointercancel', () => dnd.end());
  thumbs.addEventListener('lostpointercapture', (e) => dnd.dragging && e.pointerId === dnd.drag.pointerId && dnd.end());
}

// ---------- the head, its grip (move to the other side), the title-bar toggle ----------
function build() {
  head = document.createElement('div');
  head.id = 'side-head';
  head.innerHTML = '<span class="side-move" title="Drag to the other side of the window to move the sidebar"><span class="side-title">Pages</span></span>'
    + `<button class="ib side-org" title="Organize pages (⇧⌘O)" aria-label="Organize pages">${ICONS.organize}</button>`
    + '<button class="ib side-hide" title="Hide the page sidebar (⌥⌘S)" aria-label="Hide the page sidebar"></button>';
  const box = sidebarBox();
  box.prepend(head);
  head.querySelector('.side-org').onclick = () => ctx.runCommand('organize.toggle');
  head.querySelector('.side-hide').onclick = () => ctx.runCommand('sidebar.hide'); // (hides, also when only Find showed it)
  // drag the grip past the middle of the window: docked on that side
  const grip = head.querySelector('.side-move');
  grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    grip.setPointerCapture?.(e.pointerId);
    const hint = document.createElement('div');
    hint.className = 'side-dock-hint';
    hint.hidden = true;
    document.body.appendChild(hint);
    // (only a release over the window's main area docks: over the title bar, the status bar or
    // outside the window nothing changes)
    const inMain = (ev) => { const r = mainEl.getBoundingClientRect(); return ev.clientX >= r.left && ev.clientX < r.right && ev.clientY >= r.top && ev.clientY < r.bottom; };
    const to = (ev) => {
      const r = mainEl.getBoundingClientRect();
      return ev.clientX >= r.left + r.width / 2 ? 'right' : 'left';
    };
    const move = (ev) => {
      const s = to(ev), r = mainEl.getBoundingClientRect();
      hint.hidden = s === side || !inMain(ev);
      Object.assign(hint.style, { top: r.top + 'px', height: r.height + 'px', left: s === 'left' ? r.left + 56 + 'px' : '', right: s === 'right' ? innerWidth - r.right + 68 + 'px' : '' });
    };
    const done = (ev, ok) => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', cancel);
      hint.remove();
      if (ok && inMain(ev) && to(ev) !== side) setSide(to(ev));
    };
    const up = (ev) => done(ev, true), cancel = (ev) => done(ev, false);
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', cancel);
  });
  box.addEventListener('pointerenter', () => (over = true));
  box.addEventListener('pointerleave', () => (over = false));
  // the title-bar toggle, before the tabs
  const b = document.createElement('button');
  b.className = 'tb side-toggle';
  b.id = 'side-toggle-btn';
  b.title = 'Show or hide the page sidebar (⌥⌘S)';
  b.setAttribute('aria-label', 'Page sidebar');
  b.innerHTML = ICONS.sidebar;
  // (it acts on what this window shows: a sidebar on screen, also one only Find's results showed,
  // is hidden, as the head's button does; the View menu's item is the shared setting)
  b.onclick = () => ctx.runCommand(visible() ? 'sidebar.hide' : 'sidebar.toggle');
  document.getElementById('tb-side').append(b);
}

registerFeature({
  id: 'sidebar',
  css: true,
  menu: [
    { menu: 'View', submenu: 'Page Sidebar', label: 'Show Page Sidebar', accelerator: 'CmdOrCtrl+Alt+S', cmd: 'sidebar.toggle', checked: shown, separatorBefore: true },
    { menu: 'View', submenu: 'Page Sidebar', label: 'Left', cmd: 'sidebar.left', checked: side === 'left', separatorBefore: true },
    { menu: 'View', submenu: 'Page Sidebar', label: 'Right', cmd: 'sidebar.right', checked: side === 'right' },
  ],
  commands: {
    'sidebar.toggle': () => setShown(!shown),
    'sidebar.hide': () => setShown(false),
    'sidebar.left': () => setSide('left'),
    'sidebar.right': () => setSide('right'),
  },
  noDoc: ['sidebar.toggle', 'sidebar.hide', 'sidebar.left', 'sidebar.right'],
  init(c) {
    ctx = c;
    app = c.app;
    ops = c.pageOps;
    mainEl = document.getElementById('main');
    thumbs = document.getElementById('thumbs');
    build();
    makeDrag();
    apply();
    thumbs.addEventListener('scroll', onThumbScroll, { passive: true });
    // (a wheel anywhere but over the sidebar, the view and the navigator's rail included)
    window.addEventListener('wheel', (e) => !e.target.closest?.('#sidebar') && docBack(), { passive: true, capture: true });
    // (any press or key outside the sidebar, the navigator's and the title bar's included, is
    // the user back at the document)
    window.addEventListener('pointerdown', (e) => !e.target.closest?.('#sidebar') && docBack(), true);
    window.addEventListener('keydown', (e) => !e.target.closest?.('#sidebar') && docBack(), true);
    window.addEventListener('storage', (e) => {
      if (e.key === 'sideSide') (side = e.newValue === 'right' ? 'right' : 'left'), apply();
      else if (e.key === 'sideHidden') (shown = e.newValue !== '1'), (temp = false), apply();
      else if (e.key === 'sideWidth' && +e.newValue) app.setSideWidth(+e.newValue);
    });
    // a run of fast page changes (a flick, jumps in quick succession) is followed once it pauses:
    // following every page of it would render the thumbnails around each one (scans decoded for
    // pages only passed through; p111's memory budget)
    let lastPc = 0, trail = 0;
    c.on('page-current', () => {
      const now = performance.now(), rapid = now - lastPc < RAPID;
      lastPc = now;
      clearTimeout(trail);
      if (rapid) trail = setTimeout(() => follow(), RAPID);
      else follow();
    });
    c.on('sidebar-layout', () => requestAnimationFrame(() => follow(true))); // (columns or width changed: keep the current one in view)
    c.on('sidebar-tab', (id) => {
      if (id === 'thumbs') {
        if (temp) (temp = false), apply(); // (back to the pages: the user's "hidden" again)
        else requestAnimationFrame(() => follow(true));
      }
      else if (!visible()) (temp = true), apply(); // (Find's results need the sidebar; the user's setting stays)
    });
    for (const ev of ['pages-changed', 'tab-switch', 'doc-close']) c.on(ev, () => dnd.end());
    c.on('pages-changed', () => requestAnimationFrame(() => follow())); // (the current page may have moved)
    // an undo or redo of a page operation: its first page shows here too, marked for a moment
    c.on('history-step', (s) => {
      if (!s.whole || s.doc !== app.doc || !visible()) return;
      if (!s.still) ownTop = app.revealThumb(s.page);
      const pages = new Set(s.pages);
      for (const e of thumbs.querySelectorAll('.thumb')) if (pages.has(e._thumb?.page)) app.markChanged(e);
    });
    c.on('tab-switch', () => {
      userAt = 0;
      requestAnimationFrame(() => follow(true));
    });
    window.__lsSidebar = { side: () => side, shown: () => shown, visible, held, gapAt, markerAt, dnd: () => dnd, state: () => ({ over, userAt, docAt, ownTop }) }; // tests
  },
});
