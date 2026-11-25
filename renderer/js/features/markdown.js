// Markdown files open as text: a tab with the source (CodeMirror), a live preview, or both. Such a
// tab has no pages: its record is { doc: null, md } (app.js asks `md` for its name, whether it is
// edited, Save, commands). "Open as pages" is the conversion every other text document gets.
// docs/ARCHITECTURE.md "Markdown tabs".
import { registerFeature } from '../features.js';
import { askReplace } from './recovery.js';
import { ICONS } from '../icons.js';

const IS_MD = /\.(md|markdown)$/i, IMAGE = /\.(png|jpe?g|gif|webp|bmp|avif|heic|heif|tiff?)$/i;
const MODES = { source: 'Edit', split: 'Split', preview: 'Preview' };
const host = window.host, store = localStorage;
let ctx, app, kit, mdit, pane;

const front = () => app.tabs.find((t) => t.md?.shown)?.md || null;
const all = () => app.tabs.map((t) => t.md).filter(Boolean);
const el = (tag, cls, props = {}) => Object.assign(document.createElement(tag), { className: cls, ...props });

// ---------- the file ----------
// Its text exactly, or null when it isn't UTF-8 (then it opens as pages, never to be saved wrong).
async function read(path) {
  const bytes = await host.feat('text-read', path);
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}
// The editor's lines end in \n; a byte order mark and \r\n (if every line has it) are put back on
// Save. Mixed line ends stay in the lines as they are.
function parse(text) {
  const bom = text.startsWith('﻿') ? '﻿' : '', body = text.slice(bom.length);
  const crlf = body.includes('\r\n') && !/[^\r]\n|^\n|\r(?!\n)/.test(body);
  return { bom, eol: crlf ? '\r\n' : '\n', body: crlf ? body.replaceAll('\r\n', '\n') : body };
}
const resolvePath = (href, from) => decodeURIComponent(new URL(href, 'file://' + from.split('/').map(encodeURIComponent).join('/')).pathname);

async function open(path) {
  if (!IS_MD.test(path)) return false;
  const had = app.tabs.findIndex((t) => t.md?.path === path);
  if (had >= 0) return await app.showTab(had), true;
  const draft = await host.feat('md-orphan', path); // (unsaved text a crash left: main/markdown.js)
  const text = draft ? draft.disk : await read(path);
  if (text == null) return false;
  if (!kit) {
    kit = await import('../../vendor/mdkit.mjs');
    setUp();
  }
  const md = new Markdown(path, text);
  pane.append(md.el);
  if (draft) md.replace(parse(draft.text).body);
  await app.placeTab({ doc: null, md, history: null, savedTop: 0, savedSnap: null, current: null, zoom: 0, sel: null, selObj: null, scroll: null });
  if (draft) ctx.toast(`Restored unsaved changes to ${md.name}.`, 4200);
  return true;
}

