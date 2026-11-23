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
    // Finder files: the marker at the gap, then one insert there
    const files = (e) => e.dataTransfer?.types.includes('Files') && o.active() && this.over(e.clientX, e.clientY);
    o.scroller.addEventListener('dragover', (e) => {
      if (!files(e)) return void (this.drag || (this.marker.hidden = true));
      e.preventDefault();
      e.stopPropagation();
      this.show(o.gapAt(e.clientX, e.clientY), e.clientX, e.clientY);
    });
    o.scroller.addEventListener('dragleave', (e) => !this.drag && !o.scroller.contains(e.relatedTarget) && (this.marker.hidden = true));
    o.scroller.addEventListener('drop', (e) => {
      if (!files(e) || !e.dataTransfer.files.length) return;
      e.preventDefault();
      e.stopPropagation();
      this.marker.hidden = true;
      const paths = [...e.dataTransfer.files].map((f) => o.host.pathForFile(f)).filter(Boolean);
      if (paths.length) o.files(paths, o.gapAt(e.clientX, e.clientY));
    });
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
    this.end();
    if (d.gap != null && this.over(e.clientX, e.clientY)) this.o.drop(d.pages, d.gap);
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
      if (v) (o.scroller.scrollTop += Math.sign(v) * Math.min(60, 4 + Math.abs(v))), this.track();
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
    d.gap = this.over(d.client.clientX, d.client.clientY) ? this.o.gapAt(d.client.clientX, d.client.clientY) : null;
    this.show(d.gap, d.client.clientX, d.client.clientY);
    d.badge.style.left = d.client.clientX + 12 + 'px';
    d.badge.style.top = d.client.clientY + 12 + 'px';
  }
  show(gap, x, y) {
    const b = gap == null ? null : this.o.markerAt(gap, x, y);
    if (b && this.marker.parentNode !== this.o.layer) this.o.layer.appendChild(this.marker); // (the sidebar's list is replaced on a tab switch)
    this.marker.hidden = !b;
    if (b) this.marker.style.cssText = `left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px`;
  }
  // Escape, a lost pointer, the page order changing, the owner closing: nothing was changed
  end() {
    this.press = null;
    const d = this.drag;
    this.marker.hidden = true;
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
