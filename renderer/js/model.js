// Document model + undo history.
// Layers ("patches") are opaque-ish raster replacements baked under all objects.
// Objects (image/text) float on top and stay editable. Arrays are treated as
// immutable: every change assigns a new array so history snapshots stay cheap.

let nextId = 1;
// canvas memory undo checkpoints may hold beyond the current state (RGBA bytes)
export const HISTORY_BYTES = 1.5 * 2 ** 30;
export const uid = () => nextId++;

// Physical resolution an image file declares (JPEG JFIF/EXIF, PNG pHYs/eXIf),
// or null. ponytail: 72 dpi counts as unknown, it's the placeholder cameras
// and most tools write when nobody set a resolution; a placeholder in one
// segment doesn't hide a real value in another.
export function imageDpi(b) {
  if (!b?.length) return null;
  const ok = (v) => (v > 1 && Math.abs(v - 72) > 0.5 ? v : null);
  // XResolution + ResolutionUnit of a TIFF/EXIF structure starting at t
  const tiff = (t) => {
    const le = b[t] === 0x49;
    const u16 = (o) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
    const u32 = (o) => (le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 2 ** 24 : b[o] * 2 ** 24 + ((b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]));
    const ifd = t + u32(t + 4);
    let res = null, unit = 2;
    for (let k = 0, n = u16(ifd); k < n && ifd + 14 + k * 12 < b.length; k++) {
      const e = ifd + 2 + k * 12, tag = u16(e);
      if (tag === 0x011a) res = u32(t + u32(e + 8)) / (u32(t + u32(e + 8) + 4) || 1);
      if (tag === 0x0128) unit = u16(e + 8);
    }
    return res && unit !== 1 ? ok(unit === 3 ? res * 2.54 : res) : null;
  };
  if (b[0] === 0x89 && b[1] === 0x50) {
    for (let i = 8; i + 8 < b.length; ) {
      const len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
      const type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
      const v = type === 'pHYs' && b[i + 16] === 1 ? ok((((b[i + 8] << 24) | (b[i + 9] << 16) | (b[i + 10] << 8) | b[i + 11]) >>> 0) * 0.0254) : type === 'eXIf' ? tiff(i + 8) : null;
      if (v) return v;
      if (type === 'IEND') break;
      i += 12 + len;
    }
    return null;
  }
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 18 < b.length && b[i] === 0xff; ) {
    const m = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
    let v = null;
    if (m === 0xe0 && b[i + 4] === 0x4a && b[i + 5] === 0x46 && b[i + 6] === 0x49 && b[i + 7] === 0x46) {
      const u = b[i + 11], x = (b[i + 12] << 8) | b[i + 13];
      v = u === 1 ? ok(x) : u === 2 ? ok(x * 2.54) : null;
    }
    if (m === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78) v = tiff(i + 10);
    if (v) return v;
    if (m === 0xda) break;
    i += 2 + len;
  }
  return null;
}

// page.layers / page.objects are replaced, never mutated (undo relies on it), so every
// content change, undo/redo included, passes these setters. app.js turns the calls into
// the page-edited feature event (beforeChange runs before the new value is stored).
// They are own enumerable properties of each page, so spreads and copies of a page are
// plain objects with layers and objects as before; the values live in `content`.
export const pageEdits = { beforeChange: null };
const content = new WeakMap(); // page -> { layers, objects }
const contentProp = (name) => ({
  enumerable: true,
  get() {
    return content.get(this)[name];
  },
  set(v) {
    const c = content.get(this);
    if (v === c[name]) return;
    pageEdits.beforeChange?.(this);
    c[name] = v;
  },
});
const LAYERS = contentProp('layers'), OBJECTS = contentProp('objects');

export class Page {
  constructor({ source, index = 0, width, height, dpi = null }) {
    this.id = uid();
    this.source = source; // {type:'pdf', pdf, key} | {type:'image', canvas, bytes, mime} | {type:'blank'}
    this.index = index; // page index inside a PDF source
    this.width = width; // units (PDF points for PDFs, pixels for images)
    this.height = height;
    content.set(this, { layers: [], objects: [] }); // a new page is not an edit
    Object.defineProperty(this, 'layers', LAYERS);
    Object.defineProperty(this, 'objects', OBJECTS);
    this.userRotation = 0;
    const maxDim = Math.max(width, height);
    // ~300 dpi for letter-sized PDF pages; native pixels for images. Scanned
    // PDF pages switch to the scan's own resolution once rasterInfo has read them.
    this.baseScale = source.type === 'image' ? 1 : Math.min(4, 4200 / maxDim);
    this.workScale = this.baseScale;
    // images: their declared resolution, 150 dpi when they have none
    this.ptPerUnit = source.type === 'image' ? 72 / (dpi || 150) : 1;
    // raster areas (units, px/unit) and visible text over them; PDFs: rasterInfo
    this.images = source.type === 'image' ? [{ x: 0, y: 0, w: width, h: height, scale: 1 }] : source.type === 'pdf' ? null : [];
    this.vectorText = [];
    this.pdfPage = null; // filled lazily
  }
}

