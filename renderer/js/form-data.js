import { AnnotationStorage } from '../vendor/pdf.mjs';

function storageValue(field, value) {
  if (field.radioButton || field.type === 'radiobutton') return value === (field.buttonValue ?? field.exportValues);
  if (field.checkBox || field.type === 'checkbox') return value === (field.exportValue ?? field.exportValues);
  return value;
}

// a field's key in formEdits: its name; a widget with none, its nameless parent's id (one radio
// group), or its own
export const fieldKey = (f, group) => (f.fieldName ?? f.name) || '#' + (group?.get(f.id) ?? f.id);

// pdf.js getFieldObjects(): the pages each field stands on, and the nameless parent of each widget
export function indexFields(all) {
  const list = [...(all || new Map()).values()].flat(), group = new Map(), pages = new Map();
  for (const w of list) if (w.kidIds && !w.name) for (const k of w.kidIds) group.set(k, w.id);
  for (const w of list) if (!w.kidIds) {
    const k = fieldKey(w, group);
    if (!pages.has(k)) pages.set(k, new Set());
    pages.get(k).add(w.page);
  }
  return { widgets: list.filter((w) => !w.kidIds), group, pages };
}
const indexes = new WeakMap();
export function fieldIndex(pdf) {
  if (!indexes.has(pdf)) indexes.set(pdf, pdf.getFieldObjects().then(indexFields));
  return indexes.get(pdf);
}

export function formStorage(fields, edits, storage = new AnnotationStorage(), group = null) {
  for (const f of fields) {
    const name = fieldKey(f, group);
    if (Object.hasOwn(edits, name)) storage.setValue(f.id, { value: storageValue(f, edits[name]) });
  }
  return storage;
}

const annotationReads = new WeakMap();
export function formAnnotations(page) {
  const pdf = page.pdfPage;
  let read = annotationReads.get(pdf);
  if (!read) {
    read = pdf.getAnnotations({ intent: 'display' }).then(list => list.filter(f => f.subtype === 'Widget'));
    annotationReads.set(pdf, read);
    read.catch(() => annotationReads.delete(pdf));
  }
  return read;
}
