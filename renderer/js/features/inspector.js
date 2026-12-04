// The left panel (#left): the tools with their names, under them the properties of the tool in hand or
// of what is selected (#panel: app.js renderPanel fills it; here the two it has nothing else for: the
// page and its document, a lasso, marquee or wand selection), and the hint line. It is always there, so
// nothing opens beside the page and the page stays where it is whatever is chosen. ⌥⌘I, View ▸ Tools and
// Properties and the button at the far left of the command bar narrow it to a column of icons and back
// (remembered), by the rule every change of the view's width follows (app.relayoutSide). Also the
// shortcut sheet (⌘/, Help, the keyboard at the right of the tab row).
import { registerFeature } from '../features.js';
import { ICONS } from '../icons.js';

const KEY = 'leftNarrow';
let narrow = false;
try { narrow = localStorage.getItem(KEY) === '1'; } catch {}
let ctx, app, mainEl, panel;

function setNarrow(on, remember = true) {
  narrow = !!on;
  if (remember) try { localStorage.setItem(KEY, narrow ? '1' : '0'); } catch {}
  app.relayoutSide(() => mainEl.classList.toggle('left-narrow', narrow));
  for (const b of document.querySelectorAll('.inspector-btn')) b.setAttribute('aria-pressed', String(!narrow));
  ctx.setMenuChecked('view.inspector', !narrow);
}

// ---------- the hint line ----------
// what can be done now, before the tool's own hint (app.js HINTS)
function hint() {
  if (!app.doc) return null;
  if (app.drag) return 'carry' in app.drag ? 'Shift keeps it on one line. Option leaves a copy.' : null;
  if (app.editor.isOpen) return 'Esc finishes. Drag an edge to move.';
  if (app.sel && selTool()) return 'Drag inside to move it, or onto another page or tab to copy it.';
  return app.eraseMark?.hint() ?? null;
}

// ---------- a selection's own page ----------
const selTool = () => ['lasso', 'marquee', 'wand'].includes(app.tool);
const row = (cmd, icon, name, key = '', cls = '', title = '') => `<button class="ac ${cls}" data-pcmd="${cmd}" ${title ? `title="${title}"` : ''}>${ICONS[icon]}<span>${name}</span>${key ? `<kbd>${key}</kbd>` : ''}</button>`;
// (`extra`: the wand's settings, above its selection's commands)
function selection(extra = '') {
  const block = app.blockSelection?.();
  const { page, mask } = block || app.sel, k = page.source.type === 'image' ? 1 : page.ptPerUnit, ws = page.workScale;
  const { w, h } = block?.box || { w: mask.w / ws, h: mask.h / ws };
  panel.innerHTML = app.panelKit.head('Selection', `${Math.round(w * k)} × ${Math.round(h * k)} ${page.source.type === 'image' ? 'px' : 'pt'}`)
    + `<div class="in-sec"><div class="acts one">${row('sel.cut', 'cut', 'Cut', '⌘X')}${row('sel.all', 'selectAll', 'Select whole page', '⌘A')}${row('deselect', 'x', 'Clear selection', 'esc')}</div></div>`
    + extra + (block ? '' : '<div class="in-sec"><div class="note keyed"><kbd class="kbd">⇧</kbd> drag adds to it<br><kbd class="kbd">⌥</kbd> drag takes away</div></div>');
  if (block) for (const button of panel.querySelectorAll('button')) {
    button.dataset.keep = '';
    button.onmousedown = (e) => e.preventDefault();
  }
}