// px per unit for an image placed on `page`: its declared dpi, else the
// page's base work scale (how big pasted pixels have always come in).
export const placeScale = (page, dpi) => (dpi ? (dpi / 72) * page.ptPerUnit : page.baseScale);

export class Doc {
  constructor() {
    this.name = 'Untitled';
    this.path = null;
    this.kind = 'pdf';
    this.pages = [];
    this.sources = []; // [{key, bytes, pdf}] for export
    this.savePath = null;
    this.saveFormat = null;
  }
}

// Where an undo or redo changed the document, from its states before and after (snapshots: arrays
// are never changed in place, so identity is the test). Pages that came, turned or moved (`moved`:
// the pages a reorder step moved) count as wholes; pages only taken away: the page now in the first
// one's place. Otherwise the pages whose content changed, each with the boxes (page units) of what
// changed, in the order to show them in: objects as they are now, patches put on, patches taken
// off, objects gone. null: nothing.
const boxOf = (o) => {
  const t = ((o.rot || 0) * Math.PI) / 180, c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t));
  const w = o.w * c + o.h * s, h = o.w * s + o.h * c;
  return { x: o.x + (o.w - w) / 2, y: o.y + (o.h - h) / 2, w, h };
};
// [gone, come]; the same things in another order: those out of place have "come"
function between(x, y) {
  let i = 0, j = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i++;
  while (j < x.length - i && j < y.length - i && x.at(-1 - j) === y.at(-1 - j)) j++;
  const xs = x.slice(i, x.length - j), ys = y.slice(i, y.length - j), inX = new Set(xs), inY = new Set(ys);
  const gone = xs.filter((e) => !inY.has(e)), come = ys.filter((e) => !inX.has(e));
  return gone.length || come.length ? [gone, come] : [[], ys];
}
export function stepChanges(a, b, moved = null) {
  const was = new Map(a.states.map((s) => [s[0], s])), now = new Set(b.pages);
  const kept = a.pages.filter((p) => now.has(p)), same = b.pages.filter((p) => was.has(p));
  const shuffled = new Set(kept.every((p, i) => p === same[i]) ? [] : moved?.some((p) => now.has(p)) ? moved : between(kept, same)[1]);
  const whole = b.states.filter(([p, , , r]) => !was.has(p) || was.get(p)[3] !== r || shuffled.has(p)).map(([p]) => p);
  if (whole.length) return { whole: true, items: whole.map((page) => ({ page })) };
  const k = a.pages.findIndex((p) => !now.has(p));
  if (k >= 0) {
    const page = a.pages.slice(k).find((p) => now.has(p)) || a.pages.slice(0, k).findLast((p) => now.has(p));
    return page ? { whole: true, items: [{ page }] } : null;
  }
  const items = [];
  for (const [page, l, o, , forms] of b.states) {
    const [, l0, o0, , forms0] = was.get(page);
    if (l === l0 && o === o0 && forms === forms0) continue;
    if (l === l0 && o === o0) { items.push({ page }); continue; }
    const [lGone, lCome] = between(l0, l), [oGone, oCome] = between(o0, o), ids = new Set(o.map((x) => x.id));
    const groups = [oCome, lCome, lGone, oGone.filter((x) => !ids.has(x.id))].map((g) => g.map(boxOf)).filter((g) => g.length);
    if (groups.length) items.push({ page, groups });
  }
  return items.length ? { whole: false, items } : null;
}

