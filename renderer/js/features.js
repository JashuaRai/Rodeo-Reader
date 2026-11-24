// Feature registry: features plug in from their own files (renderer/js/features/<id>.js)
// instead of editing app.js. See docs/ARCHITECTURE.md for the API.
import { ICONS } from './icons.js';
import { parseAccel, comboOf } from './accel.mjs';

const features = [];
const listeners = new Map(); // event -> Set(fn)
export const overlayPainters = [];
let ctx = null; // set once app.js calls startFeatures

export function registerFeature(def) {
  if (!def?.id) throw new Error('registerFeature: a feature needs an id');
  if (features.some((f) => f.id === def.id)) throw new Error(`registerFeature: duplicate id ${def.id}`);
  check(def);
  features.push(def);
  if (ctx) {
    install(def);
    sendMenu();
  }
  return def;
}

export function emit(event, ...args) {
  for (const fn of listeners.get(event) || []) {
    try {
      fn(...args);
    } catch (e) {
      console.error(e);
    }
  }
}

// page-edited, decided per subscriber: told whenever the page's arrays differ from what
// that subscriber last saw (`base`, the page before its first change, if it never saw it).
// So no subscriber gets one state twice in a row, and each one's last event is the final
// state, whatever other subscribers do to the page in between.
const seenBy = new WeakMap(); // listener -> WeakMap(page -> [layers, objects])
export function emitPageEdited(page, doc, base) {
  for (const fn of listeners.get('page-edited') || []) {
    let seen = seenBy.get(fn);
    if (!seen) seenBy.set(fn, (seen = new WeakMap()));
    const s = seen.get(page) || base;
    if (s && s[0] === page.layers && s[1] === page.objects) continue;
    seen.set(page, [page.layers, page.objects]);
    try {
      fn(page, doc);
    } catch (e) {
      console.error(e);
    }
  }
}

function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => {
    listeners.get(event).delete(fn);
    seenBy.delete(fn);
  };
}

const keyMap = new Map(); // combo -> command name or fn(ctx, e)
// the built-in single-letter tool keys (app.js TOOL_KEYS) stay the tools' (check refuses them)
const TOOL_LETTERS = new Set(['v', 'l', 'm', 'w', 'b', 't', 's', 'h']);
export const featureKey = (e) => keyMap.get(comboOf(e));

const menuItems = [];
function sendMenu() {
  ctx.host.setFeatureMenu?.(menuItems.map(({ menu, label, accelerator, cmd, separatorBefore, checked, submenu }) => ({ menu, label, accelerator: accelerator || null, cmd, separatorBefore: !!separatorBefore, ...(checked != null && { checked: !!checked }), ...(submenu != null && { submenu }) })));
}

// Shapes main.js would drop, and keys the renderer could not match, fail here instead.
function check(def) {
  const str = (v) => typeof v === 'string' && v.length > 0;
  for (const m of def.menu || []) {
    if (!str(m?.menu) || !str(m.label) || !str(m.cmd)) throw new Error(`feature ${def.id}: a menu entry needs string menu, label and cmd: ${JSON.stringify(m)}`);
    if (m.accelerator != null && !parseAccel(m.accelerator)) throw new Error(`feature ${def.id}: unsupported accelerator "${m.accelerator}" on "${m.label}"`);
    if (m.separatorBefore != null && typeof m.separatorBefore !== 'boolean') throw new Error(`feature ${def.id}: separatorBefore must be true or false on "${m.label}"`);
    if (m.checked != null && typeof m.checked !== 'boolean') throw new Error(`feature ${def.id}: checked must be true or false on "${m.label}"`);
    if (m.submenu != null && !str(m.submenu)) throw new Error(`feature ${def.id}: submenu must be a name on "${m.label}"`);
  }
  for (const combo of Object.keys(def.keys || {})) if (!parseAccel(combo)) throw new Error(`feature ${def.id}: unsupported key "${combo}"`);
  const bareKeys = [...Object.keys(def.keys || {}), ...(def.menu || []).map((m) => m.accelerator).filter((a) => a != null)];
  for (const k of bareKeys) if (TOOL_LETTERS.has(parseAccel(k).combo)) throw new Error(`feature ${def.id}: key ${k} is a tool key`);
}

