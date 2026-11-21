// Combine Files (File > Combine Files…, also in Organize Pages' strip): files and open
// documents, in order, each with an optional page range, into a new unsaved tab "Combined".
// Files are read by the app's own readers (host.loadFile: PDFs, images and the converted
// kinds; pagesFromFile: the reader Open and Insert Pages from File use), so Save copies each
// page with pdf-lib as it copies inserted pages (text, recognized text, links, forms,
// rotation). Nothing is rendered. See docs/briefs/W3-G-organize-combine.md.
import { registerFeature, showDialog } from '../features.js';
import { openPdf } from '../pdfengine.js';
import { Doc } from '../model.js';

let ctx;
let session = null; // { rows, fromOrganize, close, busy, cancelled, aside }
let rowSeq = 0;
let loading = Promise.resolve(); // rows load one at a time (a password prompt steps the dialog aside)

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const plural = (n, w = 'page') => `${n} ${w}${n === 1 ? '' : 's'}`;

// "all" / "" -> every page; else "1-5, 8, 12-" (1-based; "12-" to the end, "-3" from the
// start). Returns { pages: [0-based indices] } or { error }.
export function parseRange(text, count) {
  const s = String(text ?? '').trim().toLowerCase();
  if (!s || s === 'all') return { pages: Array.from({ length: count }, (_, i) => i) };
  const pages = [];
  for (const part of s.split(',').map((x) => x.trim())) {
    if (!part) continue;
    const m = /^(\d*)\s*(-?)\s*(\d*)$/.exec(part);
    if (!m || (!m[1] && !m[3]) || (!m[2] && !m[1])) return { error: `"${part}" is not a page or a range (use forms like 1-5, 8, 12-)` };
    const a = m[1] ? +m[1] : 1, b = m[2] ? (m[3] ? +m[3] : count) : a;
    if (a < 1 || b < 1) return { error: 'Pages start at 1.' };
    if (a > count || b > count) return { error: `Page ${Math.max(a, b)} is past the end (${plural(count)}).` };
    if (a > b) return { error: `${part}: the first page comes after the last.` };
    for (let i = a; i <= b; i++) pages.push(i - 1);
  }
  return pages.length ? { pages } : { error: 'No pages in the range.' };
}

// ---------- rows ----------
function addPaths(paths) {
  for (const path of paths) {
    const row = { id: ++rowSeq, kind: 'file', path, name: path.split('/').pop(), count: null, range: 'all', error: null, f: null };
    session.rows.push(row);
    loading = loading.then(() => loadRow(row)).catch(() => {});
  }
  render();
  return loading;
}
async function loadRow(row) {
  const s = session;
  if (!s || !s.rows.includes(row)) return;
  try {
    const f = await ctx.host.loadFile(row.path);
    if (f.kind === 'pdf') {
      try {
        f.pdf = await openPdf(f.bytes);
      } catch (e) {
        if (e?.name !== 'PasswordException') throw e;
        f.pdf = await askPassword(s, f); // the existing prompt; the dialog steps aside for it
      }
      row.count = f.pdf.numPages;
    } else row.count = 1;
    row.f = f;
    if (session !== s || !s.rows.includes(row)) forget(row); // removed or closed meanwhile
  } catch (e) {
    const m = String(e?.message || '').replace(/^Error invoking remote method '[^']+': /, '').replace(/^(Error: )+/, '');
    row.error = /ENOENT/.test(m) ? 'The file was not found.' : /Invalid PDF|InvalidPDF|structure/i.test(m) ? 'This file is not a PDF that can be read.' : m || 'This file could not be read.';
  }
  if (session === s) render();
}
async function askPassword(s, f) {
  s.aside = true;
  try {
    const pw = await ctx.askText('This PDF is password protected. Enter the password:', '', true);
    if (pw == null) throw new Error('No password given.');
    const pdf = await openPdf(f.bytes, { password: pw }).catch((e) => {
      throw new Error(e?.name === 'PasswordException' ? 'Wrong password.' : e?.message || String(e));
    });
    pdf._lsPassword = pw; // (as pdfPagesFrom: the text-edit copy opens the same bytes)
    return pdf;
  } finally {
    s.aside = false;
    if (session === s) openDialog(); // back, as it was
  }
}
function addOpenDocuments() {
  for (const t of ctx.app.tabs) {
    if (!t.doc) continue;
    session.rows.push({ id: ++rowSeq, kind: 'tab', doc: t.doc, name: t.doc.name, count: t.doc.pages.length, range: 'all', error: null });
  }
  render();
}
// a row's reader, when it never made it into a tab
function forget(row) {
  row.f?.pdf?.loadingTask?.destroy().catch(() => {});
  if (row.f) row.f.bytes = row.f.pdf = null;
}
const rangeOf = (row) => (row.count == null ? { pages: [] } : parseRange(row.range, row.kind === 'tab' ? row.doc.pages.length : row.count));
function total() {
  let n = 0;
  for (const r of session.rows) if (!r.error && r.count != null) n += rangeOf(r).pages?.length || 0;
  return n;
}

