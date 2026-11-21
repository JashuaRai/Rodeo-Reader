// Find (⌘F): search the whole document as you type, step through matches,
// highlight them on the visible pages, list them in a sidebar tab, replace.
// The index (search-index.js) is built in the background, nearest pages
// first; replacing is search-replace.js.
import { registerFeature, dialogOpen } from '../features.js';
import { pdfText, buildEntry, isStale, normalizeQuery, foldKey, compileQuery, matchEntry, snippet, matchGeometry, pageGlyphs, entryBytes, wholeSpans } from './search-index.js';
import { freezeTarget, runReplace, summary } from './search-replace.js';

const ROW = 22; // results list row height (px)
const DEBOUNCE = 90; // ms after the last keystroke
const indexes = new WeakMap(); // doc -> DocIndex
let ctx = null;

// ---------- the index of one document ----------
class DocIndex {
  constructor(doc) {
    this.doc = doc;
    this.entries = new Map(); // page -> entry (search-index.buildEntry)
    this.inflight = new Set();
    this.order = null;
    this.anchor = 0;
    this.building = false;
    this.dead = false;
    this.t0 = 0;
    this.ms = 0; // time the last full build took
    this.entryMs = 0; // of which building entries (main thread)
  }
  get count() {
    let n = 0;
    for (const p of this.doc.pages) if (this.entries.has(p)) n++;
    return n;
  }
  get done() {
    return this.doc.pages.every((p) => this.entries.has(p));
  }
  // Re-index exactly the pages whose layers / objects / OCR changed (their PDF
  // text is kept, so this is synchronous), and forget pages that left.
  sweep() {
    const changed = [];
    const live = new Set(this.doc.pages);
    for (const p of [...this.entries.keys()]) if (!live.has(p)) this.entries.delete(p);
    for (const p of this.doc.pages) {
      const e = this.entries.get(p);
      if (e && isStale(e, p)) {
        this.entries.set(p, safeEntry(p, e.raw));
        changed.push(p);
      }
    }
    for (const p of changed) pageIndexed(this, p);
    return changed;
  }
  // Index the rest, nearest to page `anchor` first.
  build(anchor) {
    if (anchor !== this.anchor) (this.anchor = anchor), (this.order = null);
    if (this.building || this.dead || this.done) return;
    this.building = true;
    this.t0 = performance.now();
    const next = () => {
      const pages = this.doc.pages;
      if (!this.order || this.order.n !== pages.length) {
        const a = Math.min(this.anchor, pages.length - 1);
        const order = [];
        for (let d = 0; d < pages.length; d++) {
          if (a + d < pages.length) order.push(pages[a + d]);
          if (d && a - d >= 0) order.push(pages[a - d]);
        }
        this.order = order;
        order.n = pages.length;
        order.i = 0;
      }
      const o = this.order;
      while (o.i < o.length && (this.entries.has(o[o.i]) || this.inflight.has(o[o.i]))) o.i++;
      return o[o.i++] || null;
    };
    const worker = async () => {
      for (let p; !this.dead && (p = next()); ) {
        this.inflight.add(p);
        let raw = null;
        try {
          raw = await pdfText(p);
        } catch {
          raw = null; // a page pdf.js can't read has no PDF text
        }
        this.inflight.delete(p);
        if (this.dead || !this.doc.pages.includes(p)) continue;
        const t0 = performance.now();
        this.entries.set(p, safeEntry(p, raw));
        this.entryMs += performance.now() - t0;
        pageIndexed(this, p);
      }
    };
    // a few requests in flight keep pdf.js busy; renders still get turns between them
    Promise.all([worker(), worker(), worker(), worker()]).then(() => {
      this.building = false;
      if (this.dead) return;
      if (!this.done) return this.build(this.anchor); // pages added meanwhile
      this.ms = performance.now() - this.t0;
      update();
    });
  }
  bytes() {
    let n = 0;
    for (const e of this.entries.values()) if (e.raw) e.raw._counted = false;
    for (const e of this.entries.values()) n += entryBytes(e);
    return n;
  }
}
function safeEntry(page, raw) {
  try {
    return buildEntry(page, raw);
  } catch (e) {
    console.debug('search: page not indexed', e);
    const z = new Int32Array(0);
    return { text: '', seg: z, off: z, len: z, marker: false, extra: [], nItems: 0, raw, layers: page.layers, objects: page.objects, ocr: page.ocr };
  }
}
function indexFor(doc) {
  let idx = indexes.get(doc);
  if (!idx) indexes.set(doc, (idx = new DocIndex(doc)));
  return idx;
}