// ---------- the page and its document ----------
// The commands are for the page the page box names, or for the pages selected in the list when there
// are several; the heading says which. Only its texts change as the pages go by.
let sizes = new WeakMap(); // doc -> { path, bytes } (the file's own size, asked for once)
const pagesFor = () => {
  const sel = app.selectedPages();
  return sel.length > 1 ? sel : app.current ? [app.current] : [];
};
const bytesText = (n) => (n == null ? '' : n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(2)} GB`);
function fileSize(doc) {
  const path = doc.savePath || doc.path;
  const s = sizes.get(doc);
  if (!path) return '';
  if (s?.path === path && !s.stale) return bytesText(s.bytes);
  sizes.set(doc, { path, bytes: s?.path === path ? s.bytes : null });
  ctx.host.feat('file-size', path).then((bytes) => {
    sizes.set(doc, { path, bytes });
    if (app.doc === doc) refreshPage();
  }, () => {});
  return bytesText(s?.path === path ? s.bytes : null);
}
function values() {
  const doc = app.doc, n = doc.pages.length, p = app.current, list = pagesFor();
  const [w, h] = !p ? [] : p.userRotation % 180 ? [p.height, p.width] : [p.width, p.height]; // (as it shows)
  const path = doc.path || '', dirs = path.split('/').slice(1, -1);
  return {
    title: list.length > 1 ? `${list.length} pages` : p ? `Page ${doc.pages.indexOf(p) + 1}` : 'Page',
    pages: n.toLocaleString('en-US'),
    size: !p ? '' : p.source.type === 'image' ? `${Math.round(w)} × ${Math.round(h)} px` : `${+((w * p.ptPerUnit) / 72).toFixed(2)} × ${+((h * p.ptPerUnit) / 72).toFixed(2)} in`,
    bytes: fileSize(doc) || '–',
    folder: dirs.slice(-2).join(' / ') || 'Not saved yet',
    path,
  };
}
const shows = () => !!panel.querySelector('[data-d=title]');
function page() {
  const v = values(), dd = (k, t) => `<dt>${t}</dt><dd data-d="${k}"></dd>`;
  panel.innerHTML = `<div class="in-head"><h3 data-d="title"></h3></div><div class="in-sec"><div class="acts">${row('props.left', 'rotateLeft', 'Rotate left')}${row('props.right', 'rotateRight', 'Rotate right')}${row('props.insert', 'filePlus', 'Insert page', '', '', 'A blank page after this one')}${row('props.delete', 'trash', 'Delete', '', 'danger')}</div></div>`
    + `<div class="in-sec"><h4>Document</h4><dl>${dd('pages', 'Pages')}${dd('size', 'This page')}${dd('bytes', 'Size')}${dd('folder', 'Folder')}</dl></div>`;
  fill(v);
}
function fill(v) {
  for (const e of panel.querySelectorAll('[data-d]')) {
    const t = v[e.dataset.d];
    if (e.textContent !== t) e.textContent = t;
  }
  const f = panel.querySelector('[data-d=folder]');
  if (f.title !== v.path) f.title = v.path;
}
// (nothing is asked of the layout: the texts only, and only those that changed)
const refreshPage = () => app.doc && shows() && fill(values());
const onPages = (fn) => () => {
  const pages = pagesFor();
  return pages.length ? fn(pages) : undefined;
};

// ---------- the shortcut sheet ----------
const keys = (s) => s.split(' ').map((k) => `<kbd class="kbd">${k}</kbd>`).join('');
const line = ([k, what]) => `<div class="kr"><span>${what}</span><span>${/[▸]/.test(k) ? k : keys(k)}</span></div>`;
const part = (title, rows) => `<h4>${title}</h4>${rows.map(line).join('')}`;
const SHEET = `<div class="keys"><div>${part('Tools', [
  ['V', 'Select'], ['L', 'Lasso anything, drag it to move'], ['M', 'Rectangle select'], ['W', 'Magic wand'], ['B', 'Brush away marks'], ['⇧ B', 'Brush or whole mark'],
  ['T', 'Click text to edit the paragraph'], ['⇧ T', 'Add a new text box'], ['F', 'Fill in a form'], ['S', 'Stamp your signature'], ['H', 'Hand (or hold Space)'],
])}${part('Editing', [['⌘ C', 'Copy'], ['⌘ V', 'Paste'], ['⌫', 'Erase or delete'], ['⇧', 'Free aspect while resizing an image']])}</div><div>${part('Pages and view', [
  ['⌥ ⌘ G', 'Type a page number'], ['⌥ ⌘ L', 'Lock sideways scrolling'], ['⌘ 2', 'Fit Width'], ['⌘ 0', 'Fit Page'],
  ['⌥ ⌘ S', 'Page list'], ['⌥ ⌘ I', 'Tools and properties'], ['⇧ ⌘ O', 'Organize pages'],
])}${part('Document', [['⌘ F', 'Find'], ['⌥ ⌘ R', 'Recognize text (OCR)'], ['File ▸ Combine Files', 'Join files'], ['Document ▸ Header &amp; Footer', 'Page numbers']])}</div></div>`;
async function shortcuts() {
  const r = await ctx.modal({ title: 'Keyboard shortcuts', body: SHEET, width: 660, buttons: [{ label: 'Open tutorial', value: 'tutorial', left: true }, { label: 'Done', value: null, primary: true }] });
  if (r === 'tutorial') ctx.runCommand('tutorial');
}

function button(host, cls, icon, title, cmd) {
  const b = document.createElement('button');
  b.className = cls;
  b.innerHTML = ICONS[icon];
  b.title = title;
  b.setAttribute('aria-label', title.replace(/ \(.*/, ''));
  b.dataset.cmd = cmd;
  host.append(b);
  return b;
}

registerFeature({
  id: 'inspector',
  css: true,
  menu: [
    { menu: 'View', label: 'Tools and Properties', accelerator: 'CmdOrCtrl+Alt+I', cmd: 'view.inspector', checked: !narrow },
    { menu: 'Help', label: 'Keyboard Shortcuts', accelerator: 'CmdOrCtrl+/', cmd: 'help.shortcuts' },
  ],
  commands: {
    'view.inspector': () => setNarrow(!narrow),
    'help.shortcuts': () => shortcuts(),
    'props.left': onPages((p) => ctx.pageOps.rotatePages(p, 270)),
    'props.right': onPages((p) => ctx.pageOps.rotatePages(p, 90)),
    'props.insert': onPages((p) => ctx.pageOps.insertBlank(p.at(-1))),
    'props.delete': onPages((p) => ctx.pageOps.deletePages(p)),
    'sel.cut': () => app.selCmd('cut', app.blockSelection?.() || app.sel),
    'sel.all': () => app.selCmd('selectAll', app.blockSelection?.() || app.sel),
  },
  noDoc: ['view.inspector', 'help.shortcuts'],
  init(c) {
    ctx = c;
    app = c.app;
    mainEl = document.getElementById('main');
    panel = document.getElementById('panel');
    button(document.getElementById('tb-side'), 'tb inspector-btn', 'sidebar', 'Tools and properties: show their names or only the icons (⌥⌘I)', 'view.inspector').dataset.keep = '';
    button(document.getElementById('tb-end'), 'ib keys-btn', 'keyboard', 'Keyboard shortcuts (⌘/)', 'help.shortcuts');
    app.inspector = { page, selection, hint, pinned: () => !narrow }; // (app.js renderPanel; tests)
    for (const ev of ['page-current', 'pages-changed', 'page-selection', 'history']) c.on(ev, refreshPage);
    c.on('saved', (doc) => {
      const s = sizes.get(doc);
      if (s) s.stale = true;
      refreshPage();
    });
    c.on('drag', () => app.hint());
    window.addEventListener('storage', (e) => e.key === KEY && setNarrow(e.newValue === '1', false));
    // (while the Organize grid covers the page view its own commands are there)
    const cover = app.coverPages;
    app.coverPages = (on) => (document.getElementById('left').classList.toggle('covered', !!on), cover(on));
    setNarrow(narrow, false);
  },
});