// ---------- the dialog ----------
let els = null;
function openDialog() {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  const box = document.createElement('div');
  box.className = 'modal combine';
  box.innerHTML = `<h2>Combine Files</h2>
    <div class="cb-list"></div>
    <div class="cb-tools">
      <button class="btn" data-a="add">Add Files…</button>
      <button class="btn" data-a="open">Add Open Documents</button>
      <span class="cb-total"></span>
    </div>
    <div class="cb-progress" hidden><span class="cb-ptext"></span><button class="btn" data-a="stop">Cancel</button></div>
    <div class="cb-note">Bookmarks of the files are not carried over.</div>
    <div class="modal-actions"><button class="btn" data-a="cancel">Cancel</button><button class="btn primary" data-a="combine">Combine</button></div>`;
  bg.appendChild(box);
  els = { bg, box, list: box.querySelector('.cb-list'), total: box.querySelector('.cb-total'), progress: box.querySelector('.cb-progress'), ptext: box.querySelector('.cb-ptext') };
  const s = session;
  s.close = showDialog(bg, () => settled(s));
  bg.addEventListener('pointerdown', (e) => e.target === bg && !s.busy && s.close(null));
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]');
    if (b) ctx.guard(() => action(b.dataset.a, b))();
  });
  box.addEventListener('input', (e) => {
    const id = +e.target.closest('[data-row]')?.dataset.row;
    const row = s.rows.find((r) => r.id === id);
    if (row && e.target.matches('.cb-range')) (row.range = e.target.value), check(row), updateTotal();
  });
  // files from Finder; rows dragged into a new place
  box.addEventListener('dragover', (e) => {
    if (s.busy) return;
    const files = e.dataTransfer.types.includes('Files'), row = e.dataTransfer.types.includes('text/x-cb-row');
    if (!files && !row) return;
    e.preventDefault();
    box.classList.toggle('cb-drop', files);
    const over = e.target.closest('[data-row]');
    els.list.querySelectorAll('.cb-before').forEach((x) => x.classList.remove('cb-before'));
    if (row && over) over.classList.add('cb-before');
  });
  box.addEventListener('dragleave', (e) => !box.contains(e.relatedTarget) && box.classList.remove('cb-drop'));
  box.addEventListener('drop', (e) => {
    e.preventDefault();
    box.classList.remove('cb-drop');
    if (s.busy) return;
    const from = +e.dataTransfer.getData('text/x-cb-row');
    if (from) {
      const to = +e.target.closest('[data-row]')?.dataset.row || 0;
      return moveRow(from, to);
    }
    const paths = [...e.dataTransfer.files].map((f) => ctx.host.pathForFile(f)).filter(Boolean);
    if (paths.length) addPaths(paths);
  });
  bg.addEventListener('dragover', (e) => e.preventDefault()); // (a file dropped beside the box isn't opened by the browser)
  bg.addEventListener('drop', (e) => e.preventDefault());
  render();
}
// the dialog went away: Cancel, Escape, the backdrop, or another dialog replacing it
function settled(s) {
  if (s.aside) return; // a password prompt: it comes back
  if (s.busy) s.cancelled = true; // (a combine in progress stops; it cleans up after itself)
  else for (const r of s.rows) forget(r);
  if (session === s) session = null;
}
function render() {
  if (!els || !session) return;
  const s = session;
  // (a range being typed keeps its focus and caret across the redraw)
  const fa = document.activeElement, keep = els.list.contains(fa) && fa.matches('.cb-range') && { id: fa.closest('[data-row]').dataset.row, a: fa.selectionStart, b: fa.selectionEnd };
  els.list.innerHTML = s.rows.length
    ? s.rows.map((r, i) => `<div class="cb-row" data-row="${r.id}" draggable="true">
        <span class="cb-grip" title="Drag to reorder">⋮⋮</span>
        <span class="cb-name" title="${esc(r.kind === 'tab' ? 'Open document' : r.path)}">${esc(r.name)}${r.kind === 'tab' ? ' <em>(open)</em>' : ''}</span>
        <span class="cb-count">${r.error ? '' : r.count == null ? 'reading…' : plural(r.kind === 'tab' ? r.doc.pages.length : r.count)}</span>
        <input class="cb-range" type="text" spellcheck="false" value="${esc(r.range)}" title="Pages: all, or forms like 1-5, 8, 12-" ${r.error ? 'disabled' : ''}>
        <button class="btn cb-sm" data-a="up" title="Move up" ${i ? '' : 'disabled'}>↑</button>
        <button class="btn cb-sm" data-a="down" title="Move down" ${i < s.rows.length - 1 ? '' : 'disabled'}>↓</button>
        <button class="btn cb-sm" data-a="remove" title="Remove">✕</button>
        <div class="cb-err">${esc(r.error || '')}</div>
      </div>`).join('')
    : '<div class="cb-empty">Add files, or drag them here from Finder.</div>';
  for (const row of els.list.querySelectorAll('.cb-row')) {
    row.addEventListener('dragstart', (e) => {
      if (e.target.closest('input')) return e.preventDefault();
      e.dataTransfer.setData('text/x-cb-row', row.dataset.row);
      e.dataTransfer.effectAllowed = 'move';
    });
  }
  for (const r of s.rows) check(r);
  updateTotal();
  const back = keep && els.list.querySelector(`[data-row="${keep.id}"] .cb-range`);
  if (back) back.focus({ preventScroll: true }), back.setSelectionRange(keep.a, keep.b);
}
function check(r) {
  const el = els?.list.querySelector(`[data-row="${r.id}"] .cb-err`);
  if (!el || r.error || r.count == null) return;
  el.textContent = rangeOf(r).error || '';
}
function updateTotal() {
  if (els && session) els.total.textContent = `Total: ${plural(total())}`;
}
function moveRow(fromId, beforeId) {
  const rows = session.rows, i = rows.findIndex((r) => r.id === fromId);
  if (i < 0 || fromId === beforeId) return;
  const [row] = rows.splice(i, 1);
  const j = beforeId ? rows.findIndex((r) => r.id === beforeId) : rows.length;
  rows.splice(j < 0 ? rows.length : j, 0, row);
  render();
}
async function action(a, b) {
  const s = session;
  if (!s) return;
  if (a === 'stop' || a === 'cancel') return s.close?.(null);
  if (s.busy) return;
  const id = +b.closest('[data-row]')?.dataset.row, i = s.rows.findIndex((r) => r.id === id);
  if (a === 'add') {
    const paths = await ctx.host.openDialog({ multi: true });
    ctx.app.testPicked?.();
    if (paths.length && session === s) addPaths(paths);
  } else if (a === 'open') addOpenDocuments();
  else if (a === 'remove' && i >= 0) forget(s.rows.splice(i, 1)[0]), render();
  else if (a === 'up' && i > 0) moveRow(id, s.rows[i - 1].id);
  else if (a === 'down' && i >= 0 && i < s.rows.length - 1) moveRow(s.rows[i + 1].id, id);
  else if (a === 'combine') await combine(s);
}

