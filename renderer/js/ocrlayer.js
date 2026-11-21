// The saved OCR text layer: invisible (Tr 3) text placed word by word over the
// page's OCR results, in the export's glyphless font (glyphless.js: UTF-16 codes with
// an identity ToUnicode map, characters past the BMP mapped to their surrogate pairs,
// every glyph 1 em wide, the font spanning -0.2..0.8 em), so a word's box is set by its
// size (the line height) and Tz.
import { PDFName, PDFArray, PDFRawStream, decodePDFRawStream } from '../vendor/pdf-lib.mjs';
import { contentOps } from './exporter.js';
import { glyphlessFont } from './glyphless.js';

const num = (v) => String(+v.toFixed(3));

// The length-weighted median direction of the lines (radians, y down).
function mainAngle(lines) {
  const a = lines.map((l) => ({ a: Math.atan2(l.quad[3] - l.quad[1], l.quad[2] - l.quad[0]), w: Math.hypot(l.quad[2] - l.quad[0], l.quad[3] - l.quad[1]) })).sort((p, q) => p.a - q.a);
  let half = a.reduce((s, x) => s + x.w, 0) / 2;
  for (const x of a) if ((half -= x.w) <= 0) return x.a;
  return 0;
}

// Content-stream operators for `ocr` on `page`, with font resource `font`.
export function ocrOps(ocr, toPdf, fontName, font) {
  let ops = '';
  const main = mainAngle(ocr.lines);
  for (const ln of ocr.lines) {
    const q = ln.quad;
    const len = Math.hypot(q[2] - q[0], q[3] - q[1]);
    if (!len) continue;
    // Vision's quads of short lines can be degrees off: a line within 3 degrees
    // of the page's main direction takes that, turned about its middle
    let a = Math.atan2(q[3] - q[1], q[2] - q[0]);
    const d = Math.atan2(Math.sin(a - main), Math.cos(a - main));
    if (Math.abs(d) < (3 * Math.PI) / 180) a = main;
    const ux = Math.cos(a), uy = Math.sin(a);
    // down: perpendicular to the baseline, toward the bottom-left corner
    let nx = -uy, ny = ux;
    if (nx * (q[6] - q[0]) + ny * (q[7] - q[1]) < 0) (nx = -nx), (ny = -ny);
    const H = nx * (q[6] - q[0]) + ny * (q[7] - q[1]);
    if (!(H > 0)) continue;
    const cx = (q[0] + q[2] + q[4] + q[6]) / 4, cy = (q[1] + q[3] + q[5] + q[7]) / 4;
    const ox0 = cx - (ux * len) / 2 - (nx * H) / 2, oy0 = cy - (uy * len) / 2 - (ny * H) / 2; // top-left, on the line's own axes
    // a slightly skewed scan (under 3 degrees) gets level words, each on the tilted
    // baseline at its middle: viewers then read words and lines as horizontal text
    const level = ux > Math.cos((3 * Math.PI) / 180);
    // each word, as [start, end] along the line (level: x), then its Tj; a space
    // glyph fills the gap to the next word so every reader sees a word break
    const placed = [];
    for (const w of ln.words) {
      const { hex, n } = font.encode(w.text);
      if (!n) continue;
      let px, py, dx = ux, dy = uy, ex = nx, ey = ny, span, size = H;
      if (w.base) {
        // a word that knows where its glyphs were drawn (the file's own text): exactly there
        const b = w.base, L = Math.hypot(b.x1 - b.x0, b.y1 - b.y0);
        if (!(L > 0) || !(b.h > 0)) continue;
        (px = b.x0), (py = b.y0), (dx = (b.x1 - b.x0) / L), (dy = (b.y1 - b.y0) / L), (ex = -b.ux), (ey = -b.uy), (span = L), (size = b.h);
        const [ox, oy] = toPdf(px, py), [ax, ay] = toPdf(px + dx, py + dy), [bx, by] = toPdf(px - ex, py - ey);
        const tm = [(ax - ox) * size, (ay - oy) * size, (bx - ox) * size, (by - oy) * size, ox, oy].map(num).join(' ');
        placed.push({ start: (px - ox0) * ux + (py - oy0) * uy, end: (px - ox0) * ux + (py - oy0) * uy + span, op: `${num((100 * span) / (n * size))} Tz ${tm} Tm ${hex} Tj` });
        continue;
      }
      if (level) {
        const t = (w.x + w.w / 2 - ox0) * ux + (w.y + w.h / 2 - oy0) * uy;
        px = w.x;
        py = oy0 + uy * t + ny * 0.8 * H;
        span = w.w;
        (dx = 1), (dy = 0), (ex = 0), (ey = 1);
      } else {
        let s0 = Infinity, s1 = -Infinity;
        for (const [x, y] of [[w.x, w.y], [w.x + w.w, w.y], [w.x, w.y + w.h], [w.x + w.w, w.y + w.h]]) {
          const t = (x - ox0) * ux + (y - oy0) * uy;
          s0 = Math.min(s0, t);
          s1 = Math.max(s1, t);
        }
        s0 = Math.max(0, s0);
        s1 = Math.min(len, s1);
        px = ox0 + ux * s0 + nx * 0.8 * H;
        py = oy0 + uy * s0 + ny * 0.8 * H;
        span = s1 - s0;
      }
      if (!(span > 0)) continue;
      const [ox, oy] = toPdf(px, py), [ax, ay] = toPdf(px + dx, py + dy), [bx, by] = toPdf(px - ex, py - ey);
      const tm = [(ax - ox) * H, (ay - oy) * H, (bx - ox) * H, (by - oy) * H, ox, oy].map(num).join(' ');
      const start = level ? px : (px - nx * 0.8 * H - ox0) * ux + (py - ny * 0.8 * H - oy0) * uy;
      placed.push({ start, end: start + span, op: `${num((100 * span) / (n * H))} Tz ${tm} Tm ${hex} Tj` });
    }
    placed.forEach((p, i) => {
      ops += p.op;
      const next = placed[i + 1];
      if (next) ops += ` ${num(Math.max(1, (100 * (next.start - p.end)) / H))} Tz <0020> Tj`;
      ops += '\n';
    });
  }
  return ops && `q BT 3 Tr ${fontName} 1 Tf\n${ops}ET Q\n`;
}

