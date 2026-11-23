// Page drag and drop, one implementation for the page sidebar (sidebar.js) and the Organize
// grid (organize.js): a press on a page that moves 5 px starts a drag of that page (or of the
// selection it belongs to: the owner's pagesFor), a marker shows the gap under the pointer,
// the list scrolls near its top and bottom edges, and the release queues one movePagesTo
// (pure until release: Escape, a lost pointer, a page-order change or the owner ending it
// change nothing). Finder files dragged over the list show the same marker and go in at the
// gap with one addPagesFromFile. A gap is 0 (before the first page) .. n (after the last).
// The owner gives the geometry: gapAt(clientX, clientY) and markerAt(gap, clientX, clientY)
// (a { left, top, width, height } box in `layer`'s coordinates).

// ---------- gaps to page operations ----------
// a gap by the pages on either side of it (an Undo or another edit before the action runs
// doesn't send it elsewhere)
export const gapRef = (doc, g) => ({ prev: doc.pages[g - 1] || null, next: doc.pages[g] || null });
// where a gap is now: after the page before it, else in front of the page after it, else at the end
export function place(doc, { prev, next }) {
  if (doc.pages.includes(prev)) return { page: prev, before: false };
  if (doc.pages.includes(next)) return { page: next, before: true };
  return { page: doc.pages.at(-1), before: false };
}
// move `pages` into gap g (in front of the first page at or after g that is not moving)
export async function moveToGap(ops, doc, pages, g) {
  const moving = new Set(pages);
  const before = doc.pages.slice(g).find((p) => !moving.has(p)) || null;
  await ops.movePagesTo(pages.filter((p) => doc.pages.includes(p)), before);
}
// pages from files (picked when `paths` is null) into a gap; resolves the pages added
export function filesToGap(ops, doc, ref, paths = null) {
  const { page, before } = place(doc, ref);
  return ops.addPagesFromFile(page, { before, paths });
}

