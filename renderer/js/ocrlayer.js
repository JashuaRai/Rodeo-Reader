// The saved OCR text layer: invisible (Tr 3) text placed word by word over the
// page's OCR results, in a glyphless Type0 font. Its codes are UTF-16 units with an
// identity ToUnicode map, so any BMP character (names, accents) copies and searches
// exactly; characters past the BMP get codes from the surrogate range (unused by
// the BMP map) that ToUnicode maps to their surrogate pairs. Every glyph is 1 em
// wide and the font spans -0.2..0.8 em, so a word's box is set by its size (the
// line height) and Tz.
import { PDFString, PDFName, PDFArray, PDFRawStream, decodePDFRawStream } from '../vendor/pdf-lib.mjs';
import { contentOps } from './exporter.js';

const num = (v) => String(+v.toFixed(3));

// A minimal TrueType font: two empty glyphs, 1000 units wide, ascent 800, descent 200.
function glyphlessTtf() {
  const be = (n, bytes) => Array.from({ length: bytes }, (_, i) => (n >>> ((bytes - 1 - i) * 8)) & 255);
  const u16 = (n) => be(n & 0xffff, 2), u32 = (n) => be(n >>> 0, 4);
  const nameStr = 'LassoOCR';
  const utf16 = [...nameStr].flatMap((c) => u16(c.charCodeAt(0)));
  const names = [1, 2, 4, 6].map((id) => ({ id, s: id === 2 ? [...'Regular'].flatMap((c) => u16(c.charCodeAt(0))) : utf16 }));
  let off = 0;
  const nameRecs = names.flatMap((n) => {
    const r = [...u16(3), ...u16(1), ...u16(0x409), ...u16(n.id), ...u16(n.s.length), ...u16(off)];
    off += n.s.length;
    return r;
  });
  const tables = {
    'OS/2': [
      ...u16(3), ...u16(500), ...u16(400), ...u16(5), ...u16(0), // version, avgCharWidth, weight, width, fsType
      ...u16(650), ...u16(700), ...u16(0), ...u16(140), ...u16(650), ...u16(700), ...u16(0), ...u16(480), // sub/superscript
      ...u16(50), ...u16(250), ...u16(0), // strikeout size/pos, family class
      ...new Array(10).fill(0), // panose
      ...u32(0), ...u32(0), ...u32(0), ...u32(0), ...[..."NONE"].map((c) => c.charCodeAt(0)),
      ...u16(0x40), ...u16(32), ...u16(32), // fsSelection REGULAR, first/last char
      ...u16(800), ...u16(0xffff & -200), ...u16(0), ...u16(800), ...u16(200), // typo asc/desc/gap, win asc/desc
      ...u32(1), ...u32(0), ...u16(700), ...u16(700), ...u16(0), ...u16(32), ...u16(0),
    ],
    cmap: [...u16(0), ...u16(1), ...u16(3), ...u16(1), ...u32(12),
      // format 4: space -> glyph 1, plus the closing 0xFFFF segment
      ...u16(4), ...u16(32), ...u16(0), ...u16(4), ...u16(4), ...u16(1), ...u16(0),
      ...u16(32), ...u16(0xffff), ...u16(0), ...u16(32), ...u16(0xffff), ...u16(0xffff & -31), ...u16(1), ...u16(0), ...u16(0)],
    glyf: [0, 0, 0, 0],
    head: [...u32(0x10000), ...u32(0x10000), ...u32(0), ...u32(0x5f0f3cf5), ...u16(0x000b), ...u16(1000),
      ...u32(0), ...u32(0), ...u32(0), ...u32(0), ...u16(0), ...u16(0xffff & -200), ...u16(1000), ...u16(800),
      ...u16(0), ...u16(3), ...u16(2), ...u16(0), ...u16(0)],
    hhea: [...u32(0x10000), ...u16(800), ...u16(0xffff & -200), ...u16(0), ...u16(1000), ...u16(0), ...u16(0), ...u16(1000),
      ...u16(1), ...u16(0), ...u16(0), 0, 0, 0, 0, 0, 0, 0, 0, ...u16(0), ...u16(2)],
    hmtx: [...u16(1000), ...u16(0), ...u16(1000), ...u16(0)],
    loca: [...u16(0), ...u16(0), ...u16(0)],
    maxp: [...u32(0x10000), ...u16(2), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u16(2), ...new Array(16).fill(0)],
    name: [...u16(0), ...u16(names.length), ...u16(6 + names.length * 12), ...nameRecs, ...names.flatMap((n) => n.s)],
    post: [...u32(0x30000), ...u32(0), ...u16(0xffff & -100), ...u16(50), ...u32(0), ...u32(0), ...u32(0), ...u32(0), ...u32(0)],
  };
  const tags = Object.keys(tables).sort();
  const sum = (b) => {
    let s = 0;
    for (let i = 0; i < b.length; i += 4) s = (s + ((b[i] << 24) | ((b[i + 1] || 0) << 16) | ((b[i + 2] || 0) << 8) | (b[i + 3] || 0))) >>> 0;
    return s;
  };
  const n = tags.length;
  let p = 12 + 16 * n;
  const dir = [], body = [];
  for (const tag of tags) {
    const t = tables[tag];
    dir.push(...[...tag].map((c) => c.charCodeAt(0)), ...u32(sum(t)), ...u32(p), ...u32(t.length));
    const padded = [...t, ...new Array((4 - (t.length % 4)) % 4).fill(0)];
    body.push(...padded);
    p += padded.length;
  }
  const es = Math.floor(Math.log2(n));
  const bytes = new Uint8Array([...u32(0x10000), ...u16(n), ...u16(16 * 2 ** es), ...u16(es), ...u16(16 * n - 16 * 2 ** es), ...dir, ...body]);
  // head.checkSumAdjustment
  const headAt = 12 + 16 * tags.indexOf('head');
  const ho = (bytes[headAt + 8] << 24) | (bytes[headAt + 9] << 16) | (bytes[headAt + 10] << 8) | bytes[headAt + 11];
  bytes.set(u32((0xb1b0afba - sum(bytes)) >>> 0), ho + 8);
  return bytes;
}

