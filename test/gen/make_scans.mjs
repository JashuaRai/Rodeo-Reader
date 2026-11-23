// N letter pages, each one whole-page scan picture (its own image object per page, so pdf.js
// decodes every one, as in a real packet): 300 dpi gray and 200 dpi colour JPEGs, 300 dpi 1-bit (or another `dpi`).
import { PDFDocument } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
const root = new URL('../..', import.meta.url).pathname;
const KINDS = 16;
export async function makeScans(out, pages = 500, dpi = 300) {
  if (existsSync(out) && statSync(out).size > 1000) return out;
  const dir = out + '.pages/';
  if (!existsSync(dir + `p${KINDS - 1}.jpg`)) {
    mkdirSync(dir, { recursive: true });
    execFileSync(root + 'test/.venv/bin/python', [root + 'test/gen/make_scan_pages.py', dir, String(KINDS), String(dpi)]);
  }
  const files = Array.from({ length: KINDS }, (_, i) => (i % 4 === 2 ? readFileSync(`${dir}p${i}.g4`) : readFileSync(`${dir}p${i}.jpg`)));
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const k = i % KINDS, page = doc.addPage([612, 792]);
    if (k % 4 !== 2) {
      page.drawImage(await doc.embedJpg(files[k]), { x: 0, y: 0, width: 612, height: 792 });
      continue;
    }
    const im = doc.context.stream(files[k], { Type: 'XObject', Subtype: 'Image', Width: 8.5 * dpi, Height: 11 * dpi, BitsPerComponent: 1, ColorSpace: 'DeviceGray', Filter: 'CCITTFaxDecode', DecodeParms: { K: -1, Columns: 8.5 * dpi, Rows: 11 * dpi, BlackIs1: true } });
    const name = page.node.newXObject('Im', doc.context.register(im));
    page.node.addContentStream(doc.context.register(doc.context.stream(`q 612 0 0 792 0 0 cm ${name} Do Q`)));
  }
  writeFileSync(out, await doc.save({ useObjectStreams: false }));
  return out;
}