// ---------- what the toolbar and the shortcuts do ----------
const wrap = (mark) => (view) => {
  const n = mark.length, s = view.state;
  view.dispatch(s.update(s.changeByRange(({ from, to }) => {
    const on = s.sliceDoc(from - n, from) === mark && s.sliceDoc(to, to + n) === mark;
    const changes = on ? [{ from: from - n, to: from }, { from: to, to: to + n }] : [{ from, insert: mark }, { from: to, insert: mark }];
    const d = on ? -n : n;
    return { changes, range: kit.EditorSelection.range(from + d, to + d) };
  }), { scrollIntoView: true, userEvent: 'input' }));
  return true;
};
// The chosen lines get the mark `make` gives each, in place of one of its kind (`any`); lines that
// all have it lose it.
const lines = (any, has, make) => (view) => {
  const s = view.state, { from, to } = s.selection.main, rows = [];
  for (let n = s.doc.lineAt(from).number; n <= s.doc.lineAt(to).number; n++) rows.push(s.doc.line(n));
  const some = rows.length > 1 ? rows.filter((l) => l.text.trim()) : rows, off = some.every((l) => has.test(l.text));
  view.dispatch({ changes: some.map((l, i) => {
    const at = l.from + /^\s*/.exec(l.text)[0].length;
    return { from: at, to: at + (any.exec(l.text.trimStart())?.[0].length ?? 0), insert: off ? '' : make(i) };
  }), scrollIntoView: true, userEvent: 'input' });
  return true;
};
const ITEM = /^(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] )/;
const heading = (n) => lines(/^#{1,6} /, new RegExp(`^\\s*#{${n}} `), () => '#'.repeat(n) + ' ');
function code(view) {
  const s = view.state, { from, to } = s.selection.main;
  if (s.doc.lineAt(from).number === s.doc.lineAt(to).number) return wrap('`')(view);
  const a = s.doc.lineAt(from).from, b = s.doc.lineAt(to).to;
  view.dispatch({ changes: [{ from: a, insert: '```\n' }, { from: b, insert: '\n```' }], scrollIntoView: true, userEvent: 'input' });
  return true;
}
function link(view) {
  const s = view.state, { from, to } = s.selection.main, name = s.sliceDoc(from, to) || 'text', at = from + name.length + 3;
  view.dispatch({ changes: { from, to, insert: `[${name}](url)` }, selection: { anchor: at, head: at + 3 }, scrollIntoView: true, userEvent: 'input' });
  return true;
}
const ACTIONS = {
  h1: ['H1', 'Heading 1', heading(1)], h2: ['H2', 'Heading 2', heading(2)], h3: ['H3', 'Heading 3', heading(3)],
  bold: [ICONS.bold, 'Bold (⌘B)', wrap('**')], italic: [ICONS.italic, 'Italic (⌘I)', wrap('_')],
  strike: ['<s>S</s>', 'Strikethrough', wrap('~~')],
  ul: [ICONS.list, 'Bulleted list', lines(ITEM, /^\s*[-*+] (?!\[[ xX]\] )/, () => '- ')],
  ol: ['1.', 'Numbered list', lines(ITEM, /^\s*\d+[.)] /, (i) => `${i + 1}. `)],
  task: ['☑', 'Checklist', lines(ITEM, /^\s*[-*+] \[[ xX]\] /, () => '- [ ] ')],
  quote: ['❝', 'Quote', lines(/^> ?/, /^\s*>/, () => '> ')],
  code: ['&lt;/&gt;', 'Code', code], link: ['Link', 'Link (⌘K)', link],
};
const GROUPS = [['h1', 'h2', 'h3'], ['bold', 'italic', 'strike'], ['ul', 'ol', 'task'], ['quote', 'code', 'link']];