// BMP codes map to themselves; `supp` (code -> code point) adds the characters past it
function toUnicodeCMap(supp = new Map()) {
  const hex = (v, n = 2) => v.toString(16).padStart(n, '0').toUpperCase();
  const ranges = [];
  for (let hi = 0; hi < 256; hi++) if (hi < 0xd8 || hi > 0xdf) ranges.push(`<${hex(hi)}00> <${hex(hi)}FF> <${hex(hi)}00>`);
  const chars = [...supp].map(([code, cp]) => {
    const v = cp - 0x10000;
    return `<${hex(code, 4)}> <${hex(0xd800 + (v >> 10), 4)}${hex(0xdc00 + (v & 0x3ff), 4)}>`;
  });
  let blocks = '';
  for (let i = 0; i < ranges.length; i += 100) {
    const b = ranges.slice(i, i + 100);
    blocks += `${b.length} beginbfrange\n${b.join('\n')}\nendbfrange\n`;
  }
  for (let i = 0; i < chars.length; i += 100) {
    const b = chars.slice(i, i + 100);
    blocks += `${b.length} beginbfchar\n${b.join('\n')}\nendbfchar\n`;
  }
  return `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
${blocks}endcmap
CMapName currentdict /CMap defineresource pop
end
end
`;
}

// The font for one saved file: { ref, toUni (ref, rewritten as `supp` grows), supp }
function glyphlessFont(out) {
  const c = out.context;
  const ttf = glyphlessTtf();
  const file = c.flateStream(ttf, { Length1: ttf.length });
  const desc = c.obj({
    Type: 'FontDescriptor', FontName: 'LassoOCR', Flags: 4, FontBBox: [0, -200, 1000, 800], ItalicAngle: 0,
    Ascent: 800, Descent: -200, CapHeight: 700, StemV: 80, FontFile2: c.register(file),
  });
  const gids = new Uint8Array(131072);
  for (let i = 1; i < gids.length; i += 2) gids[i] = 1; // every code -> glyph 1
  const cid = c.obj({
    Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'LassoOCR',
    CIDSystemInfo: c.obj({ Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 }),
    FontDescriptor: c.register(desc), DW: 1000, CIDToGIDMap: c.register(c.flateStream(gids)),
  });
  const toUni = c.register(c.flateStream(toUnicodeCMap()));
  const ref = c.register(c.obj({
    Type: 'Font', Subtype: 'Type0', BaseFont: 'LassoOCR', Encoding: 'Identity-H',
    DescendantFonts: [c.register(cid)], ToUnicode: toUni,
  }));
  return { ref, toUni, supp: new Map(), codes: new Map(), grew: false };
}

// a string as codes (hex) for `font`: BMP characters as themselves, others as a
// code from the surrogate range (2048 of them per file; past that U+FFFD)
function encode(s, font) {
  let h = '', n = 0;
  for (const ch of s) {
    let cp = ch.codePointAt(0);
    if (cp > 0xffff) {
      let code = font.codes.get(cp);
      if (code == null && font.codes.size < 2048) {
        code = 0xd800 + font.codes.size;
        font.codes.set(cp, code);
        font.supp.set(code, cp);
        font.grew = true;
      }
      cp = code ?? 0xfffd;
    } else if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
    h += cp.toString(16).padStart(4, '0');
    n++;
  }
  return { hex: `<${h}>`, n };
}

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
      const { hex, n } = encode(w.text, font);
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
// The OCR stream must start from the page's initial graphics state whatever the page's
// content leaves behind (an unmatched q, extra Q, a cm after the last Q, an open BT).
// The content itself isn't rewritten: the page gets a new /Contents array (never a
// shared one) of [enough q] + its own streams + [ET if left open, the matching Q] +
// ours. "Enough" counts the deepest unmatched Q the content has, so its excess Q
// only ever pop our own q, never the initial state.
const latin1 = (b) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return s;
};
const bytesOf = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
const SHOWS = new Set(['Tj', 'TJ', "'", '"']);

