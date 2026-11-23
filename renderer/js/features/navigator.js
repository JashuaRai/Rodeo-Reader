// Getting around a long document (docs/briefs/W5-J-nav.md): the rail, the outermost column at the
// right edge and the one place for the page box (a PageField, gotopage.js), the steps, Fit Width, zoom
// and the sideways lock, in Acrobat's order at its lower end: the box, the total, ▲, ▼, then those (View ▸ Lock Sideways Scrolling, ⌥⌘L). The view and the inspector
// end where it begins, so no page is ever under it and the page box never moves. The switches of
// the inspector and the shortcut sheet are at its top (inspector.js).
import { registerFeature } from '../features.js';
import { pageField, stepPage } from './gotopage.js';
import { ICONS } from '../icons.js';

const KEY = 'lockSideways';
let locked = true;
try { locked = localStorage.getItem(KEY) !== '0'; } catch {}
let ctx, app, vp, nav, rail;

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
    b.innerHTML = locked ? ICONS.lockOn : ICONS.lockOff;
  }
  ctx.setMenuChecked('view.lockSideways', locked);
}
const lockButton = (cls) => {
  const b = document.createElement('button');
  b.className = cls + ' lock-btn';
  b.dataset.cmd = 'view.lockSideways';
  b.title = LOCK_TITLE;
  b.setAttribute('aria-label', 'Lock sideways scrolling');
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
  rail = document.createElement('aside');
  rail.id = 'page-rail';
  const top = document.createElement('div');
  top.className = 'rail-top';
  nav = document.createElement('div');
  nav.id = 'page-nav';
  nav.hidden = true;
  rail.append(top, nav);
  const btn = (html, title, cmd, step) => {
    const b = document.createElement('button');
    b.className = 'nav-btn' + (step ? ' pg-step' : '');
    b.innerHTML = html;
    b.title = title;
    b.setAttribute('aria-label', title.replace(/ \(.*/, ''));
    if (cmd) b.dataset.cmd = cmd;
    if (step) {
      b.dataset.step = String(step);
      b.addEventListener('click', () => stepPage(step));
    }
    return b;
  };
  const group = (...els) => {
    const g = document.createElement('div');
    g.className = 'nav-group';
    g.append(...els);
    return g;
  };
  const input = document.createElement('input');
  Object.assign(input, { id: 'nav-page-box', type: 'text', inputMode: 'numeric', spellcheck: false, autocomplete: 'off' });
  const count = document.createElement('span');
  count.id = 'nav-page-count';
  const zoom = btn('100%', 'Fit page (⌘0)', 'zoomFit'); // (app.js writes the percentage)
  zoom.id = 'zoom-label';
  zoom.classList.add('small');
  const fit = btn(ICONS.fitWidth, 'Fit width (⌘2)', 'zoomFitWidth');
  fit.id = 'fit-width-btn';
  nav.append(
    group(input, count, btn(ICONS.up, 'Previous page', null, -1), btn(ICONS.down, 'Next page', null, 1)),
    group(fit, btn(ICONS.plus, 'Zoom in (⌘+)', 'zoomIn'), zoom, btn(ICONS.minus, 'Zoom out (⌘−)', 'zoomOut')),
    group(lockButton('nav-btn')));
  top.append(btn(ICONS.sidebar, 'Inspector (⌥⌘I)', 'view.inspector'), btn(ICONS.help, 'Keyboard shortcuts (⌘/)', 'help.shortcuts'));
  top.firstChild.classList.add('inspector-btn');
  top.firstChild.dataset.keep = '';
  document.getElementById('main').append(rail); // (the last of #main: shown with a document, app.js has-doc)
  // (Acrobat's: the total is a plain number; the box says the whole of it to a pointer or a reader)
  pageField(input, count, nav, (n) => String(n), { name: (i, n) => `Page ${i} of ${n}` });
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
