// The commands of a lasso, marquee or wand selection, on a small bar under it (above it where the
// view or the page ends): Move (floats it), Duplicate, Copy, Erase; Cut and Select whole page are in the
// left panel, and behind the bar's dots while that panel is narrowed. It lies in the page (placed in percent of it), so it scrolls and zooms with the
// selection by itself; every command in it is for that selection and its page, whatever page is current; which side it is on is worked out when the selection, the zoom or the layout
// changes and when a scroll has ended. 12 px off the selection: never over its grab area (8 px
// round it). Hidden while anything is dragged.
import { registerFeature, clampMenu, menuKeys } from '../features.js';
import { ICONS } from '../icons.js';

const TOOLS = ['lasso', 'marquee', 'wand'], OFF = 12, H = 44, EDGE = 8;
let ctx, app, vp, bar, dragging = false, at = null, open = null;

function build() {
  bar = document.createElement('div');
  bar.className = 'sel-bar';
  bar.dataset.keep = '';
  bar.innerHTML = [['liftMove', 'Move', 'float'], ['duplicate', 'Duplicate', 'copy'], ['copy', 'Copy', 'paste'], ['delete', 'Erase', 'heal']].map(([c, t, i]) => `${c === 'delete' ? '<i class="tb-sep"></i>' : ''}<button class="btn" data-pcmd="${c}">${ICONS[i]}${t}</button>`).join('')
    + `<button class="btn more" title="More" aria-label="More">${ICONS.more}</button>`;
  // (a press on it is its own: no new lasso, the keyboard stays with the page)
  for (const ev of ['pointerdown', 'dblclick', 'contextmenu']) bar.addEventListener(ev, (e) => e.stopPropagation());
  bar.addEventListener('mousedown', (e) => (e.preventDefault(), e.stopPropagation()));
  bar.addEventListener('click', (e) => {
    e.stopPropagation();
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.pcmd) app.selCmd(b.dataset.pcmd, at?.sel);
    else menu(b.getBoundingClientRect(), at?.sel);
  });
}
// (its commands are for the selection it was opened on)
function menu(r, sel) {
  closeMenu();
  const m = document.createElement('div');
  m.className = 'ctx-menu sel-menu';
  m.dataset.keep = '';
  m.addEventListener('mousedown', (e) => e.preventDefault());
  Object.assign(m.style, { left: r.left + 'px', top: r.bottom + 6 + 'px' });
  for (const [c, t] of [['cut', 'Cut'], ['selectAll', 'Select whole page']]) {
    const d = document.createElement('div');
    d.textContent = t;
    d.onclick = () => (closeMenu(), app.selCmd(c, sel));
    m.append(d);
  }
  document.body.append(m);
  clampMenu(m);
  menuKeys(m, closeMenu);
  setTimeout(() => window.addEventListener('pointerdown', outside, true));
}
const outside = (e) => !e.target.closest?.('.sel-menu') && closeMenu();
function closeMenu() {
  document.querySelector('.sel-menu')?.remove();
  window.removeEventListener('pointerdown', outside, true);
}

// the selection's box as fractions of its page's box on screen (whatever the page's turn)
function boxOf(sel, v, r) {
  const ws = sel.page.workScale, m = sel.mask;
  const { x, y, w, h } = m ? { x: m.x / ws, y: m.y / ws, w: m.w / ws, h: m.h / ws } : sel.box;
  const a = app.unitsToClient(v, x, y), b = app.unitsToClient(v, x + w, y + h);
  return { l: (Math.min(a.x, b.x) - r.left) / r.width, t: (Math.min(a.y, b.y) - r.top) / r.height, b: (Math.max(a.y, b.y) - r.top) / r.height };
}
function update() {
  const sel = app.blockSelection?.() || app.sel, v = sel && app.doc && !dragging && TOOLS.includes(app.tool) && app.views.get(sel.page);
  if (!v || !v.el.isConnected || !v.visible) return hide();
  if (!bar) build();
  if (at?.sel !== sel) closeMenu();
  if (bar.parentNode !== v.el) v.el.append(bar);
  const chunk = v.el.closest('.page-chunk'); // (not clipped to its pages while the bar sticks out of one)
  if (chunk !== open) open?.classList.remove('has-bar'), (open = chunk);
  open?.classList.add('has-bar');
  at = { sel, v };
  place();
}
function place() {
  if (!at || !bar?.isConnected) return;
  const { sel, v } = at, r = v.el.getBoundingClientRect(), c = vp.getBoundingClientRect(), b = boxOf(sel, v, r), w = bar.offsetWidth;
  const pc = (n) => (n * 100).toFixed(4) + '%', bottom = r.top + b.b * r.height, top = r.top + b.t * r.height;
  const need = OFF + H + EDGE, above = top - need >= c.top, below = bottom + need <= c.top + vp.clientHeight && (bottom + need <= r.bottom || !above);
  const up = !below && above;
  bar.style.top = up ? '' : `calc(${pc(b.b)} + ${OFF}px)`;
  bar.style.bottom = up ? `calc(${pc(1 - b.t)} + ${OFF}px)` : '';
  bar.style.left = pc(b.l);
  // (kept inside the view across, as it is now)
  const x = r.left + b.l * r.width, lo = c.left + EDGE, hi = c.left + vp.clientWidth - EDGE - w;
  bar.style.transform = `translateX(${Math.round(Math.max(lo, Math.min(x, Math.max(lo, hi))) - x)}px)`;
}
function hide() {
  at = null;
  open?.classList.remove('has-bar');
  open = null;
  bar?.remove();
  closeMenu();
}

registerFeature({
  id: 'selbar',
  css: true,
  init(c) {
    ctx = c;
    app = c.app;
    vp = document.getElementById('viewport');
    app.selBar = update; // (app.js renderPanel: every change of the selection or the tool)
    c.on('drag', (d) => ((dragging = !!d), update()));
    for (const ev of ['zoom', 'sidebar-layout']) c.on(ev, () => at && requestAnimationFrame(place));
    for (const ev of ['pages-changed', 'tab-switch', 'view-hidden', 'view-visible', 'doc-close']) c.on(ev, update);
    vp.addEventListener('scrollend', place, { passive: true });
  },
});
