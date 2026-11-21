// Feature registry: features plug in from their own files (renderer/js/features/<id>.js)
// instead of editing app.js. See docs/ARCHITECTURE.md for the API.
import { ICONS } from './icons.js';

const features = [];
const listeners = new Map(); // event -> Set(fn)
export const overlayPainters = [];
let ctx = null; // set once app.js calls startFeatures

export function registerFeature(def) {
  if (!def?.id) throw new Error('registerFeature: a feature needs an id');
  if (features.some((f) => f.id === def.id)) throw new Error(`registerFeature: duplicate id ${def.id}`);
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

function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => listeners.get(event).delete(fn);
}

// "Mod+Alt+Shift+g" from a keydown: Mod = ⌘ (or Ctrl), letters/digits by physical key
export function comboOf(e) {
  const m = /^(?:Key([A-Z])|Digit(\d))$/.exec(e.code || '');
  const key = m ? (m[1] || m[2]).toLowerCase() : e.key.length === 1 ? e.key.toLowerCase() : e.key;
  return [e.metaKey || e.ctrlKey ? 'Mod' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', key].filter(Boolean).join('+');
}
// normalizes "CmdOrCtrl+Shift+G" / "Mod+shift+g" to the comboOf form
function normCombo(s) {
  const parts = s.split('+');
  const key = parts.pop();
  const mods = new Set(parts.map((p) => (/^(cmd|command|ctrl|control|cmdorctrl|commandorcontrol|mod|meta)$/i.test(p) ? 'Mod' : /^(alt|option)$/i.test(p) ? 'Alt' : p[0].toUpperCase() + p.slice(1).toLowerCase())));
  return [mods.has('Mod') && 'Mod', mods.has('Alt') && 'Alt', mods.has('Shift') && 'Shift', key.length === 1 ? key.toLowerCase() : key].filter(Boolean).join('+');
}
// A bare key has no ⌘/Ctrl, so it is typing in a text box. Same rule as isBareKey in main.js.
export const isBareKey = (a) => !/(^|\+)(CmdOrCtrl|CommandOrControl|Cmd|Command|Ctrl|Control|Super|Meta)(\+|$)/i.test(a);
const keyMap = new Map(); // combo -> command name or fn(ctx, e)
// the built-in single-letter tool keys (app.js TOOL_KEYS) stay the tools'
const TOOL_LETTERS = new Set(['v', 'l', 'm', 'w', 'b', 't', 's', 'h']);
function claimKey(id, combo, cmd) {
  const k = normCombo(combo);
  if (TOOL_LETTERS.has(k)) throw new Error(`feature ${id}: key ${combo} is a tool key`);
  keyMap.set(k, cmd);
}
export const featureKey = (e) => keyMap.get(comboOf(e));

const menuItems = [];
function sendMenu() {
  ctx.host.setFeatureMenu?.(menuItems.map(({ menu, label, accelerator, cmd, separatorBefore }) => ({ menu, label, accelerator: accelerator || null, cmd, separatorBefore: !!separatorBefore })));
}

function install(def) {
  const { commands, noDocCommands } = ctx._tables;
  for (const [name, fn] of Object.entries(def.commands || {})) {
    if (commands[name]) throw new Error(`feature ${def.id}: command ${name} already exists`);
    commands[name] = (arg) => fn(ctx, arg);
  }
  for (const name of def.noDoc || []) noDocCommands.add(name);
  for (const [combo, cmd] of Object.entries(def.keys || {})) claimKey(def.id, combo, cmd);
  for (const m of def.menu || []) {
    menuItems.push(m);
    // bare keys are only shown in the menu (main.js); the renderer handles them when not typing
    if (m.accelerator && isBareKey(m.accelerator)) claimKey(def.id, m.accelerator, m.cmd);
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
  for (const def of features) install(def);
  sendMenu();
}

// ---------- sidebar tabs ----------
// #thumbs is the default tab. The strip appears once a second tab is added.
const sideTabs = [];
let activeSide = 'thumbs';
function addSidebarTab({ id, title, icon, render, minWidth = 0 }) {
  if (!sideTabs.length) {
    const thumbs = document.getElementById('thumbs');
    const bar = document.createElement('div');
    bar.id = 'sidebar';
    thumbs.replaceWith(bar);
    const strip = document.createElement('div');
    strip.id = 'side-strip';
    bar.append(strip, thumbs);
    sideTabs.push({ id: 'thumbs', title: 'Pages', icon: null, el: thumbs, render: null });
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
  if (t.icon && ICONS[t.icon]) b.innerHTML = ICONS[t.icon];
  else if (t.icon?.startsWith('<svg')) b.innerHTML = t.icon;
  else b.textContent = t.title || t.id;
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

// ---------- dialogs ----------
// One dialog at a time in #modal-root (askText in app.js and modal below use this).
// Opening one settles the one before it as cancelled (null). Focus moves into the dialog
// and goes back where it was on close. Escape cancels; Enter in an input resolves
// onEnter(). Keys that end an IME composition do neither.
let openDialog = null; // close function of the dialog on screen
export function showDialog(bg, settle, { onEnter } = {}) {
  openDialog?.(null);
  const root = document.getElementById('modal-root');
  const back = document.activeElement;
  const close = (v) => {
    if (openDialog !== close) return;
    openDialog = null;
    if (bg.parentNode === root) root.replaceChildren();
    if (back?.isConnected) back.focus({ preventScroll: true });
    settle(v);
  };
  openDialog = close;
  bg.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // not the app's Escape too
      close(null);
    } else if (e.key === 'Enter' && onEnter && e.target.tagName === 'INPUT') {
      e.preventDefault();
      close(onEnter());
    }
  });
  root.replaceChildren(bg);
  (bg.querySelector('input, select, textarea') || bg.querySelector('.btn.primary') || bg.querySelector('button'))?.focus({ preventScroll: true });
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
      b.className = 'btn' + (btn.primary ? ' primary' : '');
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