function install(def) {
  const { commands, noDocCommands } = ctx._tables;
  for (const [name, fn] of Object.entries(def.commands || {})) {
    if (commands[name]) throw new Error(`feature ${def.id}: command ${name} already exists`);
    commands[name] = (arg) => fn(ctx, arg);
  }
  for (const name of def.noDoc || []) noDocCommands.add(name);
  for (const [combo, cmd] of Object.entries(def.keys || {})) keyMap.set(parseAccel(combo).combo, cmd);
  for (const m of def.menu || []) {
    menuItems.push(m);
    // bare keys are only shown in the menu (main.js); the renderer handles them when not typing
    const a = m.accelerator != null && parseAccel(m.accelerator);
    if (a?.bare) keyMap.set(a.combo, m.cmd);
  }
  if (def.css) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `js/features/${def.id}.css`;
    document.head.appendChild(link);
  }
  if (def.on) for (const [ev, fn] of Object.entries(def.on)) on(ev, (...a) => fn(ctx, ...a));
  def.init?.(ctx);
}

// Called once by app.js at the end of startup with the shared context.
export function startFeatures(c) {
  ctx = c;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'js/features.css';
  document.head.appendChild(link);
  ctx.on = on;
  ctx.registerFeature = registerFeature;
  ctx.addOverlayPainter = (fn) => {
    overlayPainters.push(fn);
    ctx.redrawOverlays();
    return () => {
      const i = overlayPainters.indexOf(fn);
      if (i >= 0) overlayPainters.splice(i, 1);
      ctx.redrawOverlays();
    };
  };
  ctx.addSidebarTab = addSidebarTab;
  ctx.showSidebarTab = showSidebarTab;
  ctx.modal = modal;
  // a menu entry's check mark (an entry with `checked`), by its command
  ctx.setMenuChecked = (cmd, on) => {
    for (const m of menuItems) if (m.cmd === cmd && m.checked != null) m.checked = !!on;
    sendMenu();
  };
  menuEnds();
  for (const def of features) install(def);
  sendMenu();
}

// ---------- sidebar tabs ----------
// #thumbs is the default tab. The strip appears once a second tab is added.
const sideTabs = [];
let activeSide = 'thumbs';
// #sidebar wraps #thumbs (made once, by the first tab or the sidebar feature's head); the strip
// comes with the second tab
export function sidebarBox() {
  let bar = document.getElementById('sidebar');
  if (bar) return bar;
  const thumbs = document.getElementById('thumbs');
  bar = document.createElement('div');
  bar.id = 'sidebar';
  thumbs.replaceWith(bar);
  bar.append(thumbs);
  return bar;
}
function addSidebarTab({ id, title, icon, render, minWidth = 0 }) {
  if (!sideTabs.length) {
    const thumbs = sidebarBox().querySelector('#thumbs');
    const strip = document.createElement('div');
    strip.id = 'side-strip';
    const head = document.getElementById('side-head');
    if (head) head.prepend(strip);
    else thumbs.before(strip);
    sideTabs.push({ id: 'thumbs', title: 'Pages', icon: 'pages', el: document.getElementById('thumbs'), render: null });
    tabButton(sideTabs[0]);
  }
  if (sideTabs.some((t) => t.id === id)) throw new Error(`sidebar tab ${id} already exists`);
  const pane = document.createElement('div');
  pane.className = 'side-pane';
  pane.dataset.side = id;
  pane.hidden = true;
  document.getElementById('sidebar').appendChild(pane);
  const t = { id, title, icon, el: pane, render, minWidth };
  sideTabs.push(t);
  tabButton(t);
  return pane;
}
function tabButton(t) {
  const b = document.createElement('button');
  b.className = 'side-tab' + (t.id === activeSide ? ' active' : '');
  b.dataset.side = t.id;
  b.title = t.title || t.id;
  // its title, or its icon where the sidebar is too narrow for two titles (features.css)
  if (t.icon && ICONS[t.icon]) b.innerHTML = ICONS[t.icon];
  else if (t.icon?.startsWith('<svg')) b.innerHTML = t.icon;
  const name = document.createElement('span');
  name.textContent = t.title || t.id;
  b.append(name);
  b.onclick = () => showSidebarTab(t.id);
  document.getElementById('side-strip').appendChild(b);
}
function showSidebarTab(id) {
  const t = sideTabs.find((x) => x.id === id);
  if (!t) return;
  activeSide = id;
  for (const x of sideTabs) x.el.hidden = x !== t;
  for (const b of document.querySelectorAll('#side-strip .side-tab')) b.classList.toggle('active', b.dataset.side === id);
  // the sidebar is at least as wide as the shown tab asks (app.js owns the width)
  document.getElementById('main')?.style.setProperty('--side-min', (t.minWidth || 0) + 'px');
  t.render?.(t.el);
  emit('sidebar-tab', id);
}