// ---------- combining ----------
async function combine(s) {
  await loading; // rows still reading
  if (session !== s) return;
  const use = s.rows.filter((r) => !r.error && r.count != null);
  const bad = use.find((r) => rangeOf(r).error);
  if (bad) return ctx.toast(`Fix the page range of ${bad.name}: ${rangeOf(bad).error}`, 4200);
  if (!total()) return ctx.toast(s.rows.length ? 'Nothing to combine: no readable pages.' : 'Add files to combine first.');
  s.busy = true;
  els.progress.hidden = false;
  els.box.classList.add('cb-busy');
  const staged = []; // the files' readers, for the new tab (destroyed if it never gets them)
  const parts = []; // per row, in order: pages read from a file, or a tab to copy from
  try {
    const files = use.filter((r) => r.kind === 'file');
    let k = 0;
    for (const r of use) {
      if (r.kind === 'tab') {
        parts.push({ r });
        continue;
      }
      els.ptext.textContent = `Reading ${esc(r.name)} (file ${++k} of ${files.length})…`;
      if (ctx.app.combineDelay) await new Promise((res) => setTimeout(res, ctx.app.combineDelay)); // tests: a slow job
      if (s.cancelled) throw new Error('cancelled');
      const pages = await ctx.pageOps.pagesFromFile(r.f, null, staged);
      r.f.bytes = null; // (the pages and their source keep their own reference)
      r.used = true;
      parts.push({ r, pages });
      if (s.cancelled) throw new Error('cancelled');
    }
    els.ptext.textContent = 'Making the combined document…';
    // one edit slot: open documents are copied as they are now (unsaved edits included), and
    // the tab is added there, like Extract
    const t = await ctx.mutate(() => {
      if (s.cancelled) return null;
      const nd = new Doc();
      nd.name = 'Combined';
      nd.kind = 'pdf';
      const out = [], seen = new Set(), keys = new Set();
      for (const { r, pages } of parts) {
        const src = pages || (ctx.app.tabs.some((t) => t.doc === r.doc) ? r.doc.pages : []);
        for (const i of rangeOf(r).pages || []) {
          const p = src[i];
          if (!p) continue;
          // a page of an open document, or one picked twice, goes in as a copy
          const q = !pages || seen.has(p) ? ctx.pageOps.copyPage(p) : p;
          seen.add(p);
          out.push(q);
          if (!pages && q.source.key) keys.add(q.source.key);
        }
      }
      if (!out.length) return null;
      nd.pages = out;
      const tabSources = new Map();
      for (const t of ctx.app.tabs) for (const src of t.doc?.sources || []) if (keys.has(src.key)) tabSources.set(src.key, src);
      nd.sources = [...staged, ...tabSources.values()];
      return ctx.pageOps.addBuiltTab(nd);
    });
    if (!t) throw new Error(s.cancelled ? 'cancelled' : 'Nothing to combine: the open documents were closed.');
    s.busy = false;
    for (const r of s.rows) if (!r.used) forget(r);
    s.rows = [];
    s.close(null);
    await ctx.pageOps.bringForward(t);
    ctx.toast(`Combined ${plural(t.doc.pages.length)} into a new tab.`);
    return t;
  } catch (e) {
    for (const src of staged) src.pdf?.loadingTask?.destroy?.();
    s.busy = false;
    if (s.cancelled || e.message === 'cancelled') {
      for (const r of s.rows) forget(r);
      s.close?.(null);
      ctx.toast('Combine cancelled.');
      return null;
    }
    throw e;
  } finally {
    if (els) {
      els.progress.hidden = true;
      els.box.classList.remove('cb-busy');
    }
  }
}

