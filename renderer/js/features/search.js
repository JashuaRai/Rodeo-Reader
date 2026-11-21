// Find (⌘F): search the whole document as you type, step through matches,
// highlight them on the visible pages, list them in a sidebar tab, replace.
// The index (search-index.js) is built in the background, nearest pages first.
import { registerFeature } from '../features.js';
import { pdfText, buildEntry, isStale, normalizeQuery, foldKey, compileQuery, matchEntry, snippet, matchQuads, pageGlyphs, entryBytes } from './search-index.js';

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
  // Re-index exactly the pages whose layers / objects / OCR changed. Their PDF
  // text is kept, so this is synchronous and cheap.
  sweep() {
    const changed = [];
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
    return { text: '', pos: new Int32Array(0), marker: false, extra: [], nItems: 0, raw, layers: page.layers, objects: page.objects, ocr: page.ocr };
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
  cur: null, // { page, s }
  pick: false, // still choosing the first match (results are coming in)
  anchor: null, // { page, s } where this search started
  gen: 0,
  quads: new Map(), // page -> { m, e, list }
  ui: {},
};

function searchPage(idx, p) {
  if (!S.q || idx.doc !== S.doc) return;
  const e = idx.entries.get(p);
  const old = S.res.get(p)?.length || 0;
  const m = e ? matchEntry(e, S.cq, S.key, S.opts.wholeWord) : new Int32Array(0);
  if (m.length) S.res.set(p, m);
  else S.res.delete(p);
  S.total += (m.length - old) / 2;
  S.quads.delete(p);
}

// a page got (re)indexed
function pageIndexed(idx, p) {
  if (S.q && idx.doc === S.doc) {
    searchPage(idx, p);
    if (S.res.has(p) || S.quads.has(p)) ctx.redrawOverlays(p);
  }
  update();
}

function runSearch() {
  const doc = ctx.app.doc;
  S.gen++;
  S.doc = doc;
  S.res = new Map();
  S.quads = new Map();
  S.total = 0;
  const raw = S.ui.input?.value || '';
  S.q = raw.trim() && doc ? normalizeQuery(raw) : null;
  if (!S.q?.text) {
    S.q = null;
    S.cur = null;
    ctx.redrawOverlays();
    return update(true);
  }
  S.key = foldKey(S.opts, S.q);
  S.cq = compileQuery(S.q.text, S.key);
  const idx = indexFor(doc);
  idx.sweep();
  const pages = doc.pages;
  // start where the current match is (typing refines it in place), else at the current page
  const ap = S.cur && pages.includes(S.cur.page) ? S.cur.page : ctx.app.current || pages[0];
  S.anchor = { page: ap, s: S.cur?.page === ap ? S.cur.s : 0 };
  S.cur = null;
  S.pick = true;
  // pages already indexed: from the anchor on, in short slices so typing stays smooth
  const a = Math.max(0, pages.indexOf(ap));
  const order = [...pages.slice(a), ...pages.slice(0, a)].filter((p) => idx.entries.has(p));
  const gen = S.gen;
  let i = 0;
  const slice = () => {
    if (gen !== S.gen) return;
    const t0 = performance.now();
    while (i < order.length && performance.now() - t0 < 10) searchPage(idx, order[i++]);
    update();
    if (i < order.length) setTimeout(slice, 0);
  };
  slice();
  idx.build(a);
  ctx.redrawOverlays();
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
    if (m) {
      for (let k = 0; k < m.length; k += 2) if (d > 0 || d === pages.length || m[k] >= from.s) return { cur: { page: p, s: m[k] }, certain };
    }
    if (!idx.entries.has(p)) certain = false;
  }
  return { cur: null, certain };
}

// position of the current match: { k (1-based), page index, match index }
function curInfo() {
  if (!S.cur || !S.res.has(S.cur.page)) return null;
  let k = 0;
  for (const p of S.doc.pages) {
    const m = S.res.get(p);
    if (!m) continue;
    if (p === S.cur.page) {
      for (let j = 0; j < m.length; j += 2) if (m[j] === S.cur.s) return { k: k + j / 2 + 1, m, j };
      return null;
    }
    k += m.length / 2;
  }
  return null;
}