export class History {
  constructor(doc, onChange) {
    this.doc = doc;
    this.undoStack = [];
    this.redoStack = [];
    this.onChange = onChange;
    this.ids = 0;
    this.stateId = 0; // identifies the current document state (for "Edited")
  }
  snap() {
    return {
      pages: this.doc.pages.slice(),
      states: this.doc.pages.map((p) => [p, p.layers, p.objects, p.userRotation, p.formEdits]),
    };
  }
  // the document is exactly snapshot `s` (arrays are immutable, so refs suffice)
  matches(s) {
    return s.pages.length === this.doc.pages.length && s.states.every(([p, l, o, r, forms], i) => this.doc.pages[i] === p && p.layers === l && p.objects === o && p.userRotation === r && p.formEdits === forms);
  }
  restore(s) {
    this.doc.pages = s.pages.slice();
    for (const [p, l, o, r, forms] of s.states) {
      p.layers = l;
      p.objects = o;
      p.userRotation = r;
      p.formEdits = forms;
    }
  }
  // Call BEFORE mutating. (`moved`: the pages a reorder is about to move, for stepChanges)
  push(moved = null, { provisional = false } = {}) {
    if (this.beforePush?.() === false) throw Object.assign(new Error('the open text edit must be finished first'), { refused: 'Finish or cancel the open text edit first.' });
    const s = this.snap();
    s.moved = moved;
    s.id = this.stateId;
    this.stateId = ++this.ids;
    // so a cancelled edit can give redo back; only the newest checkpoint can be
    // rolled back, so the one before it (now committed) lets its redo branch go
    s.redo = this.redoStack;
    this.undoStack.push(s);
    this.redoStack = [];
    if (!provisional) this.finishPush();
    this.onChange?.();
  }
  // An open text edit can roll back without evicting older Undo steps.
  finishPush() {
    const prev = this.undoStack.at(-2);
    if (prev) prev.redo = null;
    if (this.undoStack.length > 300) this.undoStack.shift();
    this.trim();
  }
  // Drop the oldest checkpoints once the canvases only they keep alive pass the
  // budget. The newest checkpoint always stays, so the last edit can be undone.
  // A cheap upper bound comes first: the bytes of every canvas the document has
  // shown since the last full count (only arrays not seen before are looked at).
  // Nothing can be over budget while that bound isn't, so the full count (pages
  // times checkpoints) only runs near the budget.
  // (undo and redo add the state they move into the redo / undo stacks too: it
  // may never have been current at a checkpoint)
  track() {
    if (this.bound == null) return;
    const add = (c) => {
      if (c?.width && !this.seenCanvas.has(c)) this.seenCanvas.add(c), (this.bound += c.width * c.height * 4);
    };
    for (const p of this.doc.pages) {
      add(p.source.canvas);
      for (const arr of [p.layers, p.objects]) {
        if (this.seenArr.has(arr)) continue;
        this.seenArr.add(arr);
        for (const x of arr) add(x.canvas), add(x.orig);
      }
    }
  }
  trim(budget = HISTORY_BYTES) {
    this.track();
    if (this.bound != null && this.bound <= budget) return;
    const seen = new Set(), arrays = new Set();
    let bytes = 0, total = 0;
    const count = (c, free) => {
      if (!c?.width || seen.has(c)) return;
      seen.add(c);
      total += c.width * c.height * 4;
      if (free) bytes += c.width * c.height * 4;
    };
    const done = () => {
      this.bound = total;
      this.seenCanvas = new WeakSet(seen);
      this.seenArr = new WeakSet(arrays);
    };
    const visit = (p, layers, objects, free) => {
      count(p.source.canvas, free);
      for (const arr of [layers, objects]) {
        if (arrays.has(arr)) continue;
        arrays.add(arr);
        for (const x of arr) count(x.canvas, free), count(x.orig, free);
      }
    };
    for (const p of this.doc.pages) visit(p, p.layers, p.objects, false); // on screen: not freeable
    for (let i = this.undoStack.length - 1; i >= 0; i--) {
      const s = this.undoStack[i];
      for (const x of [s, ...(s.redo || [])]) for (const [p, l, o] of x.states) visit(p, l, o, true);
      if (bytes > budget && i < this.undoStack.length - 1) return void (this.undoStack.splice(0, i + 1), done());
    }
    done();
  }
  // Roll back to the last checkpoint and forget it (cancelled / no-op edits).
  revertLast() {
    const s = this.undoStack.pop();
    if (s) {
      this.restore(s);
      this.redoStack = s.redo || [];
      this.stateId = s.id;
    }
    this.onChange?.();
  }
  undo() {
    if (!this.undoStack.length) return false;
    this.track();
    const cur = this.snap();
    cur.id = this.stateId;
    this.redoStack.push(cur);
    const s = this.undoStack.pop();
    cur.moved = s.moved;
    this.restore(s);
    this.stateId = s.id;
    this.onChange?.();
    return true;
  }
  redo() {
    if (!this.redoStack.length) return false;
    this.track();
    const cur = this.snap();
    cur.id = this.stateId;
    cur.redo = null;
    this.undoStack.push(cur);
    const s = this.redoStack.pop();
    cur.moved = s.moved;
    this.restore(s);
    this.stateId = s.id;
    this.onChange?.();
    return true;
  }
}