function contentList(out, pg) {
  const ctx = out.context;
  const refs = pg.node.get(PDFName.of('Contents'));
  const arr = ctx.lookup(refs);
  return arr instanceof PDFArray ? arr.asArray() : refs ? [refs] : [];
}
// the page content as one string, or null if a stream can't be decoded
function contentText(out, pg) {
  try {
    return contentList(out, pg).map((r) => {
      const st = out.context.lookup(r);
      // (streams the exporter itself added this time are pdf-lib's own, not parsed raw ones)
      return latin1(st instanceof PDFRawStream ? decodePDFRawStream(st).decode() : st.getUnencodedContents());
    }).join('\n');
  } catch {
    return null;
  }
}
// The page's own content as Save sees it: how many text-shows, how often each XObject is
// drawn, whether there's an inline image (null: can't read it)
// the XObject name of a Do operator's source span, comments between them allowed (the
// worker's tokenizer, which decides eligibility, reads them the same way)
const doName = (src) => /\/([^\s/[\]()<>{}%]+)\s*Do$/.exec(src.replace(/%[^\r\n]*/g, ' '))?.[1];
export function pageInfo(out, pg) {
  const s = contentText(out, pg);
  if (s == null) return null;
  const ops = contentOps(s), dos = new Map();
  for (const o of ops) {
    if (o.op !== 'Do') continue;
    const name = doName(s.slice(o.start, o.end));
    if (name) dos.set(name, (dos.get(name) || 0) + 1);
  }
  return { shows: ops.filter((o) => SHOWS.has(o.op)).length, dos, inline: ops.some((o) => o.op === 'BI' || o.op === 'ID') };
}

// Make room for ours: returns false when the content can't be read (nothing is written).
// With `strip` (Redo, checked by the caller), the page's text-show operators and the
// `Do` of each form in `drop` go whole; every other operator stays as it is. Content
// with an inline image is wrapped for the worst case (its data can hold bytes that look
// like q and Q): one q for every Q, and as many Q after as there are q.
function prepare(out, pg, strip, drop = []) {
  const ctx = out.context;
  let s = contentText(out, pg);
  if (s == null) return false;
  let ops = contentOps(s);
  let list = contentList(out, pg);
  if (strip) {
    const parts = [];
    let last = 0;
    for (const o of ops) {
      const gone = SHOWS.has(o.op) || (o.op === 'Do' && drop.includes(doName(s.slice(o.start, o.end))));
      if (gone) parts.push(s.slice(last, o.start)), (last = o.end);
    }
    parts.push(s.slice(last));
    s = parts.join('');
    ops = contentOps(s);
    list = [ctx.register(ctx.flateStream(bytesOf(s)))];
  }
  let depth = 0, low = 0, inText = false;
  const inline = ops.some((o) => o.op === 'BI' || o.op === 'ID');
  const qs = ops.filter((o) => o.op === 'q').length, Qs = ops.filter((o) => o.op === 'Q').length;
  for (const o of ops) {
    if (o.op === 'q') depth++;
    else if (o.op === 'Q') low = Math.min(low, --depth);
    else if (o.op === 'BT') inText = true;
    else if (o.op === 'ET') inText = false;
  }
  const lead = inline ? 1 + Qs : 1 - low; // q's ahead of the content: never all popped by it
  const tail = inline ? lead + qs : lead + depth;
  const before = ctx.register(ctx.flateStream('q\n'.repeat(lead)));
  const after = ctx.register(ctx.flateStream(`\n${inText ? 'ET\n' : ''}${'Q\n'.repeat(tail)}`));
  pg.node.set(PDFName.of('Contents'), ctx.obj([before, ...list, after]));
  return true;
}

// Write `lines` (OCR lines, page units) on output page `pg` (registerPageExportHook:
// `toPdf` maps page units to that page's PDF space). `strip`: Redo, the page's own
// (invisible) text-shows and the `Do` of the forms in `drop` go first.
export function writeOcrLayer({ out, pg, fontCache, toPdf, lines, strip = false, drop = [] }) {
  const has = lines.some((l) => l.words.length);
  if (!has && !strip) return;
  if (!prepare(out, pg, strip, drop) || !has) return;
  let font = fontCache.get('lasso-ocr');
  if (!font) fontCache.set('lasso-ocr', (font = glyphlessFont(out)));
  const name = String(pg.node.newFontDictionary('LsOcr', font.ref));
  const ops = ocrOps({ lines }, toPdf, name, font);
  if (ops) pg.node.addContentStream(out.context.register(out.context.flateStream(ops)));
  if (font.grew) {
    out.context.assign(font.toUni, out.context.flateStream(toUnicodeCMap(font.supp)));
    font.grew = false;
  }
}
