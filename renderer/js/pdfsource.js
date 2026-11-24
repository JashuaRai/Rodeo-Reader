// A source PDF parsed with pdf-lib, its streams as views into the file's
// bytes (which the document keeps anyway; nothing writes stream bytes in
// place): pdf-lib's own load copies every stream.
import { PDFDocument, PDFParser } from '../vendor/pdf-lib.mjs';

// (a pause every 2,000 objects, 10 ms of work: each pause is a timer, 4 ms at least, and at pdf-lib's
// 100 a packet of 400,000 objects waited 17 s for 1.7 s of work, before its first edit and in every Save)
const PER_TICK = 2000;
export async function loadShared(bytes) {
  const parser = PDFParser.forBytesWithOptions(bytes, PER_TICK, false, false);
  const bs = parser.bytes; // ByteStream: its slice() copies
  bs.slice = (start, end) => bs.bytes.subarray(start, end);
  return new PDFDocument(await parser.parseDocument(), true, false);
}