// ---------- search state ----------
const S = {
  open: false,
  opts: { matchCase: false, wholeWord: false },
  q: null, // normalized query { text, accents }
  key: 0,
  cq: null,
  doc: null,
  res: new Map(), // page -> Int32Array [s, e, ...]
  total: 0,
  cur: null, // { page, s, e }
  pick: false, // still choosing the first match (results are coming in)
  anchor: null, // { page, s } where this search started
  gen: 0,
  paths: new Map(), // page -> painted geometry cache
  last: { ms: 0 }, // main-thread time of the last search (test hook)
  busy: false, // a replace is running
  ui: {},
  prevFocus: null,
};
const clearState = () => {
  S.res = new Map();
  S.paths = new Map();
  S.total = 0;
  S.cur = null;
  S.anchor = null;
  S.pick = false;
};

// (re)search one page; true when its highlights changed
function searchPage(idx, p) {
  if (!S.q || idx.doc !== S.doc) return false;
  const e = idx.entries.get(p);
  const had = S.res.get(p);
  const m = e ? matchEntry(e, S.cq, S.key, S.opts.wholeWord) : new Int32Array(0);
  if (m.length) S.res.set(p, m);
  else S.res.delete(p);
  S.total += (m.length - (had?.length || 0)) / 2;
  S.paths.delete(p);
  return !!(had || m.length);
}

// a page got (re)indexed
function pageIndexed(idx, p) {
  if (searchPage(idx, p) && S.open) ctx.redrawOverlays(p);
  update();
}

// the field's text as the search sees it, and whether that's what's searched now
const typed = () => S.ui.input?.value || '';
let inputTimer = 0;
function flushQuery() {
  const want = typed().trim() ? normalizeQuery(typed()).text : null;
  if (!inputTimer && (want || null) === (S.q?.text || null) && S.doc === ctx.app.doc) return false;
  runSearch();
  return true;
}

function runSearch() {
  clearTimeout(inputTimer);
  inputTimer = 0;
  const doc = ctx.app.doc;
  S.gen++;
  S.doc = doc;
  const keepCur = S.cur && S.cur.page && doc?.pages.includes(S.cur.page) ? S.cur : null;
  clearState();
  S.q = typed().trim() && doc ? normalizeQuery(typed()) : null;
  if (!S.q?.text) {
    S.q = null;
    if (S.open) ctx.redrawOverlays();
    return update(true);
  }
  S.key = foldKey(S.opts, S.q);
  S.cq = compileQuery(S.q.text, S.key);
  const idx = indexFor(doc);
  idx.sweep();
  const pages = doc.pages;
  // start where the current match was (typing refines it in place), else at the current page
  const ap = keepCur ? keepCur.page : ctx.app.current && pages.includes(ctx.app.current) ? ctx.app.current : pages[0];
  S.anchor = { page: ap, s: keepCur ? keepCur.s : 0 };
  S.pick = true;
  // pages already indexed: from the anchor on, in short slices so typing stays smooth
  const a = Math.max(0, pages.indexOf(ap));
  const order = [...pages.slice(a), ...pages.slice(0, a)].filter((p) => idx.entries.has(p));
  const gen = S.gen;
  let i = 0;
  S.last = { ms: 0, done: false };
  const slice = () => {
    if (gen !== S.gen) return;
    const t0 = performance.now();
    while (i < order.length && performance.now() - t0 < 10) searchPage(idx, order[i++]);
    flush();
    S.last.ms += performance.now() - t0;
    if (i < order.length) setTimeout(slice, 0);
    else S.last.done = true;
  };
  slice();
  idx.build(a);
  if (S.open) ctx.redrawOverlays();
}

// First match at or after `from` (doc order, wrapping). `certain`: no page
// between `from` and it is still waiting to be indexed.
function firstFrom(from) {
  const pages = S.doc.pages, idx = indexFor(S.doc);
  const a = Math.max(0, pages.indexOf(from.page));
  let certain = true;
  for (let d = 0; d <= pages.length; d++) {
    const p = pages[(a + d) % pages.length];
    const m = S.res.get(p);
    if (m) for (let k = 0; k < m.length; k += 2) if (d > 0 || m[k] >= from.s) return { cur: { page: p, s: m[k], e: m[k + 1] }, certain };
    if (!idx.entries.has(p)) certain = false;
  }
  return { cur: null, certain };
}
const indexOfStart = (m, s) => {
  if (m) for (let j = 0; j < m.length; j += 2) if (m[j] === s) return j;
  return -1;
};

