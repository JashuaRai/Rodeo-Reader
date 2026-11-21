// Text objects written as real PDF text: the glyphs the screen draws, from the
// same font files, at the positions layoutText and the canvas give them, in
// embedded subset fonts (Type0, Identity-H, CFF in OpenType) with a ToUnicode
// map, so the saved page is crisp, small, and copy/search return what was typed.
//
// Which font file each character uses is resolved the way Chromium resolves
// the run's CSS font stack: the first family that has a glyph for it.
//   'lsr-…'  the document's own embedded font, rebuilt by fonts.js (same glyphs)
//   'lsx-…'  an installed face by PostScript/full name (main/fonts.js, lsfont)
//   Carlito / Caladea: the bundled files in renderer/fonts
//   any other family: the installed face CoreText picks for it; serif,
//   sans-serif and monospace are Times, Helvetica and Courier
//   nothing in the stack: the system fallback font for that character
// A missing bold or italic face is synthesized like the browser does it
// (stroke the outline; shear by 1/4).
//
// textObjectOps returns null when the object has to stay a picture: scan text
// (grain, blur, 1-bit), complex scripts or combining marks (the browser shapes
// them; this writer places one glyph per character), and fonts that can't be
// embedded (fsType restricted / bitmap-only / no-subsetting, or no outline
// for a visible character, e.g. color emoji).
import * as opentype from '../vendor/opentype.mjs';
import { PDFName, PDFString } from '../vendor/pdf-lib.mjs';
import { layoutText } from './render.js';
import { measure, appFamilies } from './fonts.js';

const N = (k) => PDFName.of(k);
const num = (v) => String(+(+v).toFixed(4));
const GENERIC = { serif: 'Times', 'sans-serif': 'Helvetica', monospace: 'Courier' };
const BUNDLED = new Set(['Carlito', 'Caladea']);
// scripts the browser shapes (joining, reordering, marks): left as pictures
const COMPLEX = /[\p{M}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Thai}\p{Script=Lao}\p{Script=Tibetan}\p{Script=Myanmar}\p{Script=Khmer}\p{Script=Mongolian}‌‍]/u;
const INK = /[\p{L}\p{N}\p{P}\p{S}]/u;

