// Page navigation: Go to Page… (⌥⌘G, View menu; the sample feature docs/ARCHITECTURE.md
// walks through) and the page box: one, in the rail at the right edge (navigator.js), and the
// Organize strip's, both through pageField below. One implementation (PageField): they follow
// page-current, and steps and jumps go through one queue (request) to app.goToPage, which
// Organize wraps (a jump closes the grid), each after any text edit has settled.
import { registerFeature } from '../features.js';

let ctx, app;
const fields = []; // PageField, one per page box

const pageNo = () => (app.doc ? app.doc.pages.indexOf(app.current) + 1 : 0);
const pageCount = () => app.doc?.pages.length || 0;
// (a decimal whole number only: "0x10", "21.6" or "1e1" is no page)
const pageOf = (value) => {
  const text = String(value).trim(), i = /^\d+$/.test(text) ? Number(text) : NaN;
  return Number.isInteger(i) && i >= 1 && i <= pageCount() ? i : null;
};
const noPage = (value) => ctx.toast(`No page ${value}. This file has ${pageCount()} pages.`);

// Steps and jumps are requests in a queue of their own: each waits for any open or loading
// text edit to settle, then applies in order, a step against the page the request before it
// left. So two Next presses during a pending edit go two pages, and a step landing never
// races typing in a field (fields only change in SHOWING, PageField).
// While requests wait, the steps' buttons are enabled by the page the queue will arrive at
// (`target`), not the page shown now: on page 1, a jump to 10 then Previous goes to 9. Each step
// is still clamped when it runs.
let navQueue = Promise.resolve(), target = null, queued = 0;
const clampPage = (i) => Math.min(pageCount(), Math.max(1, i));
function request(kind, n) {
  target = kind === 'step' ? clampPage((target ?? pageNo()) + n) : n;
  queued++;
  showSteps();
  const run = navQueue.then(async () => {
    if (!app.doc) return;
    if (!(await ctx.pageOps.settleText()) || !app.doc) return;
    const to = kind === 'step' ? clampPage(pageNo() + n) : n;
    if (to >= 1 && to <= pageCount()) app.goToPage(to);
  }).finally(() => {
    if (--queued) return;
    target = null;
    showSteps();
  });
  navQueue = run.catch(() => {});
  return run;
}
// Jump to page `value` (a number or the typed text). False (and the toast) for no such page.
async function jump(value, settle = true) {
  if (!app.doc) return false;
  const i = pageOf(value);
  if (!i) return noPage(value), false;
  // (page.goto with a number jumps as the navigation keys do, the edit left as it is)
  if (!settle) return app.goToPage(i);
  await request('jump', i);
  return true;
}
const step = (d) => app.doc && request('step', d);
// (a step button: it leaves the focus in the box, and drops a draft there as an arrow does)
export const stepPage = (d) => (fields.forEach((f) => f.state === 'draft' && f.stepBy === step && f.toShowing()), step(d));

