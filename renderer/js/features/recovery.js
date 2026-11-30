// Crash recovery: after every step (and every 20 s) the unsaved state of each document goes to the
// main process (main/recovery.js), which keeps it in userData; after a crash it is put back.
// Only references are taken in the edit queue; what changed is encoded afterwards in short slices,
// pixels in a worker. Nothing here depends on how the history stores its steps: the state is read
// from the document itself (docs/ARCHITECTURE.md "Crash recovery").
import { registerFeature, showDialog, dialogOpen, emit } from '../features.js';
import { Doc, Page, uid } from '../model.js';
import { makeCanvas } from '../raster.js';
import { appFamilies, restoreFamily, preloadFonts } from '../fonts.js';
import { withBox } from '../render.js';
import { sourceBytes } from '../pdfengine.js';
import { rejustify } from '../textmodel.js';
import { keepWords } from '../scanwords.js';
import { keepAnchor } from '../texteditor.js';
import { addResult, current as ocrOf } from '../ocrpage.js';

const WAIT = 400, MAX_WAIT = 2000, EVERY = 20000, PACKS = 40, MB = 1 << 20;
let ctx, app;
const host = window.host;
const journals = new Map(); // doc -> journal
const refOf = new WeakMap(); // canvas, bytes, recognized text -> the hash it is stored under
const stats = { writes: 0, snapMs: 0, totalMs: 0, bytes: 0 };
const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (b) => hex(await crypto.subtle.digest('SHA-256', b));
const bytesOf = (v) => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v));

// ---------- off the main thread ----------
let worker = null, calls = 0;
const waiting = new Map(), limits = { png: 30000 };
// a worker that failed or went (no answer in the time a picture can take): what waits for it fails,
// the next picture gets a new one
function dropWorker(why) {
  worker?.terminate();
  worker = null;
  for (const w of waiting.values()) w.no(new Error(why));
  waiting.clear();
}
function encodePng(bmp) {
  worker ??= Object.assign(new Worker(new URL('../recovery-worker.js', import.meta.url)), {
    onmessage: ({ data }) => {
      const w = waiting.get(data.id);
      waiting.delete(data.id);
      data.error ? w?.no(new Error(data.error)) : w?.yes(new Uint8Array(data.bytes));
    },
    onerror: (e) => (e.preventDefault(), dropWorker('the picture worker failed')),
    onmessageerror: () => dropWorker('the picture worker failed'),
  });
  return new Promise((yes, no) => {
    const id = ++calls, timer = setTimeout(() => waiting.has(id) && dropWorker('the picture worker does not answer'), limits.png);
    waiting.set(id, { yes: (v) => (clearTimeout(timer), yes(v)), no: (e) => (clearTimeout(timer), no(e)) });
    worker.postMessage({ id, bmp }, [bmp]);
  });
}
// (tried once more, with the new worker)
const png = async (canvas) => encodePng(await createImageBitmap(canvas)).catch(async () => encodePng(await createImageBitmap(canvas)));
// the main thread's slices: at most 6 ms of work, then a turn for input and painting
let sliceAt = 0;
async function breathe() {
  if (performance.now() - sliceAt < 6) return;
  await new Promise((r) => setTimeout(r));
  sliceAt = performance.now();
}

// ---------- values ----------
const FAM = /ls[rx]-[\w-]+/g;
// JSON of a model value: canvases and bytes become { $c / $b: hash } (filled in by `fill`)
function encode(v, out) {
  if (v == null || typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    for (const f of v.match(FAM) || []) out.fams.add(f);
    return v;
  }
  if (typeof v === 'number') return Number.isFinite(v) ? v : { $n: String(v) };
  if (typeof v !== 'object') throw new Error('not storable: ' + typeof v);
  if (v instanceof HTMLCanvasElement) { const n = { $c: null }; out.parts.push([n, '$c', v, () => png(v)]); return n; }
  if (ArrayBuffer.isView(v)) {
    const n = { $b: null, t: v.constructor.name };
    out.parts.push([n, '$b', v, async () => new Uint8Array(v.buffer, v.byteOffset, v.byteLength)]);
    return n;
  }
  if (Array.isArray(v)) return v.map((x) => encode(x, out) ?? null);
  if (v instanceof Map) return { $m: [...v].map((x) => encode(x, out)) };
  if (v instanceof Set) return { $s: [...v].map((x) => encode(x, out)) };
  const o = {};
  for (const k in v) if (v[k] !== undefined) o[k] = encode(v[k], out);
  return o;
}
function decode(v, get) { // get(ref): the part, read before
  if (v == null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => decode(x, get));
  if (v.$c) return get(v.$c);
  if (v.$b) { const b = get(v.$b), T = globalThis[v.t]; return new T(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); }
  if (v.$n) return Number(v.$n);
  if (v.$m) return new Map(v.$m.map((x) => decode(x, get)));
  if (v.$s) return new Set(v.$s.map((x) => decode(x, get)));
  const o = {};
  for (const k in v) o[k] = decode(v[k], get);
  return o;
}