function step(dir) {
  if (!ctx.app.doc) return;
  if (!S.open) return openBar();
  sweepNow();
  if (!S.q || !S.total) return update(true);
  S.pick = false;
  const pages = S.doc.pages;
  let cur = S.cur && pages.includes(S.cur.page) ? S.cur : null;
  if (!cur) {
    setCur(firstFrom({ page: ctx.app.current || pages[0], s: 0 }).cur, true);
    return;
  }
  const m = S.res.get(cur.page);
  if (m) {
    if (dir > 0) for (let j = 0; j < m.length; j += 2) if (m[j] > cur.s) return setCur({ page: cur.page, s: m[j] }, true);
    if (dir < 0) for (let j = m.length - 2; j >= 0; j -= 2) if (m[j] < cur.s) return setCur({ page: cur.page, s: m[j] }, true);
  }
  const a = pages.indexOf(cur.page);
  for (let d = 1; d <= pages.length; d++) {
    const p = pages[(((a + dir * d) % pages.length) + pages.length) % pages.length];
    const pm = S.res.get(p);
    if (pm) return setCur({ page: p, s: dir > 0 ? pm[0] : pm[pm.length - 2] }, true);
  }
}

function setCur(cur, reveal) {
  const prev = S.cur?.page;
  S.cur = cur;
  if (prev && prev !== cur?.page) ctx.redrawOverlays(prev);
  if (cur) {
    ctx.redrawOverlays(cur.page);
    if (reveal) revealCur();
  }
  update(true);
}

// Scroll the current match into view, with a margin, unless it already is.
function revealCur() {
  const { page, s } = S.cur;
  const e = indexFor(S.doc).entries.get(page), m = S.res.get(page);
  if (!e || !m) return;
  let end = s;
  for (let j = 0; j < m.length; j += 2) if (m[j] === s) end = m[j + 1];
  const q = matchQuads(e, s, end, null)[0];
  if (!q) return ctx.scrollToPage(page, false);
  const x = (q[0] + q[2] + q[4] + q[6]) / 4, y = (q[1] + q[3] + q[5] + q[7]) / 4;
  const v = ctx.app.views.get(page), vp = document.getElementById('viewport');
  if (v?.el?.isConnected && vp) {
    const c = ctx.unitsToClient(v, x, y), r = vp.getBoundingClientRect();
    if (c.y > r.top + 60 && c.y < r.bottom - 60 && c.x > r.left + 30 && c.x < r.right - 30) {
      if (ctx.app.current !== page) ctx.app.current = page;
      return;
    }
  }
  ctx.scrollToPage(page, false, { x, y });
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
    for (const p of [...S.res.keys()]) if (!doc.pages.includes(p)) S.total -= S.res.get(p).length / 2, S.res.delete(p);
  }
  idx.sweep();
  if (!idx.done) idx.build(idx.anchor);
  if (S.cur && !hasStart(S.res.get(S.cur.page), S.cur.s)) {
    // the current match was edited away: the next one from there
    S.cur = S.total ? firstFrom(S.cur.page && doc.pages.includes(S.cur.page) ? S.cur : { page: doc.pages[0], s: 0 }).cur : null;
  }
  update(true);
}

function hasStart(m, s) {
  if (m) for (let j = 0; j < m.length; j += 2) if (m[j] === s) return true;
  return false;
}

// ---------- UI updates (one per frame at most) ----------
// ponytail: a 16 ms timer, not requestAnimationFrame, which hidden windows don't run
let raf = 0, listDirty = false;
function update(now = false) {
  listDirty = true;
  if (now) return flush();
  if (!raf) raf = setTimeout(flush, 16);
}
function flush() {
  clearTimeout(raf);
  raf = 0;
  const { count, status } = S.ui;
  if (S.pick && S.q && S.doc) {
    const { cur, certain } = firstFrom(S.anchor);
    if (cur && (cur.page !== S.cur?.page || cur.s !== S.cur?.s)) {
      S.cur = cur;
      revealCur();
      ctx.redrawOverlays(cur.page);
    }
    if (certain && cur) S.pick = false;
  }
  const idx = S.doc && indexes.get(S.doc);
  const indexing = !!(idx && S.q && !idx.done);
  if (count) {
    const info = curInfo();
    count.textContent = !S.q ? '' : S.total ? `${info ? info.k : '–'} of ${S.total}` : indexing ? '' : 'No results';
    count.classList.toggle('none', !!S.q && !S.total && !indexing);
  }
  if (status) {
    status.hidden = !indexing;
    if (indexing) status.textContent = `searching… ${Math.floor((100 * idx.count) / S.doc.pages.length)}%`;
  }
  if (listDirty && S.ui.list && !S.ui.list.hidden) renderList();
}

