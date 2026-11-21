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