// position of the current match: 1-based k
function curK() {
  if (!S.cur || !S.res.has(S.cur.page)) return null;
  let k = 0;
  for (const p of S.doc.pages) {
    const m = S.res.get(p);
    if (!m) continue;
    if (p === S.cur.page) {
      const j = indexOfStart(m, S.cur.s);
      return j < 0 ? null : k + j / 2 + 1;
    }
    k += m.length / 2;
  }
  return null;
}

// the document in front isn't the one searched: search it instead
function sameDoc() {
  if (S.doc === ctx.app.doc) return true;
  runSearch();
  return false;
}

function step(dir) {
  if (!ctx.app.doc) return;
  if (!S.open) return openBar();
  if (flushQuery() || !sameDoc()) return; // a new query (or document): its first match is the step
  sweepNow();
  if (!S.q || !S.total) return update(true);
  S.pick = false;
  const pages = S.doc.pages;
  const cur = S.cur && pages.includes(S.cur.page) ? S.cur : null;
  if (!cur) return setCur(firstFrom({ page: ctx.app.current || pages[0], s: 0 }).cur, true);
  const m = S.res.get(cur.page);
  if (m) {
    if (dir > 0) for (let j = 0; j < m.length; j += 2) if (m[j] > cur.s) return setCur({ page: cur.page, s: m[j], e: m[j + 1] }, true);
    if (dir < 0) for (let j = m.length - 2; j >= 0; j -= 2) if (m[j] < cur.s) return setCur({ page: cur.page, s: m[j], e: m[j + 1] }, true);
  }
  const a = pages.indexOf(cur.page);
  for (let d = 1; d <= pages.length; d++) {
    const p = pages[(((a + dir * d) % pages.length) + pages.length) % pages.length];
    const pm = S.res.get(p);
    if (pm) {
      const j = dir > 0 ? 0 : pm.length - 2;
      return setCur({ page: p, s: pm[j], e: pm[j + 1] }, true);
    }
  }
}

function setCur(cur, reveal) {
  const prev = S.cur?.page;
  S.cur = cur;
  if (S.open && prev && prev !== cur?.page) ctx.redrawOverlays(prev);
  if (cur) {
    if (S.open) ctx.redrawOverlays(cur.page);
    if (reveal) revealCur();
  }
  update(true);
}

const centerOf = (q) => ({ x: (q[0] + q[2] + q[4] + q[6]) / 4, y: (q[1] + q[3] + q[5] + q[7]) / 4 });
// Scroll the current match into view (through ctx.scrollToPage, which works
// from page geometry), with a margin, unless it already is in view.
function revealCur() {
  if (S.doc !== ctx.app.doc || !S.cur) return;
  const { page, s, e } = S.cur;
  const entry = indexFor(S.doc).entries.get(page);
  if (!entry) return;
  const q = matchGeometry(entry, s, e, null, page.pdfPage).quads[0];
  if (!q) return ctx.scrollToPage(page, false);
  const at = centerOf(q);
  const v = ctx.app.views.get(page), vp = document.getElementById('viewport');
  if (v?.el?.isConnected && vp) {
    const c = ctx.unitsToClient(v, at.x, at.y), r = vp.getBoundingClientRect();
    if (c.y > r.top + 60 && c.y < r.bottom - 60 && c.x > r.left + 30 && c.x < r.right - 30) return;
  }
  ctx.scrollToPage(page, false, at);
}

let sweepTimer = 0;
function scheduleSweep() {
  clearTimeout(sweepTimer);
  sweepTimer = setTimeout(sweepNow, 120);
}
function sweepNow() {
  clearTimeout(sweepTimer);
  const doc = ctx.app.doc;
  const idx = doc && indexes.get(doc);
  if (!idx) return;
  if (S.doc === doc && S.q) {
    // results of removed pages go
    const live = new Set(doc.pages);
    for (const p of [...S.res.keys()]) if (!live.has(p)) (S.total -= S.res.get(p).length / 2), S.res.delete(p), S.paths.delete(p);
  }
  idx.sweep();
  if (!idx.done) idx.build(idx.anchor);
  if (S.doc === doc && S.cur && indexOfStart(S.res.get(S.cur.page), S.cur.s) < 0) {
    // the current match was edited away: the next one from there
    S.cur = S.total ? firstFrom(doc.pages.includes(S.cur.page) ? S.cur : { page: doc.pages[0], s: 0 }).cur : null;
  }
  update(true);
}