// ---------- writing ----------
function journalOf(doc) {
  let j = journals.get(doc);
  if (!j) journals.set(doc, (j = { id: crypto.randomUUID(), gen: 0, have: new Set(), cache: new WeakMap(), packs: new Set(), sources: new Map(), disk: undefined, depth0: 0, base: 0, version: 0, last: '', written: false }));
  return j;
}
class Stale extends Error {}
const send = (j, gen, channel, ...args) => {
  if (j.gen !== gen) throw new Stale();
  return host.feat('recovery-' + channel, j.id, ...args);
};
// the hash of `key`'s bytes, stored in this journal
async function part(j, gen, key, make) {
  const known = typeof key === 'object' && refOf.get(key);
  if (known && j.have.has(known)) return known;
  const bytes = await make(), ref = known || (await sha(bytes));
  if (typeof key === 'object') refOf.set(key, ref);
  if (!j.have.has(ref)) {
    await send(j, gen, 'blob', ref, bytes);
    stats.bytes += bytes.length;
    j.have.add(ref);
  }
  return ref;
}
async function fill(j, gen, out, refs) {
  for (const [n, k, key, make] of out.parts) refs.add((n[k] = await part(j, gen, key, make)));
}
const fontsOut = new Map(); // family -> its encoded record
async function fontRecord(j, gen, fam) {
  const f = appFamilies.get(fam);
  if (!f) return null;
  if (f.name) return { rec: { name: f.name, bold: f.bold, italic: f.italic }, refs: [] };
  let r = fontsOut.get(fam);
  if (r && r.refs.every((x) => j.have.has(x))) return r;
  const out = { fams: new Set(), parts: [] }, rec = encode(f, out), refs = new Set();
  await fill(j, gen, out, refs);
  fontsOut.set(fam, (r = { rec, refs: [...refs] }));
  return r;
}
async function sourceRecord(j, gen, src) {
  const had = j.sources.get(src.key);
  if (had) return had;
  const b = await sourceBytes(src), n = j.sources.size;
  const rec = { n, path: src.path || null, size: b.length, head: await sha(b.slice(0, MB)), tail: await sha(b.slice(-MB)) };
  if (!(await send(j, gen, 'source', n, rec))) {
    for (let off = 0; off < b.length; off += 4 * MB) await send(j, gen, 'source-part', n, off, b.slice(off, off + 4 * MB));
  }
  j.sources.set(src.key, rec);
  return rec;
}
// an open text box as a commit now would leave it; one a commit would refuse (it runs off its page):
// the page without the edit, and the box as a draft, which a restore opens in the editor again
function openText() {
  const a = app.editor.active;
  if (!a) return null;
  let obj = withBox({ ...a.obj, lines: app.editor.current(app.editor.parse()) });
  if (a.anchor) obj = keepAnchor(obj, a.anchor);
  obj = withBox(rejustify(obj));
  if (a.anchor) obj = keepAnchor(obj, a.anchor);
  obj = keepWords(obj);
  if (!app.textFits(obj, a)) return { page: a.page, objects: a.page.objects.filter((o) => !a.fresh || o.id !== obj.id), draft: obj };
  const blank = obj.lines.every((l) => l.runs.every((r) => !r.text.trim()));
  const objects = a.page.objects.filter((o) => !blank || o.id !== obj.id).map((o) => (o.id === obj.id ? obj : o));
  return { page: a.page, objects };
}