// ---------- highlights ----------
function quadsFor(page, e, m) {
  let c = S.quads.get(page);
  if (c && c.m === m && c.e === e) return c.list;
  let maps = pageGlyphs(page);
  if (maps instanceof Promise) {
    maps.then(() => {
      S.quads.delete(page);
      ctx.redrawOverlays(page);
    });
    maps = null;
  }
  const list = [];
  for (let j = 0; j < m.length; j += 2) list.push(matchQuads(e, m[j], m[j + 1], maps));
  S.quads.set(page, (c = { m, e, list }));
  return list;
}
function paint(g, page, view) {
  if (!S.open || !S.q || S.doc !== ctx.app.doc) return;
  const m = S.res.get(page);
  const e = indexes.get(S.doc)?.entries.get(page);
  if (e && isStale(e, page)) scheduleSweep();
  if (!m || !e) return;
  const list = quadsFor(page, e, m);
  const poly = (q) => {
    g.moveTo(q[0], q[1]);
    g.lineTo(q[2], q[3]);
    g.lineTo(q[4], q[5]);
    g.lineTo(q[6], q[7]);
    g.closePath();
  };
  g.beginPath();
  let curQ = null;
  for (let j = 0; j < list.length; j++) {
    if (S.cur?.page === page && m[j * 2] === S.cur.s) curQ = list[j];
    else for (const q of list[j]) poly(q);
  }
  g.fillStyle = 'rgba(255, 200, 0, 0.36)';
  g.fill();
  if (curQ) {
    g.beginPath();
    for (const q of curQ) poly(q);
    g.fillStyle = 'rgba(255, 120, 0, 0.5)';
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
  let t = 0;
  input.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(runSearch, DEBOUNCE);
  });
  const keys = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeBar();
    } else if (e.key === 'Enter' && e.target === input) {
      e.preventDefault();
      clearTimeout(t);
      if (S.ui.input.value.trim() && !S.q) runSearch();
      step(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Enter' && e.target === S.ui.repInput) {
      e.preventDefault();
      ctx.runCommand('search.replace');
    }
  };
  bar.addEventListener('keydown', keys);
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]');
    if (!b) return;
    const f = b.dataset.f;
    if (f === 'prev' || f === 'next') step(f === 'next' ? 1 : -1);
    else if (f === 'close') closeBar();
    else if (f === 'list') showList();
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
function openBar({ replace = false } = {}) {
  if (!ctx.app.doc) return;
  if (!S.ui.bar) buildBar();
  place();
  ensureTab();
  const wasOpen = S.open;
  S.open = true;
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
  ctx.redrawOverlays();
  document.getElementById('viewport')?.focus({ preventScroll: true });
}
function toggleReplace() {
  S.ui.rep.hidden = !S.ui.rep.hidden;
  if (!S.ui.rep.hidden) S.ui.repInput.focus({ preventScroll: true });
}

