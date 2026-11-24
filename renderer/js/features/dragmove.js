// A drag that moves something across the pages: a placed object, a typed box, a text block, a
// lasso or marquee piece (w5-i r3). One function, frame(x, y, ctrl), runs for every event that
// can change what lies under the pointer during the drag: a pointer move, a scroll (wheel, keys,
// anything that scrolls the view), a zoom, a resize, Control or Shift pressed or let go. From the
// pointer's screen point it works out, in order:
// - the page under the pointer: a page's own box inside the view (none in the gutter or outside
//   the view: no guides, no snap);
// - where the dragged box goes on that page (its grab point under the pointer, in that page's
//   units; a page with other units scales it), snapped to that page's guides (guides.js
//   startGuides, its candidates from what is already read there; only that page shows guides);
// - the preview: the dragged thing's picture placed through that page's own transform to the
//   screen (its rotation and zoom), in one layer over all the pages (no page or page group
//   clips it).
// The result of the last frame is what a release lands: nothing is worked out again then.
import { registerFeature } from '../features.js';
import { startGuides, edgeLines } from './guides.js';

let app = null, layer = null, live = null;

// Where a press grabs a box to move it, in screen px at any zoom: up to `out` beyond its edge
// (an edit box that isn't selected: its painted outline, `in` wide, and beyond; inside it is the
// caret's); a move starts once the
// pointer has travelled `start`.
export const GRAB = { out: 8, in: 1, start: 4 };
// Where a text box r may lie on `page`: inside the page's box (text that isn't is lost to a reader).
// from: the box as it was on this page, or null: what already hung over an edge may stay so, no
// further. A box larger than the page covers it. Returns r moved in (its size as it is).
export function keepOn(page, r, from = null) {
  const at = (v, size, max, v0) => {
    const e = 0.1, lo = Math.min(e, max - size - e, v0 ?? e), hi = Math.max(e, max - size - e, v0 ?? e); // (a reader may drop a glyph that ends exactly on the edge)
    return Math.min(Math.max(v, lo), hi);
  };
  return { ...r, x: at(r.x, r.w, page.width, from ? from.x : null), y: at(r.y, r.h, page.height, from ? from.y : null) };
}
// the distance (screen px) from point u to box b's edge (both in one frame): negative inside
export function boxDist(b, u, z) {
  const dx = Math.max(b.x - u.x, u.x - b.x - b.w), dy = Math.max(b.y - u.y, u.y - b.y - b.h);
  return (dx > 0 || dy > 0 ? Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) : Math.max(dx, dy)) * z;
}

// the layer over the view (placed when a drag starts and when the window resizes or zooms; its
// box is kept: no box is read on a pointer move)
let layerBox = null;
function fitLayer() {
  const vp = document.getElementById('viewport'), r = vp.getBoundingClientRect();
  if (!layer) layer = Object.assign(document.createElement('div'), { className: 'drag-layer' });
  if (!layer.isConnected) document.body.appendChild(layer);
  layerBox = { left: r.left + vp.clientLeft, top: r.top + vp.clientTop };
  Object.assign(layer.style, { left: layerBox.left + 'px', top: layerBox.top + 'px', width: vp.clientWidth + 'px', height: vp.clientHeight + 'px' });
}