// ---------- UI updates (one per frame at most) ----------
// ponytail: a 16 ms timer, not requestAnimationFrame, which hidden windows don't run
let flushTimer = 0, listDirty = false;
function update(now = false) {
  listDirty = true;
  if (now) return flush();
  if (!flushTimer) flushTimer = setTimeout(flush, 16);
}
function flush() {
  clearTimeout(flushTimer);
  flushTimer = 0;
  listDirty = true;
  const { count, status } = S.ui;
  if (S.pick && S.q && S.doc) {
    const { cur, certain } = firstFrom(S.anchor);
    if (cur && (cur.page !== S.cur?.page || cur.s !== S.cur?.s)) {
      const prev = S.cur?.page;
      S.cur = cur;
      revealCur();
      if (S.open) {
        if (prev && prev !== cur.page) ctx.redrawOverlays(prev);
        ctx.redrawOverlays(cur.page);
      }
    }
    if (certain && cur) S.pick = false;
  }
  const idx = S.doc && indexes.get(S.doc);
  const indexing = !!(idx && S.q && !idx.done);
  if (count) {
    const k = curK();
    count.textContent = !S.q ? '' : S.total ? `${k ?? '–'} of ${S.total}` : indexing ? '' : 'No results';
    count.classList.toggle('none', !!S.q && !S.total && !indexing);
  }
  if (status) {
    status.hidden = !indexing;
    if (indexing) status.textContent = `searching… ${Math.floor((100 * idx.count) / S.doc.pages.length)}%`;
  }
  if (listDirty && S.ui.list && !S.ui.list.hidden) renderList();
}

// ---------- highlights ----------
// Per page, cached until the page is re-searched or its glyph widths arrive:
// one Path2D (page units) of every match, and each match's quads.
function pathsFor(page, e, m) {
  let c = S.paths.get(page);
  if (c && c.m === m && c.e === e) return c;
  let maps = pageGlyphs(page);
  if (maps instanceof Promise) {
    maps.then(() => {
      if (S.paths.get(page)?.m !== m) return;
      S.paths.delete(page);
      if (S.open) ctx.redrawOverlays(page);
    });
    maps = null;
  }
  const path = new Path2D(), list = new Array(m.length / 2);
  for (let j = 0; j < m.length; j += 2) {
    const qs = matchGeometry(e, m[j], m[j + 1], maps, page.pdfPage).quads;
    list[j / 2] = qs;
    for (const q of qs) poly(path, q);
  }
  S.paths.set(page, (c = { m, e, path, list }));
  return c;
}
function poly(g, q) {
  g.moveTo(q[0], q[1]);
  g.lineTo(q[2], q[3]);
  g.lineTo(q[4], q[5]);
  g.lineTo(q[6], q[7]);
  g.closePath();
}
function paint(g, page, view) {
  if (!S.open || !S.q || S.doc !== ctx.app.doc) return;
  const e = indexes.get(S.doc)?.entries.get(page);
  if (e && isStale(e, page)) scheduleSweep();
  const m = S.res.get(page);
  if (!m || !e) return;
  const c = pathsFor(page, e, m);
  g.fillStyle = 'rgba(255, 200, 0, 0.36)';
  g.fill(c.path);
  const j = S.cur?.page === page ? indexOfStart(m, S.cur.s) : -1;
  if (j >= 0) {
    g.beginPath();
    for (const q of c.list[j / 2]) poly(g, q);
    g.fillStyle = 'rgba(255, 120, 0, 0.55)';
    g.fill();
    g.strokeStyle = 'rgba(226, 84, 0, 0.95)';
    g.lineWidth = (1.5 * page.width) / view.overlay.width;
    g.stroke();
  }
}

