// The inspector (#panel): the properties of something, closed when there is nothing to show
// (app.js renderPanel says what, `kind`). ⌥⌘I, View ▸ Inspector and the rail's switch pin it open
// (remembered). It sits between the view and the rail and takes its width from the view's right
// side. The paper does not move when it opens or closes (the user clicks boxes all day): the pages
// are held where they were on screen (hold), what lies under it is cut off on the right, and closing
// leaves them there too. One exception: what it opened for is brought 16 px clear of it, by the
// least move. Whatever next places a page across the view (a jump, a page change under the lock, a
// zoom, the sidebar, the window) ends the hold (release) and applies its own rule. Never while a
// press is down; a move waits until a double-click's second press can't follow. Also the shortcut
// sheet (⌘/, Help, the rail's ?).
import { registerFeature } from '../features.js';

const KEY = 'inspectorPinned', DOUBLE = 350;
let pinned = false;
try { pinned = localStorage.getItem(KEY) === '1'; } catch {}
let ctx, app, vp, panel, pagesEl;
let kind = null, dismissed = false; // (`dismissed`: closed with its ×, until the tool changes or there is nothing to show)
let pressed = false, pressInView = false, lastUp = -1e9, timer = 0;

const CLEAR = 16, PAD2 = 64; // (#pages' 32 px on both sides)
const wanted = () => !!app.doc && (pinned || (!!kind && !dismissed));

// ---------- the pages held where they are ----------
// `hold(x, t)` lays the column of pages out so that its middle is x px from the view's left edge and
// the view is scrolled down to t, whatever the view's width: by nothing where the layout does that
// itself, else by the column's own left margin and width, a sideways scroll, and where the scroll
// range is too short for it one pixel beyond (::after, inspector.css).
let heldFor = null; // { mw }: the widest page it was laid out for
function release() {
  if (!heldFor) return;
  heldFor = null;
  pagesEl.classList.remove('held');
  for (const k of ['margin-left', 'width', '--hx', '--hy']) pagesEl.style.removeProperty(k);
}
const axis = () => {
  const r = pagesEl.getBoundingClientRect(), v = vp.getBoundingClientRect();
  return r.left + r.width / 2 - v.left - vp.clientLeft;
};
function hold(x, t) {
  release();
  const w = vp.clientWidth, mw = app.widestPage() + PAD2, half = mw / 2;
  let s = 0;
  if (mw <= w ? Math.abs(x - w / 2) >= 0.5 : half - x < -0.5 || half - x > mw - w + 0.5) {
    let m = 0, p = mw;
    if (x < half) s = half - x;
    else {
      (m = 2 * x - w), (p = 2 * (w - x)); // (right up to the view's edge: no empty range to scroll)
      if (m < 0) (m = 0), (p = 2 * x);
      if (p < mw) (p = mw), (m = x - half);
    }
    heldFor = { mw };
    pagesEl.style.marginLeft = m + 'px';
    pagesEl.style.width = p + 'px';
    if (s + w > m + p) pagesEl.style.setProperty('--hx', s + w - 1 + 'px'), pagesEl.classList.add('held');
  } else if (mw > w) s = Math.max(0, half - x);
  vp.scrollLeft = s;
  if (Math.abs(vp.scrollTop - t) >= 0.5) vp.scrollTop = t;
  // (a sideways scrollbar that went made the view taller: the last pages would come down by it)
  if (Math.abs(vp.scrollTop - t) >= 0.5) {
    heldFor ||= { mw };
    pagesEl.style.setProperty('--hy', t + vp.clientHeight - 1 + 'px');
    pagesEl.classList.add('held');
    vp.scrollTop = t;
  }
}
// the widest page changed under a hold (a page turned, inserted, deleted): the layout's own rule
const relaid = () => heldFor && Math.abs(app.widestPage() + PAD2 - heldFor.mw) >= 0.5 && release();

// ---------- what it opened for ----------
function thing() {
  const e = kind === 'object' ? vp.querySelector('.sel-box') : app.editor.isOpen ? app.editor.active.box : vp.querySelector('.bm-sel');
  const r = e?.getBoundingClientRect(), v = vp.getBoundingClientRect();
  return r && r.bottom > v.top && r.top < v.bottom ? r : null; // (none of it in the view's rows: nothing to bring clear)
}
// how far left the pages go for it to be clear of the right edge of a view `w` wide
function need(r, w) {
  if (!r) return 0;
  const left = vp.getBoundingClientRect().left + vp.clientLeft, over = r.right - (left + w - CLEAR);
  if (over <= 0) return 0;
  return Math.max(0, r.width > w - 2 * CLEAR ? r.left - left - CLEAR : over);
}
// A box opened for editing while it is open already for the tool (Edit Text, nothing open before):
// the same exception, for a box it covers and that fits beside it. Once for each time a box opens.
let seen = null;
function covered() {
  const a = !panel.hidden && !pinned && app.editor.isOpen ? app.editor.active : null;
  if (!a || a === seen) return 0;
  const r = thing(), w = vp.clientWidth, left = vp.getBoundingClientRect().left + vp.clientLeft;
  return !r || r.width > w - 2 * CLEAR || r.right > left + w + panel.offsetWidth ? 0 : need(r, w);
}