// page: the dragged thing's page; view: its view; box: its box (page units: what snaps and is
// placed); grab: the pointer's point at the press (page units); base: its first baseline or
// null; skipIds: objects that are never candidates (itself); picture: { canvas, rect } (rect in
// page units, may differ from box), or null until setPicture; hide(on): the thing on its page
// hidden while the preview shows; framed: a thin frame around the preview (text blocks); text: it
// is text, which stays inside the page (keepOn).
// The drag's own copy of a picture (r4): the canvas it is given may be the source element's own
// (a rasterized object's cached bitmap); the drag never shows, moves or frees that one.
function ownPicture(p) {
  if (!p?.canvas) return p;
  const c = document.createElement('canvas');
  c.width = p.canvas.width;
  c.height = p.canvas.height;
  c.getContext('2d').drawImage(p.canvas, 0, 0);
  return { ...p, canvas: c };
}
export function moveDrag({ page, view, box, grab, base = null, skipIds = null, picture = null, hide = () => {}, framed = false, text = false }) {
  const fx = box.w ? (grab.x - box.x) / box.w : 0, fy = box.h ? (grab.y - box.y) / box.h : 0;
  let g = null, gp = undefined, pt = null, pic = ownPicture(picture), el = null, done = false;
  // Control's state: the latest event's (a pointer event's own, or Control pressed or let go),
  // read by every frame, the ones a scroll or zoom runs too (r4: a guide session or not)
  let ctrlNow = false;
  // Shift's state, read the same way: the box keeps to one axis from where it started (the larger
  // of the pointer's screen offsets from the press point, chosen again as it moves, with a few px
  // of hysteresis), on its own page, whatever page the pointer is over; its other coordinate is
  // exactly the start's. Let go: the box follows the pointer again.
  let shiftNow = false, axis = null;
  const lines = edgeLines(); // (the box's four edges across the view, from the first frame to the end)
  const md = { last: null };
  const guidesFor = (P, v) => {
    if (gp === P) return g;
    g?.end();
    gp = P;
    g = P ? startGuides(P, v, P === page ? box : null, skipIds) : null;
    return g;
  };
  const place = () => {
    const L = md.last;
    if (!L || !pic || done) return;
    const P = L.page || page, v = L.view, k = L.k;
    const r = { x: L.rect.x + (pic.rect.x - box.x) * k, y: L.rect.y + (pic.rect.y - box.y) * k, w: pic.rect.w * k, h: pic.rect.h * k };
    const a = app.unitsToClient(v, r.x, r.y), b = app.unitsToClient(v, r.x + r.w, r.y + r.h);
    const s = { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) };
    const lr = layerBox;
    if (!el) {
      el = Object.assign(document.createElement('div'), { className: 'drag-preview' + (framed ? ' framed' : '') });
      layer.appendChild(el);
      hide(true);
    }
    if (el.firstChild !== pic.canvas) el.replaceChildren(pic.canvas);
    const W = r.w * app.zoom, H = r.h * app.zoom, rot = P.userRotation || 0;
    Object.assign(el.style, { left: s.left - lr.left + 'px', top: s.top - lr.top + 'px', width: s.right - s.left + 'px', height: s.bottom - s.top + 'px' });
    Object.assign(pic.canvas.style, { position: 'absolute', width: W + 'px', height: H + 'px', left: (s.right - s.left - W) / 2 + 'px', top: (s.bottom - s.top - H) / 2 + 'px', transform: rot ? `rotate(${rot}deg)` : '' });
    L.screen = { left: s.left, top: s.top, width: s.right - s.left, height: s.bottom - s.top };
  };
  const vp = document.getElementById('viewport');
  const stateNow = () => `${vp.scrollLeft},${vp.scrollTop},${app.zoom}`;
  // (live: guides and the preview; after the end only the place, unsnapped: nothing was shown there)
  // (text: the frame's box brought inside the page, and what it then sits on)
  const kept = (L, P, gg, ctrl) => {
    if (!text) return L;
    const r = keepOn(P, L.rect, P === page ? box : null);
    if (r.x === L.rect.x && r.y === L.rect.y) return L;
    L.kept = { dx: r.x - L.rect.x, dy: r.y - L.rect.y };
    Object.assign(L.rect, r);
    if (gg && L.hit) {
      const h = gg.hits(r, { ctrlKey: ctrl });
      L.hit = h && (L.locked === 'y' ? { l: h.l, cx: h.cx, r: h.r } : L.locked === 'x' ? { t: h.t, cy: h.cy, b: h.b } : h);
    }
    return L;
  };
  const locked = (x, y, ctrl, live) => {
    const p = app.unitsToClient(view, grab.x, grab.y), ox = Math.abs(x - p.x), oy = Math.abs(y - p.y);
    if (!axis) axis = ox >= oy ? 'h' : 'v';
    else if (axis === 'h' ? oy > ox + 4 : ox > oy + 4) axis = axis === 'h' ? 'v' : 'h';
    // (a turned page: across the screen is along its other axis)
    const alongX = (axis === 'h') === ((page.userRotation || 0) % 180 === 0);
    // (the grab point stays on the page, as the pointer does in a move that isn't locked)
    const u = view.toUnits(x, y), in01 = (v, max) => Math.min(Math.max(v, 0), max), rect = { ...box };
    if (alongX) rect.x = in01(u.x, page.width) - fx * box.w;
    else rect.y = in01(u.y, page.height) - fy * box.h;
    const gg = live ? guidesFor(page, view) : null, L = { page, view, rect, k: 1, locked: alongX ? 'y' : 'x' };
    if (gg) {
      const s = gg.move(rect, 0, 0, { ctrlKey: ctrl });
      if (alongX) rect.x += s.dx;
      else rect.y += s.dy;
      // (the held axis doesn't snap: its edges stay where they were)
      L.hit = s.hit && (alongX ? { l: s.hit.l, cx: s.hit.cx, r: s.hit.r } : { t: s.hit.t, cy: s.hit.cy, b: s.hit.b });
      L.snap = alongX ? { dx: s.dx, dy: 0 } : { dx: 0, dy: s.dy };
    }
    return kept(L, page, gg, ctrl);
  };
  const compute = (x, y, ctrl, live) => {
    if (shiftNow) return locked(x, y, ctrl, live);
    axis = null;
    const hit = app.pageUnder(x, y);
    let L;
    if (hit) {
      const P = hit.page, k = page.ptPerUnit / P.ptPerUnit;
      const rect = { x: hit.u.x - fx * box.w * k, y: hit.u.y - fy * box.h * k, w: box.w * k, h: box.h * k };
      const gg = live ? guidesFor(P, hit.v) : null;
      if (gg) {
        const s = gg.move(rect, 0, 0, { ctrlKey: ctrl }, base == null ? null : rect.y + (base - box.y) * k);
        rect.x += s.dx;
        rect.y += s.dy;
        L = { page: P, view: hit.v, rect, k, hit: s.hit, snap: { dx: s.dx, dy: s.dy } };
      } else L = { page: P, view: hit.v, rect, k };
      kept(L, P, gg, ctrl);
    } else {
      // (in the gutter or outside the view: no guides, no snap; the thing stays with its own page)
      if (live) guidesFor(null);
      const u = view.toUnits(x, y);
      L = { page: null, view, rect: { x: u.x - fx * box.w, y: u.y - fy * box.h, w: box.w, h: box.h }, k: 1 };
    }
    return L;
  };
  md.frame = (x, y, ctrl = ctrlNow, shift = shiftNow) => {
    if (done) return md.last;
    (ctrlNow = !!ctrl), (shiftNow = !!shift);
    pt = { x, y, ctrl: ctrlNow, shift: shiftNow, at: stateNow() };
    md.last = compute(x, y, ctrlNow, true);
    place();
    lines.place(md.last.view, md.last.rect, md.last.hit);
    return md.last;
  };
  // (whatever moves the pages under a still pointer runs the frame again)
  const again = () => pt && md.frame(pt.x, pt.y);
  const onKey = (e) => {
    const down = e.type === 'keydown';
    if (e.key === 'Control' && down !== ctrlNow) ctrlNow = down;
    else if (e.key === 'Shift' && down !== shiftNow) shiftNow = down;
    else return;
    again();
  };
  // The release: the last frame, unless something changed since that no event has reported yet
  // (a jump and a release in the same task, the pointer or Control at the release): then the
  // frame for the release point, as the next event would have shown it.
  md.settle = (x, y, ctrl = false, shift = false) => {
    if (!pt || pt.x !== x || pt.y !== y || !!pt.ctrl !== !!ctrl || !!pt.shift !== !!shift || pt.at !== stateNow()) {
      if (!done) md.frame(x, y, ctrl, shift);
      else (shiftNow = !!shift), (md.last = compute(x, y, ctrl, false));
    }
    return md.last;
  };
  const onScroll = () => again();
  const onResize = () => (fitLayer(), again());
  fitLayer();
  vp.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  // The release, for every kind of drag (r4): the settled frame, then the end; null when no page is
  // under the pointer (the gutter, outside the view or the window), or none of the thing would lie
  // on that page (a block held by its outline, a few px outside its box, at the page's very
  // edge): the drop is cancelled, wherever the thing's own page is. Nothing is placed where no
  // page is.
  // (Shift: the box lies on its own page wherever the pointer is; cancelled when that page is out of
  // the view, where nothing of the move shows)
  md.release = (x, y, ctrl = false, shift = false) => {
    const L = md.settle(x, y, ctrl, shift);
    md.end();
    const r = L?.rect, P = L?.page;
    if (L?.locked && !app.pageOnScreen(page)) return null;
    return P && r.x < P.width && r.x + r.w > 0 && r.y < P.height && r.y + r.h > 0 ? L : null;
  };
  md.setPicture = (p) => ((pic = ownPicture(p)), place());
  // the drop point on the last frame's page: the press point carried along with the box
  md.hit = () => {
    const L = md.last;
    return L?.page ? { page: L.page, v: L.view, u: { x: L.rect.x + (grab.x - box.x) * L.k, y: L.rect.y + (grab.y - box.y) * L.k } } : null;
  };
  md.end = () => {
    if (done) return;
    done = true;
    g?.end();
    lines.end();
    el?.remove();
    hide(false);
    vp.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    if (live === md) live = null;
  };
  md.again = again;
  live?.end();
  live = md;
  return md;
}

registerFeature({
  id: 'dragmove',
  css: true,
  init(c) {
    app = c.app;
    // a zoom changes every page's place: the frame again once the new layout is in
    c.on('zoom', () => setTimeout(() => live && (fitLayer(), live.again()), 0));
    // (and the sidebar's place or width, changed from another window: the view moves, no window resize, w6)
    c.on('sidebar-layout', () => setTimeout(() => live && (fitLayer(), live.again()), 0));
    // (nothing is left on screen once any drag ends or is cancelled)
    c.on('drag', (d) => !d && live?.end());
    window.__lsDragMove = {
      last: () => {
        const L = live?.last;
        return L && { page: L.page ? app.doc.pages.indexOf(L.page) : -1, rect: { ...L.rect }, snap: { ...L.snap }, locked: L.locked || null, kept: L.kept || null, screen: L.screen && { ...L.screen } };
      },
      preview: () => {
        const e = document.querySelector('.drag-layer .drag-preview');
        if (!e) return null;
        const r = e.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      },
      layerCount: () => document.querySelectorAll('.drag-layer > *').length,
    };
  },
});
