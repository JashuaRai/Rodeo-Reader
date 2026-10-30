// Document model + undo history.
// Layers ("patches") are opaque-ish raster replacements baked under all objects.
// Objects (image/text) float on top and stay editable. Arrays are treated as
// immutable: every change assigns a new array so history snapshots stay cheap.

let nextId = 1;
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
    s.redo = this.redoStack; // so a cancelled edit can give redo back
    this.undoStack.push(s);
    if (this.undoStack.length > 300) this.undoStack.shift();
    this.redoStack = [];
    this.onChange?.();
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
