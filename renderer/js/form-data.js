import { AnnotationStorage } from '../vendor/pdf.mjs';

function storageValue(field, value) {
  if (field.radioButton || field.type === 'radiobutton') return value === (field.buttonValue ?? field.exportValues);
  if (field.checkBox || field.type === 'checkbox') return value === (field.exportValue ?? field.exportValues);
  return value;
}

export function formStorage(fields, edits, storage = new AnnotationStorage()) {
  for (const f of fields) {
    const name = f.fieldName ?? f.name;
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