// the document's state now (references only), in the edit queue's turn; null: not now
function snapshot(doc, force) {
  if (app.drag || !ctx.docDirty(doc)) return null; // (a drag's document is provisional; its end comes back here)
  const open = doc === app.doc && app.editor.active;
  if (!app.editor.active) typed = null;
  if (open && open !== typed && !force) return null; // (opened, nothing typed yet)
  const t = app.tabs.find((x) => x.doc === doc), front = doc === app.doc;
  const live = open ? openText() : drafts.get(doc); // (a restored draft its tab has not shown yet: as it is)
  return {
    pages: doc.pages.map((p) => [p, p.layers, live?.page === p && live.objects ? live.objects : p.objects, p.userRotation, p._ocr, live?.page === p ? live.draft : null, p.formEdits]),
    sources: new Map(doc.sources.map((s) => [s.key, s])),
    doc: { name: doc.name, path: doc.path, kind: doc.kind, savePath: doc.savePath, saveFormat: doc.saveFormat, convertedFrom: doc.convertedFrom, _hfSettings: doc._hfSettings },
    current: doc.pages.indexOf(front ? app.current : t?.current), zoom: front ? app.zoom : t?.zoom, depth: t?.history?.undoStack?.length || 0,
  };
}
async function write(doc, force) {
  const t0 = performance.now();
  let snap = null;
  await app.mutate(() => {
    sliceAt = performance.now();
    snap = snapshot(doc, force);
    stats.snapMs = performance.now() - sliceAt;
  }, null);
  if (!snap) return;
  if (!journals.has(doc)) tellTabs();
  const j = journalOf(doc), gen = j.gen;
  if (j.packs.size > PACKS) (j.cache = new WeakMap()), j.packs.clear(); // (all page contents into one part again)
  const out = { fams: new Set(), parts: [] }, fresh = [], entries = [];
  for (const [p, layers, objects, , ocr, draft, forms] of snap.pages) {
    const R = (ocr && ocrOf(p, layers)) || null;
    if (!layers.length && !objects.length && !R && !draft && !forms) { entries.push(null); continue; }
    let e = j.cache.get(p);
    if (!e || e.layers !== layers || e.objects !== objects || e.R !== R || e.draft !== draft || e.forms !== forms) {
      const mine = { fams: new Set(), parts: [] };
      e = { layers, objects, R, draft, forms, refs: new Set(), v: encode({ l: layers, o: objects, ...(draft && { d: draft }), ...(forms && { f: forms }) }, mine) };
      if (R) {
        e.v.r = { raw: null, base: layers.flatMap((l, i) => (R.base.has(l) ? [i] : [])), redo: R.redo, replaces: R.replaces, shows: R.shows, drop: R.drop };
        mine.parts.push([e.v.r, 'raw', R.raw, async () => bytesOf(encode(R.raw, { fams: new Set(), parts: [] }))]);
      }
      e.fams = mine.fams;
      e.parts = mine.parts;
      fresh.push([p, e]);
    }
    entries.push(e);
    await breathe();
  }
  for (const [, e] of fresh) {
    await fill(j, gen, e, e.refs);
    e.parts = null;
  }
  if (fresh.length) {
    const texts = [];
    for (const [, e] of fresh) {
      texts.push(JSON.stringify(e.v));
      e.v = null;
      await breathe();
    }
    const pack = await part(j, gen, `[${texts.join(',')}]`, async () => bytesOf(`[${texts.join(',')}]`));
    j.packs.add(pack);
    fresh.forEach(([p, e], i) => (Object.assign(e, { pack, i }), j.cache.set(p, e)));
  }
  sliceAt = performance.now();
  const live = new Set(), fams = new Set(), packs = new Map(), srcs = [], at = new Map(), pages = [];
  for (let k = 0; k < snap.pages.length; k++) {
    const [p, , , rot] = snap.pages[k], e = entries[k], s = p.source;
    let from;
    if (s.type === 'pdf') {
      if (!at.has(s.key)) at.set(s.key, srcs.push(await sourceRecord(j, gen, snap.sources.get(s.key) || s)) - 1);
      from = [at.get(s.key), p.index];
    } else if (s.type === 'image') {
      const ref = await part(j, gen, s.bytes || s.canvas, async () => s.bytes || png(s.canvas));
      live.add(ref);
      from = ['image', ref, s.bytes ? s.mime : 'image/png', p.width, p.height, p.ptPerUnit];
    } else from = ['blank', p.width, p.height];
    if (e && !packs.has(e.pack)) packs.set(e.pack, packs.size);
    pages.push(e ? [...from, rot, packs.get(e.pack), e.i] : [...from, rot]);
    if (e) {
      for (const r of e.refs) live.add(r);
      for (const f of e.fams) fams.add(f);
    }
    await breathe();
  }
  for (const p of packs.keys()) live.add(p);
  const fonts = {};
  for (const f of fams) {
    const r = await fontRecord(j, gen, f);
    if (!r) continue;
    fonts[f] = r.rec;
    for (const x of r.refs) live.add(x);
  }
  // the file on disk this state was made from: as opened, or as last saved
  if (j.disk === undefined) j.disk = (doc.disk && (await doc.disk.print)) || null; // (the file's own bytes: a password-protected or converted file's pages come from others)
  const state = { format: 1, doc: encode(snap.doc, out), disk: j.disk, changes: Math.max(1, j.base + Math.abs(snap.depth - j.depth0)), current: snap.current, zoom: snap.zoom, sources: srcs, fonts, packs: [...packs.keys()], pages, blobs: [...live] };
  const text = JSON.stringify(state);
  if (text === j.last) return;
  await send(j, gen, 'write', { ...state, version: ++j.version, uid: uid() });
  j.last = text;
  j.written = true;
  j.have = new Set(live);
  j.packs = new Set(packs.keys());
  stats.writes++;
  stats.totalMs = performance.now() - t0;
  stats.bytes += text.length;
  tellTabs();
}