// ---------- find bar ----------
function buildBar() {
  const bar = document.createElement('div');
  bar.id = 'find-bar';
  bar.hidden = true;
  bar.innerHTML = `
    <div class="find-row">
      <input id="find-q" type="text" placeholder="Find in document" spellcheck="false" autocomplete="off">
      <span id="find-status" hidden></span>
      <span id="find-count"></span>
      <button class="fb" data-f="prev" title="Previous (⇧⌘G)">‹</button>
      <button class="fb" data-f="next" title="Next (⌘G)">›</button>
      <button class="fb opt" data-f="case" title="Match case">Aa</button>
      <button class="fb opt" data-f="word" title="Whole words"><u>ab</u></button>
      <button class="fb" data-f="list" title="Results list">☰</button>
      <button class="fb" data-f="rep" title="Replace">⇄</button>
      <button class="fb" data-f="close" title="Close (Esc)">✕</button>
    </div>
    <div class="find-row" id="find-rep" hidden>
      <input id="find-r" type="text" placeholder="Replace with" spellcheck="false" autocomplete="off">
      <button class="fb text" data-f="replace">Replace</button>
      <button class="fb text" data-f="all">Replace All</button>
    </div>`;
  (document.getElementById('main') || document.body).appendChild(bar);
  const input = bar.querySelector('#find-q');
  Object.assign(S.ui, { bar, input, count: bar.querySelector('#find-count'), status: bar.querySelector('#find-status'), rep: bar.querySelector('#find-rep'), repInput: bar.querySelector('#find-r') });
  input.addEventListener('input', () => {
    clearTimeout(inputTimer);
    inputTimer = setTimeout(runSearch, DEBOUNCE);
  });
  bar.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return; // the IME's Enter / Escape
    if (e.key === 'Escape') {
      e.preventDefault();
      closeBar();
    } else if (e.key === 'Enter' && e.target === input) {
      e.preventDefault();
      ctx.runCommand(e.shiftKey ? 'search.prev' : 'search.next');
    } else if (e.key === 'Enter' && e.target === S.ui.repInput) {
      e.preventDefault();
      ctx.runCommand('search.replace');
    }
  });
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]');
    if (!b) return;
    const f = b.dataset.f;
    if (f === 'prev' || f === 'next') ctx.runCommand(f === 'next' ? 'search.next' : 'search.prev');
    else if (f === 'close') closeBar();
    else if (f === 'list') ctx.runCommand('search.results');
    else if (f === 'rep') toggleReplace();
    else if (f === 'replace') ctx.runCommand('search.replace');
    else if (f === 'all') ctx.runCommand('search.replaceAll');
    else if (f === 'case' || f === 'word') {
      const k = f === 'case' ? 'matchCase' : 'wholeWord';
      S.opts[k] = !S.opts[k];
      b.classList.toggle('on', S.opts[k]);
      runSearch();
    }
  });
}
function place() {
  const panel = document.getElementById('panel');
  S.ui.bar.style.right = (panel && !panel.hidden ? panel.offsetWidth : 0) + 24 + 'px';
}
let removePainter = null;
function openBar({ replace = false } = {}) {
  if (!ctx.app.doc || dialogOpen()) return;
  if (!S.ui.bar) buildBar();
  place();
  ensureTab();
  const wasOpen = S.open;
  if (!wasOpen) {
    const a = document.activeElement;
    S.prevFocus = a && a !== document.body && !S.ui.bar.contains(a) ? a : null;
  }
  S.open = true;
  // only while the bar is open: with any painter registered, every visible page keeps an overlay canvas
  removePainter ||= ctx.addOverlayPainter(paint);
  S.ui.bar.hidden = false;
  if (replace) S.ui.rep.hidden = false;
  const input = S.ui.input;
  input.focus({ preventScroll: true });
  input.select();
  const idx = indexFor(ctx.app.doc);
  idx.build(Math.max(0, ctx.app.doc.pages.indexOf(ctx.app.current)));
  if (S.doc !== ctx.app.doc || !wasOpen) runSearch();
  else sweepNow();
}
function closeBar() {
  if (!S.open) return;
  S.open = false;
  S.ui.bar.hidden = true;
  removePainter?.(); // redraws the overlays without the highlights
  removePainter = null;
  // focus goes back where it was (if that's still there and usable)
  const p = S.prevFocus;
  S.prevFocus = null;
  if (p?.isConnected && !p.closest('[inert]') && !p.disabled) p.focus({ preventScroll: true });
  else document.getElementById('viewport')?.focus({ preventScroll: true });
}
function toggleReplace() {
  S.ui.rep.hidden = !S.ui.rep.hidden;
  if (!S.ui.rep.hidden) S.ui.repInput.focus({ preventScroll: true });
}