registerFeature({
  id: 'combine',
  css: true,
  menu: [{ menu: 'File', label: 'Combine Files…', cmd: 'combine.open', separatorBefore: true }],
  commands: {
    'combine.open': async (c, arg) => {
      if (session) return;
      if (c.app.doc) await c.pageOps.settleText(); // the front document as shown, its text edit finished
      session = { rows: [], fromOrganize: !!arg?.fromOrganize, close: null, busy: false, cancelled: false, aside: false };
      openDialog();
    },
  },
  noDoc: ['combine.open'],
  init(c) {
    ctx = c;
    window.__lsCombine = {
      // tests
      session: () => session,
      rows: () => session?.rows.map((r) => ({ name: r.name, kind: r.kind, count: r.count, range: r.range, error: r.error, rangeError: r.count != null && !r.error ? rangeOf(r).error || null : null })),
      addPaths: (p) => addPaths(p),
      addOpen: () => addOpenDocuments(),
      setRange: (i, v) => ((session.rows[i].range = v), render()),
      move: (i, j) => moveRow(session.rows[i].id, session.rows[j]?.id || 0),
      remove: (i) => (forget(session.rows.splice(i, 1)[0]), render()),
      total: () => total(),
      combine: () => combine(session),
      loaded: () => loading,
      parseRange,
    };
  },
});
