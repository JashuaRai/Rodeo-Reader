// A glyphless font for invisible text layers (the text under text saved as a
// picture, and the OCR layer): a Type0 / Identity-H font whose codes are UTF-16
// units with an identity ToUnicode map, so any BMP text copies and searches
// exactly; characters past the BMP get codes from the surrogate range (unused
// by that map) that ToUnicode maps to their surrogate pairs. Every glyph is
// empty and 1 em wide; the font spans -0.2..0.8 em. One per saved file, kept
// in the export's shared fontCache (key 'lasso:glyphless'); call
// finishGlyphless before saving so ToUnicode covers what was written.
// (After the OCR branch's ocrlayer.js, which can switch to this.)
import { PDFString } from '../vendor/pdf-lib.mjs';

// A minimal TrueType font: two empty glyphs, 1000 units wide, ascent 800, descent 200.
function glyphlessTtf() {
  const be = (n, bytes) => Array.from({ length: bytes }, (_, i) => (n >>> ((bytes - 1 - i) * 8)) & 255);
  const u16 = (n) => be(n & 0xffff, 2), u32 = (n) => be(n >>> 0, 4);
  const nameStr = 'LassoGlyphless';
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

// The file's glyphless font: { ref, encode(text) -> { hex, n } } (n codes).
export function glyphlessFont(out, fontCache) {
  let f = fontCache.get('lasso:glyphless');
  if (f) return f;
  const c = out.context;
  const ttf = glyphlessTtf();
  const file = c.flateStream(ttf, { Length1: ttf.length });
  const desc = c.obj({
    Type: 'FontDescriptor', FontName: 'LassoGlyphless', Flags: 4, FontBBox: [0, -200, 1000, 800], ItalicAngle: 0,
    Ascent: 800, Descent: -200, CapHeight: 700, StemV: 80, FontFile2: c.register(file),
  });
  const gids = new Uint8Array(131072);
  for (let i = 1; i < gids.length; i += 2) gids[i] = 1; // every code -> glyph 1
  const cid = c.obj({
    Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'LassoGlyphless',
    CIDSystemInfo: c.obj({ Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 }),
    FontDescriptor: c.register(desc), DW: 1000, CIDToGIDMap: c.register(c.flateStream(gids)),
  });
  const toUni = c.nextRef();
  const ref = c.register(c.obj({
    Type: 'Font', Subtype: 'Type0', BaseFont: 'LassoGlyphless', Encoding: 'Identity-H',
    DescendantFonts: [c.register(cid)], ToUnicode: toUni,
  }));
  const supp = new Map(), codes = new Map();
  f = {
    ref, toUni, supp,
    // BMP characters as themselves, others as a code from the surrogate range
    // (2048 per file; past that U+FFFD)
    encode(s) {
      let h = '', n = 0;
      for (const ch of s) {
        let cp = ch.codePointAt(0);
        if (cp > 0xffff) {
          let code = codes.get(cp);
          if (code == null && codes.size < 2048) {
            code = 0xd800 + codes.size;
            codes.set(cp, code);
            supp.set(code, cp);
          }
          cp = code ?? 0xfffd;
        } else if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
        h += cp.toString(16).padStart(4, '0');
        n++;
      }
      return { hex: `<${h}>`, n };
    },
  };
  fontCache.set('lasso:glyphless', f);
  return f;
}

// Write the glyphless font's ToUnicode (if the file has one) for what it holds.
export function finishGlyphless(out, fontCache) {
  const f = fontCache.get('lasso:glyphless');
  if (f) out.context.assign(f.toUni, out.context.flateStream(toUnicodeCMap(f.supp)));
}

// Text in the order a page shows it, for an invisible layer laid out left to
// right: runs of right-to-left letters (with the spaces and punctuation
// between them) reversed, numbers inside them kept in reading order. Text
// with explicit bidi controls is left as typed (its order is the writer's).
const RTL = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}\u200f]/u;
const LTR = /[\p{L}\p{M}]/u;
export function visualOrder(s) {
  if (!RTL.test(s) || /\p{Bidi_Control}/u.test(s.replace(/\u200f/g, ''))) return s;
  const cl = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)].map((x) => x.segment);
  const kind = (g) => (RTL.test(g) ? 'R' : /\p{N}/u.test(g) ? 'N' : LTR.test(g) ? 'L' : 'X');
  const out = [];
  for (let i = 0; i < cl.length;) {
    if (kind(cl[i]) !== 'R') { out.push(cl[i++]); continue; }
    // the run: R, then anything but L, ending at the last R
    let j = i, end = i;
    while (j < cl.length && kind(cl[j]) !== 'L') { if (kind(cl[j]) === 'R') end = j; j++; }
    const run = cl.slice(i, end + 1);
    // reversed, with each number kept in order
    const parts = [];
    for (let k = 0; k < run.length;) {
      if (kind(run[k]) === 'N') { let m = k; while (m < run.length && kind(run[m]) === 'N') m++; parts.push(run.slice(k, m).join('')); k = m; } else parts.push(run[k++]);
    }
    out.push(...parts.reverse());
    i = end + 1;
  }
  return out.join('');
}