// a context menu, once mounted, wholly inside the window (and scrolling if it is taller)
export function clampMenu(m) {
  m.style.maxHeight = innerHeight - 8 + 'px';
  m.style.overflowY = 'auto';
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(r.left, innerWidth - r.width - 4)) + 'px';
  m.style.top = Math.max(4, Math.min(r.top, innerHeight - r.height - 4)) + 'px';
}

// One context menu at a time, and it goes with what it was opened on: a press outside it, a tab
// switch, a document closing, a change of the pages, any command or dialog (`stage`), a wheel or a
// resize outside it, or the window losing the focus closes it. The menu in the DOM is the only
// record of it (`_close`): nothing here keeps its document or pages once it is gone.
const openMenus = () => [...document.querySelectorAll('.ctx-menu, .org-menu')];
export const closeMenus = () => openMenus().forEach((m) => m._close?.());
const outsideMenu = (e) => openMenus().forEach((m) => m.contains(e.target) || m._close?.());
function menuEnds() {
  for (const ev of ['stage', 'tab-switch', 'doc-close', 'pages-changed']) on(ev, closeMenus);
  window.addEventListener('blur', (e) => e.target === window && closeMenus());
  window.addEventListener('resize', closeMenus);
  window.addEventListener('pointerdown', outsideMenu, true);
  window.addEventListener('wheel', outsideMenu, { passive: true, capture: true });
  window.addEventListener('keydown', menuKey, true);
}
// A page menu at a client point. `items`: [label, fn, { sep, off }]. Its rows act only while the
// menu is up and the document it was opened on is in front, before any file picker.
// (`above`: the top of the control that opened it; a menu that must open upward ends above it, so a
// second press on the control can't land on an item)
export function pageMenu(x, y, items, { cls = 'ctx-menu', above = null } = {}) {
  closeMenus();
  const doc = ctx.app.doc, m = document.createElement('div');
  m.className = cls;
  m.setAttribute('role', 'menu');
  m.style.left = x + 'px';
  m.style.top = y + 'px';
  for (const [label, fn, o] of items) {
    if (o?.sep) m.append(document.createElement('hr'));
    const b = document.createElement('div');
    b.textContent = label;
    b.setAttribute('role', 'menuitem');
    if (o?.off) b.classList.add('off'), b.setAttribute('aria-disabled', 'true');
    b.onclick = () => {
      if (o?.off || !m.isConnected) return;
      m._close();
      if (doc && ctx.app.doc === doc) ctx.guard(fn)();
    };
    m.append(b);
  }
  // (a row the browser still points at, the last one under the mouse, holds no pages)
  menuKeys(m, () => {
    for (const b of m.children) b.onclick = null;
    m._close = null;
    m.remove();
  });
  document.body.append(m);
  const r = m.getBoundingClientRect();
  if (above != null && r.bottom > innerHeight) m.style.top = Math.max(0, above - r.height - 2) + 'px';
  clampMenu(m);
  return m;
}
// a context menu takes the keys (menuKey) and the closing (menuEnds) while it is in the document
export const menuKeys = (m, close) => void (m._close = close);
// ↑ ↓ choose a row, Return or Space takes it, any other key closes; a shortcut goes on (its command
// closes the menu), nothing else typed goes past it (the focus stays where it is: nothing selected
// on the page ends for a menu)
function menuKey(e) {
  const m = openMenus().find((x) => x._close);
  if (!m || /^(Shift|Meta|Control|Alt|CapsLock|Fn)$/.test(e.key) || e.metaKey || e.ctrlKey) return;
  const all = [...m.children].filter((x) => x.tagName === 'DIV' && !x.classList.contains('off'));
  const i = all.findIndex((x) => x.classList.contains('hover'));
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const n = i < 0 ? (e.key === 'ArrowDown' ? 0 : all.length - 1) : (i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length;
    all.forEach((x, k) => x.classList.toggle('hover', k === n));
  } else if ((e.key === 'Enter' || e.key === ' ') && i >= 0) all[i].click();
  else m._close();
  e.preventDefault();
  e.stopImmediatePropagation();
}

