// Getting around a long document (docs/briefs/W5-J-nav.md): the sideways lock (View ▸ Lock
// Sideways Scrolling, ⌥⌘L, a padlock in the title bar and on the navigator), Fit Width in the
// title bar, and the page navigator (Acrobat's: ▲, the page box, the page count, ▼, zoom in,
// zoom out, Fit Width, the lock) at the lower end of its own rail at the right edge of the
// document area: the view ends where the rail begins, so no page is ever under it. Its page box
// is a third PageField (gotopage.js).
import { registerFeature } from '../features.js';
import { pageField, stepPage } from './gotopage.js';

const KEY = 'lockSideways';
let locked = true;
try { locked = localStorage.getItem(KEY) !== '0'; } catch {}
let ctx, app, vp, nav, rail;

const svg = (body, w = 16) => `<svg viewBox="0 0 16 16" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICON = {
  // closed padlock (on) / open padlock (off)
  lockOn: svg('<rect x="3.5" y="7" width="9" height="6.5" rx="1.2"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>'),
  lockOff: svg('<rect x="3.5" y="7" width="9" height="6.5" rx="1.2"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.7"/>'),
  fitWidth: svg('<path d="M1.5 3v10M14.5 3v10M4 8h8M6 6 4 8l2 2M10 6l2 2-2 2"/>'),
  up: svg('<path d="M4 10l4-4 4 4"/>', 14),
  down: svg('<path d="M4 6l4 4 4-4"/>', 14),
  plus: svg('<path d="M8 3.5v9M3.5 8h9"/>', 14),
  minus: svg('<path d="M3.5 8h9"/>', 14),
};
const LOCK_TITLE = 'Lock sideways scrolling (⌥⌘L)';

// ---------- the lock ----------
// (one setting for the app: a change in any window applies in every window, through the shared
// storage's event, and each sends the same menu check)
function setLock(on, remember = true) {
  locked = !!on;
  acc = 0;
  app.lockX = locked; // (app.js: page jumps keep the sideways position, a zoom centres a page that fits)
  if (remember) try { localStorage.setItem(KEY, locked ? '1' : '0'); } catch {}
  for (const b of document.querySelectorAll('.lock-btn')) {
    b.classList.toggle('on', locked);
    b.setAttribute('aria-pressed', String(locked));
    b.innerHTML = locked ? ICON.lockOn : ICON.lockOff;
  }
  ctx.setMenuChecked('view.lockSideways', locked);
}
const lockButton = (cls) => {
  const b = document.createElement('button');
  b.className = cls + ' lock-btn';
  b.dataset.cmd = 'view.lockSideways';
  b.title = LOCK_TITLE;
  return b;
};
// Locked, with pages wider than the view: every wheel and two-finger scroll without ⌘/Ctrl is
// taken and only its vertical part scrolls. All of them, not only those with a sideways part:
// Chromium lets a page cancel only the first wheel event of a gesture, so a gesture that
// starts straight and drifts could not be held later. No sideways range: nothing is taken.
// Pinch zoom (Ctrl) and ⌘-wheel are app.js's; momentum arrives as more wheel events; Shift+wheel
// (sideways scrolling) is ignored. Deltas the view can't take yet (a fraction of a pixel) add up.
let acc = 0;
const pxOf = (e, d) => (e.deltaMode === 1 ? d * 40 : e.deltaMode === 2 ? d * vp.clientHeight : d);
function scrollBy(dy, dx = 0) {
  if (dx) vp.scrollLeft += dx;
  if (!dy) return;
  if (Math.sign(dy) !== Math.sign(acc)) acc = 0;
  acc += dy;
  const before = vp.scrollTop, max = vp.scrollHeight - vp.clientHeight;
  vp.scrollTop = Math.max(0, Math.min(max, before + acc));
  acc -= vp.scrollTop - before;
  if ((acc < 0 && vp.scrollTop <= 0) || (acc > 0 && vp.scrollTop >= max - 0.5)) acc = 0; // (at an end)
}
function onWheel(e) {
  if (!locked || e.ctrlKey || e.metaKey || !app.doc || vp.scrollWidth <= vp.clientWidth) return;
  e.preventDefault();
  if (e.shiftKey) return; // (Shift+wheel is sideways scrolling: the lock takes all of it)
  scrollBy(pxOf(e, e.deltaY));
}
// a wheel over the rail scrolls the document (locked or not, the same way)
// (the user's own scrolling, as over the view: app.userWheel ends a jump's hold and lets the
// lock's rule see it)
function onRailWheel(e) {
  if (!app.doc || e.ctrlKey || e.metaKey || rail.scrollHeight > rail.clientHeight) return; // (a window so short that the rail itself scrolls)
  e.preventDefault();
  const wide = vp.scrollWidth > vp.clientWidth, held = locked && wide;
  if (e.shiftKey && held) return; // (Shift+wheel: sideways, all of it taken by the lock)
  app.userWheel();
  let dy = pxOf(e, e.deltaY), dx = pxOf(e, e.deltaX);
  if (e.shiftKey && !dx) (dx = dy), (dy = 0); // (Shift+wheel: sideways)
  scrollBy(dy, held ? 0 : dx);
}
// ← and → don't scroll the page sideways while locked (fields, the text editor and an object
// nudge keep their keys: a nudge has prevented the default already)
function onKey(e) {
  if (!locked || e.defaultPrevented || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.metaKey || e.ctrlKey) return;
  const t = e.target;
  if (t?.closest?.('input, textarea, select, [contenteditable], #organize, .modal-bg')) return;
  e.preventDefault();
}

// ---------- the navigator ----------
function build() {
  // title bar: Fit Width and the lock, in the zoom group
  const zoom = document.querySelector('#titlebar .tb-group.zoom');
  const fit = document.createElement('button');
  fit.className = 'tb';
  fit.id = 'fit-width-btn';
  fit.dataset.cmd = 'zoomFitWidth';
  fit.title = 'Fit width (⌘2)';
  fit.innerHTML = ICON.fitWidth;
  zoom?.append(fit, lockButton('tb'));

  rail = document.createElement('div');
  rail.id = 'page-rail';
  nav = document.createElement('div');
  nav.id = 'page-nav';
  nav.hidden = true;
  rail.appendChild(nav);
  const btn = (html, title, cmd, step) => {
    const b = document.createElement('button');
    b.className = 'nav-btn' + (step ? ' pg-step' : '');
    b.innerHTML = html;
    b.title = title;
    if (cmd) b.dataset.cmd = cmd;
    if (step) {
      b.dataset.step = String(step);
      b.addEventListener('click', () => stepPage(step));
    }
    return b;
  };
  const input = document.createElement('input');
  Object.assign(input, { id: 'nav-page-box', type: 'text', inputMode: 'numeric', spellcheck: false, autocomplete: 'off', title: 'Page number: type a page and press Enter' });
  const count = document.createElement('span');
  count.id = 'nav-page-count';
  const sep = document.createElement('div');
  sep.className = 'nav-sep';
  nav.append(btn(ICON.up, 'Previous page', null, -1), input, count, btn(ICON.down, 'Next page', null, 1), sep,
    btn(ICON.plus, 'Zoom in (⌘+)', 'zoomIn'), btn(ICON.minus, 'Zoom out (⌘−)', 'zoomOut'), btn(ICON.fitWidth, 'Fit width (⌘2)', 'zoomFitWidth'), lockButton('nav-btn'));
  vp.after(rail); // (in #main, right after the view: shown with a document, app.js has-doc)
  pageField(input, count, nav, (n) => String(n));
  count.title = 'pages in this file';
}

registerFeature({
  id: 'navigator',
  css: true,
  menu: [{ menu: 'View', label: 'Lock Sideways Scrolling', accelerator: 'CmdOrCtrl+Alt+L', cmd: 'view.lockSideways', checked: locked, separatorBefore: true }],
  commands: { 'view.lockSideways': () => setLock(!locked) },
  noDoc: ['view.lockSideways'],
  init(c) {
    ctx = c;
    app = c.app;
    vp = document.getElementById('viewport');
    build();
    setLock(locked, false);
    vp.addEventListener('wheel', onWheel, { passive: false });
    rail.addEventListener('wheel', onRailWheel, { passive: false });
    window.addEventListener('keydown', onKey);
    window.addEventListener('storage', (e) => e.key === KEY && setLock(e.newValue !== '0', false));
    // hidden while the Organize grid covers the page view (its room kept: no layout change)
    const cover = app.coverPages;
    app.coverPages = (on) => (rail.classList.toggle('covered', !!on), cover(on));
    window.__lsNav = { setLock, locked: () => locked, el: () => nav, rail: () => rail }; // tests
  },
});