// nothing unsaved in `doc`, or it closed
function clear(doc, all) {
  const j = journals.get(doc);
  if (!j || (!all && !j.written)) return;
  j.gen++;
  Object.assign(j, { have: new Set(), cache: new WeakMap(), packs: new Set(), last: '', written: false });
  if (all) journals.delete(doc);
  host.feat('recovery-clear', j.id, !!all).catch(() => {});
}

// One write at a time; a burst of steps is one write. A write that fails never reaches editing:
// said once on the console, tried again later.
let timer = 0, since = 0, running = null, again = false, said = false;
function soon(ms = WAIT, most = MAX_WAIT) {
  const now = performance.now();
  since ||= now;
  clearTimeout(timer);
  timer = setTimeout(() => flush(), Math.max(0, Math.min(ms, since + most - now)));
}
function flush(force = false) {
  clearTimeout(timer);
  since = 0;
  if (running) return (again = true), running;
  return (running = (async () => {
    do {
      again = false;
      for (const t of [...app.tabs]) {
        if (!t.doc) continue;
        try {
          if (ctx.docDirty(t.doc)) await write(t.doc, force);
          else clear(t.doc);
        } catch (e) {
          if (e instanceof Stale) again = true;
          else if (!said) (said = true), console.warn('recovery: the unsaved state could not be written; it will be tried again');
        }
      }
    } while (again);
  })().finally(() => (running = null)));
}
let typed = null; // the open text box something was typed in

// what main opens again if this renderer goes
let tabsTimer = 0;
function tellTabs() {
  clearTimeout(tabsTimer);
  tabsTimer = setTimeout(() => {
    host.recoveryTabs(app.tabs.filter((t) => t.doc).map((t) => {
      const d = t.doc, front = d === app.doc, j = journals.get(d);
      return { id: j?.id || null, path: d.path, name: d.name, page: d.pages.indexOf(front ? app.current : t.current), zoom: front ? app.zoom : t.zoom, front };
    }));
  }, 250);
}