// ---------- dialogs ----------
// One dialog at a time in #modal-root. Every dialog goes through showDialog: askText, note
// (app.js), modal (below), the signature dialog. Opening one settles the one before it as
// cancelled (null). Focus moves into the dialog and goes back where it was on close.
let openDialog = null; // { bg, close, onEnter } of the dialog on screen
export const dialogOpen = () => !!openDialog;
// Tab inside a dialog is the browser's own order; two sentinels at its ends (the first with
// tabindex 1 so it comes before any positive tabindex, the last with 0 at the end) catch
// focus leaving it and send it to the other end. The end targets are the dialog's controls
// in the browser's order: positive tabindex ascending, then the rest in document order.
const canFocus = (x) => !x.matches(':disabled') && !x.closest('[inert]') && x.checkVisibility({ visibilityProperty: true })
  && (x.tabIndex >= 0 || (x.isContentEditable && !x.parentElement?.isContentEditable && !x.hasAttribute('tabindex')));
function focusEnd(bg, last) {
  // a radio group is one stop, like the browser's: its checked button, else its first
  const inGroup = (x) => x.type === 'radio' && x.name && [...bg.querySelectorAll('input[type=radio]')].filter((r) => r.name === x.name && r.form === x.form);
  const radioStop = (x) => {
    const g = inGroup(x);
    return !g || x === (g.find((r) => r.checked) || g[0]);
  };
  const all = [...bg.querySelectorAll('*')].filter((x) => !x.dataset.sentinel && canFocus(x) && radioStop(x));
  const key = (x) => (x.tabIndex > 0 ? x.tabIndex : Infinity);
  const order = all.map((x, i) => [x, i]).sort((a, b) => key(a[0]) - key(b[0]) || a[1] - b[1]).map(([x]) => x);
  for (const x of last ? order.reverse() : order) {
    x.focus({ preventScroll: true });
    if (document.activeElement === x) return;
  }
  bg.focus({ preventScroll: true });
}
// While a dialog is open it owns the keyboard, wherever focus is (drawing on the signature
// pad leaves it on body): Escape cancels, Enter in its input resolves onEnter(), and no key
// reaches the app's shortcuts. Keys that end an IME composition never close it.
window.addEventListener('keydown', (e) => {
  const d = openDialog;
  if (!d) return;
  const inside = d.bg.contains(e.target);
  // Tab from outside the dialog (focus on body) goes into it; inside, the browser's order
  if (e.key === 'Tab' && !inside) {
    e.preventDefault();
    e.stopPropagation();
    return focusEnd(d.bg, e.shiftKey);
  }
  if (!e.isComposing && e.keyCode !== 229) {
    if (e.key === 'Escape' || (e.key === 'Enter' && inside && d.onEnter && e.target.tagName === 'INPUT')) {
      e.preventDefault();
      e.stopPropagation();
      return d.close(e.key === 'Escape' ? null : d.onEnter());
    }
  }
  if (!inside) {
    e.preventDefault();
    e.stopPropagation();
  }
}, true);
export function showDialog(bg, settle, { onEnter } = {}) {
  ctx?._beforeDialog?.(); // a live drag is cancelled (put back) first
  openDialog?.close(null);
  const root = document.getElementById('modal-root');
  const back = document.activeElement;
  // the app behind the dialog is inert: no focus, clicks or keys reach it
  const behind = [...document.body.children].filter((x) => x !== root && !x.inert);
  const close = (v) => {
    if (openDialog?.close !== close) return;
    openDialog = null;
    if (bg.parentNode === root) root.replaceChildren();
    for (const x of behind) x.inert = false;
    if (back?.isConnected) back.focus({ preventScroll: true });
    settle(v);
    ctx?._dialogClosed?.(); // whoever waits for "no dialog open"
  };
  openDialog = { bg, close, onEnter };
  for (const x of behind) x.inert = true;
  // keys typed inside the dialog stop here, before the app's window handler
  bg.addEventListener('keydown', (e) => e.stopPropagation());
  const sentinel = (tabIndex, last) => {
    const x = document.createElement('span');
    x.dataset.sentinel = last ? 'end' : 'start';
    x.tabIndex = tabIndex;
    x.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none';
    x.addEventListener('focus', () => focusEnd(bg, !last)); // past the end: the start; before the start: the end
    return x;
  };
  bg.prepend(sentinel(1, false));
  bg.append(sentinel(0, true));
  root.replaceChildren(bg);
  // first field, else the primary button, else any button: the first one that really takes
  // focus (hidden, disabled or in a disabled fieldset don't); else the dialog itself
  const usable = (sel) => [...bg.querySelectorAll(sel)].filter((x) => !x.dataset.sentinel && canFocus(x));
  for (const x of [...usable('input, select, textarea'), ...usable('.btn.primary'), ...usable('button')]) {
    x.focus({ preventScroll: true });
    if (document.activeElement === x) break;
  }
  bg.tabIndex = -1; // a click on a plain part of the dialog keeps focus in it
  bg.style.outline = 'none';
  if (!bg.contains(document.activeElement)) bg.focus({ preventScroll: true });
  return close;
}

// modal({ title, body (HTML string or Node), buttons: [{ label, value, primary }], width })
// (same look as the signature dialog) resolves with the clicked button's value, or null on
// Escape, a backdrop click, or another dialog replacing it.
function modal({ title = '', body = '', buttons = [{ label: 'Cancel', value: null }, { label: 'OK', value: true, primary: true }], width = 420 } = {}) {
  return new Promise((resolve) => {
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    const box = document.createElement('div');
    box.className = 'modal';
    box.style.width = width + 'px';
    const h = document.createElement('h2');
    h.textContent = title;
    const content = document.createElement('div');
    if (typeof body === 'string') content.innerHTML = body;
    else if (body) content.appendChild(body);
    const actions = document.createElement('div');
    actions.className = 'modal-actions';
    let close;
    for (const btn of buttons) {
      const b = document.createElement('button');
      b.className = 'btn' + (btn.primary ? ' primary' : '') + (btn.left ? ' left' : '');
      b.textContent = btn.label;
      b.onclick = () => close(btn.value);
      actions.appendChild(b);
    }
    box.append(h, content, actions);
    bg.appendChild(box);
    close = showDialog(bg, resolve);
    bg.addEventListener('pointerdown', (e) => e.target === bg && close(null));
  });
}
