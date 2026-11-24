// A source PDF parsed with pdf-lib, its streams as views into the file's
// bytes (which the document keeps anyway; nothing writes stream bytes in
// place): pdf-lib's own load copies every stream.
import { PDFDocument, PDFParser, ParseSpeeds } from '../vendor/pdf-lib.mjs';

export async function loadShared(bytes) {
  const parser = PDFParser.forBytesWithOptions(bytes, ParseSpeeds.Slow, false, false);
  const bs = parser.bytes; // ByteStream: its slice() copies
  bs.slice = (start, end) => bs.bytes.subarray(start, end);
  return new PDFDocument(await parser.parseDocument(), true, false);
}

// The parse of `bytes` for code that only reads it: one for everyone, gone a moment after the last
// reader is done. It is the file's whole object graph (hundreds of MB of JavaScript heap for a big
// packet, whose limit is 4 GB): nothing may keep it, nor an object of it, past `fn`; keep plain
// results and PDFRefs (p338).
const IDLE = 3000;
const parsed = new Map(); // bytes -> { doc (promise), users, timer }
export async function withParsed(bytes, fn) {
  let e = parsed.get(bytes);
  if (!e) parsed.set(bytes, (e = { doc: loadShared(bytes), users: 0, timer: 0 }));
  clearTimeout(e.timer);
  e.users++;
  try {
    return await fn(await e.doc);
  } finally {
    if (!--e.users) e.timer = setTimeout(() => parsed.delete(bytes), IDLE);
  }
}
