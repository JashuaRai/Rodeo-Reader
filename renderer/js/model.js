// Document model + undo history.
// Layers ("patches") are opaque-ish raster replacements baked under all objects.
// Objects (image/text) float on top and stay editable. Arrays are treated as
// immutable: every change assigns a new array so history snapshots stay cheap.

let nextId = 1;
// canvas memory undo checkpoints may hold beyond the current state (RGBA bytes)
export const HISTORY_BYTES = 1.5 * 2 ** 30;
export const uid = () => nextId++;

export class Page {
  constructor({ source, index = 0, width, height }) {
    this.id = uid();
    this.source = source; // {type:'pdf', pdf, key} | {type:'image', canvas, bytes, mime} | {type:'blank'}
    this.index = index; // page index inside a PDF source
    this.width = width; // units (PDF points for PDFs, pixels for images)
    this.height = height;
    this.layers = [];
    this.objects = [];
    this.userRotation = 0;
    const maxDim = Math.max(width, height);
    // ~300 dpi for letter-sized PDF pages; native pixels for images.
    this.workScale = source.type === 'image' ? 1 : Math.min(4, 4200 / maxDim);
    this.ptPerUnit = source.type === 'image' ? 72 / 150 : 1;
    this.pdfPage = null; // filled lazily
  }
}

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
      states: this.doc.pages.map((p) => [p, p.layers, p.objects, p.userRotation]),
    };
  }
  // the document is exactly snapshot `s` (arrays are immutable, so refs suffice)
  matches(s) {
    return s.pages.length === this.doc.pages.length && s.states.every(([p, l, o, r], i) => this.doc.pages[i] === p && p.layers === l && p.objects === o && p.userRotation === r);
  }
  restore(s) {
    this.doc.pages = s.pages.slice();
    for (const [p, l, o, r] of s.states) {
      p.layers = l;
      p.objects = o;
      p.userRotation = r;
    }
  }
  // Call BEFORE mutating.
  push() {
    this.beforePush?.();
    const s = this.snap();
    s.id = this.stateId;
    this.stateId = ++this.ids;
    // so a cancelled edit can give redo back; only the newest checkpoint can be
    // rolled back, so the one before it (now committed) lets its redo branch go
    const prev = this.undoStack.at(-1);
    if (prev) prev.redo = null;
    s.redo = this.redoStack;
    this.undoStack.push(s);
    if (this.undoStack.length > 300) this.undoStack.shift();
    this.redoStack = [];
    this.trim();
    this.onChange?.();
  }
  // Drop the oldest checkpoints once the canvases only they keep alive pass the
  // budget. The newest checkpoint always stays, so the last edit can be undone.
  trim(budget = HISTORY_BYTES) {
    const seen = new Set(), arrays = new Set();
    let bytes = 0;
    const count = (c, free) => {
      if (!c?.width || seen.has(c)) return;
      seen.add(c);
      if (free) bytes += c.width * c.height * 4;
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
      if (bytes > budget && i < this.undoStack.length - 1) return void this.undoStack.splice(0, i + 1);
    }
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
    const cur = this.snap();
    cur.id = this.stateId;
    this.redoStack.push(cur);
    const s = this.undoStack.pop();
    this.restore(s);
    this.stateId = s.id;
    this.onChange?.();
    return true;
  }
  redo() {
    if (!this.redoStack.length) return false;
    const cur = this.snap();
    cur.id = this.stateId;
    cur.redo = null;
    this.undoStack.push(cur);
    const s = this.redoStack.pop();
    this.restore(s);
    this.stateId = s.id;
    this.onChange?.();
    return true;
  }
}