// ---------- the drag ----------
// Undo and Redo (keys, the native menu) while a page drag is live only end it, in the sidebar as
// in the grid: the commands are wrapped once, for every PageDrag.
const live = new Set();
let wrapped = false;
export function guardHistory(ctx) {
  if (wrapped) return;
  wrapped = true;
  const t = ctx._tables.commands;
  for (const name of ['undo', 'redo']) {
    const orig = t[name];
    t[name] = (arg) => (live.size ? [...live].forEach((d) => d.end()) : orig(arg));
  }
}
export class PageDrag {
  // o: { scroller, layer, gapAt, markerAt, pagesFor(page) -> pages, label(pages, page),
  //      drop(pages, gap), files(paths, gap), active() (files are taken now), onChange() (a
  //      drag started or ended), host (the preload bridge), markerClass, ctx }
  // A drop counts only while what lies under the pointer is the list itself (an element inside the
  // scroller, its scrollbar included; elementFromPoint, the one test for the marker, the release,
  // the edge scrolling and Finder files): over the document, the sidebar's head, Find, a dialog, a
  // menu, the toolbar or any other panel there is no marker, no scrolling, and a release ends the
  // drag with nothing moved.
  constructor(o) {
    this.o = o;
    guardHistory(o.ctx);
    this.press = null;
    this.drag = null;
    this.marker = document.createElement('div');
    this.marker.className = 'pd-marker' + (o.markerClass ? ' ' + o.markerClass : '');
    this.marker.hidden = true;
    o.layer.appendChild(this.marker);
    this.onKey = (e) => {
      if (this.drag && e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), this.end());
    };
    // One gap for the marker and the drop: aim() works it out from the pointer's last screen
    // point (a page drag's or a Finder file drag's) on every pointer move, every dragover and
    // every scroll of the list (its own edge scrolling, Chromium's during a file drag, a wheel);
    // the release commits the gap the marker shows (`shown`), nothing is worked out again then.
    this.point = null; // { x, y } of the pointer, while a page or file drag is over the list
    this.shown = null; // the gap the marker shows (null: none)
    o.scroller.addEventListener('scroll', () => this.point && this.aim(), { passive: true });
    // Finder files: the marker at the gap, then one insert there
    const files = (e) => e.dataTransfer?.types.includes('Files') && o.active();
    o.scroller.addEventListener('dragover', (e) => {
      if (this.drag || !files(e)) return;
      e.preventDefault();
      e.stopPropagation();
      this.point = { x: e.clientX, y: e.clientY };
      this.aim();
    });
    o.scroller.addEventListener('dragleave', (e) => !this.drag && !o.scroller.contains(e.relatedTarget) && this.clear());
    o.scroller.addEventListener('drop', (e) => {
      if (this.drag || !files(e) || !e.dataTransfer.files.length) return;
      e.preventDefault();
      e.stopPropagation();
      const gap = this.markerOnScreen() ? this.shown : null; // (the gap the marker shows, the marker on screen)
      this.clear();
      const paths = [...e.dataTransfer.files].map((f) => o.host.pathForFile(f)).filter(Boolean);
      if (paths.length && gap != null) o.files(paths, gap);
    });
  }
  // the gap under the pointer's last point, if the list itself is there; the marker shows it
  aim() {
    const p = this.point;
    const gap = p && this.over(p.x, p.y) ? this.o.gapAt(p.x, p.y) : null;
    this.show(gap, p?.x, p?.y);
    // (a gap counts only while its marker is drawn at least partly inside the visible list: one
    // clipped out of view is no gap, and the edge scrolling brings it in first)
    if (this.shown != null && !this.markerOnScreen()) this.show(null);
    if (this.drag) this.drag.gap = this.shown;
    return this.shown;
  }
  markerOnScreen() {
    if (this.marker.hidden || !this.marker.isConnected) return false;
    const m = this.marker.getBoundingClientRect(), s = this.o.scroller, r = s.getBoundingClientRect();
    const top = r.top + s.clientTop, left = r.left + s.clientLeft;
    return m.bottom > top && m.top < top + s.clientHeight && m.right > left && m.left < left + s.clientWidth;
  }
  clear() {
    this.point = this.shown = null;
    this.marker.hidden = true;
  }
  get dragging() { return !!this.drag; }
  get pages() { return this.drag?.pages || null; }
  // a pointer-down on `page` (null: not on a page)
  down(e, page) {
    if (this.drag) return;
    this.press = page && e.button === 0 ? { page, x: e.clientX, y: e.clientY, pointerId: e.pointerId } : null;
  }
  // true when the move belongs to a press or drag of ours
  move(e) {
    const d = this.drag;
    if (d) {
      if (e.pointerId !== d.pointerId) return true;
      if (!e.buttons) return this.end(), true; // a release we never saw
      d.client = { clientX: e.clientX, clientY: e.clientY };
      this.track();
      return true;
    }
    const p = this.press;
    if (!p || e.pointerId !== p.pointerId) return false;
    if (!e.buttons) return (this.press = null), false;
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 5) this.start(e);
    return !!this.drag;
  }
  // true when it ended a drag (the release is ours: the move is queued)
  up(e) {
    this.press = null;
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return false;
    // (the gap the marker shows, the marker on screen, and the list still under the pointer: Find or
    // a dialog that came up under a still pointer covers it)
    const gap = this.markerOnScreen() && this.point && this.over(this.point.x, this.point.y) ? this.shown : null;
    this.end();
    if (gap != null) this.o.drop(d.pages, gap);
    return true;
  }
  start(e) {
    const o = this.o, page = this.press.page;
    this.press = null;
    const pages = o.pagesFor(page);
    if (!pages.length) return;
    const d = (this.drag = { pages, gap: null, pointerId: e.pointerId, client: { clientX: e.clientX, clientY: e.clientY } });
    live.add(this);
    try { o.scroller.setPointerCapture(e.pointerId); } catch {}
    d.badge = document.createElement('div');
    d.badge.className = 'pd-badge';
    d.badge.textContent = o.label(pages, page);
    document.body.appendChild(d.badge);
    // near the top or bottom edge the list scrolls (faster nearer the edge)
    d.timer = setInterval(() => {
      if (this.drag !== d) return;
      const r = o.scroller.getBoundingClientRect(), y = d.client.clientY, x = d.client.clientX, edge = 48;
      if (!this.over(x, y)) return; // (off the list: no scrolling, no drop)
      const v = y < r.top + edge ? -(r.top + edge - y) : y > r.bottom - edge ? y - (r.bottom - edge) : 0;
      if (v) o.scroller.scrollTop += Math.sign(v) * Math.min(60, 4 + Math.abs(v)); // (its scroll event aims again)
    }, 30);
    window.addEventListener('keydown', this.onKey, true);
    o.onChange?.();
    this.track();
  }
  over(x, y) {
    const el = document.elementFromPoint(x, y);
    return !!el && this.o.scroller.contains(el);
  }
  track() {
    const d = this.drag;
    this.point = { x: d.client.clientX, y: d.client.clientY };
    this.aim();
    d.badge.style.left = d.client.clientX + 12 + 'px';
    d.badge.style.top = d.client.clientY + 12 + 'px';
  }
  show(gap, x, y) {
    const b = gap == null ? null : this.o.markerAt(gap, x, y);
    if (b && this.marker.parentNode !== this.o.layer) this.o.layer.appendChild(this.marker); // (the sidebar's list is replaced on a tab switch)
    this.marker.hidden = !b;
    this.shown = b ? gap : null;
    if (b) this.marker.style.cssText = `left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px`;
  }
  // Escape, a lost pointer, the page order changing, the owner closing: nothing was changed
  end() {
    this.press = null;
    const d = this.drag;
    this.clear();
    if (!d) return;
    this.drag = null;
    live.delete(this);
    clearInterval(d.timer);
    d.badge.remove();
    window.removeEventListener('keydown', this.onKey, true);
    try { this.o.scroller.releasePointerCapture(d.pointerId); } catch {}
    this.o.onChange?.();
  }
}
