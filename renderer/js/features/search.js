// Find (⌘F): search the whole document as you type, step through matches,
// highlight them on the visible pages, list them in a sidebar tab. The field is always there, at the
// right of the command bar: typing in it is Find, its buttons show while Find is open.
// The index (search-index.js) is built in the background, nearest pages first.
// (Replace is parked on branch parked/search-replace: it comes back inside
// the text editor's own commit path.)
import { registerFeature, dialogOpen } from '../features.js';
import { ICONS } from '../icons.js';
import { PAPER } from '../papercolors.js';
import { settleFindLines, findLines, current as currentOcr } from '../ocrpage.js';
import { geomStats, hitBox, positionsOf, pdfText, savedText, buildEntry, isStale, normalizeQuery, foldKey, compileQuery, matchEntry, snippet, matchGeometry, pagePositions, cachedPositions, dropPositions, entryBytes, wholeSpans, uniqueMatches, glyphKey, hitKey, sourceText } from './search-index.js';

const ROW = 49, HEAD = 34; // the results list's rows (two lines) and page headings, px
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
  // Every page read and read as it is now. Worked out from the pages, not marked: an edit, Undo
  // or Redo replaces a page's layers, objects or recognition, and from that assignment on its
  // entry is out of date, whoever gets to it when.
  get settled() {
    return this.doc.pages.every((p) => {
      const e = this.entries.get(p);
      return e && e.rec !== null && !isStale(e, p);
    });
  }
  // An out-of-date entry that has to be read again (a recognized page's saved form, made for
  // what the page no longer is, or a page that gained or lost its result) goes at once, and
  // its hits with it; one that can be rebuilt on the spot keeps them until it is. True: gone.
  drop(p) {
    const e = this.entries.get(p), R = currentOcr(p);
    if (!e || !isStale(e, p)) return false;
    if (R ? e.raw && e.raw.forR === R && e.raw.forLayers === p.layers && (!e.raw.saved || e.raw.forObjects === p.objects) : !e.raw?.forR) return false;
    this.entries.delete(p);
    this.order = null; // (the build's walk has passed this page: it starts again)
    pageDropped(this, p);
    return true;
  }
  // Re-index exactly the pages whose layers / objects / OCR changed (their PDF
  // text is kept, so this is synchronous), and forget pages that left.
  sweep() {
    const changed = [];
    const live = new Set(this.doc.pages);
    for (const p of [...this.entries.keys()]) if (!live.has(p)) this.entries.delete(p);
    for (const p of this.doc.pages) {
      const e = this.entries.get(p);
      if (e && isStale(e, p) && !this.drop(p)) { // (dropped: read again by build)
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
        // (what the page was when the read started: every reply is checked against it)
        const R = currentOcr(p), layers = p.layers, objects = p.objects;
        try {
          // (a recognized page: its saved form; if that can't be made, the file's text,
          // tagged all the same so the sweep doesn't ask again until the page changes)
          raw = R ? await savedText(this.doc, p).catch(async (e) => (console.debug('search: saved form not made', e), Object.assign((await pdfText(p)) || {}, { forR: R, forLayers: layers }))) : await pdfText(p);
        } catch {
          raw = null; // a page pdf.js can't read has no PDF text
        }
        this.inflight.delete(p);
        if (this.dead || !this.doc.pages.includes(p)) continue;
        // (read for a recognition result or layers the page no longer has: recognition that
        // finished, or an edit, while it was being read; the file's own text too, read before
        // the page had a result: dropped, and the page read again)
        if (R !== currentOcr(p) || (R && (layers !== p.layers || (raw?.saved && objects !== p.objects)))) {
          this.order = null;
          continue;
        }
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
    const e = buildEntry(page, raw);
    // (recognized text still being worked out: index the page again once it is)
    if (e.rec === null) settleFindLines(page).then(() => scheduleSweep(), () => {});
    return e;
  } catch (e) {
    console.debug('search: page not indexed', e);
    const z = new Int32Array(0);
    return { text: '', seg: z, off: z, len: z, marker: false, extra: [], nItems: 0, raw, rank: z, layers: page.layers, objects: page.objects, ocr: page.ocr, rec: findLines(page) };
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
  res: new Map(), // page -> Int32Array [s, e, ...] in displayed order (one list: count, steps and the sidebar all index it)
  keys: new Map(), // page -> Float32Array [y, x, ...]: where each listed match starts
  // (the hits stored per page, counted: never a number of its own to fall out of step)
  get total() {
    let n = 0;
    for (const m of S.res.values()) n += m.length / 2;
    return n;
  },
  cur: null, // { page, s, e }
  pick: false, // still choosing the first match (results are coming in)
  anchor: null, // { page, s, key } where this search started
  reading: null, // viewport at the start or after Find revealed a match
  searched: new Set(), // pages checked for this query, including those with no hits
  gen: 0,
  paths: new Map(), // page -> painted geometry cache
  last: { ms: 0 }, // main-thread time of the last search (test hook)
  ui: {},
  prevFocus: null,
};
const clearState = () => {
  S.res = new Map();
  S.keys = new Map();
  S.paths = new Map();
  S.cur = null;
  S.anchor = null;
  S.reading = null;
  S.searched.clear();
  S.pick = false;
};

// Selection handling that fails says so and drops the selection: the hits, the count, the
// list and the highlights don't wait on it.
function guarded(fn) {
  try {
    fn();
  } catch (err) {
    console.error('search: the selection could not be kept', err);
    lastMove = null;
    S.cur = null;
  }
}

// (re)search one page; true when its highlights changed
function searchPage(idx, p) {
  if (!S.q || idx.doc !== S.doc) return false;
  const e = idx.entries.get(p);
  if (e) S.searched.add(p);
  const had = S.res.get(p);
  const u = e ? uniqueMatches(e, matchEntry(e, S.cq, S.key, S.opts.wholeWord)) : null, m = u ? u.m : new Int32Array(0);
  if (m.length) S.res.set(p, m), S.keys.set(p, u.keys);
  else S.res.delete(p), S.keys.delete(p);
  S.paths.delete(p);
  // (the page's hits are in by now: whatever goes wrong with the selection, they count, they
  // are drawn and the next page is searched)
  guarded(() => {
    if (!(e && moveBack(p, e, m)) && S.cur?.page === p && !S.cur.lost) reconcileCur(e, m, S.cur.had || had);
  });
  return !!(had || m.length);
}

// a page's entry went stale and is being read again: its hits go from the count, the
// list and the page now (the selection stays on its page until the page is back)
function pageDropped(idx, p) {
  if (idx.doc === S.doc) S.searched.delete(p);
  const had = idx.doc === S.doc && S.q && S.res.get(p);
  if (!had) return;
  if (S.cur?.page === p && !S.cur.lost) S.cur.had ||= had;
  S.res.delete(p);
  S.keys.delete(p);
  S.paths.delete(p);
  if (S.open) ctx.redrawOverlays(p);
  update();
}

// a page got (re)indexed
function pageIndexed(idx, p) {
  if (searchPage(idx, p) && S.open) ctx.redrawOverlays(p);
  update();
}

// the field's text as the search sees it, and whether that's what's searched now
const typed = () => S.ui.input?.value || '';
let inputTimer = 0;
function readingSpot() {
  const { current: page, views, zoom } = ctx.app;
  const view = views.get(page), vp = document.getElementById('viewport');
  if (!view || !vp) return null;
  const r = vp.getBoundingClientRect(), origin = ctx.unitsToClient(view, 0, 0);
  const offset = { 0: r.top - origin.y, 90: origin.x - r.right, 180: origin.y - r.bottom, 270: r.left - origin.x };
  return { page, y: Math.max(0, offset[page.userRotation] / zoom), top: vp.scrollTop, left: vp.scrollLeft, zoom };
}
const sameSpot = (a, b) => a && b && a.page === b.page && a.zoom === b.zoom && Math.abs(a.top - b.top) < 1 && Math.abs(a.left - b.left) < 1;
const fromReading = (spot) => ({ page: spot?.page || ctx.app.doc.pages[0], s: -1, key: spot ? [spot.y, -Infinity] : null });
function flushQuery() {
  const want = typed().trim() ? normalizeQuery(typed()).text : null;
  if (!inputTimer && (want || null) === (S.q?.text || null) && S.doc === ctx.app.doc) return false;
  runSearch();
  return true;
}

// quiet: rebuild the results and pick the current match without moving the view
// (coming back to the tab; integ)
function runSearch(quiet = false) {
  S.quiet = quiet;
  const edited = !!inputTimer;
  clearTimeout(inputTimer);
  inputTimer = 0;
  const doc = ctx.app.doc;
  // the same search again (pages added, removed or moved): the selection stays itself
  const sig = () => (S.q ? [S.q.text, S.key, S.opts.wholeWord].join('|') : null);
  const before0 = S.doc === doc ? sig() : null;
  const oldQuery = before0 && S.q.text, oldAnchor = S.anchor, oldSpot = S.reading;
  const spot = readingSpot();
  S.gen++;
  S.doc = doc;
  // (with its page's hits as they were, for level 3 of reconcileCur: this
  // rebuild drops them, and idx.sweep() below may refill them from the new entry)
  const keepCur = S.cur && S.cur.page && doc?.pages.includes(S.cur.page) ? { ...S.cur, key: keyOf(S.cur) || S.cur.key, had: S.res.get(S.cur.page) || S.cur.had } : null; // (had: kept from before when its page is being read again, pageDropped)
  // a deleted page's selection keeps the page list as it was, to find its place (afterLost)
  const goneCur = S.cur && S.cur.page && !doc?.pages.includes(S.cur.page) ? { ...S.cur, lost: true, list: S.pages } : null;
  S.pages = doc ? doc.pages.slice() : null;
  if (!before0 || before0 !== sig()) lastMove = null;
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
  // Refining the word keeps the starting point until the reader moves the view.
  const stayed = sameSpot(spot, oldSpot);
  const refining = oldQuery && (S.q.text.startsWith(oldQuery) || oldQuery.startsWith(S.q.text));
  S.anchor = refining && stayed && pages.includes(oldAnchor?.page) ? oldAnchor : fromReading(spot);
  S.reading = spot;
  S.pick = true;
  if ((keepCur?.entry || goneCur) && before0 && before0 === sig() && (!edited || stayed)) {
    // the same search again: the selection is mapped (reconcileCur), or, its page
    // deleted, resolved from that page's place once the results are in (flush)
    S.cur = keepCur || goneCur;
    S.pick = false;
  }
  // pages already indexed: from the anchor on, in short slices so typing stays smooth
  const a = Math.max(0, pages.indexOf(S.anchor.page));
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
// where match j of page p starts: [y, x]
function keyOf(cur) {
  const m = S.res.get(cur.page), k = S.keys.get(cur.page), j = indexOfStart(m, cur.s);
  return j >= 0 && k ? [k[j], k[j + 1]] : null;
}
const before = (k, j, key) => k[j] < key[0] - 1 || (Math.abs(k[j] - key[0]) <= 1 && k[j + 1] < key[1]);
// First match at or after `from` (in list order, wrapping), from = { page, s, key }:
// on its page the match starting at s, else the first not shown before key.
// `certain`: no page between `from` and it is still waiting to be indexed.
function firstFrom(from) {
  const pages = S.doc.pages;
  const a = Math.max(0, pages.indexOf(from.page));
  let certain = true;
  for (let d = 0; d <= pages.length; d++) {
    const p = pages[(a + d) % pages.length];
    const m = S.res.get(p);
    if (m) {
      let j = 0;
      if (d === 0) {
        const at = indexOfStart(m, from.s), k = S.keys.get(p);
        if (at >= 0) j = at;
        else if (from.key && k) while (j < m.length && before(k, j, from.key)) j += 2;
      }
      if (j < m.length) return { cur: { page: p, s: m[j], e: m[j + 1] }, certain };
    }
    if (!S.searched.has(p)) certain = false;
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

// A step Find makes itself (Next, Previous, a results row) waits for nothing:
// while a drag (live or waiting for the edit queue) or a dialog owns the
// interaction it isn't made, and the count stays. The open text editor
// doesn't stop it.
const navBusy = () => (ctx.interactionBusy ? ctx.interactionBusy(false) : !!(ctx.app.drag || dialogOpen()));
function step(dir) {
  if (!ctx.app.doc) return;
  if (!S.open) return openBar();
  if (navBusy()) return update(true);
  if (flushQuery() || !sameDoc()) return; // a new query (or document): its first match is the step
  sweepNow();
  if (!S.q || !S.total) return update(true);
  S.pick = false;
  const pages = S.doc.pages;
  const cur = S.cur && pages.includes(S.cur.page) ? S.cur : null;
  if (!cur) {
    const first = firstFrom(S.anchor || fromReading(readingSpot()));
    if (first.certain) setCur(first.cur, true);
    else S.pick = true;
    return;
  }
  // the next / previous entry of the same list the count and the sidebar show
  const m = S.res.get(cur.page), j = indexOfStart(m, cur.s) + dir * 2;
  if (m && j >= 0 && j < m.length) return setCur({ page: cur.page, s: m[j], e: m[j + 1] }, true);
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

// The selected match after its page is indexed again (the review's rule):
// 1. identity: the hit made of the same glyphs, when there is one (its
//    sources unchanged: the same PDF text, not taken into an object; the same
//    text object `lines` array; the same OCR word); nothing else is consulted
// 2. its own source changed (its text object edited, its PDF lines taken
//    into an object, or that undone): its range mapped within that source,
//    old text against new, by common prefix and suffix (taken both ways
//    round, the one keeping the hit in unchanged text, prefix first; a change
//    that exactly reverses the last mapped one goes back to the hit it came
//    from); the hit with that range, else one overlapping it
// 3. gone: the first hit after its old place in document order (in its
//    source at or after the mapped place, or one that came after it before),
//    else on the following pages, else the last before (afterLost)
function identify(cur) {
  if (!cur || cur.entry) return cur;
  const e = S.doc && indexes.get(S.doc)?.entries.get(cur.page);
  return e ? { ...cur, entry: e, key: keyOf(cur) } : cur;
}
const firstGlyph = (E, s, e) => {
  while (s < e && E.seg[s] < 0) s++;
  return s < e ? s : -1;
};
const lastGlyph = (E, s, e) => {
  while (e > s && E.seg[e - 1] < 0) e--;
  return e > s ? e - 1 : -1;
};
// the text object glyph k of entry E is typed in (its id), or null: an object segment, or
// in a recognized page's saved form a character whose source is a typed one (glyphKey)
const typedId = (E, k) => {
  const sg = E.seg[k];
  if (sg < 0) return null;
  if (sg >= E.nItems) {
    const x = E.extra[sg - E.nItems];
    return x.kind === 'obj' ? x.o.id : null;
  }
  if (!E.raw?.saved) return null;
  const m = /^o(.+?)@[0-9a-z]+:\d+(?::\d+)?$/.exec(glyphKey(E, k)); // (object, text revision, offset: typedCharId)
  return m ? E.objects.find((o) => String(o.id) === m[1])?.id ?? m[1] : null;
};
const isText = (E, k, test) => {
  const id = typedId(E, k);
  return id != null && test(id);
};
const pdfGlyphs = (E) => {
  const out = new Set();
  for (let k = 0; k < E.seg.length; k++) if (E.seg[k] >= 0 && E.seg[k] < E.nItems) out.add(glyphKey(E, k));
  return out;
};
// the hit's source in the old entry and what stands for it in the new one
function sourcePair(old, e, k) {
  const sg = old.seg[k], x = sg >= old.nItems ? old.extra[sg - old.nItems] : null, tid = typedId(old, k);
  let A, B;
  if (tid != null) {
    const id = tid;
    A = sourceText(old, (i) => isText(old, i, (o) => o === id));
    if (e.objects.some((o) => o.id === id)) B = sourceText(e, (i) => isText(e, i, (o) => o === id));
    else { // its text back in the PDF (taking it into the object undone)
      const had = pdfGlyphs(old);
      B = sourceText(e, (i) => e.seg[i] < e.nItems && !had.has(glyphKey(e, i)));
    }
  } else if (!x) { // PDF text taken into new text objects
    const now = pdfGlyphs(e), before = new Set(old.objects.map((o) => o.id));
    A = sourceText(old, (i) => old.seg[i] < old.nItems && !now.has(glyphKey(old, i)));
    B = sourceText(e, (i) => isText(e, i, (o) => !before.has(o)));
  } else return null; // an OCR word or span: no text to map within
  return A.text.length && B.text.length ? { A, B } : null;
}
// a hit's range in a source text, by its first and last glyph
function rangeIn(E, T, s, e) {
  const a = firstGlyph(E, s, e), z = lastGlyph(E, s, e);
  if (a < 0) return null;
  const ra = T.at.get(glyphKey(E, a)), rz = T.at.get(glyphKey(E, z));
  return ra != null && rz != null && rz >= ra ? [ra, rz + 1] : null;
}
let lastMap = null; // the last level-2 mapping: old and new source text, old and new range
function reconcileCur(e, m, had) {
  const cur = S.cur, old = cur.entry;
  if (!old || !e || old === e) return void (cur.had = null);
  const set = (j) => void (S.cur = { page: cur.page, s: m[j], e: m[j + 1], entry: e });
  // a hit whose whole text object went (its creation undone, the box deleted): remembered, for moveBack
  const leave = () => {
    const k0 = firstGlyph(old, cur.s, cur.e), id = k0 >= 0 ? typedId(old, k0) : null;
    const gone = id != null && !e.objects.some((o) => o.id === id);
    lastMove = gone ? { page: cur.page, state: [old.objects, old.layers, old.ocr], key: hitKey(old, cur.s, cur.e), to: null } : null;
  };
  // 1. the same glyphs
  const want = hitKey(old, cur.s, cur.e);
  for (let j = 0; j < m.length; j += 2) if (hitKey(e, m[j], m[j + 1]) === want) return set(j);
  // 2. mapped within its source
  let inSrc = -1;
  const k = firstGlyph(old, cur.s, cur.e), src = k >= 0 ? sourcePair(old, e, k) : null;
  const r = src && rangeIn(old, src.A, cur.s, cur.e);
  if (r) {
    const a = src.A.text, b = src.B.text, la = a.length, lb = b.length, sa = a.join(''), sb = b.join('');
    const pre = (lim) => {
      let n = 0;
      while (n < lim && a[n] === b[n]) n++;
      return n;
    };
    const suf = (lim) => {
      let n = 0;
      while (n < lim && a[la - 1 - n] === b[lb - 1 - n]) n++;
      return n;
    };
    const p1 = pre(Math.min(la, lb)), q1 = suf(Math.min(la, lb) - p1);
    const q2 = suf(Math.min(la, lb)), p2 = pre(Math.min(la, lb) - q2);
    const map = (p, q) => (r[1] <= p ? r : r[0] >= la - q ? [r[0] + lb - la, r[1] + lb - la] : null);
    const back = lastMap && lastMap.a === sb && lastMap.b === sa && lastMap.to[0] === r[0] && lastMap.to[1] === r[1] ? lastMap.from : null;
    const mapped = back || map(p1, q1) || map(p2, q2) || [p1, lb - q1];
    let over = -1;
    lastMap = null;
    for (let j = 0; j < m.length; j += 2) {
      const d = rangeIn(e, src.B, m[j], m[j + 1]);
      if (!d) continue;
      if (d[0] === mapped[0] && d[1] === mapped[1]) {
        lastMap = { a: sa, b: sb, from: r, to: d };
        return set(j);
      }
      if (over < 0 && d[0] < mapped[1] && d[1] > mapped[0]) over = j;
      if (inSrc < 0 && d[0] >= mapped[0]) inSrc = j;
    }
    if (over >= 0) return set(over);
  }
  // 2b. the same words in the same place: its page read another way (recognition began
  // or finished, so the page is read from its saved form or from the file), where a glyph's
  // identity wasn't known on both sides (review r7): the hit with its text whose box holds
  // its centre, or whose centre its box holds, the nearest
  const ob = hitBox(old, cur.s, cur.e), ot = old.text.slice(cur.s, cur.e);
  if (ob) {
    const cx = (ob.x0 + ob.x1) / 2, cy = (ob.y0 + ob.y1) / 2;
    let best = -1, bd = Infinity;
    for (let j = 0; j < m.length; j += 2) {
      if (e.text.slice(m[j], m[j + 1]) !== ot) continue;
      const b = hitBox(e, m[j], m[j + 1]);
      if (!b) continue;
      const bx = (b.x0 + b.x1) / 2, by = (b.y0 + b.y1) / 2, d = Math.hypot(bx - cx, by - cy);
      const inside = (cx >= b.x0 && cx <= b.x1 && cy >= b.y0 && cy <= b.y1) || (bx >= ob.x0 && bx <= ob.x1 && by >= ob.y0 && by <= ob.y1);
      if (inside && d < bd) (best = j), (bd = d);
    }
    if (best >= 0) return set(best);
  }
  // 3. gone: the first hit after its old place (m is in document order)
  const jc = indexOfStart(had, cur.s), later = new Set();
  if (jc >= 0) for (let j = jc + 2; j < had.length; j += 2) later.add(hitKey(old, had[j], had[j + 1]));
  leave();
  for (let j = 0; j < m.length; j += 2) if (j === inSrc || later.has(hitKey(e, m[j], m[j + 1]))) return set(j), lastMove && (lastMove.to = { page: cur.page, s: m[j] });
  S.cur = { ...cur, entry: e, lost: true, had: null };
}
// Level 3 moved the selection off a hit whose text object was removed
// (lastMove); its page back in exactly that state (the creation undone, then
// redone) with the selection still where it went: back to that hit. (A hit
// whose object survives an edit isn't remembered: undoing that edit keeps the
// hit the selection went to.)
let lastMove = null;
function moveBack(p, e, m) {
  const L = lastMove, c = S.cur;
  // (where the selection went is still where it is; or, there being no other hit, it went
  // nowhere and none has been chosen since: review r8)
  const still = L?.to ? c && !c.lost && c.page === L.to.page && c.s === L.to.s : !c || c.lost;
  if (!L || L.page !== p || !still) return false;
  if (e.objects !== L.state[0] || e.layers !== L.state[1] || e.ocr !== L.state[2]) return false;
  for (let j = 0; j < m.length; j += 2) {
    if (hitKey(e, m[j], m[j + 1]) !== L.key) continue;
    lastMove = null;
    if (S.open && c && c.page !== p) ctx.redrawOverlays(c.page);
    S.cur = { page: p, s: m[j], e: m[j + 1], entry: e };
    return true;
  }
  return false;
}
// a lost selection resolved (afterLost); a level-3 move records where it went
function resolveLost() {
  S.cur = S.total ? identify(afterLost(S.cur)) : null;
  if (lastMove && !lastMove.to && S.cur) lastMove.to = { page: S.cur.page, s: S.cur.s };
}
// The first hit after a lost selection's place in document order, else the
// last before. Its page may be gone: then its place in the page list as it
// was before (cur.list), and the pages after it that are still there.
function afterLost(cur) {
  const pages = S.doc.pages, here = pages.includes(cur.page), list = !here && cur.list?.includes(cur.page) ? cur.list : pages;
  const i = list.indexOf(cur.page), live = new Set(pages);
  const next = list.slice(i + 1), prev = list.slice(0, here ? i + 1 : Math.max(0, i)).reverse();
  for (const p of next) {
    const m = live.has(p) && S.res.get(p);
    if (m) return { page: p, s: m[0], e: m[1] };
  }
  for (const p of prev) {
    const m = live.has(p) && S.res.get(p);
    if (m) return { page: p, s: m[m.length - 2], e: m[m.length - 1] };
  }
  return null;
}
function setCur(cur, reveal) {
  const prev = S.cur?.page;
  lastMove = null; // chosen by the user
  S.cur = cur = identify(cur);
  if (cur) S.anchor = { page: cur.page, s: cur.s, key: keyOf(cur) };
  if (S.open && prev && prev !== cur?.page) ctx.redrawOverlays(prev);
  if (cur) {
    if (S.open) ctx.redrawOverlays(cur.page);
    if (reveal) revealCur();
  }
  update(true);
}

const centerOf = (q) => ({ x: (q[0] + q[2] + q[4] + q[6]) / 4, y: (q[1] + q[3] + q[5] + q[7]) / 4 });
// Revealing a match on its own (while typing, as results come in) waits while
// something else owns the interaction (ctx.interactionBusy: a drag, a gesture
// waiting for the edit queue, a dialog, the text editor) and
// is dropped when Find closes. Stepping (Enter, ⌘G, a results row) reveals at
// once; runCommand already refuses commands during drags and dialogs. The open
// editor is left alone: its text isn't in the page model until it's
// committed, and the index picks it up then (page-edited).
let revealTimer = 0;
const placed = new Set(); // pages Find asked to place glyphs for (dropped when Find closes)
const busyElsewhere = () => (ctx.interactionBusy ? ctx.interactionBusy() : !!(ctx.app.drag || dialogOpen() || ctx.app.editor?.isOpen));
function autoReveal() {
  clearTimeout(revealTimer);
  revealTimer = 0;
  if (!S.open || !S.cur) return;
  if (busyElsewhere()) revealTimer = setTimeout(autoReveal, 150);
  else revealCur();
}
function cancelReveal() {
  clearTimeout(revealTimer);
  revealTimer = 0;
}

// Scroll the current match into view (through ctx.scrollToPage, which works
// from page geometry), with a margin, unless it already is in view. Placed
// glyphs are used when the page has them; until they arrive the whole item
// stands in, and the view is checked again once they do.
function revealCur() {
  if (S.doc !== ctx.app.doc || !S.cur) return;
  const cur = S.cur, { page, s, e } = cur;
  const entry = indexFor(S.doc).entries.get(page);
  if (!entry) return;
  const pos = cachedPositions(page, entry.raw);
  const vp0 = document.getElementById('viewport');
  if (!pos) {
    placed.add(page);
    const pr = pagePositions(page, entry.raw);
    // once the glyphs are placed, centre on them, unless the reader has scrolled since
    if (pr instanceof Promise) queueMicrotask(() => {
      const left = { top: vp0?.scrollTop, left: vp0?.scrollLeft };
      pr.then(() => S.cur === cur && S.open && !busyElsewhere() && vp0?.scrollTop === left.top && vp0?.scrollLeft === left.left && revealCur());
    });
  }
  const q = matchGeometry(entry, s, e, pos).quads[0];
  if (!q) {
    ctx.scrollToPage(page, false);
    S.reading = readingSpot();
    return;
  }
  const at = centerOf(q);
  const v = ctx.app.views.get(page), vp = document.getElementById('viewport');
  if (v?.el?.isConnected && vp) {
    const c = ctx.unitsToClient(v, at.x, at.y), r = vp.getBoundingClientRect();
    if (c.y > r.top + 60 && c.y < r.bottom - 60 && c.x > r.left + 30 && c.x < r.right - 30) {
      ctx.holdCurrentPage?.(page);
      S.reading = readingSpot();
      return;
    }
  }
  ctx.scrollToPage(page, false, at);
  S.reading = readingSpot();
}

// Re-index the pages that changed, of the given document (page-edited names
// it; an edit can land in a tab that isn't in front) or of the one in front.
let sweepTimer = 0;
const sweepDocs = new Set();
function scheduleSweep(doc = ctx.app.doc) {
  if (doc) sweepDocs.add(doc);
  clearTimeout(sweepTimer);
  sweepTimer = setTimeout(() => {
    sweepTimer = 0;
    const docs = [...sweepDocs];
    sweepDocs.clear();
    for (const d of docs) if (d !== ctx.app.doc) indexes.get(d)?.sweep();
    sweepNow();
  }, 120);
}
function sweepNow() {
  clearTimeout(sweepTimer);
  sweepTimer = 0;
  sweepDocs.delete(ctx.app.doc);
  for (const d of [...sweepDocs]) indexes.get(d)?.sweep();
  sweepDocs.clear();
  const doc = ctx.app.doc;
  const idx = doc && indexes.get(doc);
  if (!idx) return;
  if (S.doc === doc && S.q) {
    // results of removed pages go
    const live = new Set(doc.pages);
    for (const p of [...S.res.keys()]) if (!live.has(p)) S.res.delete(p), S.keys.delete(p), S.paths.delete(p);
  }
  idx.sweep();
  if (!idx.done) idx.build(idx.anchor);
  if (S.doc === doc && S.cur && (S.cur.lost || (idx.entries.has(S.cur.page) && indexOfStart(S.res.get(S.cur.page), S.cur.s) < 0))) {
    // the selected hit is gone: the next in document order (else the last before)
    guarded(resolveLost);
    if (S.open && S.cur) ctx.redrawOverlays(S.cur.page);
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
// the first match of a search still coming in: the selection
function pickFirst() {
  const { cur, certain } = firstFrom(S.anchor);
  if (!certain) return;
  if (cur && (cur.page !== S.cur?.page || cur.s !== S.cur?.s)) {
    const prev = S.cur?.page;
    S.cur = identify(cur);
    if (!S.quiet) autoReveal();
    if (S.open) {
      if (prev && prev !== cur.page) ctx.redrawOverlays(prev);
      ctx.redrawOverlays(cur.page);
    }
  }
  if (cur) S.pick = false;
}
function flush() {
  clearTimeout(flushTimer);
  flushTimer = 0;
  listDirty = true;
  const { count, status } = S.ui;
  if (S.pick && S.q && S.doc) guarded(pickFirst);
  const idx = S.doc && indexes.get(S.doc);
  const indexing = !!(idx && S.q && !idx.done), busy = !!(idx && S.q && !idx.settled);
  if (busy && idx.done && !sweepTimer) scheduleSweep(S.doc); // (a page changed and said nothing)
  if (S.cur?.lost && S.q && S.last.done !== false) {
    // a selection whose hit (or page) went: the next hit in document order, else the last before
    guarded(resolveLost);
    if (S.open && S.cur) ctx.redrawOverlays(S.cur.page);
  }
  if (count) {
    const k = curK();
    count.textContent = !S.q ? '' : S.total ? `${k ?? '–'} of ${S.total}` : busy ? '' : 'No results';
    count.classList.toggle('none', !!S.q && !S.total && !busy);
  }
  if (status) {
    status.hidden = !indexing;
    if (indexing) status.textContent = `searching… ${Math.floor((100 * idx.count) / S.doc.pages.length)}%`;
  }
  if (listDirty && S.ui.list && !S.ui.list.hidden) renderList();
}

// ---------- highlights ----------
// Per page, cached until the page is re-searched, its placed glyphs arrive,
// or it leaves the view: one Path2D (page units) of every match, and each
// match's quads.
function pathsFor(page, e, m) {
  let c = S.paths.get(page);
  if (c && c.m === m && c.e === e) return c;
  const pos = cachedPositions(page, e.raw);
  if (!pos) {
    placed.add(page);
    const pr = pagePositions(page, e.raw);
    if (pr instanceof Promise) pr.then(() => {
      if (S.paths.get(page)?.m !== m) return;
      S.paths.delete(page);
      if (S.open) ctx.redrawOverlays(page);
    });
  }
  const path = new Path2D(), list = new Array(m.length / 2);
  for (let j = 0; j < m.length; j += 2) {
    const qs = matchGeometry(e, m[j], m[j + 1], pos).quads;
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
  const j = S.cur?.page === page ? indexOfStart(m, S.cur.s) : -1;
  if (j < 0) {
    g.fillStyle = PAPER.found;
    g.fill(c.path);
    return;
  }
  // the current match: its own fill alone (two over each other hide the letters), its ring outside it
  const out = new Path2D(), cur = new Path2D();
  out.rect(-page.width, -page.height, 3 * page.width, 3 * page.height);
  for (const q of c.list[j / 2]) poly(out, q), poly(cur, q);
  g.save();
  g.clip(out, 'evenodd');
  g.fillStyle = PAPER.found;
  g.fill(c.path);
  g.strokeStyle = PAPER.foundCurLine;
  g.lineWidth = (4 * devicePixelRatio * page.width) / view.overlay.width;
  g.stroke(cur);
  g.restore();
  g.fillStyle = PAPER.foundCur;
  g.fill(cur);
}

// ---------- the field and its bar ----------
function buildBar() {
  const box = document.getElementById('find');
  box.innerHTML = `
    <label class="find-field">${ICONS.search}<input id="find-q" type="text" placeholder="Find" title="Find (⌘F)" aria-label="Find" spellcheck="false" autocomplete="off"><kbd>⌘F</kbd></label>
    <div id="find-bar" hidden>
      <span id="find-status" hidden></span><span id="find-count"></span>
      <button class="fb" data-f="prev" title="Previous (⇧⌘G)" aria-label="Previous">${ICONS.up}</button>
      <button class="fb" data-f="next" title="Next (⌘G)" aria-label="Next">${ICONS.down}</button>
      <i class="find-sep"></i>
      <button class="fb opt" data-f="case" title="Match case">Aa</button>
      <button class="fb opt" data-f="word" title="Whole words"><u>ab</u></button>
      <button class="fb" data-f="close" title="Close (Esc)" aria-label="Close">${ICONS.x}</button>
    </div>`;
  const bar = box.querySelector('#find-bar'), input = box.querySelector('#find-q');
  Object.assign(S.ui, { box, bar, input, count: bar.querySelector('#find-count'), status: bar.querySelector('#find-status') });
  // a click in the field is Find (the keyboard goes back where it was when Find closes)
  input.addEventListener('focus', (e) => {
    if (!S.open) openBar(e.relatedTarget);
    ctx.app.hint('Return goes to the next match, Shift Return to the one before.'); // (the field's keys, while it has them)
  });
  input.addEventListener('blur', () => ctx.app.hint(null));
  input.addEventListener('input', () => {
    clearTimeout(inputTimer);
    inputTimer = setTimeout(runSearch, DEBOUNCE);
  });
  box.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return; // the IME's Enter / Escape
    if (e.key === 'Escape') {
      e.preventDefault();
      closeBar();
    } else if (e.key === 'Enter' && e.target === input) {
      e.preventDefault();
      ctx.runCommand(e.shiftKey ? 'search.prev' : 'search.next');
    }
  });
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]');
    if (!b) return;
    const f = b.dataset.f;
    if (f === 'prev' || f === 'next') ctx.runCommand(f === 'next' ? 'search.next' : 'search.prev');
    else if (f === 'close') closeBar();
    else if (f === 'case' || f === 'word') {
      const k = f === 'case' ? 'matchCase' : 'wholeWord';
      S.opts[k] = !S.opts[k];
      b.classList.toggle('on', S.opts[k]);
      runSearch();
    }
  });
}
let removePainter = null;
// (`from`: where the keyboard was, when a click in the field is what opened it)
function openBar(from = document.activeElement) {
  if (!ctx.app.doc || dialogOpen()) return;
  const wasOpen = S.open;
  if (!wasOpen) S.prevFocus = from && from !== document.body && !S.ui.box.contains(from) ? from : null;
  S.open = true;
  // only while the bar is open: with any painter registered, every visible page keeps an overlay canvas
  removePainter ||= ctx.addOverlayPainter(paint);
  S.ui.bar.hidden = false;
  S.ui.box.classList.add('open');
  const input = S.ui.input;
  if (document.activeElement !== input) input.focus({ preventScroll: true });
  input.select();
  const idx = indexFor(ctx.app.doc);
  idx.build(Math.max(0, ctx.app.doc.pages.indexOf(ctx.app.current)));
  if (S.doc !== ctx.app.doc || !wasOpen) runSearch();
  else sweepNow();
}
function closeBar() {
  if (!S.open) return;
  S.open = false;
  cancelReveal();
  // a search still waiting for the last keystroke runs when Find opens again, not now
  clearTimeout(inputTimer);
  inputTimer = 0;
  S.pick = false;
  S.ui.bar.hidden = true;
  S.ui.box.classList.remove('open');
  removePainter?.(); // redraws the overlays without the highlights
  removePainter = null;
  // nothing is highlighted now: placed glyphs (and the PDF data behind them) go
  for (const p of placed) dropPositions(p);
  placed.clear();
  S.paths = new Map();
  // focus goes back where it was (if that's still there and usable)
  const p = S.prevFocus;
  S.prevFocus = null;
  if (p?.isConnected && !p.closest('[inert]') && !p.disabled) p.focus({ preventScroll: true });
  else document.getElementById('viewport')?.focus({ preventScroll: true });
}

// ---------- results list (sidebar tab) ----------
// Rows are counted per page (one heading + one row per match), so nothing is
// built per match: the visible rows are found by bisecting page offsets.
function buildTab() {
  const pane = ctx.addSidebarTab({ id: 'search', title: 'Results', icon: 'results', minWidth: 308, render: () => renderList() });
  pane.innerHTML = '<div class="sr-head"></div><div class="sr-space"></div>';
  S.ui.list = pane;
  pane.addEventListener('scroll', () => drawRows());
  pane.addEventListener('click', (e) => {
    const r = e.target.closest('.sr-row[data-p]');
    if (!r || navBusy() || !sameDoc()) return;
    // (the hit the row was drawn for, by what it is: its page may have been read again since)
    const { page, entry, s, e: end } = r.hit;
    sweepNow();
    const now = S.q && indexes.get(S.doc)?.entries.get(page), m = S.res.get(page) || [];
    const want = now && hitKey(entry, s, end);
    let j = 0;
    while (j < m.length && !(now === entry ? m[j] === s : hitKey(now, m[j], m[j + 1]) === want)) j += 2;
    if (!now || j >= m.length) return update(true);
    S.pick = false;
    setCur({ page, s: m[j], e: m[j + 1] }, true);
  });
}
const showList = () => ctx.showSidebarTab('search');
// (`y`: where each page with results begins, px)
const noRows = () => ({ pages: [], y: new Int32Array(1), rows: 0 });
let L = noRows();
function renderList() {
  const pane = S.ui.list;
  if (!pane || pane.hidden) return;
  listDirty = false;
  const pages = [];
  if (S.q && S.doc) S.doc.pages.forEach((p, i) => S.res.has(p) && pages.push({ p, i, n: S.res.get(p).length / 2 }));
  const y = new Int32Array(pages.length + 1);
  pages.forEach((x, k) => (y[k + 1] = y[k] + HEAD + x.n * ROW));
  L = { pages, y, rows: pages.reduce((n, x) => n + 1 + x.n, 0) };
  // (what it found: in the head beside the title; the pane's own line says it when there are none)
  const head = pane.querySelector('.sr-head'), note = document.querySelector('#side-head small');
  head.textContent = !S.q ? 'Type in Find (⌘F) to search.' : S.total ? `${S.total} match${S.total === 1 ? '' : 'es'} on ${pages.length} page${pages.length === 1 ? '' : 's'}` : 'No results';
  head.classList.toggle('in-title', !!(S.q && S.total));
  if (note) note.textContent = S.q && S.total ? `${S.total} on ${pages.length} page${pages.length === 1 ? '' : 's'}` : '';
  pane.querySelector('.sr-space').style.height = y[pages.length] + 'px';
  drawRows();
}
function drawRows() {
  const pane = S.ui.list;
  if (!pane || pane.hidden) return;
  const space = pane.querySelector('.sr-space');
  if (!S.doc) return space.replaceChildren();
  const at = Math.max(0, pane.scrollTop - space.offsetTop), top = at - 4 * ROW, end = at + (pane.clientHeight || innerHeight) + 8 * ROW;
  const frag = document.createDocumentFragment();
  const idx = indexes.get(S.doc);
  // the page at `top`
  let lo = 0, hi = L.pages.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (L.y[mid] <= top) lo = mid;
    else hi = mid - 1;
  }
  for (let k = lo; k < L.pages.length && L.y[k] < end; k++) {
    const { p: page, i: pi, n } = L.pages[k], y0 = L.y[k];
    const m = S.res.get(page), entry = idx?.entries.get(page);
    for (let j = Math.max(-1, Math.floor((top - y0 - HEAD) / ROW)); j < n; j++) { // (-1: the page's heading)
      const y = j < 0 ? y0 : y0 + HEAD + j * ROW;
      if (y >= end) break;
      const div = document.createElement('div');
      div.style.top = y + 'px';
      if (j < 0) {
        div.className = 'sr-page';
        div.append(`Page ${pi + 1}`, Object.assign(document.createElement('span'), { textContent: n }));
      } else if (m && entry && j * 2 < m.length) {
        div.className = 'sr-row' + (S.cur?.page === page && S.cur.s === m[j * 2] ? ' cur' : '');
        div.dataset.p = pi;
        div.dataset.k = j;
        div.hit = { page, entry, s: m[j * 2], e: m[j * 2 + 1] };
        const [a, b, c] = snippet(entry, m[j * 2], m[j * 2 + 1], 44);
        const mark = document.createElement('mark');
        mark.textContent = b;
        div.append(a, mark, c);
      } else continue;
      frag.appendChild(div);
    }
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
  ],
  commands: {
    'search.find': () => openBar(),
    'search.next': () => step(1),
    'search.prev': () => step(-1),
    'search.close': () => closeBar(),
    'search.results': () => (S.open || openBar(), showList()),
  },
  init(c) {
    ctx = c;
    buildBar();
    buildTab();
    ctx.on('sidebar-layout', () => drawRows()); // (a list shown from a hidden sidebar has its height and its place only then)
    for (const ev of ['history', 'ocr-page']) ctx.on(ev, () => indexes.get(ctx.app.doc) && scheduleSweep());
    ctx.on('ocr-page', (page) => indexes.get(ctx.app.doc)?.drop(page));
    ctx.on('page-edited', (page, doc) => {
      const idx = indexes.get(doc);
      if (idx) (idx.drop(page), scheduleSweep(doc));
    });
    // a page coming into view gets its highlights (the current match included)
    ctx.on('view-visible', (page) => S.open && S.res.has(page) && ctx.redrawOverlays(page));
    // a page out of view drops its painted geometry and placed glyphs (they come back on demand)
    ctx.on('view-hidden', (page) => {
      S.paths.delete(page);
      placed.delete(page);
      dropPositions(page);
    });
    ctx.on('pages-changed', (doc) => {
      if (!indexes.has(doc)) return;
      indexFor(doc).order = null;
      if (S.doc === doc && S.q) runSearch();
      else scheduleSweep();
    });
    // another document in front: with Find open, search it; with Find closed, the
    // results (and the list) of the one before go; its index catches up either way
    ctx.on('tab-switch', () => {
      if (ctx.app.doc && indexes.get(ctx.app.doc)) indexes.get(ctx.app.doc).sweep();
      if (S.open && ctx.app.doc) return runSearch(true); // (the view stays where the tab left it)
      if (!ctx.app.doc) closeBar();
      if (S.doc && S.doc !== ctx.app.doc) {
        S.doc = null;
        S.pages = null;
        lastMove = null;
        S.q = null; // the field keeps the text: opening Find searches it again
        S.gen++;
        clearState();
        update(true);
      }
    });
    ctx.on('doc-close', (doc) => {
      // its placed glyphs and the PDF data behind them go now, Find open or not
      for (const p of doc.pages) {
        if (placed.delete(p) || cachedPositions(p, indexes.get(doc)?.entries.get(p)?.raw)) dropPositions(p);
        S.paths.delete(p);
      }
      const idx = indexes.get(doc);
      if (idx) idx.dead = true;
      indexes.delete(doc);
      if (S.doc === doc) {
        S.doc = null;
        S.pages = null;
        lastMove = null;
        S.gen++;
        clearState();
        L = noRows();
        S.ui.list?.querySelector('.sr-space')?.replaceChildren();
      }
    });
    // Escape in the page (nothing else for it to do there) closes Find; captured
    // before the app's handler so a selection is still seen, and cleared first
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !S.open || e.isComposing || e.keyCode === 229 || dialogOpen()) return;
      const t = e.target;
      if (S.ui.box.contains(t) || t?.closest?.('.text-editor') || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName)) return;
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
        // settled: every page read as it is now, no edit waiting to be looked at, every page
        // searched, and what is on screen (the count, the list) is that. The test hooks and
        // scenarios wait on this.
        done: !!(S.doc && indexes.get(S.doc)?.settled && !sweepTimer && !inputTimer && !flushTimer && S.last.done !== false),
        buildMs: S.doc ? indexes.get(S.doc)?.ms ?? 0 : 0,
        entryMs: S.doc ? indexes.get(S.doc)?.entryMs ?? 0 : 0,
        pages: S.doc ? [...S.res].map(([p, m]) => [S.doc.pages.indexOf(p), m.length / 2]).sort((a, b) => a[0] - b[0]) : [],
        count: S.ui.count?.textContent ?? '',
        last: { ...S.last },
        listRows: L.rows,
      }),
      bytes: () => (ctx.app.doc ? indexFor(ctx.app.doc).bytes() : 0),
      entry: (i) => indexes.get(ctx.app.doc)?.entries.get(ctx.app.doc.pages[i]) || null,
      // highlight quads of page i's matches (as painted)
      quads: (i) => {
        const p = ctx.app.doc.pages[i], m = S.res.get(p), e = indexes.get(ctx.app.doc)?.entries.get(p);
        return m && e ? pathsFor(p, e, m).list : [];
      },
      // each match of page i: its quads (placed glyphs awaited), exact or the whole item
      geometry: async (i) => {
        const p = ctx.app.doc.pages[i], m = S.res.get(p), e = indexes.get(ctx.app.doc)?.entries.get(p);
        if (!m || !e) return [];
        const pos = await pagePositions(p, e.raw);
        const out = [];
        for (let j = 0; j < m.length; j += 2) out.push({ ...matchGeometry(e, m[j], m[j + 1], pos), whole: wholeSpans(e, m[j], m[j + 1]) });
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
      setOptions: (o) => (Object.assign(S.opts, o), S.ui.bar.querySelectorAll('.opt').forEach((b) => b.classList.toggle('on', S.opts[b.dataset.f === 'case' ? 'matchCase' : 'wholeWord'])), runSearch()),
      sweep: () => sweepNow(),
      // matches placed without their glyphs since the last call: { share, whole } (scenarios)
      geomStats: () => { const v = { ...geomStats }; for (const k in geomStats) geomStats[k] = 0; return v; },
      // page i's saved form: how its walk went, { resync, lost }, run now if it hasn't been;
      // null when the page has no saved form (a check on it must not pass by not looking)
      walk: (i) => {
        const raw = indexes.get(ctx.app.doc)?.entries.get(ctx.app.doc.pages[i])?.raw;
        if (!raw?.saved) return null;
        positionsOf(raw);
        return raw.walk;
      },
      step: (dir = 1) => step(dir),
      showList: () => showList(),
      // drop the active document's index (tests time a fresh build)
      reset: () => {
        const idx = indexes.get(ctx.app.doc);
        if (idx) idx.dead = true;
        indexes.delete(ctx.app.doc);
        clearState();
      },
      // the one ordered list of matches (count, steps and the sidebar): [[page, start], ...]
      list: () => (S.doc ? S.doc.pages.flatMap((p, i) => [...(S.res.get(p) || [])].filter((_, k) => k % 2 === 0).map((st) => [i, st])) : []),
      // pages with matches for q (default options), straight from the index: [[page, n], ...]
      countPages: (q, opts = {}) => {
        const idx = indexes.get(ctx.app.doc), nq = normalizeQuery(q), key = foldKey(opts, nq), cq = compileQuery(nq.text, key), out = [];
        ctx.app.doc.pages.forEach((p, i) => {
          const e = idx?.entries.get(p), m = e ? uniqueMatches(e, matchEntry(e, cq, key, !!opts.wholeWord)).m : [];
          if (m.length) out.push([i, m.length / 2]);
        });
        return out;
      },
      // drop page i's painted geometry and placed glyphs, as leaving the view does (probes)
      drop: (i) => {
        const p = ctx.app.doc.pages[i];
        S.paths.delete(p);
        dropPositions(p);
      },
      // what search still holds (leak checks)
      held: () => ({ doc: !!S.doc, res: S.res.size, paths: S.paths.size, cur: !!S.cur, anchor: !!S.anchor, rows: L.pages.length }),
    };
  },
});