// ---------- results list (sidebar tab) ----------
// Rows are counted per page (one heading + one row per match), so nothing is
// built per match: the visible rows are found by bisecting page offsets.
const SEARCH_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/></svg>';
let tabAdded = false;
function ensureTab() {
  if (tabAdded) return;
  tabAdded = true;
  const pane = ctx.addSidebarTab({ id: 'search', title: 'Search results', icon: SEARCH_ICON, render: () => renderList() });
  pane.innerHTML = '<div class="sr-head"></div><div class="sr-space"></div>';
  S.ui.list = pane;
  pane.addEventListener('scroll', () => drawRows());
  pane.addEventListener('click', (e) => {
    const r = e.target.closest('.sr-row[data-p]');
    if (!r || !sameDoc()) return;
    const page = S.doc.pages[+r.dataset.p];
    const m = page && S.res.get(page);
    const j = +r.dataset.k * 2;
    if (!m || j >= m.length) return;
    S.pick = false;
    setCur({ page, s: m[j], e: m[j + 1] }, true);
  });
}
function showList() {
  ensureTab();
  ctx.showSidebarTab('search');
}
let L = { pages: [], start: new Int32Array(1), rows: 0 }; // pages with results, their first row
function renderList() {
  const pane = S.ui.list;
  if (!pane || pane.hidden) return;
  listDirty = false;
  const pages = [];
  if (S.q && S.doc) S.doc.pages.forEach((p, i) => S.res.has(p) && pages.push({ p, i, n: S.res.get(p).length / 2 }));
  const start = new Int32Array(pages.length + 1);
  pages.forEach((x, k) => (start[k + 1] = start[k] + 1 + x.n));
  L = { pages, start, rows: start[pages.length] };
  pane.querySelector('.sr-head').textContent = !S.q ? 'Type in the find bar (⌘F) to search.' : S.total ? `${S.total} match${S.total === 1 ? '' : 'es'} on ${pages.length} page${pages.length === 1 ? '' : 's'}` : 'No results';
  pane.querySelector('.sr-space').style.height = L.rows * ROW + 'px';
  drawRows();
}
function drawRows() {
  const pane = S.ui.list;
  if (!pane || pane.hidden || !S.doc) return;
  const space = pane.querySelector('.sr-space');
  const top = Math.max(0, pane.scrollTop - space.offsetTop);
  const first = Math.max(0, Math.floor(top / ROW) - 4), last = Math.min(L.rows, first + Math.ceil(pane.clientHeight / ROW) + 8);
  const frag = document.createDocumentFragment();
  const idx = indexes.get(S.doc);
  // the page holding row `first`
  let lo = 0, hi = L.pages.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (L.start[mid] <= first) lo = mid;
    else hi = mid - 1;
  }
  for (let r = first, k = lo; r < last && k < L.pages.length; r++) {
    while (k < L.pages.length - 1 && r >= L.start[k + 1]) k++;
    const { p: page, i: pi, n } = L.pages[k];
    const j = r - L.start[k] - 1; // -1: the page heading
    const m = S.res.get(page), entry = idx?.entries.get(page);
    const div = document.createElement('div');
    div.style.top = r * ROW + 'px';
    if (j < 0) {
      div.className = 'sr-page';
      div.textContent = `Page ${pi + 1} · ${n}`;
    } else if (m && entry && j * 2 < m.length) {
      div.className = 'sr-row' + (S.cur?.page === page && S.cur.s === m[j * 2] ? ' cur' : '');
      div.dataset.p = pi;
      div.dataset.k = j;
      const [a, b, c] = snippet(entry, m[j * 2], m[j * 2 + 1]);
      const mark = document.createElement('mark');
      mark.textContent = b;
      div.append(a, mark, c);
    } else continue;
    frag.appendChild(div);
  }
  space.replaceChildren(frag);
}