// A page box: SHOWING (it mirrors the current page) or DRAFT (the user typed in it since it
// last showed a page). DRAFT starts only on the user's own input (a key, a paste, a delete in
// the field: a trusted input event), never by comparing values and never from a value put
// back by code. It ends only by Enter (the jump is queued, then SHOWING), Escape, the user
// moving the focus away, a tab switch, the document closing or the page count changing.
// In DRAFT nothing written by code touches the value or selection: not page-current, not a
// step or jump landing, not a text edit finishing in the background (app.js keepControl
// asks keepState() for a snapshot that puts DRAFT back with the value and selection).
// (`opts.name(i, n)`: what its tooltip and accessible name say; the rest of `opts`, for a box that is not the page view's, the Organize strip: `num()` the number it
// shows, `go(i)` its jump, `step(d)` its ↑/↓, `home` where Enter and Escape leave the focus)
class PageField {
  constructor(input, count, wrap, fmt, opts = {}) {
    Object.assign(this, { input, count, wrap, fmt, state: 'showing', num: opts.num || pageNo, go: opts.go || ((i) => request('jump', i)), stepBy: opts.step || step, name: opts.name || null, home: opts.home || (() => document.getElementById('viewport')) });
    input._keepState = () => this.keepState();
    input.addEventListener('input', (e) => e.isTrusted && (this.state = 'draft'));
    input.addEventListener('keydown', (e) => this.key(e));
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
    // (the user moving the focus away ends a draft; a background commit's editor taking the
    // focus puts it back afterwards through keepState)
    input.addEventListener('blur', () => this.toShowing());
  }
  toShowing() {
    this.state = 'showing';
    this.show();
  }
  // SHOWING: the current page (focused and all selected: still all selected)
  show() {
    const n = pageCount(), i = this.num(), b = this.input;
    this.wrap.hidden = !n;
    if (!n) return;
    this.count.textContent = this.fmt(n);
    if (this.name) {
      const t = this.name(i, n);
      if (b.title !== t) (b.title = t), b.setAttribute('aria-label', t);
    }
    if (this.state !== 'showing' || b.value === String(i)) return;
    const all = document.activeElement === b && b.selectionStart === 0 && b.selectionEnd === b.value.length;
    b.value = String(i);
    if (all) b.select();
  }
  key(e) {
    const b = this.input;
    if (e.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      const v = b.value, i = pageOf(v);
      this.state = 'showing';
      this.home().focus({ preventScroll: true });
      if (i) this.go(i);
      else noPage(v);
      this.show();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      this.state = 'showing';
      this.home().focus({ preventScroll: true });
      this.show();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      // (a step from the field discards a draft and steps, a page up the document for ↑)
      e.preventDefault();
      this.state = 'showing';
      this.stepBy(e.key === 'ArrowUp' ? -1 : 1);
      this.show();
      b.select();
    }
  }
  // the field as it is now, and a function that puts it back exactly (focus, state, value,
  // selection and its direction)
  keepState() {
    const b = this.input, state = this.state, value = b.value;
    let s0 = null, s1 = null, dir = 'none';
    try { (s0 = b.selectionStart), (s1 = b.selectionEnd), (dir = b.selectionDirection || 'none'); } catch {}
    return () => {
      if (!b.isConnected) return;
      b.focus({ preventScroll: true });
      this.state = state;
      b.value = value;
      try { if (s0 != null) b.setSelectionRange(s0, s1, dir); } catch {}
    };
  }
}
const show = () => fields.forEach((f) => f.show());
const reset = () => fields.forEach((f) => f.toShowing());
// every ▲ ▼ pair (the rail's)
function showSteps() {
  const n = pageCount(), i = target != null ? clampPage(target) : pageNo();
  for (const btn of document.querySelectorAll('.pg-step')) {
    const off = !n || (btn.dataset.step < 0 ? i <= 1 : i >= n);
    if (btn.disabled !== off) btn.disabled = off;
  }
}
function bind(input, count, wrap, fmt, opts) {
  const f = new PageField(input, count, wrap, fmt, opts);
  fields.push(f);
  return f;
}
// another page box (navigator.js, organize.js): the same PageField, kept in step with the others
export function pageField(input, count, wrap, fmt, opts) {
  const f = bind(input, count, wrap, fmt, opts);
  f.toShowing();
  showSteps();
  return f;
}

registerFeature({
  id: 'gotopage',
  menu: [{ menu: 'View', label: 'Go to Page…', accelerator: 'CmdOrCtrl+Alt+G', cmd: 'page.goto', separatorBefore: true }],
  commands: {
    'page.goto': async (c, arg) => {
      if (typeof arg === 'number') return jump(arg, false);
      // the rail's box, selected, ready for a number; the prompt only when it can't show
      const input = document.getElementById('nav-page-box');
      if (input && !input.closest('[hidden]') && input.getClientRects().length && !input.closest('.covered')) {
        input.focus({ preventScroll: true });
        return input.select();
      }
      return c.runCommand('page.prompt');
    },
    // the prompt (⌥⌘G over the Organize grid; also the dialog the registry tests use)
    'page.prompt': async (c) => {
      const n = app.doc.pages.length;
      const answer = await c.askText(`Go to page (1–${n}):`, String(pageNo()));
      if (answer != null && app.doc) await jump(answer);
    },
  },
  init(c) {
    ctx = c;
    app = c.app;
    c.on('page-current', () => (show(), showSteps()));
    // a draft ends when the page count changes (a reorder keeps it: fields in SHOWING refresh)
    let count = pageCount();
    c.on('pages-changed', () => {
      if (pageCount() !== count) reset();
      else show();
      count = pageCount();
      showSteps();
    });
    for (const ev of ['tab-switch', 'doc-open', 'doc-close']) c.on(ev, () => ((count = pageCount()), reset(), showSteps()));
    reset();
    showSteps();
    app.pageBoxJump = jump; // tests
    Object.defineProperty(window, '__lsPageFields', { configurable: true, get: () => fields.map((f) => ({ id: f.input.id, state: () => f.state })) }); // tests
  },
});