// ---------- results list (sidebar tab) ----------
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
    if (!r) return;
    const page = S.doc?.pages[+r.dataset.p];
    const m = page && S.res.get(page);
    if (!m) return;
    S.pick = false;
    setCur({ page, s: m[+r.dataset.k * 2] }, true);
  });
}
function showList() {
  ensureTab();
  ctx.showSidebarTab('search');
}
let rows = null; // Int32Array [pageIndex, k (-1 = page header), ...]
let lastRows = 0;
function renderList() {
  const pane = S.ui.list;
  if (!pane || pane.hidden) return;
  // while results stream in, rebuild at most 4 times a second
  const now = performance.now();
  if (rows && now - lastRows < 250 && S.pick) {
    setTimeout(() => update(), 260);
    return drawRows();
  }
  lastRows = now;
  listDirty = false;
  const out = [];
  if (S.q && S.doc) {
    S.doc.pages.forEach((p, i) => {
      const m = S.res.get(p);
      if (!m) return;
      out.push(i, -1);
      for (let k = 0; k < m.length / 2; k++) out.push(i, k);
    });
  }
  rows = Int32Array.from(out);
  const head = pane.querySelector('.sr-head');
  const pagesWith = rows.length / 2 - S.total;
  head.textContent = !S.q ? 'Type in the find bar (⌘F) to search.' : S.total ? `${S.total} match${S.total === 1 ? '' : 'es'} on ${pagesWith} page${pagesWith === 1 ? '' : 's'}` : 'No results';
  pane.querySelector('.sr-space').style.height = (rows.length / 2) * ROW + 'px';
  drawRows();
}
function drawRows() {
  const pane = S.ui.list;
  if (!pane || pane.hidden || !rows) return;
  const space = pane.querySelector('.sr-space');
  const top = Math.max(0, pane.scrollTop - space.offsetTop);
  const first = Math.max(0, Math.floor(top / ROW) - 4), last = Math.min(rows.length / 2, first + Math.ceil(pane.clientHeight / ROW) + 8);
  const frag = document.createDocumentFragment();
  const idx = S.doc && indexes.get(S.doc);
  for (let r = first; r < last; r++) {
    const pi = rows[r * 2], k = rows[r * 2 + 1];
    const page = S.doc.pages[pi];
    const m = S.res.get(page);
    const div = document.createElement('div');
    div.style.top = r * ROW + 'px';
    if (k < 0) {
      div.className = 'sr-page';
      div.textContent = `Page ${pi + 1}` + (m ? ` · ${m.length / 2}` : '');
    } else if (m && k * 2 < m.length) {
      div.className = 'sr-row' + (S.cur?.page === page && S.cur.s === m[k * 2] ? ' cur' : '');
      div.dataset.p = pi;
      div.dataset.k = k;
      const [a, b, c] = snippet(idx.entries.get(page), m[k * 2], m[k * 2 + 1]);
      const mark = document.createElement('mark');
      mark.textContent = b;
      div.append(a, mark, c);
    } else continue;
    frag.appendChild(div);
  }
  space.replaceChildren(frag);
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
  },
  init(c) {
    ctx = c;
    ctx.addOverlayPainter(paint);
    for (const ev of ['history', 'page-edited', 'ocr-page']) ctx.on(ev, () => indexes.get(ctx.app.doc) && scheduleSweep());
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
      if (S.doc === doc) (S.doc = null), (S.res = new Map()), (S.total = 0), (S.cur = null);
    });
    // test hook (window.__ls.search)
    ctx.app.search = {
      state: () => ({
        open: S.open,
        query: S.q?.text ?? null,
        total: S.total,
        cur: S.cur ? { page: S.doc.pages.indexOf(S.cur.page), s: S.cur.s, k: curInfo()?.k ?? null } : null,
        indexed: S.doc ? indexes.get(S.doc)?.count ?? 0 : 0,
        done: !!(S.doc && indexes.get(S.doc)?.done),
        buildMs: S.doc ? indexes.get(S.doc)?.ms ?? 0 : 0,
        entryMs: S.doc ? indexes.get(S.doc)?.entryMs ?? 0 : 0,
        pages: [...S.res].map(([p, m]) => [S.doc.pages.indexOf(p), m.length / 2]).sort((a, b) => a[0] - b[0]),
        count: S.ui.count?.textContent ?? '',
      }),
      bytes: () => (ctx.app.doc ? indexFor(ctx.app.doc).bytes() : 0),
      entry: (i) => indexes.get(ctx.app.doc)?.entries.get(ctx.app.doc.pages[i]) || null,
      quads: (i) => {
        const p = ctx.app.doc.pages[i], m = S.res.get(p), e = indexes.get(ctx.app.doc)?.entries.get(p);
        return m && e ? quadsFor(p, e, m) : [];
      },
      setOptions: (o) => (Object.assign(S.opts, o), S.ui.bar?.querySelectorAll('.opt').forEach((b) => b.classList.toggle('on', S.opts[b.dataset.f === 'case' ? 'matchCase' : 'wholeWord'])), runSearch()),
      sweep: () => sweepNow(),
      step: (dir = 1) => step(dir),
      showList: () => showList(),
      // drop the active document's index (tests time a fresh build)
      reset: () => {
        const idx = indexes.get(ctx.app.doc);
        if (idx) idx.dead = true;
        indexes.delete(ctx.app.doc);
        S.res = new Map();
        S.total = 0;
        S.cur = null;
      },
    };
  },
});