// ---------- replace ----------
// Frozen when the command starts: document, query, options, replacement and
// the matches with their source characters (search-replace.js checks them
// again in the edit queue).
const frozen = () => ({ doc: S.doc, idx: indexFor(S.doc), q: S.q, key: S.key, cq: S.cq, wholeWord: S.opts.wholeWord, rep: S.ui.repInput.value });
async function freezeOp(params, targets) {
  const op = { ...params, targets: [] };
  for (const t of targets) {
    const entry = op.idx.entries.get(t.page);
    if (entry) op.targets.push(await freezeTarget(t.page, entry, t.s, t.e, op.key));
  }
  return op;
}
async function replaceOne() {
  if (!S.open) return openBar({ replace: true });
  if (S.busy || flushQuery() || !sameDoc()) return; // a new query: the first click finds
  sweepNow();
  if (!S.q) return;
  if (!S.cur) return step(1);
  const cur = S.cur;
  S.busy = true;
  let r;
  try {
    const op = await freezeOp(frozen(), [cur]);
    const q = op.targets[0]?.quads?.[0];
    const at = q ? centerOf(q) : { x: 0, y: 0 };
    r = await runReplace(ctx, op);
    sweepNow();
    if (r.cancelled || !r.done) ctx.toast(summary(r, 1), 3600);
    // on to the next match after where this one was (text order changes when text becomes an object)
    if (!r.cancelled && S.doc === op.doc) {
      S.pick = false;
      setCur(r.done ? nextAfter(cur.page, at) : S.cur, true);
    }
  } finally {
    S.busy = false;
  }
  return r;
}
function nextAfter(page, at) {
  const pages = S.doc.pages, a = pages.indexOf(page);
  const m = S.res.get(page), e = indexFor(S.doc).entries.get(page);
  if (m && e) {
    let best = -1, bk = null;
    for (let j = 0; j < m.length; j += 2) {
      const q = matchGeometry(e, m[j], m[j + 1], null, page.pdfPage).quads[0];
      if (!q) continue;
      const c = centerOf(q);
      if (c.y > at.y + 2 || (Math.abs(c.y - at.y) <= 2 && c.x > at.x + 1)) {
        if (!bk || c.y < bk.y - 2 || (Math.abs(c.y - bk.y) <= 2 && c.x < bk.x)) (best = j), (bk = c);
      }
    }
    if (best >= 0) return { page, s: m[best], e: m[best + 1] };
  }
  for (let d = 1; d <= pages.length; d++) {
    const p = pages[(a + d) % pages.length], pm = S.res.get(p);
    if (pm) return { page: p, s: pm[0], e: pm[1] };
  }
  return null;
}
async function replaceAll() {
  if (!S.open) return openBar({ replace: true });
  if (S.busy) return;
  flushQuery();
  if (!sameDoc() || !S.q) return;
  S.busy = true;
  try {
    // frozen now: what the field says, in this document, and the replacement
    const params = frozen();
    const { doc, q, key, cq, wholeWord: ww, idx } = params;
    if (!idx.done) {
      // every match means every page: finish the index first
      await ctx.busy('Searching…', () => new Promise((r) => { const c = () => (idx.done || idx.dead ? r() : setTimeout(c, 50)); c(); }));
    }
    if (ctx.app.doc !== doc || idx.dead) return ctx.toast('Replace All cancelled: another document is in front.', 3600), { cancelled: true };
    idx.sweep();
    const targets = [];
    for (const p of doc.pages) {
      const e = idx.entries.get(p), m = e ? matchEntry(e, cq, key, ww) : null;
      if (m) for (let j = 0; j < m.length; j += 2) targets.push({ page: p, s: m[j], e: m[j + 1] });
    }
    if (!targets.length) return ctx.toast(`No matches for “${q.text}”.`), { done: 0, skipped: {} };
    const op = await freezeOp(params, targets);
    const r = await runReplace(ctx, op);
    ctx.toast(summary(r, targets.length), 4800);
    if (ctx.app.doc === doc) runSearch();
    return r;
  } finally {
    S.busy = false;
  }
}