// ---------- the page's own content ----------
// The exporter hands each page with its own /Contents array and content that leaves a
// clean graphics state, so the layer is simply appended. Redo's removal of the old layer
// follows the exporter's rule for content: streams are never restructured; an edit
// changes bytes only inside the stream holding the operator, by token span (contentOps),
// and that stream is replaced by an edited copy (a stream shared with another page is
// never written into).
const latin1 = (b) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return s;
};
const bytesOf = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
const SHOWS = new Set(['Tj', 'TJ', "'", '"']);

function contentList(out, pg) {
  const refs = pg.node.get(PDFName.of('Contents'));
  const arr = out.context.lookup(refs);
  return arr instanceof PDFArray ? arr.asArray() : refs ? [refs] : [];
}
// each content stream's text (null: one can't be decoded)
function streams(out, pg) {
  try {
    return contentList(out, pg).map((r) => {
      const st = out.context.lookup(r);
      // (streams the exporter itself added are pdf-lib's own, not parsed raw ones)
      return { ref: r, s: latin1(st instanceof PDFRawStream ? decodePDFRawStream(st).decode() : st.getUnencodedContents()) };
    });
  } catch {
    return null;
  }
}
// the XObject name of a Do operator's source span, comments between them allowed (the
// worker's tokenizer, which decides eligibility, reads them the same way)
const doName = (src) => /\/([^\s/[\]()<>{}%]+)\s*Do$/.exec(src.replace(/%[^\r\n]*/g, ' '))?.[1];

// The page's own content as Save sees it, stream by stream: how many text-shows, how
// often each XObject is drawn, whether there's an inline image (null: can't read it)
export function pageInfo(out, pg) {
  const list = streams(out, pg);
  if (!list) return null;
  let shows = 0, inline = false;
  const dos = new Map();
  for (const { s } of list) {
    for (const o of contentOps(s)) {
      if (SHOWS.has(o.op)) shows++;
      else if (o.op === 'BI' || o.op === 'ID') inline = true;
      else if (o.op === 'Do') {
        const name = doName(s.slice(o.start, o.end));
        if (name) dos.set(name, (dos.get(name) || 0) + 1);
      }
    }
  }
  return { shows, dos, inline };
}

// Redo (checked by the caller): drop the page's text-show operators and the Do of each
// form in `drop`, whole, in the stream that holds each; everything else stays as it is
function strip(out, pg, drop) {
  const list = streams(out, pg);
  if (!list) return;
  const ctx = out.context;
  const refs = list.map(({ ref, s }) => {
    const parts = [];
    let last = 0;
    for (const o of contentOps(s)) {
      if (SHOWS.has(o.op) || (o.op === 'Do' && drop.includes(doName(s.slice(o.start, o.end))))) parts.push(s.slice(last, o.start)), (last = o.end);
    }
    if (!parts.length) return ref;
    parts.push(s.slice(last));
    return ctx.register(ctx.flateStream(bytesOf(parts.join(''))));
  });
  pg.node.set(PDFName.of('Contents'), ctx.obj(refs));
}

// Write `lines` (OCR lines, page units) on output page `pg` (registerPageExportHook:
// `toPdf` maps page units to that page's PDF space). `strip`: Redo, the page's own
// (invisible) text-shows and the `Do` of the forms in `drop` go first.
// Our stream must start from the page's initial graphics state whatever the content
// leaves behind: an excess Q (more restores than saves) still pops it. Read with the
// exporter's tokenizer, the content gets q streams ahead (one more than its deepest
// excess Q) and the matching Q (and an ET for a text object left open) after it: streams
// added around it, none of it changed.
function isolate(out, pg) {
  const list = streams(out, pg);
  if (!list) return;
  let depth = 0, low = 0, inText = false;
  for (const { s } of list) for (const o of contentOps(s)) {
    if (o.op === 'q') depth++;
    else if (o.op === 'Q') low = Math.min(low, --depth);
    else if (o.op === 'BT') inText = true;
    else if (o.op === 'ET') inText = false;
  }
  if (!low && !depth && !inText) return;
  const ctx = out.context, lead = 1 - low;
  pg.node.set(PDFName.of('Contents'), ctx.obj([ctx.register(ctx.flateStream('q\n'.repeat(lead))), ...list.map((x) => x.ref), ctx.register(ctx.flateStream(`\n${inText ? 'ET\n' : ''}${'Q\n'.repeat(lead + depth)}`))]));
}

export function writeOcrLayer({ out, pg, fontCache, toPdf, lines, strip: redo = false, drop = [] }) {
  if (redo) strip(out, pg, drop);
  if (!lines.some((l) => l.words.length)) return;
  isolate(out, pg);
  const font = glyphlessFont(out, fontCache);
  const name = String(pg.node.newFontDictionary('LsOcr', font.ref));
  const ops = ocrOps({ lines }, toPdf, name, font);
  if (ops) pg.node.addContentStream(out.context.register(out.context.flateStream(ops)));
}
