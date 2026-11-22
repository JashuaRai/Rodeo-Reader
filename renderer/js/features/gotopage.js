// Page navigation: Go to Page… (⌥⌘G, View menu; the sample feature docs/ARCHITECTURE.md
// walks through) and the page box, in the title bar (◀ [212] of 455 ▶, where Acrobat has
// it) and in the status bar ("Page [212] / 455"). One implementation for both boxes:
// they follow page-current and jump through app.goToPage, which Organize wraps (a jump
// closes the grid). A text edit is settled before the jump.
import { registerFeature } from '../features.js';

let ctx, app;
const boxes = []; // { input, count, wrap, fmt, draft } (draft: the user typed in it since it last showed the page)

const pageNo = () => (app.doc ? app.doc.pages.indexOf(app.current) + 1 : 0);
// fresh: the document behind the boxes changed (tab switch, close, pages added or removed):
// a typed draft is dropped. Otherwise a box follows the page unless the user is typing in it.
function show(fresh = false) {
  const n = app.doc?.pages.length || 0, i = pageNo();
  for (const b of boxes) {
    if (fresh) b.draft = false;
    b.wrap.hidden = !n;
    if (!n) continue;
    if (!b.draft && b.input.value !== String(i)) {
      const all = document.activeElement === b.input && b.input.selectionStart === 0 && b.input.selectionEnd === b.input.value.length;
      b.input.value = String(i);
      if (all) b.input.select(); // (focused, nothing typed: still all selected, so typing replaces it)
    }
    b.input.style.width = String(n).length + 1 + 'ch';
    b.count.textContent = b.fmt(n);
  }
  for (const btn of document.querySelectorAll('#tb-pages .pg-step')) btn.disabled = !n || (btn.dataset.step < 0 ? i <= 1 : i >= n);
}
// Jump to page `value` (a number or the typed text). False (and the toast) for no such page.
async function jump(value, settle = true) {
  if (!app.doc) return false;
  // (a decimal whole number only: "0x10", "21.6" or "1e1" is no page)
  const n = app.doc.pages.length, text = String(value).trim(), i = /^\d+$/.test(text) ? Number(text) : NaN;
  if (!Number.isInteger(i) || i < 1 || i > n) {
    ctx.toast(`No page ${value}. This file has ${n} pages.`);
    return false;
  }
  // (the page boxes: an open or loading text edit is settled first, as Organize does;
  // page.goto with a number jumps as the navigation keys do, the edit left as it is)
  if (settle) await ctx.pageOps.settleText();
  return app.goToPage(i);
}
const step = (d) => app.doc && jump(Math.min(app.doc.pages.length, Math.max(1, pageNo() + d)));

function bind(input, count, wrap, fmt) {
  const b = { input, count, wrap, fmt };
  boxes.push(b);
  input.addEventListener('input', () => (b.draft = true));
  const back = (focusPage) => {
    b.draft = false;
    input.value = String(pageNo() || '');
    if (focusPage) document.getElementById('viewport').focus({ preventScroll: true });
    else input.blur();
  };
  input.addEventListener('keydown', async (e) => {
    if (e.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      const v = input.value;
      back(true);
      await jump(v);
      show();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      back(true);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      b.draft = false;
      await step(e.key === 'ArrowUp' ? -1 : 1);
      input.value = String(pageNo());
      input.select();
    }
  });
  // every click selects the number, so typing replaces it (also a second click on the
  // focused field: the press would place a caret in the draft)
  input.addEventListener('focus', () => input.select());
  input.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    input.focus();
    input.select();
  });
  input.addEventListener('mouseup', (e) => e.preventDefault());
  input.addEventListener('blur', () => ((b.draft = false), show()));
  return b;
}

function buildToolbar() {
  const zoom = document.querySelector('#titlebar .tb-group.zoom');
  const g = document.createElement('div');
  g.className = 'tb-group';
  g.id = 'tb-pages';
  g.hidden = true;
  const chev = (d) => `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  g.innerHTML = `<button class="tb pg-step" data-step="-1" title="Previous page">${chev('M10 3 5 8l5 5')}</button>`
    + '<input id="tb-page-box" type="text" inputmode="numeric" spellcheck="false" autocomplete="off" title="Page number: type a page and press Enter (⌥⌘G)">'
    + '<span id="tb-page-count"></span>'
    + `<button class="tb pg-step" data-step="1" title="Next page">${chev('M6 3l5 5-5 5')}</button>`;
  zoom.before(g);
  for (const btn of g.querySelectorAll('.pg-step')) btn.addEventListener('click', () => step(+btn.dataset.step));
  bind(g.querySelector('#tb-page-box'), g.querySelector('#tb-page-count'), g, (n) => `of ${n}`);
}

registerFeature({
  id: 'gotopage',
  css: true,
  menu: [{ menu: 'View', label: 'Go to Page…', accelerator: 'CmdOrCtrl+Alt+G', cmd: 'page.goto', separatorBefore: true }],
  commands: {
    'page.goto': async (c, arg) => {
      if (typeof arg === 'number') return jump(arg, false);
      // the title-bar box, selected, ready for a number; the prompt only when it can't show
      const input = document.getElementById('tb-page-box');
      if (input && !input.closest('[hidden]') && input.getClientRects().length) {
        input.focus({ preventScroll: true });
        return input.select();
      }
      return c.runCommand('page.prompt');
    },
    // the prompt (⌥⌘G before the title-bar box; also the dialog the registry tests use)
    'page.prompt': async (c) => {
      const n = app.doc.pages.length;
      const answer = await c.askText(`Go to page (1–${n}):`, String(pageNo()));
      if (answer != null && app.doc) await jump(answer);
    },
  },
  init(c) {
    ctx = c;
    app = c.app;
    buildToolbar();
    bind(document.getElementById('page-box'), document.getElementById('page-count'), document.getElementById('status-page'), (n) => `/ ${n}`);
    c.on('page-current', () => show());
    for (const ev of ['pages-changed', 'tab-switch', 'doc-open', 'doc-close']) c.on(ev, () => show(true));
    show();
    app.pageBoxJump = jump; // tests
  },
});