// ---------- feature ----------
registerFeature({
  id: 'search',
  css: true,
  menu: [
    { menu: 'Edit', label: 'Find…', accelerator: 'CmdOrCtrl+F', cmd: 'search.find', separatorBefore: true },
    { menu: 'Edit', label: 'Find Next', accelerator: 'CmdOrCtrl+G', cmd: 'search.next' },
    { menu: 'Edit', label: 'Find Previous', accelerator: 'CmdOrCtrl+Shift+G', cmd: 'search.prev' },
    { menu: 'Edit', label: 'Find and Replace…', accelerator: 'CmdOrCtrl+Alt+F', cmd: 'search.findReplace' },
  ],
  commands: {
    'search.find': () => openBar(),
    'search.findReplace': () => openBar({ replace: true }),
    'search.next': () => step(1),
    'search.prev': () => step(-1),
    'search.close': () => closeBar(),
    'search.results': () => (S.open || openBar(), showList()),
    'search.replace': () => replaceOne(),
    'search.replaceAll': () => replaceAll(),
  },
  init(c) {
    ctx = c;
    for (const ev of ['history', 'page-edited', 'ocr-page']) ctx.on(ev, () => indexes.get(ctx.app.doc) && scheduleSweep());
    // a page coming into view gets its highlights (the current match included)
    ctx.on('view-visible', (page) => S.open && S.res.has(page) && ctx.redrawOverlays(page));
    ctx.on('pages-changed', (doc) => {
      if (!indexes.has(doc)) return;
      indexFor(doc).order = null;
      if (S.doc === doc && S.q) runSearch();
      else scheduleSweep();
    });
    ctx.on('tab-switch', () => {
      if (S.open && ctx.app.doc) runSearch();
      else if (!ctx.app.doc && S.ui.bar) closeBar();
    });
    ctx.on('doc-close', (doc) => {
      const idx = indexes.get(doc);
      if (idx) idx.dead = true;
      indexes.delete(doc);
      if (S.doc === doc) {
        S.doc = null;
        S.gen++;
        clearState();
        L = { pages: [], start: new Int32Array(1), rows: 0 };
        S.ui.list?.querySelector('.sr-space')?.replaceChildren();
      }
    });
    // Escape in the page (nothing else for it to do there) closes Find; captured
    // before the app's handler so a selection is still seen, and cleared first
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !S.open || e.isComposing || e.keyCode === 229 || dialogOpen()) return;
      const t = e.target;
      if (S.ui.bar.contains(t) || t?.closest?.('.text-editor') || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName)) return;
      const a = ctx.app;
      if (a.drag || a.sel || a.selObj || a.editor?.isOpen || a.tool === 'sign') return;
      closeBar();
    }, true);
    // test hook (window.__ls.search)
    ctx.app.search = {
      state: () => ({
        open: S.open,
        query: S.q?.text ?? null,
        total: S.total,
        cur: S.cur && S.doc ? { page: S.doc.pages.indexOf(S.cur.page), s: S.cur.s, k: curK() } : null,
        indexed: S.doc ? indexes.get(S.doc)?.count ?? 0 : 0,
        done: !!(S.doc && indexes.get(S.doc)?.done),
        buildMs: S.doc ? indexes.get(S.doc)?.ms ?? 0 : 0,
        entryMs: S.doc ? indexes.get(S.doc)?.entryMs ?? 0 : 0,
        pages: S.doc ? [...S.res].map(([p, m]) => [S.doc.pages.indexOf(p), m.length / 2]).sort((a, b) => a[0] - b[0]) : [],
        count: S.ui.count?.textContent ?? '',
        last: { ...S.last },
        listRows: L.rows,
      }),
      bytes: () => (ctx.app.doc ? indexFor(ctx.app.doc).bytes() : 0),
      entry: (i) => indexes.get(ctx.app.doc)?.entries.get(ctx.app.doc.pages[i]) || null,
      // highlight quads of page i's matches (as painted), and whether each is exact / editable
      quads: (i) => {
        const p = ctx.app.doc.pages[i], m = S.res.get(p), e = indexes.get(ctx.app.doc)?.entries.get(p);
        return m && e ? pathsFor(p, e, m).list : [];
      },
      geometry: async (i) => {
        const p = ctx.app.doc.pages[i], m = S.res.get(p), e = indexes.get(ctx.app.doc)?.entries.get(p);
        if (!m || !e) return [];
        const maps = await pageGlyphs(p);
        const out = [];
        for (let j = 0; j < m.length; j += 2) out.push({ ...matchGeometry(e, m[j], m[j + 1], maps, p.pdfPage), whole: wholeSpans(e, m[j], m[j + 1]) });
        return out;
      },
      // time one paint of page i's highlights on its overlay (ms); fresh: rebuild its path first
      paintMs: (i, fresh = false) => {
        const p = ctx.app.doc.pages[i], v = ctx.app.views.get(p);
        if (fresh) S.paths.delete(p);
        const g = v.overlay.getContext('2d');
        g.save();
        g.setTransform(v.overlay.width / p.width, 0, 0, v.overlay.width / p.width, 0, 0);
        const t0 = performance.now();
        paint(g, p, v);
        const ms = performance.now() - t0;
        g.restore();
        return ms;
      },
      setOptions: (o) => (Object.assign(S.opts, o), S.ui.bar?.querySelectorAll('.opt').forEach((b) => b.classList.toggle('on', S.opts[b.dataset.f === 'case' ? 'matchCase' : 'wholeWord'])), runSearch()),
      sweep: () => sweepNow(),
      step: (dir = 1) => step(dir),
      showList: () => showList(),
      replace: (rep) => ((S.ui.repInput.value = rep), replaceOne()),
      replaceAll: (rep) => ((S.ui.repInput.value = rep), replaceAll()),
      // drop the active document's index (tests time a fresh build)
      reset: () => {
        const idx = indexes.get(ctx.app.doc);
        if (idx) idx.dead = true;
        indexes.delete(ctx.app.doc);
        clearState();
      },
      // what search still holds (leak checks)
      held: () => ({ doc: !!S.doc, res: S.res.size, paths: S.paths.size, cur: !!S.cur, anchor: !!S.anchor, rows: L.pages.length }),
    };
  },
});