// '"lsr-p1-F1", "Times New Roman", serif' -> ['lsr-p1-F1', 'Times New Roman', 'serif']
export function cssFamilies(css) {
  return (String(css || '').match(/"[^"]*"|'[^']*'|[^,]+/g) || []).map((f) => f.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
}

const toAB = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
const parsed = new Map(); // ps -> opentype.Font
// (font.bitmap: the face draws color or bitmap glyphs, which the outlines
// opentype.js sees are only placeholders for)
function parseOnce(ps, bytes) {
  if (!parsed.has(ps)) {
    const font = opentype.parse(toAB(bytes));
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = v.getUint16(4), tags = new Set();
    for (let i = 0; i < n; i++) tags.add(String.fromCharCode(...bytes.subarray(12 + 16 * i, 16 + 16 * i)));
    // color glyphs, or bitmaps without outlines (strikes next to outlines are fine)
    font.bitmap = ['sbix', 'CBDT', 'COLR', 'SVG '].some((k) => tags.has(k)) || !['glyf', 'CFF ', 'CFF2'].some((k) => tags.has(k));
    parsed.set(ps, font);
  }
  return parsed.get(ps);
}

// face: { key, font, ps, bold, italic (the face's own), fsType, system }
const faces = new Map();
function face(fam, bold, italic) {
  const k = `${fam}|${bold}|${italic}`;
  if (!faces.has(k)) faces.set(k, loadFace(fam, bold, italic).catch((e) => (console.debug('font load failed', fam, e), null)));
  return faces.get(k);
}
async function loadFace(fam, bold, italic) {
  if (fam.startsWith('\u0000')) {
    const info = await window.host.feat('font-name', fam.slice(1));
    if (!info?.bytes) return null;
    const font = parseOnce(info.ps, info.bytes);
    return { key: info.ps, font, ps: info.ps, bold: info.bold, italic: info.italic, fsType: font.tables.os2?.fsType ?? 0, system: true };
  }
  const own = appFamilies.get(fam);
  if (own?.font) {
    const ps = own.ps || own.font.getEnglishName('postScriptName') || fam;
    return { key: fam, font: own.font, ps, bold: own.bold, italic: own.italic, fsType: own.fsType || 0 };
  }
  if (BUNDLED.has(fam)) {
    const style = bold ? (italic ? 'BoldItalic' : 'Bold') : italic ? 'Italic' : 'Regular';
    const res = await fetch(`fonts/${fam}-${style}.ttf`);
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    const ps = `${fam}-${style}`;
    const font = parseOnce(ps, bytes);
    return { key: ps, font, ps, bold, italic, fsType: font.tables.os2?.fsType ?? 0 };
  }
  if (fam.startsWith('lsx-') && !own) return null; // never registered: the browser skips it too
  const info = own ? await window.host.feat('font-name', own.name) : await window.host.feat('font-face', GENERIC[fam] || fam, bold, italic);
  if (!info?.bytes) return null;
  const font = parseOnce(info.ps, info.bytes);
  // a registered face's style is what it was registered as
  return { key: info.ps, font, ps: info.ps, bold: own ? own.bold : info.bold, italic: own ? own.italic : info.italic, fsType: font.tables.os2?.fsType ?? 0, system: true };
}
// the system fallback font, by PostScript name; base font + character -> its name
const fallbackPs = new Map();
const faceByName = (ps) => face('\u0000' + ps, false, false);

const embeddable = (f) => (f.fsType & 0x0f) !== 2 && !(f.fsType & 0x0300) && !f.font.bitmap;
const glyphOf = (f, ch) => f.font.charToGlyphIndex(ch) || 0;

// The run's characters, each with the face and glyph the browser draws it with.
async function resolveRun(r) {
  const st = r.style;
  const bold = (st.weight || 400) >= 600, italic = !!st.italic;
  const fams = cssFamilies(st.family);
  const stack = [];
  for (const fam of fams) {
    const f = await face(fam, bold, italic);
    if (f) stack.push(f);
  }
  const chars = [...r.text];
  // canvas draws ASCII whitespace as spaces
  const norm = chars.map((c) => (/^[\t\n\f\r]$/.test(c) ? ' ' : c));
  // what nothing in the stack has: the system fallback, one lsfont call per run
  const base = stack.find((s) => s.system)?.ps || 'Helvetica';
  const missing = [...new Set(norm.filter((ch) => !stack.some((s) => glyphOf(s, ch)) && !fallbackPs.has(base + ch)))];
  if (missing.length) {
    const ps = (await window.host.feat('font-fallback', base, missing.join(''))) || [];
    let u = 0;
    for (const ch of missing) (fallbackPs.set(base + ch, ps[u] || null), (u += ch.length));
  }
  const out = [];
  for (const [i, c] of chars.entries()) {
    const ch = norm[i];
    let f = stack.find((s) => glyphOf(s, ch));
    if (!f) {
      const ps = fallbackPs.get(base + ch);
      f = ps ? await faceByName(ps) : null;
      if (!f || !glyphOf(f, ch)) {
        if (INK.test(ch)) return null;
        out.push({ c, ch, f: null });
        continue;
      }
    }
    out.push({ c, ch, f, gid: glyphOf(f, ch), synthBold: bold && !f.bold, synthItalic: italic && !f.italic });
  }
  return out;
}

// Pen position of each character, from the canvas measurements layoutText uses
// (kerning included), plus letter and word spacing as the canvas adds them.
// ponytail: measures every prefix (O(n²) per run); runs are one line long
function penPositions(r) {
  const chars = [...r.text], st = r.style;
  const xs = [];
  let spaces = 0, prefix = '';
  for (let i = 0; i < chars.length; i++) {
    prefix += chars[i];
    const x = i ? measure(prefix, st) - measure(chars[i], st) : 0;
    xs.push(x + (st.spacing || 0) * i + (st.wordSpacing || 0) * spaces);
    if (chars[i] === ' ') spaces++;
  }
  return xs;
}

function rgb(color) {
  const c = String(color || '#000');
  let m = c.match(/^#([0-9a-f]{3})$/i);
  if (m) return [...m[1]].map((h) => parseInt(h + h, 16) / 255);
  m = c.match(/^#([0-9a-f]{6})/i);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255);
  m = c.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  if (m) return [m[1], m[2], m[3]].map((v) => +v / 255);
  return [0, 0, 0];
}

// Skia's fake bold: the outline grows by an interpolated share of the size
// (1/24 at 9 px and below, 1/32 at 36 and above), stroked and filled.
const fakeBoldWidth = (size) => size * (size <= 9 ? 1 / 24 : size >= 36 ? 1 / 32 : 1 / 24 + ((size - 9) / 27) * (1 / 32 - 1 / 24));

const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');
const utf16hex = (s) => {
  let h = '';
  for (let i = 0; i < s.length; i++) h += hex4(s.charCodeAt(i));
  return h;
};

// One writer per export: fonts are shared by every page and embedded, as
// subsets, at the end (finish).
export function textWriter(out) {
  const fonts = new Map(); // face key -> { face, ref, codes: Map, list: [{ gid, uni }] }
  const pageNames = new WeakMap(); // page node -> Map(font entry | 'gs'+a -> resource name)
  const resName = (pg, key, make) => {
    let m = pageNames.get(pg.node);
    if (!m) pageNames.set(pg.node, (m = new Map()));
    if (!m.has(key)) m.set(key, make());
    return m.get(key);
  };
  const fontEntry = (f) => {
    if (!fonts.has(f.key)) fonts.set(f.key, { face: f, ref: out.context.nextRef(), codes: new Map(), list: [] });
    return fonts.get(f.key);
  };
  const codeFor = (e, gid, uni) => {
    const k = gid + '|' + uni;
    if (!e.codes.has(k)) {
      e.list.push({ gid, uni });
      e.codes.set(k, e.list.length); // code = glyph index in the subset (0 is .notdef)
    }
    return e.codes.get(k);
  };

  // Content-stream operators that draw text object `o` on output page `pg`
  // (page units -> PDF by `toPdf`), or null if it must be saved as a picture.
  async function textObjectOps(pg, page, o, toPdf) {
    if (o.kind !== 'text' || o.rasterScale || o.texture || o.bilevel || o.softness > 0) return null;
    const lay = layoutText(o);
    const lines = [];
    for (const ln of lay.lines) {
      const runs = [];
      for (const r of ln.runs) {
        if (!r.text) continue;
        if (COMPLEX.test(r.text)) return null;
        const chars = await resolveRun(r);
        if (!chars) return null;
        for (const c of chars) if (c.f && (!embeddable(c.f) || (INK.test(c.ch) && !c.f.font.glyphs.get(c.gid)?.path?.commands?.length))) return null;
        runs.push({ r, chars, xs: penPositions(r) });
      }
      lines.push({ ln, runs });
    }
    // the object's frame: page units, rotated about its center, y up
    const a = ((o.rot || 0) * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
    const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
    const U = (x, y) => toPdf(cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos);
    const O = U(0, 0), X = U(1, 0), Y = U(0, 1);
    let ops = `q ${[X[0] - O[0], X[1] - O[1], O[0] - Y[0], O[1] - Y[1], O[0], O[1]].map(num).join(' ')} cm\n`;
    const alpha = Math.max(0, Math.min(1, o.opacity ?? 1));
    if (alpha < 1) {
      const gs = resName(pg, 'gs' + alpha, () => String(pg.node.newExtGState('LsGS', out.context.obj({ Type: 'ExtGState', ca: alpha, CA: alpha }))));
      ops += `${gs} gs\n`;
    }
    for (const { ln, runs } of lines) {
      for (const { r, chars, xs } of runs) {
        const st = r.style, size = st.size;
        const col = rgb(st.color).map(num).join(' ');
        const x0 = ln.x + r.x, base = ln.baseline;
        // runs of characters sharing a face (and its synthesized style)
        const segs = [];
        chars.forEach((c, i) => {
          if (!c.f) return;
          const last = segs[segs.length - 1];
          if (last && last.f === c.f && last.synthBold === c.synthBold && last.synthItalic === c.synthItalic && last.end === i) last.end = i + 1, last.items.push(i);
          else segs.push({ f: c.f, synthBold: c.synthBold, synthItalic: c.synthItalic, start: i, end: i + 1, items: [i] });
        });
        let body = '';
        for (const sg of segs) {
          const e = fontEntry(sg.f);
          const name = resName(pg, e, () => String(pg.node.newFontDictionary('LsF', e.ref)));
          const upm = sg.f.font.unitsPerEm || 1000;
          const stroke = (st.stroke > 0 ? st.stroke : 0) + (sg.synthBold ? fakeBoldWidth(size) : 0);
          body += `BT ${name} ${num(size)} Tf ${stroke ? `2 Tr ${num(stroke)} w 10 M 0 j ` : '0 Tr '}`;
          body += `1 0 ${sg.synthItalic ? '0.25' : '0'} 1 ${num(x0 + xs[sg.start])} ${num(-base)} Tm [`;
          for (const [k, i] of sg.items.entries()) {
            const c = chars[i];
            const code = codeFor(e, c.gid, c.c);
            const adv = (sg.f.font.glyphs.get(c.gid)?.advanceWidth ?? 0) / upm;
            body += `<${hex4(code)}>`;
            const next = sg.items[k + 1];
            if (next != null) {
              const gap = xs[next] - xs[i] - adv * size;
              const tj = (-gap / size) * 1000;
              if (Math.abs(tj) > 0.0005) body += num(tj);
            }
          }
          body += '] TJ ET\n';
          e.widths ||= new Map();
          for (const i of sg.items) e.widths.set(codeFor(e, chars[i].gid, chars[i].c), (sg.f.font.glyphs.get(chars[i].gid)?.advanceWidth ?? 0) * 1000 / upm);
        }
        if (body) ops += `${col} rg ${col} RG\n${body}`;
        if (st.underline) {
          const t = Math.max(0.5, size * 0.06), y = base + size * 0.12;
          ops += `${col} rg ${num(x0)} ${num(-(y + t))} ${num(r.w)} ${num(t)} re f\n`;
        }
      }
    }
    return ops + 'Q\n';
  }

  // Embed every font used, each as a subset of the glyphs the pages show.
  function finish() {
    const ctx = out.context;
    for (const e of fonts.values()) {
      if (!e.list.length) continue;
      const src = e.face.font, upm = src.unitsPerEm || 1000;
      const g0 = src.glyphs.get(0);
      const glyphs = [new opentype.Glyph({ name: '.notdef', advanceWidth: g0?.advanceWidth ?? upm / 2, path: g0?.path || new opentype.Path() })];
      e.list.forEach(({ gid, uni }, k) => {
        const g = src.glyphs.get(gid);
        glyphs.push(new opentype.Glyph({ name: 'g' + (k + 1), unicode: uni.codePointAt(0), advanceWidth: g.advanceWidth, path: g.path }));
      });
      const ps = (e.face.ps || 'Font').replace(/[^\x21-\x7e]|[[\]()<>{}/%]/g, '');
      let asc = src.ascender, desc = src.descender;
      if (!(asc > 0)) asc = upm * 0.8;
      if (!(desc < 0)) desc = -upm * 0.2;
      const sub = new opentype.Font({ familyName: ps, styleName: 'Regular', postScriptName: ps, unitsPerEm: upm, ascender: asc, descender: desc, glyphs });
      const bytes = new Uint8Array(sub.toArrayBuffer());
      // subset tag from the glyph list, so the same subset gets the same name
      let h = 2166136261;
      for (const { gid, uni } of e.list) for (const v of [gid, ...[...uni].map((c) => c.codePointAt(0))]) h = Math.imul(h ^ v, 16777619);
      let tag = '';
      for (let i = 0; i < 6; i++) tag += String.fromCharCode(65 + ((h >>> (i * 5)) & 31) % 26);
      const name = `${tag}+${ps}`;
      const k = 1000 / upm;
      let bb = [Infinity, Infinity, -Infinity, -Infinity];
      for (const g of glyphs) {
        const b = g.path.getBoundingBox();
        if (!g.path.commands.length) continue;
        bb = [Math.min(bb[0], b.x1), Math.min(bb[1], b.y1), Math.max(bb[2], b.x2), Math.max(bb[3], b.y2)];
      }
      if (!isFinite(bb[0])) bb = [0, desc, upm, asc];
      const os2 = src.tables.os2 || {};
      const italic = e.face.italic || (src.tables.post?.italicAngle ?? 0) !== 0;
      const serif = /Times|Georgia|Caladea|Palatino|Baskerville|Didot|Hoefler|Garamond|Serif|Roman|Cambria|Minion/i.test(ps) && !/Sans/i.test(ps);
      const fixed = !!src.tables.post?.isFixedPitch;
      const file = ctx.flateStream(bytes, { Subtype: 'OpenType' });
      const desc0 = ctx.obj({
        Type: 'FontDescriptor', FontName: name,
        Flags: 4 | (fixed ? 1 : 0) | (serif ? 2 : 0) | (italic ? 64 : 0),
        FontBBox: bb.map((v) => Math.round(v * k)),
        ItalicAngle: src.tables.post?.italicAngle ?? 0,
        Ascent: Math.round(asc * k), Descent: Math.round(desc * k),
        CapHeight: Math.round((os2.sCapHeight || asc * 0.7) * k),
        StemV: e.face.bold ? 120 : 80,
        ...(e.face.bold ? { FontWeight: 700 } : {}),
        FontFile3: ctx.register(file),
      });
      const widths = [];
      for (let c = 1; c <= e.list.length; c++) widths.push(+(e.widths?.get(c) ?? 0).toFixed(3));
      const cid = ctx.obj({
        Type: 'Font', Subtype: 'CIDFontType0', BaseFont: name,
        CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 },
        FontDescriptor: ctx.register(desc0),
        DW: 0,
        W: [1, widths],
      });
      let cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';
      for (let i = 0; i < e.list.length; i += 100) {
        const part = e.list.slice(i, i + 100);
        cmap += `${part.length} beginbfchar\n` + part.map(({ uni }, j) => `<${hex4(i + j + 1)}> <${utf16hex(uni === '\t' || uni === '\n' ? ' ' : uni)}>`).join('\n') + '\nendbfchar\n';
      }
      cmap += 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
      ctx.assign(e.ref, ctx.obj({
        Type: 'Font', Subtype: 'Type0', BaseFont: name, Encoding: 'Identity-H',
        DescendantFonts: [ctx.register(cid)],
        ToUnicode: ctx.register(ctx.flateStream(cmap)),
      }));
    }
  }
  return { textObjectOps, finish };
}

export const _test = { cssFamilies, resolveRun, penPositions };
