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
// The box always lies wholly inside the page it is on (boundTo): it stops at the edge, in the
// preview and so in the drop. Carried to another tab, the drag goes on there with a moveDrag of
// its own (app.js), the thing's page then being in a document that is not in front (`away`).
// The result of the last frame is what a release lands: nothing is worked out again then.
import { registerFeature } from '../features.js';
import { startGuides, edgeLines } from './guides.js';

let app = null, layer = null, live = null;

// Where a press grabs a box to move it, in screen px at any zoom: up to `out` beyond its edge
// (an edit box that isn't selected: its painted outline, `in` wide, and beyond; inside it is the
// caret's); a move starts once the
// pointer has travelled `start`.
export const GRAB = { out: 8, in: 1, start: 4 };
// the distance (screen px) from point u to box b's edge (both in one frame): negative inside
export function boxDist(b, u, z) {
  const dx = Math.max(b.x - u.x, u.x - b.x - b.w), dy = Math.max(b.y - u.y, u.y - b.y - b.h);
  return (dx > 0 || dy > 0 ? Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) : Math.max(dx, dy)) * z;
}

// Where a moved thing may lie, for every kind of thing, within a page, across pages and across
// tabs: wholly inside its page's own box (a saved file shows no more); on an axis it is larger
// than the page, over all of it. The correction to a box r (the page's units).
// Text keeps `edge` (TEXT_EDGE) clear of it: a reader may drop a glyph that ends exactly there. `from`:
// the box before a step (arrows, a resize): a side that already hung over may stay so, no further out.
// boundTo: the correction to box r (the page's units); every path goes through it, the drag's
// preview and drop, another page's or tab's, arrows, and the check before anything changes.
export const TEXT_EDGE = 0.1;
const bound = (v, w, W, e, lo = e, hi = W - e) => Math.min(Math.max(v, Math.min(e, W - w - e, lo)), Math.max(e, W - w - e, hi - w)) - v;
export const edgeOf = (o) => (o?.kind === 'text' ? TEXT_EDGE : 0);
export const boundTo = (P, r, edge = 0, from = null) => ({
  dx: bound(r.x, r.w, P.width, edge, from?.x, from ? from.x + from.w : undefined),
  dy: bound(r.y, r.h, P.height, edge, from?.y, from ? from.y + from.h : undefined),
});
// A step (arrow keys) from box r: no further out than that, nor than it already is.
export function boundStep(P, r, dx, dy, edge = 0) {
  const d = boundTo(P, { ...r, x: r.x + dx, y: r.y + dy }, edge, r);
  return { dx: dx + d.dx, dy: dy + d.dy };
}
// text box r brought to where it may lie (boundTo)
export function keepOn(P, r, from = null) {
  const d = boundTo(P, r, TEXT_EDGE, from);
  return { ...r, x: r.x + d.dx, y: r.y + d.dy };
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
// is text, which keeps TEXT_EDGE clear of the page's edge.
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
  let g = null, gp = undefined, pt = null, pic = ownPicture(picture), el = null, done = false, held = false;
  const away = !app.doc.pages.includes(page); // (carried to another tab: the page in front there is the frame off every page)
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
    const v = L.view, P = v.page, k = L.k;
    const r = { x: L.rect.x + (pic.rect.x - box.x) * k, y: L.rect.y + (pic.rect.y - box.y) * k, w: pic.rect.w * k, h: pic.rect.h * k };
    const a = app.unitsToClient(v, r.x, r.y), b = app.unitsToClient(v, r.x + r.w, r.y + r.h);
    const s = { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) };
    const lr = layerBox;
    if (!el) {
      el = Object.assign(document.createElement('div'), { className: 'drag-preview' + (framed ? ' framed' : '') });
      layer.appendChild(el);
    }
    if (el.firstChild !== pic.canvas) {
      el.replaceChildren(pic.canvas);
      hide(true);
    }
    const W = r.w * app.zoom, H = r.h * app.zoom, rot = P.userRotation || 0;
    Object.assign(el.style, { left: s.left - lr.left + 'px', top: s.top - lr.top + 'px', width: s.right - s.left + 'px', height: s.bottom - s.top + 'px' });
    Object.assign(pic.canvas.style, { position: 'absolute', width: W + 'px', height: H + 'px', left: (s.right - s.left - W) / 2 + 'px', top: (s.bottom - s.top - H) / 2 + 'px', transform: rot ? `rotate(${rot}deg)` : '' });
    L.screen = { left: s.left, top: s.top, width: s.right - s.left, height: s.bottom - s.top };
  };
  const vp = document.getElementById('viewport');
  const stateNow = () => `${vp.scrollLeft},${vp.scrollTop},${app.zoom}`;
  // the box of L inside its page (boundTo; a locked one along its axis), its snap off where that moved it
  const baseline = (L) => base == null || L.locked === 'y' ? null : L.rect.y + (base - box.y) * L.k;
  const inside = (L, gg, ctrl) => {
    const d = boundTo(L.page, L.rect, text ? TEXT_EDGE : 0);
    for (const [k, dk] of [['x', 'dx'], ['y', 'dy']]) {
      if (!d[dk] || L.locked === k) continue;
      L.rect[k] += d[dk];
      (L.kept ||= { dx: 0, dy: 0 })[dk] = d[dk];
      if (L.snap) L.snap[dk] = 0;
    }
    if (L.kept && L.hit) L.hit = gg.hits(L.rect, { ctrlKey: ctrl }, undefined, baseline(L));
    return L;
  };
  // (live: guides and the preview; after the end only the place, unsnapped: nothing was shown there)
  const locked = (x, y, ctrl, live) => {
    const p = app.unitsToClient(view, grab.x, grab.y), ox = Math.abs(x - p.x), oy = Math.abs(y - p.y);
    if (!axis) axis = ox >= oy ? 'h' : 'v';
    else if (axis === 'h' ? oy > ox + 4 : ox > oy + 4) axis = axis === 'h' ? 'v' : 'h';
    // (a turned page: across the screen is along its other axis)
    const alongX = (axis === 'h') === ((page.userRotation || 0) % 180 === 0);
    const u = view.toUnits(x, y), rect = { ...box };
    if (alongX) rect.x = u.x - fx * box.w;
    else rect.y = u.y - fy * box.h;
    const gg = live ? guidesFor(page, view) : null, L = { page, view, rect, k: 1, locked: alongX ? 'y' : 'x' };
    if (gg) {
      const s = gg.move(rect, 0, 0, { ctrlKey: ctrl }, baseline(L));
      if (alongX) rect.x += s.dx;
      else rect.y += s.dy;
      L.hit = s.hit;
      L.snap = alongX ? { dx: s.dx, dy: 0 } : { dx: 0, dy: s.dy };
    }
    inside(L, gg, ctrl);
    // (the held axis doesn't snap: its edges stay where they were)
    if (L.hit) L.hit = alongX ? { l: L.hit.l, cx: L.hit.cx, r: L.hit.r } : { t: L.hit.t, cy: L.hit.cy, b: L.hit.b, base: L.hit.base };
    return L;
  };
  const compute = (x, y, ctrl, live) => {
    if (shiftNow && !away) return locked(x, y, ctrl, live);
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
      inside(L, gg, ctrl);
    } else {
      // (in the gutter or outside the view: no guides, no snap; the thing stays with its own page)
      if (live) guidesFor(null);
      const v = away ? app.views.get(app.current) : view, k = page.ptPerUnit / v.page.ptPerUnit, u = v.toUnits(x, y);
      L = { page: null, view: v, rect: { x: u.x - fx * box.w * k, y: u.y - fy * box.h * k, w: box.w * k, h: box.h * k }, k };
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
  // under the pointer (the gutter, outside the view or the window): the drop is cancelled, wherever
  // the thing's own page is. Nothing is placed where no page is.
  // (Shift holds the box on its own page's line, wholly on that page, wherever the pointer is: what
  // shows there lands; cancelled when that page is out of the view, where nothing of the move shows)
  md.release = (x, y, ctrl = false, shift = false) => {
    const L = md.settle(x, y, ctrl, shift);
    md.end();
    if (L?.locked && !app.pageOnScreen(page)) return null;
    return L?.page ? L : null;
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
    if (!held) el?.remove();
    hide(false);
    vp.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    if (live === md) live = null;
  };
  // the picture stays where it is after the end, till the function this gives is called (what lands is still being made)
  md.hold = () => ((held = true), () => el?.remove());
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
