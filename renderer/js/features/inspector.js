// The inspector (#panel): the properties of something, closed when there is nothing to show
// (app.js renderPanel says what, `kind`). ⌥⌘I, View ▸ Inspector and the rail's switch pin it open
// (remembered). It sits between the view and the rail and opens and closes through the anchor rule
// (app.relayoutSide), never while a press is down; and as the page must not move under the pointer
// of a double-click, a click that opens or closes it does so once a second press can't follow.
// Opened by a click on an object, the pages keep their place over the canvas it takes as far as
// there is room (the margin, `shift`). Also the shortcut sheet (⌘/, Help, the rail's ?).
import { registerFeature } from '../features.js';

const KEY = 'inspectorPinned', DOUBLE = 350;
let pinned = false;
try { pinned = localStorage.getItem(KEY) === '1'; } catch {}
let ctx, app, vp, panel, pagesEl;
let kind = null, dismissed = false; // (`dismissed`: closed with its ×, until the tool changes or there is nothing to show)
let pressed = false, pressInView = false, lastUp = -1e9, timer = 0, held = false;

const wanted = () => !!app.doc && (pinned || (!!kind && !dismissed));
const P = () => panel.offsetWidth || 272;
// how far right the pages stay of where a narrower view would centre them
const room = (w) => Math.max(0, Math.min(P(), w - app.widestPage() - 64));
function shift() {
  const m = held && !panel.hidden ? room(vp.clientWidth) : 0;
  pagesEl.style.marginLeft = m ? m + 'px' : '';
}
// does opening or closing it move what is under the pointer?
function moves() {
  if (!app.doc) return false;
  if (!panel.hidden) return !(held && room(vp.clientWidth) >= P());
  return room(vp.clientWidth - 272) < 272 && app.widestPage() <= vp.clientWidth;
}
function show(on, opener = null) {
  panel.hidden = !on;
  held = on && opener === 'object' && !pinned;
  shift();
  if (!on) return;
  panel.classList.add('opening');
}
// (the views are the document's pages': an edit that adds or removes pages is through)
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
  if (pressed || app.drag || wanted() === !panel.hidden) return;
  if (!settled()) return later(50);
  app.relayoutSide(() => show(wanted(), kind));
}
function soon() {
  unwait();
  if (wanted() === !panel.hidden || pressed) return;
  const wait = lastUp + DOUBLE - performance.now();
  if (wait > 0 && moves()) later(wait);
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
  kind = k;
  if (wanted() !== !panel.hidden) show(wanted(), null);
  else if (held) (held = false), shift();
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
    app.inspector = { update, settle, shift, close, pinned: () => pinned, held: () => held }; // (app.js; tests)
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
