// Page drag and drop, one implementation for the page sidebar (sidebar.js) and the Organize
// grid (organize.js): a press on a page that moves 5 px starts a drag of that page (or of the
// selection it belongs to: the owner's pagesFor), a marker shows the gap under the pointer,
// the list scrolls near its top and bottom edges, and the release queues one movePagesTo
// (pure until release: Escape, a lost pointer, a page-order change or the owner ending it
// change nothing). Finder files dragged over the list show the same marker and go in at the
// gap with one addPagesFromFile. A gap is 0 (before the first page) .. n (after the last).
// The owner gives the geometry: gapAt(clientX, clientY) and markerAt(gap, clientX, clientY)
// (a { left, top, width, height } box in `layer`'s coordinates).

import { activation, lostRelease } from '../activation.js';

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
export const MAC = /Mac/.test(navigator.platform);
// (on macOS a Control-click is a context click: never a press, a toggle or a drag)
export const contextClick = (e) => e.button === 2 || (MAC && e.button === 0 && e.ctrlKey);
// Whatever else takes the stage cancels a page drag (or a press that isn't one yet), in the sidebar
// as in the grid: any other button pressed, a context click, a dialog opening, a command (menu bar or
// shortcut; app.js emits `stage`), any key, the window losing the focus. The marker goes at once,
// the release and its click do nothing. A Finder drag can't be cancelled: its drop is refused until
// the pointer leaves the list and comes back. Set up once, for every PageDrag.
const all = new Set();
const stage = () => all.forEach((d) => d.stage());
// From a pointer-down on a page of a list until that pointer comes up, or its release is known not to
// come (`held`, also once the press or drag was cancelled), the keyboard is the list's: every key
// down is consumed here, before any other listener (this one is on the window, in the capture phase,
// from the module's start), the first one cancels, and commands only cancel (app.pageHold, app.js runCommand). A key that went
// down meanwhile stays consumed, its repeats and its release, until it is up; a key that was down
// before keeps its release. The modifiers (Shift, Control, Option, Command) are never touched: they
// cancel nothing, and whoever reads them at once (a block drag) must hear both ends; a shortcut with
// them stays blocked: its other key is consumed, and runCommand refuses.
let held = null; // { pointerId }, its own for every press
const eaten = new Map(); // e.code -> 'all', or 'repeats' for a key that was down before
const MODIFIER = /^(Shift|Meta|Control|Alt|CapsLock|Fn)$/;
window.addEventListener('keydown', (e) => {
  if (MODIFIER.test(e.key)) return;
  if (held == null) {
    if (!e.repeat) eaten.delete(e.code); // (a fresh press; macOS sends no keyup for a key under ⌘)
    if (!eaten.has(e.code)) return all.forEach((d) => d.fileIn && d.stage()); // (a Finder drag over the list: refused)
  } else if (!eaten.has(e.code)) eaten.set(e.code, e.repeat ? 'repeats' : 'all');
  if (held != null) stage();
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);
window.addEventListener('keyup', (e) => {
  if (MODIFIER.test(e.key)) return;
  const how = eaten.get(e.code);
  eaten.delete(e.code);
  if (how !== 'all') return;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);
const letGo = (e) => e.pointerId === held?.pointerId && (held = null);
window.addEventListener('pointerup', letGo, true);
window.addEventListener('pointercancel', letGo, true);
window.addEventListener('pointermove', (e) => { // (a release the window never saw, or right behind)
  const h = held;
  if (!e.buttons && h && e.pointerId === h.pointerId) lostRelease(e, h, () => held === h && (held = null));
}, { capture: true, passive: true });
let wired = false;
function wire(ctx) {
  if (wired) return;
  wired = true;
  ctx.app.pageHold = () => held != null;
  ctx.on('stage', stage);
  window.addEventListener('mousedown', (e) => e.button !== 0 && stage(), true); // (a second button during a press: no pointerdown for it)
  window.addEventListener('pointerdown', (e) => all.forEach((d) => d.drag && e.pointerId !== d.drag.pointerId && d.stage()), true);
  window.addEventListener('contextmenu', stage, true);
  window.addEventListener('blur', () => (eaten.clear(), stage())); // (a Finder drag already over the list is refused too)
  // the click a started drag's release would make (cancelled or not) is nobody's
  window.addEventListener('pointerdown', () => all.forEach((d) => (d.eat = false)), true);
  window.addEventListener('pointerup', (e) => {
    // A release can follow a loss of capture and land outside the scroller.
    for (const d of all) {
      if (d.drag?.pointerId === e.pointerId && !e.composedPath().includes(d.o.scroller)) d.up(e);
    }
    setTimeout(() => all.forEach((d) => (d.eat = false)), 0);
  }, true);
  window.addEventListener('click', (e) => {
    if (!e.isTrusted || ![...all].some((d) => d.eat)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
}
export class PageDrag {
  // o: { scroller, layer, gapAt, markerAt, pagesFor(page) -> pages, label(pages, page),
  //      drop(pages, gap), files(paths, gap), active() (files are taken now), onChange() (a
  //      drag started or ended), host (the preload bridge), markerClass, ctx }
  // (pagesFor changes no selection: the drop does, a cancelled drag leaves it as it was)
  // A drop counts only while what lies under the pointer is the list itself (an element inside the
  // scroller, its scrollbar included; elementFromPoint, the one test for the marker, the release,
  // the edge scrolling and Finder files): over the document, the sidebar's head, Find, a dialog, a
  // menu, the toolbar or any other panel there is no marker, no scrolling, and a release ends the
  // drag with nothing moved.
  constructor(o) {
    this.o = o;
    wire(o.ctx);
    all.add(this);
    this.press = null;
    this.drag = null;
    this.eat = false; // the release of a started drag makes no click
    this.fileIn = this.refused = false; // a Finder drag is over the list / something took the stage since it came in
    this.marker = document.createElement('div');
    this.marker.className = 'pd-marker' + (o.markerClass ? ' ' + o.markerClass : '');
    this.marker.hidden = true;
    o.layer.appendChild(this.marker);
    // One gap for the marker and the drop: aim() works it out from the pointer's last screen
    // point (a page drag's or a Finder file drag's) on every pointer move, every dragover and
    // every scroll of the list (its own edge scrolling, Chromium's during a file drag, a wheel).
    // A page drag's release is its last point (its last move can have been one with no button down):
    // aimed once more there. Both commit the gap the marker then shows (`shown`).
    this.point = null; // { x, y } of the pointer, while a page or file drag is over the list
    this.shown = null; // the gap the marker shows (null: none)
    o.scroller.addEventListener('scroll', () => this.point && this.aim(), { passive: true });
    // Finder files: the marker at the gap, then one insert there
    const files = (e) => e.dataTransfer?.types.includes('Files') && o.active();
    o.scroller.addEventListener('dragover', (e) => {
      if (this.drag || !files(e)) return;
      e.preventDefault(); // (also when refused: an uncancelled file drop would leave the app)
      e.stopPropagation();
      this.fileIn = true;
      if (this.refused) return void (e.dataTransfer.dropEffect = 'none');
      this.point = { x: e.clientX, y: e.clientY };
      this.aim();
    });
    o.scroller.addEventListener('dragleave', (e) => {
      if (this.drag || o.scroller.contains(e.relatedTarget)) return;
      this.fileIn = this.refused = false;
      this.clear();
    });
    o.scroller.addEventListener('drop', (e) => {
      if (this.drag || !files(e) || !e.dataTransfer.files.length) return;
      e.preventDefault();
      e.stopPropagation();
      const gap = this.refused ? null : this.committed(e);
      this.fileIn = this.refused = false;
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
  // the marker's part inside the visible list, with nothing lying over its middle (the marker
  // itself takes no pointer: the list must be the top element there)
  markerOnScreen() {
    if (this.marker.hidden || !this.marker.isConnected) return false;
    const m = this.marker.getBoundingClientRect(), s = this.o.scroller, r = s.getBoundingClientRect();
    const top = Math.max(m.top, r.top + s.clientTop), bottom = Math.min(m.bottom, r.top + s.clientTop + s.clientHeight);
    const left = Math.max(m.left, r.left + s.clientLeft), right = Math.min(m.right, r.left + s.clientLeft + s.clientWidth);
    return bottom > top && right > left && this.over((left + right) / 2, (top + bottom) / 2);
  }
  // the gap a release (a pointerup or a drop, `e`) commits: the one the marker shows, with the
  // marker in sight and the list itself at the release's own coordinates; else none
  committed(e) {
    return this.shown != null && this.over(e.clientX, e.clientY) && this.markerOnScreen() ? this.shown : null;
  }
  // something else took the stage (wire): the press or drag is over; a Finder drag is refused
  // until it leaves the list
  stage() {
    if (this.press || this.drag) this.eat = true; // (its release makes no click either)
    this.press = null;
    this.o.onStage?.();
    if (this.drag) return this.end();
    if (this.fileIn) (this.refused = true), this.clear();
  }
  clear() {
    this.point = this.shown = null;
    this.marker.hidden = true;
  }
  get dragging() { return !!this.drag; }
  get pages() { return this.drag?.pages || null; }
  // a pointer-down on `page` (null: not on a page); one that activated the window is a click only
  down(e, page) {
    if (this.drag) return;
    this.press = page && e.button === 0 && !contextClick(e) && !activation.now ? { page, x: e.clientX, y: e.clientY, pointerId: e.pointerId } : null;
    if (this.press) held = { pointerId: e.pointerId };
  }
  // true when the move belongs to a press or drag of ours
  move(e) {
    const d = this.drag;
    if (d) {
      if (e.pointerId !== d.pointerId) return true;
      if (!e.buttons) return this.lost(e), true;
      d.client = { clientX: e.clientX, clientY: e.clientY };
      this.track();
      return true;
    }
    const p = this.press;
    if (!p || e.pointerId !== p.pointerId) return false;
    if (!e.buttons) return lostRelease(e, p, () => this.press === p && (this.press = null)), false;
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 5) this.start(e);
    return !!this.drag;
  }
  // a release we never saw, if none is right behind
  lost(e) {
    const d = this.drag;
    if (d && e.pointerId === d.pointerId) lostRelease(e, d, () => this.drag === d && (letGo(d), this.end()));
  }
  // true when it ended a drag (the release is ours: the move is queued)
  up(e) {
    this.press = null;
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return false;
    d.client = { clientX: e.clientX, clientY: e.clientY };
    this.track();
    const gap = this.committed(e);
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
    this.eat = true;
    try { o.scroller.setPointerCapture(e.pointerId); } catch {}
    d.badge = document.createElement('div');
    d.badge.className = 'pd-badge';
    d.badge.textContent = o.label(pages, page);
    document.body.appendChild(d.badge);
    // near the top or bottom edge the list scrolls (faster nearer the edge)
    d.timer = setInterval(() => {
      if (this.drag !== d) return;
      const r = o.scroller.getBoundingClientRect(), y = d.client.clientY, x = d.client.clientX, edge = 48;
      this.aim(); // (what lies under the pointer, or over the marker, may have changed with both still)
      if (!this.over(x, y)) return; // (off the list, or something came up over it: no scrolling)
      const v = y < r.top + edge ? -(r.top + edge - y) : y > r.bottom - edge ? y - (r.bottom - edge) : 0;
      if (v) o.scroller.scrollTop += Math.sign(v) * Math.min(60, 4 + Math.abs(v)); // (its scroll event aims again)
    }, 30);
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
    clearInterval(d.timer);
    d.badge.remove();
    try { this.o.scroller.releasePointerCapture(d.pointerId); } catch {}
    this.o.onChange?.();
  }
}