// ---------- the libraries, loaded with the first Markdown file ----------
let style;
function setUp() {
  const { tags: t } = kit;
  style = kit.HighlightStyle.define([
    ...[1, 2, 3, 4, 5, 6].map((n) => ({ tag: t['heading' + n], class: `md-h md-h${n}` })),
    { tag: t.strong, class: 'md-b' }, { tag: t.emphasis, class: 'md-i' }, { tag: t.strikethrough, class: 'md-s' },
    { tag: t.monospace, class: 'md-code' }, { tag: [t.link, t.url], class: 'md-link' }, { tag: t.quote, class: 'md-quote' },
    { tag: [t.processingInstruction, t.contentSeparator, t.labelName, t.tagName, t.angleBracket, t.comment], class: 'md-mark' },
  ]);
  mdit = new kit.MarkdownIt({ html: true, linkify: true });
  mdit.core.ruler.push('source_lines', (s) => {
    for (const k of s.tokens) {
      if (k.map && k.nesting >= 0) k.attrSet('data-line', String(k.map[0]));
      const align = /^text-align:(\w+)$/.exec(k.attrGet('style') || '');
      if (align) k.attrSet('align', align[1]); // (styles are dropped)
    }
  });
}
// The preview's nodes. The file may be anyone's: no scripts, styles, classes, ids or form fields
// (the page's own policy blocks scripts too), nothing is fetched from the network.
function render(text, path, images) {
  // front matter shows as a code block; its lines keep their numbers
  const src = text.startsWith('---\n') ? text.replace(/^---\n([^]*?\n)---(?=\n|$)/, '~~~~~~\n$1~~~~~~') : text;
  const frag = kit.DOMPurify.sanitize(mdit.render(src), {
    RETURN_DOM_FRAGMENT: true, USE_PROFILES: { html: true }, FORBID_ATTR: ['style', 'class', 'id', 'name', 'background', 'srcset'],
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'select', 'textarea', 'dialog', 'video', 'audio', 'source', 'picture'],
  });
  for (const li of frag.querySelectorAll('li')) {
    const n = li.firstElementChild?.tagName === 'P' ? li.firstElementChild.firstChild : li.firstChild, m = n?.nodeType === 3 && /^\s*\[([ xX])\]\s/.exec(n.data);
    if (!m) continue;
    n.data = (m[1] === ' ' ? '☐ ' : '☑ ') + n.data.slice(m[0].length);
    li.classList.add('task');
  }
  for (const img of frag.querySelectorAll('img')) {
    const src2 = img.getAttribute('src') || '';
    if (/^data:image\//.test(src2)) continue;
    img.removeAttribute('src');
    if (/^[a-z][\w+.-]*:|^\/\//i.test(src2)) { // on the web: a link to it
      img.replaceWith(Object.assign(document.createElement('a'), { href: src2, textContent: img.alt || 'image' }));
      continue;
    }
    if (!IMAGE.test(src2.replace(/[?#].*/, ''))) continue;
    const file = resolvePath(src2, path);
    const url = images.get(file) || host.loadFile(file).then((f) => URL.createObjectURL(new Blob([f.bytes], { type: f.mime })), () => '');
    images.set(file, url);
    url.then((u) => u && (img.src = u));
  }
  return frag;
}
const slug = (s) => s.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');

// ---------- a tab ----------
class Markdown {
  constructor(path, text) {
    this.path = path;
    this.images = new Map(); // file -> its blob: address (a promise)
    this.lead = 'source'; // the pane the other one scrolls with
    this.el = el('div', 'md-tab', { hidden: true });
    this.bar = el('div', 'md-bar');
    this.bar.innerHTML = GROUPS.map((g) => `<div class="md-group">${g.map((k) => `<button class="ib" data-md="${k}" title="${ACTIONS[k][1]}" aria-label="${ACTIONS[k][1].replace(/ \(.*/, '')}">${ACTIONS[k][0]}</button>`).join('')}</div>`).join('<i class="tb-sep"></i>')
      + `<div class="spacer"></div><button class="tb text icon" data-md-pages title="Convert to pages, to lasso, sign, mark up or save as a PDF">${ICONS.pages}<span>Open as pages</span></button>
      <div class="seg md-mode">${Object.entries(MODES).map(([m, name]) => `<button class="btn" data-mode="${m}">${name}</button>`).join('')}</div>`;
    this.src = el('div', 'md-src');
    this.view = new kit.EditorView({ parent: this.src, state: this.state(this.take(text)) });
    this.saved = this.view.state.doc;
    this.out = el('div', 'md-out', { tabIndex: 0 });
    this.paper = this.out.appendChild(el('article', 'md-paper'));
    const body = el('div', 'md-body');
    body.append(this.src, this.out);
    this.el.append(this.bar, body);
    this.bar.onmousedown = (e) => e.preventDefault(); // (the caret stays in the text)
    this.bar.onclick = (e) => {
      const b = e.target.closest('button');
      if (b?.dataset.md) ACTIONS[b.dataset.md][2](this.view), this.view.focus();
      else if (b?.dataset.mode) setMode(b.dataset.mode);
      else if (b) ctx.guard(() => this.openPages())();
    };
    for (const [box, name] of [[this.src, 'source'], [this.out, 'preview']])
      for (const ev of ['pointerenter', 'wheel', 'keydown', 'focusin']) box.addEventListener(ev, () => (this.lead = name), { passive: true, capture: true });
    this.view.scrollDOM.addEventListener('scroll', () => this.lead === 'source' && this.follow(), { passive: true });
    this.out.addEventListener('scroll', () => this.lead === 'preview' && this.followPreview(), { passive: true });
    this.paper.onclick = (e) => this.followLink(e);
    this.paper.ondblclick = (e) => this.editAt(e);
  }
  get name() { return this.path.split('/').pop(); }
  get dirty() { return !this.view.state.doc.eq(this.saved); }
  get canUndo() { return kit.undoDepth(this.view.state) > 0; }
  get canRedo() { return kit.redoDepth(this.view.state) > 0; }
  // the file's text as read or written: what it held is remembered, the editor's lines returned
  take(text) {
    const { bom, eol, body } = parse(text);
    Object.assign(this, { disk: text, bom, eol });
    return body;
  }
  text(doc = this.view.state.doc) { return this.bom + doc.sliceString(0, doc.length, this.eol); }
  state(doc) {
    const { EditorState, EditorView, keymap } = kit, key = (k, a) => ({ key: k, run: ACTIONS[a][2], preventDefault: true });
    return EditorState.create({ doc, extensions: [
      EditorState.lineSeparator.of('\n'), EditorView.clipboardInputFilter.of((s) => s.replace(/\r\n?/g, '\n')),
      kit.history(), kit.drawSelection(), kit.dropCursor(), kit.highlightActiveLine(), EditorView.lineWrapping, kit.search({ top: true }),
      kit.markdown({ base: kit.markdownLanguage }), kit.syntaxHighlighting(style),
      keymap.of([key('Mod-b', 'bold'), key('Mod-i', 'italic'), key('Mod-k', 'link'), ...kit.searchKeymap, ...kit.historyKeymap, kit.indentWithTab,
        ...kit.defaultKeymap.filter((k) => k.key !== 'Mod-/')]), // (⌘/ is Keyboard Shortcuts)
      EditorView.contentAttributes.of(() => ({ spellcheck: String(app.spelling !== false), autocorrect: 'off', autocapitalize: 'off', 'aria-label': 'Markdown source' })),
      EditorView.updateListener.of((u) => u.docChanged && this.changed()),
    ] });
  }
  // `body` in place of the text: only the part that differs, so the caret and the view stay put
  replace(body) {
    const now = this.view.state.doc.toString(), end = Math.min(now.length, body.length);
    let a = 0, b = 0;
    while (a < end && now[a] === body[a]) a++;
    while (b < end - a && now[now.length - 1 - b] === body[body.length - 1 - b]) b++;
    this.view.dispatch({ changes: { from: a, to: now.length - b, insert: body.slice(a, body.length - b) } });
  }
  changed() {
    const was = this.seen, now = `${this.dirty}${this.canUndo}${this.canRedo}`;
    if (was !== now) (this.seen = now), app.updateTitle();
    clearTimeout(this.draftTimer);
    this.draftTimer = setTimeout(() => void this.draft(), 400);
    clearTimeout(this.drawTimer);
    this.drawTimer = setTimeout(() => this.draw(), Math.min(600, 60 + this.view.state.doc.length / 2000));
  }
  draft(keep = this.dirty) { return host.feat('md-draft', this.path, keep ? { text: this.text(), disk: this.disk } : null).catch(console.warn); }
  // ---------- the preview ----------
  draw() {
    if (!this.shown || mode() === 'source') return void (this.stale = true);
    const doc = this.view.state.doc, top = this.out.scrollTop;
    this.stale = false;
    this.paper.replaceChildren(render(doc.toString(), this.path, this.images));
    this.marks = [...this.paper.querySelectorAll('[data-line]')].map((x) => ({ x, line: +x.dataset.line })).filter((m, i, l) => !i || m.line > l[i - 1].line);
    this.out.scrollTop = top;
    if (this.lead === 'source') this.follow();
  }
  // where in the preview source line `line` (from 0, with its fraction) is, and back
  markY(m) { return m.x.getBoundingClientRect().top - this.paper.getBoundingClientRect().top; }
  between(value, of, to) { // value lies between two marks by `of`: the same way between them by `to`
    const l = this.marks || [];
    let a = 0, b = l.length;
    while (a < b) { const k = (a + b) >> 1; if (of(l[k]) <= value) a = k + 1; else b = k; }
    const m = l[a - 1], n = l[a];
    if (!m) return 0;
    return n ? to(m) + ((value - of(m)) / (of(n) - of(m) || 1)) * (to(n) - to(m)) : to(m);
  }
  follow() {
    if (mode() !== 'split' || !this.shown) return;
    const s = this.view.scrollDOM, block = this.view.lineBlockAtHeight(s.scrollTop), d = this.view.state.doc;
    const line = d.lineAt(block.from).number - 1 + Math.max(0, Math.min(1, (s.scrollTop - block.top) / block.height));
    this.out.scrollTop = s.scrollTop <= 0 ? 0 : s.scrollTop + s.clientHeight >= s.scrollHeight - 2 ? this.out.scrollHeight : this.between(line, (m) => m.line, (m) => this.markY(m));
  }
  followPreview() {
    if (mode() !== 'split') return;
    const s = this.view.scrollDOM, o = this.out, d = this.view.state.doc;
    if (o.scrollTop <= 0) return void (s.scrollTop = 0);
    if (o.scrollTop + o.clientHeight >= o.scrollHeight - 2) return void (s.scrollTop = s.scrollHeight);
    const line = this.between(o.scrollTop, (m) => this.markY(m), (m) => m.line), n = Math.min(d.lines, Math.floor(line) + 1), block = this.view.lineBlockAt(d.line(n).from);
    s.scrollTop = block.top + (line % 1) * block.height;
  }
  followLink(e) {
    const a = e.target.closest('a'), href = a?.getAttribute('href');
    if (!a) return;
    e.preventDefault();
    if (!href) return;
    if (href.startsWith('#')) return [...this.paper.querySelectorAll('h1,h2,h3,h4,h5,h6')].find((h) => slug(h.textContent) === decodeURIComponent(href.slice(1)).toLowerCase())?.scrollIntoView({ block: 'start' });
    if (/^https?:/i.test(href)) return void window.open(href); // (main.js: the browser)
    if (!/^[a-z][\w+.-]*:|^\/\//i.test(href)) ctx.guard(() => app.openExternal(resolvePath(href, this.path)))();
  }
  editAt(e) {
    const x = e.target.closest('[data-line]');
    if (!x || e.target.closest('a')) return;
    const line = this.view.state.doc.line(Math.min(this.view.state.doc.lines, +x.dataset.line + 1));
    this.lead = 'source';
    if (mode() === 'preview') setMode('split');
    this.view.dispatch({ selection: { anchor: line.from }, effects: kit.EditorView.scrollIntoView(line.from, { y: 'center' }) });
    this.view.focus();
  }
  // ---------- what app.js asks of it ----------
  show(on) {
    this.shown = on;
    this.el.hidden = !on;
    if (!on) return;
    for (const b of this.bar.querySelectorAll('[data-mode]')) b.classList.toggle('on', b.dataset.mode === mode()), b.setAttribute('aria-pressed', b.dataset.mode === mode());
    this.el.dataset.mode = mode();
    if (this.stale !== false) this.draw();
    if (mode() !== 'preview') this.view.focus();
    void this.refresh();
  }
  close() {
    clearTimeout(this.draftTimer);
    clearTimeout(this.drawTimer);
    void this.draft(false);
    this.shown = false;
    this.view.destroy();
    this.el.remove();
    for (const u of this.images.values()) u.then((x) => x && URL.revokeObjectURL(x));
  }
  // the file changed under an unedited tab (another program wrote it): shown as it is now
  async refresh() {
    const now = await read(this.path).catch(() => null);
    if (now == null || now === this.disk || this.dirty || this.saving || !this.el.isConnected) return;
    this.replace(this.take(now));
    this.saved = this.view.state.doc;
    this.changed();
    ctx.toast(`${this.name} changed on disk and was reloaded.`);
  }
  async save(as) {
    if (this.saving) return false;
    this.saving = true;
    try {
      let path = as ? null : this.path;
      if (path) {
        // (gone meanwhile: written anew)
        const now = await read(path).catch(() => this.disk), go = now === this.disk ? 'replace' : await askReplace(this.name);
        if (go === 'cancel') return false;
        if (go === 'as') path = null;
      }
      path ||= await host.saveDialog({ defaultPath: this.path, filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }] });
      if (!path) return false;
      const doc = this.view.state.doc, text = this.text(doc);
      await ctx.busy('Saving…', () => host.writeFile(path, new TextEncoder().encode(text)));
      void this.draft(false);
      Object.assign(this, { path, disk: text, saved: doc, seen: null });
      this.changed();
      ctx.toast('Saved ' + this.name);
      return true;
    } catch (e) {
      console.warn(e);
      ctx.toast(`Couldn't save ${this.name}: ${String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`, 6000);
      return false;
    } finally {
      this.saving = false;
    }
  }
  openPages() {
    if (this.dirty) return ctx.toast('Save your changes first, then open the file as pages.', 4200);
    return app.openAsPages(this.path);
  }
  // true: the command was this tab's
  command(cmd) {
    const v = this.view, field = document.activeElement?.tagName === 'INPUT'; // (Find's own field has its own undo)
    if (cmd === 'save' || cmd === 'saveAs') ctx.guard(app.commands[cmd])();
    else if ((cmd === 'undo' || cmd === 'redo') && !field) kit[cmd](v);
    else if (cmd === 'selectAll' && !field) this.out.contains(document.activeElement) ? getSelection().selectAllChildren(this.paper) : kit.selectAll(v);
    else if (cmd === 'paste') host.paste();
    else if (cmd.startsWith('search.')) {
      if (mode() === 'preview') setMode('split');
      ({ 'search.next': kit.findNext, 'search.prev': kit.findPrevious })[cmd]?.(v) || kit.openSearchPanel(v);
    } else if (cmd === 'zoomIn' || cmd === 'zoomOut' || cmd === 'zoom100') zoom(cmd);
    else return false;
    return true;
  }
}

// ---------- one way of showing them, one text size, remembered ----------
const mode = () => (MODES[store.getItem('mdMode')] ? store.getItem('mdMode') : 'split');
function setMode(m) {
  store.setItem('mdMode', m);
  front()?.show(true);
}
function zoom(cmd) {
  const z = +store.getItem('mdZoom') || 1, to = cmd === 'zoom100' ? 1 : Math.max(0.6, Math.min(2.5, z * (cmd === 'zoomIn' ? 1.1 : 1 / 1.1)));
  store.setItem('mdZoom', String(to));
  pane.style.setProperty('--md-zoom', to);
  for (const m of all()) m.view.requestMeasure();
}

registerFeature({
  id: 'markdown',
  css: true,
  init(c) {
    ctx = c;
    app = c.app;
    pane = document.getElementById('md');
    pane.style.setProperty('--md-zoom', +store.getItem('mdZoom') || 1);
    app.openMarkdown = open;
    c.on('tab-switch', (t) => { for (const m of all()) if (m !== t?.md) m.show(false); t?.md?.show(true); });
    window.addEventListener('focus', () => void front()?.refresh());
    // the preview's own copy (the app's is the page selection's); files dropped open, as anywhere
    for (const ev of ['copy', 'cut']) pane.addEventListener(ev, (e) => e.target.closest?.('.md-out') && e.stopPropagation());
    const files = (e) => e.dataTransfer?.types.includes('Files') && (e.preventDefault(), e.stopPropagation(), true);
    pane.addEventListener('dragover', files, true);
    pane.addEventListener('drop', (e) => {
      if (!files(e)) return;
      const paths = [...e.dataTransfer.files].map((f) => host.pathForFile(f)).filter(Boolean);
      c.guard(async () => { for (const p of paths) await app.openExternal(p); })();
    }, true);
    host.onFeat?.('spelling-replace', (word, to) => {
      const v = front()?.view, r = v?.hasFocus && v.state.selection.main;
      const w = r && (r.empty ? v.state.wordAt(r.head) : r);
      if (w && v.state.sliceDoc(w.from, w.to) === word) v.dispatch({ changes: { from: w.from, to: w.to, insert: to }, userEvent: 'input' });
    });
    c.guard(async () => { for (const p of await host.feat('md-orphans')) await app.openExternal(p); })();
  },
});