function show(on) {
  panel.hidden = !on;
  if (on) panel.classList.add('opening');
}
// (the views are the document's pages: an edit that adds or removes pages is through)
const settled = () => !app.doc || (app.views.size === app.doc.pages.length && app.doc.pages.every((p) => app.views.has(p)));
// (a wait counts as pending: a test that waits for quiet sees the layout it leaves)
function later(ms) {
  unwait();
  app.pending++;
  timer = setTimeout(apply, ms);
}
function unwait() {
  if (timer) app.pending--;
  clearTimeout(timer);
  timer = 0;
}
function apply() {
  unwait();
  if (pressed || app.drag) return;
  const on = wanted(), change = on !== !panel.hidden, by = change ? 0 : covered();
  if (!change && !by) return void (seen = app.editor.active);
  if (!settled()) return later(50);
  if (!app.doc) return release(), show(on);
  const x = axis(), t = vp.scrollTop, r = change && on ? thing() : null;
  app.relayoutHeld(() => change && show(on), () => hold(x - (change ? need(r, vp.clientWidth) : by), t));
  seen = app.editor.active;
}
function soon() {
  unwait();
  if (!app.doc) release();
  if (pressed) return;
  const change = wanted() !== !panel.hidden, moves = change ? panel.hidden && need(thing(), vp.clientWidth - 272) : covered();
  const wait = lastUp + DOUBLE - performance.now();
  if (moves && wait > 0) later(wait);
  else apply();
}
// (after the code that asked: an edit redraws the inspector between changing the pages and laying
// them out)
let asked = false;
function update(k) {
  kind = k;
  if (!k) dismissed = false;
  if (asked) return;
  asked = true;
  queueMicrotask(() => ((asked = false), soon()));
}
// a tab coming forward: before its pages are laid out, so nothing has to move
function settle(k) {
  unwait();
  release();
  kind = k;
  if (wanted() !== !panel.hidden) show(wanted());
}
function setPinned(on, remember = true) {
  pinned = !!on;
  if (pinned) dismissed = false;
  if (remember) try { localStorage.setItem(KEY, pinned ? '1' : '0'); } catch {}
  for (const b of document.querySelectorAll('.inspector-btn')) {
    b.classList.toggle('on', pinned);
    b.setAttribute('aria-pressed', String(pinned));
  }
  ctx.setMenuChecked('view.inspector', pinned);
  app.renderPanel(); // (pinned with nothing selected: the document's own page)
  apply();
}
function close() {
  dismissed = true;
  if (pinned) setPinned(false);
  apply();
}

// ---------- the shortcut sheet ----------
const keys = (s) => s.split(' ').map((k) => `<kbd class="kbd">${k}</kbd>`).join('');
const line = ([k, what]) => `<div class="kr"><span>${what}</span><span>${/[▸]/.test(k) ? k : keys(k)}</span></div>`;
const part = (title, rows) => `<h4>${title}</h4>${rows.map(line).join('')}`;
const SHEET = `<div class="keys"><div>${part('Tools', [
  ['V', 'Select'], ['L', 'Lasso anything, drag it to move'], ['M', 'Rectangle select'], ['W', 'Magic wand'], ['B', 'Brush away marks'],
  ['T', 'Click text to edit the paragraph'], ['⇧ T', 'Add a new text box'], ['S', 'Stamp your signature'], ['H', 'Hand (or hold Space)'],
])}${part('Editing', [['⌘ C', 'Copy'], ['⌘ V', 'Paste'], ['⌫', 'Erase or delete'], ['⇧', 'Free aspect while resizing an image']])}</div><div>${part('Pages and view', [
  ['⌥ ⌘ G', 'Type a page number'], ['⌥ ⌘ L', 'Lock sideways scrolling'], ['⌘ 2', 'Fit Width'], ['⌘ 0', 'Fit Page'],
  ['⌥ ⌘ S', 'Page sidebar'], ['⌥ ⌘ I', 'Inspector'], ['⇧ ⌘ O', 'Organize pages'],
])}${part('Document', [['⌘ F', 'Find'], ['⌥ ⌘ R', 'Recognize text (OCR)'], ['File ▸ Combine Files', 'Join files'], ['Document ▸ Header &amp; Footer', 'Page numbers']])}</div></div>`;
async function shortcuts() {
  const r = await ctx.modal({ title: 'Keyboard shortcuts', body: SHEET, width: 660, buttons: [{ label: 'Open tutorial', value: 'tutorial', left: true }, { label: 'Done', value: null, primary: true }] });
  if (r === 'tutorial') ctx.runCommand('tutorial');
}

registerFeature({
  id: 'inspector',
  css: true,
  menu: [
    { menu: 'View', label: 'Inspector', accelerator: 'CmdOrCtrl+Alt+I', cmd: 'view.inspector', checked: pinned },
    { menu: 'Help', label: 'Keyboard Shortcuts', accelerator: 'CmdOrCtrl+/', cmd: 'help.shortcuts' },
  ],
  commands: { 'view.inspector': () => setPinned(!pinned), 'help.shortcuts': () => shortcuts() },
  noDoc: ['view.inspector', 'help.shortcuts'],
  init(c) {
    ctx = c;
    app = c.app;
    vp = document.getElementById('viewport');
    pagesEl = document.getElementById('pages');
    panel = document.getElementById('panel');
    app.inspector = { update, settle, release, relaid, close, pinned: () => pinned, held: () => !!heldFor }; // (app.js; tests)
    panel.addEventListener('animationend', () => panel.classList.remove('opening'));
    c.on('tool', () => (dismissed = false));
    const down = (e) => {
      pressed = true;
      pressInView = vp.contains(e.target);
      unwait(); // (a second press: whatever waits for it, waits for its end)
    };
    const up = () => {
      if (!pressed) return;
      pressed = false;
      if (pressInView) lastUp = performance.now();
      setTimeout(soon); // (after the release's own handlers)
    };
    window.addEventListener('pointerdown', down, true);
    for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, up, true);
    window.addEventListener('blur', up);
    window.addEventListener('storage', (e) => e.key === KEY && setPinned(e.newValue === '1', false));
    setPinned(pinned, false);
  },
});