// Save over a file that is not the one this tab opened or last saved (another tab of the same
// file, another program, an older copy restored): asked first. null: nothing in the way.
// doc.disk: { path, print: the file there as this tab knows it (a promise) }
const diskOf = (path) => ({ path, print: host.feat('recovery-print', path).catch(() => null) });
async function diskConflict(doc, path) {
  if (doc.disk?.path !== path) return null;
  const was = await doc.disk.print, now = was && (await host.feat('recovery-print', path).catch(() => null));
  if (!now || (now.size === was.size && now.head === was.head && now.tail === was.tail)) return null;
  return askReplace(path.split('/').pop());
}
export async function askReplace(name) {
  const body = document.createElement('p');
  body.className = 'note';
  body.textContent = `${name} was saved by another tab or another program after this tab opened it. Replacing it removes what was saved there.`;
  return (await ctx.modal({ title: 'The file on disk has changed', body, width: 460, buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Replace', value: 'replace' }, { label: 'Save As…', value: 'as', primary: true }] })) || 'cancel';
}

// ---------- putting it back ----------
const MSG = {
  missing: 'its file is no longer where it was',
  changed: 'its file was changed by something else since',
  unreadable: 'they could not be read',
};
// opens what journal `id` holds in a tab: the tab, or throws (the journal is kept). copy: its file
// changed or went since; the journal has the pages themselves, so it opens as a document of no
// file, and Save asks where to
async function restore(id, view = null, copy = false) {
  const { state: m, problem } = await host.feat('recovery-open', id);
  try {
    if (problem && !copy) throw Object.assign(new Error(MSG[problem]), { problem });
    return await build(id, m, view, !!problem);
  } catch (e) {
    await host.feat('recovery-release', id).catch(() => {});
    throw e;
  }
}
async function build(id, m, view, copy) {
  const get = (ref) => host.feat('recovery-get', id, ref).then((b) => new Uint8Array(b));
  const doc = new Doc(), j = { ...journalOf(doc), id, base: m.changes, version: m.version, disk: m.disk, have: new Set(m.blobs), sources: new Map(), written: true };
  journals.delete(doc);
  let draft = null;
  try {
    while (uid() < m.uid); // (ids made from now on are new to this document)
    await preloadFonts();
    const rename = new Map(), parts = new Map();
    for (const [fam, f] of Object.entries(m.fonts)) {
      if (f.name) { await restoreFamily(fam, f); continue; }
      const name = `lsr-r${f.bytes.$b.slice(0, 16)}`;
      const { bytes, ...rest } = f;
      await restoreFamily(name, { ...decode(rest, () => null), bytes: await get(bytes.$b) });
      rename.set(fam, name);
    }
    const text = (b) => new TextDecoder().decode(b).replace(FAM, (f) => rename.get(f) || f);
    const pages = [], sets = [];
    for (const s of m.sources) {
      const bytes = new Uint8Array(await host.feat('recovery-get-source', id, s.n, s));
      const n = doc.sources.length;
      sets.push({ all: await ctx.pageOps.pagesFromFile({ kind: 'pdf', name: m.doc.name, path: s.path, bytes }, doc), used: new Set() });
      j.sources.set(doc.sources[n].key, s);
    }
    const packs = new Map();
    for (const [a, b, c, ...rest] of m.pages) {
      let page, tail;
      if (a === 'blank') (page = new Page({ source: { type: 'blank' }, width: b, height: c })), (tail = rest);
      else if (a === 'image') {
        const bytes = await get(b);
        [page] = await ctx.pageOps.pagesFromFile({ kind: 'image', bytes, mime: c }, doc);
        refOf.set(page.source.bytes, b);
        [page.width, page.height, page.ptPerUnit] = rest;
        tail = rest.slice(3);
      } else {
        const set = sets[a];
        page = set.used.has(b) ? ctx.pageOps.copyPage(set.all[b]) : set.all[b];
        if (!page) throw new Error('page missing');
        set.used.add(b);
        tail = [c, ...rest];
      }
      const [rot, pack, i] = tail;
      page.userRotation = rot;
      pages.push([page, pack, i]);
    }
    for (const [page, pack, i] of pages) {
      if (pack == null) continue;
      if (!packs.has(pack)) packs.set(pack, JSON.parse(text(await get(m.packs[pack]))));
      const v = packs.get(pack)[i], refs = new Set();
      JSON.stringify(v, (k, x) => ((k === '$c' || k === '$b') && refs.add(`${k}${x}`), x));
      for (const r of refs) {
        const ref = r.slice(2);
        if (parts.has(ref)) continue;
        const bytes = await get(ref);
        if (r.startsWith('$b')) { parts.set(ref, bytes); continue; }
        const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { colorSpaceConversion: 'none' });
        const cv = makeCanvas(bmp.width, bmp.height), g = cv.getContext('2d');
        g.globalCompositeOperation = 'copy';
        g.drawImage(bmp, 0, 0);
        g.globalCompositeOperation = 'source-over';
        bmp.close();
        refOf.set(cv, ref);
        parts.set(ref, cv);
      }
      page.layers = decode(v.l, (r) => parts.get(r));
      page.objects = decode(v.o, (r) => parts.get(r));
      page.formEdits = v.f;
      if (v.d) draft = { page, draft: decode(v.d, (r) => parts.get(r)) };
      if (v.r) {
        const raw = decode(JSON.parse(new TextDecoder().decode(await get(v.r.raw))), () => null);
        refOf.set(raw, v.r.raw);
        addResult(page, raw, v.r.base.map((k) => page.layers[k]), { redo: v.r.redo, replaces: v.r.replaces, shows: v.r.shows, drop: v.r.drop });
      }
    }
    Object.assign(doc, decode(m.doc, () => null));
    if (copy) Object.assign(doc, { path: null, savePath: null, name: doc.name.replace(/(\.\w+)?$/, ' (recovered)$1') });
    doc.pages = pages.map(([p]) => p);
  } catch (e) {
    for (const s of doc.sources) s.pdf?.loadingTask?.destroy?.();
    throw e;
  }
  if (doc.path) doc.disk = { path: doc.path, print: Promise.resolve(m.disk) };
  const at = doc.pages[view?.page ?? m.current] || doc.pages[0];
  let t;
  await app.mutate(() => {
    journals.set(doc, j);
    if (draft) drafts.set(doc, draft);
    t = ctx.pageOps.addBuiltTab(doc); // (never saved, so it is Edited and closing asks)
    t.current = at;
    t.zoom = view?.zoom || m.zoom || 0;
  }, null);
  await ctx.pageOps.bringForward(t);
  if (app.doc === doc) app.goToPage(doc.pages.indexOf(at) + 1);
  await showDraft();
  for (const p of doc.pages) if (p._ocr) emit('ocr-page', p);
  soon();
  return t;
}
// Text that ran off its page when the app went: in the editor again once its tab is in front, where
// the commit check says what is wrong with it; never on the page.
const drafts = new Map(); // doc -> { page, draft }
async function showDraft() {
  const doc = app.doc;
  if (!drafts.has(doc)) return;
  app.goToPage(doc.pages.indexOf(drafts.get(doc).page) + 1);
  await app.mutate(() => {
    const d = app.doc === doc && !app.editor.isOpen && drafts.get(doc);
    if (d && app.openDraft(d.page, d.draft)) drafts.delete(doc);
  }, null);
}
const why = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
async function restoreOr(id, name, path, view, copy = false) {
  try {
    return await restore(id, view, copy);
  } catch (e) {
    const reason = e?.problem ? MSG[e.problem] : /password/i.test(why(e)) ? 'no password was given' : 'they could not be read back';
    app.note(`The unsaved changes to ${name || 'a document'} were not restored: ${reason}. They are kept; nothing was changed${e?.problem === 'missing' ? '.' : ' in the file.'}`);
    if (path && e?.problem !== 'missing') await app.openPath(path); // (as it is on disk)
    return null;
  }
}
// this renderer replaces one that went
async function comeBack({ reason, tabs, again }) {
  let front = null, kept = 0, failed = false;
  const copies = []; // (their files changed or went meanwhile)
  for (const x of tabs) {
    const n = app.tabs.length;
    if (x.id) {
      const t = await restoreOr(x.id, x.name, x.path, x, true);
      t ? kept++ : (failed = true);
      if (t && x.path && !t.doc.path) copies.push(t.doc.name);
    }
    else if (x.path) {
      await app.openPath(x.path);
      if (app.tabs.length > n && x.page > 0) app.goToPage(x.page + 1);
    }
    if (x.front) front = app.doc;
  }
  if (front && app.doc !== front) await app.showTab(app.tabs.findIndex((t) => t.doc === front));
  const what = reason === 'oom' ? 'Rodeo Reader ran out of memory' : 'Rodeo Reader stopped unexpectedly';
  if (again) return sheet();
  if (!failed) app.note(`${what} and this window was opened again${kept ? '; your unsaved changes were restored.' : '.'}${copies.length ? ` ${copies.join(', ')}: the file changed on disk, so this is a copy; Save asks where to put it.` : ''}`);
}

// a file opened that a journal holds changes to: the sheet offers them (not again right after Not Now)
let later = -Infinity, coming = false;
async function offer(doc) {
  if (!doc.path || coming || dialogOpen() || performance.now() - later < 60000) return;
  if ((await host.feat('recovery-for', doc.path)) && !dialogOpen()) await sheet();
}
// the sheet: documents with unsaved changes from a session that did not end
async function sheet() {
  const list = await host.feat('recovery-list');
  if (!list.length) return;
  await new Promise((resolve) => {
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = '<div class="modal" style="width:520px"><h2>Unsaved changes were kept</h2><p class="note">Rodeo Reader did not close normally. These documents had changes that were not saved.</p><div data-rows></div><div class="modal-actions"><button class="btn" data-later>Not Now</button></div></div>';
    const close = showDialog(bg, resolve);
    const el = (tag, text, cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });
    for (const x of list) {
      const row = el('div', '', 'row'), say = el('div', ''), when = new Date(x.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
      row.dataset.recovery = x.id;
      row.style.cssText = 'display:flex;gap:8px;align-items:center';
      say.style.cssText = 'flex:1;min-width:0;overflow-wrap:anywhere';
      say.append(el('div', x.name || 'A document'), el('div', `Last changed ${when}${x.changes ? `, ${x.changes} change${x.changes === 1 ? '' : 's'}` : ''}${x.problem ? `. ${MSG[x.problem][0].toUpperCase()}${MSG[x.problem].slice(1)}. ${x.problem === 'unreadable' ? 'The changes are kept.' : 'They can be restored as a copy.'}` : ''}`, 'note'));
      const drop = el('button', 'Discard', 'btn'), back = el('button', x.problem ? 'Restore as Copy' : 'Restore', 'btn primary');
      let sure = false;
      drop.onclick = async () => {
        if (!sure) return (sure = true), void (drop.textContent = 'Discard Changes?'); // (a second press: there is no way back)
        await host.feat('recovery-discard', x.id);
        row.remove();
        if (!bg.querySelector('[data-recovery]')) close(null);
      };
      back.onclick = () => close(x);
      row.append(say, drop, ...(x.problem === 'unreadable' ? [] : [back]));
      bg.querySelector('[data-rows]').append(row);
    }
    bg.querySelector('[data-later]').onclick = () => close(null);
  }).then(async (x) => {
    if (!x) return void (later = performance.now());
    if (await restoreOr(x.id, x.name, null, null, !!x.problem)) await sheet(); // (the next one)
  });
}

registerFeature({
  id: 'recovery',
  init(c) {
    ctx = c;
    app = c.app;
    app.recovery = { flush, stats, journals, sheet, limits }; // tests
    for (const ev of ['history', 'page-edited', 'pages-changed', 'ocr-page']) c.on(ev, () => (soon(), tellTabs()));
    c.on('drag', (d) => !d && soon());
    for (const ev of ['page-current', 'tab-switch', 'doc-open', 'zoom']) c.on(ev, tellTabs);
    c.on('saved', async (doc, path) => {
      const j = journalOf(doc);
      j.depth0 = app.tabs.find((t) => t.doc === doc)?.history?.undoStack?.length || 0;
      j.base = 0;
      if (ctx.docDirty(doc)) j.last = '';
      else clear(doc);
      doc.disk = diskOf(path);
      j.disk = await doc.disk.print;
      soon();
    });
    c.on('doc-open', (doc) => { if (doc.path) (doc.disk = diskOf(doc.path)), offer(doc).catch(console.error); });
    c.on('doc-close', (doc) => (clear(doc, true), drafts.delete(doc), tellTabs()));
    c.on('tab-switch', () => showDraft().catch(console.error));
    app.diskConflict = diskConflict;
    document.addEventListener('input', (e) => e.target.closest?.('.text-editor') && ((typed = app.editor.active), soon(250, 1000)), true);
    setInterval(() => flush(true), EVERY);
    setTimeout(c.guard(async () => {
      const s = await host.feat('recovery-startup');
      if (s.back) {
        coming = true; // (the files it opens again offer nothing: what they hold is being put back)
        await comeBack(s.back).finally(() => (coming = false));
      }
      else if (s.sheet) await sheet();
    }));
  },
});
