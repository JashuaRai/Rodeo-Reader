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

// Where the text layer puts each recognized word (page units), the one placement both
// Save's text layer and Find use (post/kept-layer): per line { ln, H, placed: [{ w, n,
// hex, px, py, dx, dy, ex, ey, start, end, by }] }, a word drawn from (px, py) moved `by`
// along (dx, dy), (ex, ey) down, one em H, over [start, end] of the line. `encode(text)`
// gives { hex, n } (n glyphs, one em each).
// `others`: the page's own words that stay in the file beside the layer (quads, page
// units: baseline start, baseline end, top end, top start); a recognized word next to one
// on its line gives up the whole gap a reader needs, as that text can't move.
export function placeWords(lines, encode, others = []) {
  const out = [];
  const main = mainAngle(lines);
  for (const ln of lines) {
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
    // character after it so every reader sees a word break
    const placed = [];
    for (const w of ln.words) {
      const { hex, n } = encode(w.text);
      if (!n) continue;
      let px, py, dx = ux, dy = uy, ex = nx, ey = ny, span;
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
      const start = level ? px : (px - nx * 0.8 * H - ox0) * ux + (py - ny * 0.8 * H - oy0) * uy;
      placed.push({ w, start, end: start + span, n, hex, px, py, dx, dy, ex, ey });
    }
    // Vision's word boxes can all but touch: Poppler breaks words only at a gap of more
    // than 0.2 em (measured), so two words closer than 0.24 em each give up half of what's
    // missing, the first at its end, the next at its start (at most 15% of either's length,
    // 45% for a word of one or two letters)
    const need = placed.map((p, i) => (placed[i + 1] ? Math.max(0, 0.24 * H - (placed[i + 1].start - p.end)) / 2 : 0));
    // (the page's own words on this line, as [start, end] along it)
    // (in the words' own measure: a level line's are page x)
    const along = (x, y) => (level ? x : (x - ox0) * ux + (y - oy0) * uy), down = (x, y) => (x - ox0) * nx + (y - oy0) * ny;
    const mine = others.filter((q) => Math.abs((down(...q[0]) + down(...q[1])) / 2 - 0.8 * H) < 0.5 * H).map((q) => [Math.min(along(...q[0]), along(...q[1])), Math.max(along(...q[0]), along(...q[1]))]);
    const ownNeed = placed.map((p) => {
      const L = p.end - p.start;
      let before = -Infinity, after = Infinity;
      for (const [t0, t1] of mine) {
        if (t0 < p.start && t1 <= p.start + 0.3 * L) before = Math.max(before, t1);
        if (t1 > p.end && t0 >= p.end - 0.3 * L) after = Math.min(after, t0);
      }
      return [Math.max(0, 0.24 * H - (p.start - before)), Math.max(0, 0.24 * H - (after - p.end))];
    });
    // (a short word's place may then be off by more than 2 pt; post/kept-layer)
    placed.forEach((p, i) => {
      const cut = (v) => Math.min(v, (p.n <= 2 ? 0.45 : 0.15) * (p.end - p.start));
      const a = cut(Math.max(i ? need[i - 1] : 0, ownNeed[i][0])), b = cut(Math.max(need[i], ownNeed[i][1]));
      p.by = a;
      p.start += a;
      p.end -= b;
    });
    out.push({ ln, H, placed });
  }
  return out;
}

// Content-stream operators for `ocr` on `page`, with font resource `font`.
// (log: the glyphs written, in order, for Find: each word { t, id, box } and the space after it)
export function ocrOps(ocr, toPdf, fontName, font, others = [], log = null) {
  let ops = '';
  for (const { H, placed } of placeWords(ocr.lines, (t) => font.encode(t), others)) {
    // (a word's text matrix, its origin moved `by` along it)
    const tmOf = ({ px, py, dx, dy, ex, ey }, by) => {
      const x = px + dx * by, y = py + dy * by;
      const [ox, oy] = toPdf(x, y), [ax, ay] = toPdf(x + dx, y + dy), [bx, by2] = toPdf(x - ex, y - ey);
      return [(ax - ox) * H, (ay - oy) * H, (bx - ox) * H, (by2 - oy) * H, ox, oy].map(num).join(' ');
    };
    placed.forEach((p) => (p.tm = tmOf(p, p.by)));
    placed.forEach((p, i) => {
      ops += `${num((100 * (p.end - p.start)) / (p.n * H))} Tz ${p.tm} Tm ${p.hex} Tj`;
      log?.push({ t: p.w.text, id: 'w' + [p.w.text, p.w.x, p.w.y, p.w.w, p.w.h].join(','), box: p.w, pt: [p.px + p.dx * p.by, p.py + p.dy * p.by] }); // (pt: where its baseline starts, page units)
      const next = placed[i + 1];
      // (a space character, all but zero wide where the word ends: readers that go by
      // characters see the space, and the gap to the next word stays, which is how Poppler
      // finds word breaks; Poppler skips space characters)
      if (next) (ops += ' 1 Tz <0020> Tj'), log?.push({ t: ' ' });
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
export const doName = (src) => /\/([^\s/[\]()<>{}%]+)\s*Do$/.exec(src.replace(/%[^\r\n]*/g, ' '))?.[1];

// The page's own content as Save sees it, stream by stream: how many text-shows, how
// often each XObject is drawn, whether some inline image's data couldn't be read to its
// exact end (contentOps stops there: what follows is unknown) (null: can't read it)
// (`only`: the refs of the page's own content streams, the exporter's sourceRefs:
// what Save added for objects, a stamp's text included, is neither counted nor
// stripped; integ)
const ownOnly = (list, only) => (list && only ? list.filter((x) => only.some((r) => String(r) === String(x.ref))) : list);
export function pageInfo(out, pg, only = null) {
  const list = ownOnly(streams(out, pg), only);
  if (!list) return null;
  let shows = 0, unreadable = false;
  const dos = new Map();
  for (const { s } of list) {
    const ops = contentOps(s);
    if (ops.unreadable != null || ops.some((o) => o.op === 'ID' && o.exact === false)) unreadable = true;
    for (const o of ops) {
      if (SHOWS.has(o.op)) shows++;
      else if (o.op === 'Do') {
        const name = doName(s.slice(o.start, o.end));
        if (name) dos.set(name, (dos.get(name) || 0) + 1);
      }
    }
  }
  return { shows, dos, unreadable };
}

// Redo (checked by the caller): drop the page's text-show operators and the Do of each
// form in `drop`, whole, in the stream that holds each; everything else stays as it is
function strip(out, pg, drop, only = null) {
  const list = streams(out, pg);
  if (!list) return;
  const mine = ownOnly(list, only);
  const ctx = out.context;
  const refs = list.map(({ ref, s }) => {
    if (!mine.some((x) => x.ref === ref)) return ref;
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
// (glyphs: Find's log of what a saved form holds, exporter.js: the words written, and
// whether the old layer was taken out)
export function writeOcrLayer({ out, pg, fontCache, toPdf, lines, strip: redo = false, drop = [], sourceRefs = null, others = [], glyphs = null }) {
  if (redo) strip(out, pg, drop, sourceRefs), glyphs && (glyphs.stripped = true);
  if (!lines.some((l) => l.words.length)) return;
  const font = glyphlessFont(out, fontCache);
  const name = String(pg.node.newFontDictionary('LsOcr', font.ref));
  const ops = ocrOps({ lines }, toPdf, name, font, others, glyphs);
  if (ops) pg.node.addContentStream(out.context.register(out.context.flateStream(ops)));
}
