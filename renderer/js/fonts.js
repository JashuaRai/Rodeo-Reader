// Font matching: rebuild embedded PDF fonts with real Unicode cmaps, find
// installed equivalents, and match scanned text against candidate fonts.
import * as opentype from '../vendor/opentype.mjs';
import { fontObject, glyphMaps, OPS, withPage, sourceBytes } from './pdfengine.js';
import { makeCanvas, ctxOf } from './raster.js';
import { PDFDict, PDFName, PDFStream, PDFArray, PDFNumber, decodePDFRawStream } from '../vendor/pdf-lib.mjs';
import { loadShared } from './pdfsource.js';
import { SCRIPT_FONTS } from './signature.js';

// The embedding flags and name records of a PDF's own embedded font, read from
// the font program in the file (pdf.js rebuilds embedded fonts and zeroes
// those). The font is the resource the page's text uses (fontResources), not
// whatever font has its name: two fonts may share a name and not their flags.
// When which one can't be told, the strictest flags of any font with that
// name in the file.
const N = (k) => PDFName.of(k);
const restrictive = (fs) => ((fs & 2) && !(fs & 12)) || !!(fs & 0x300);
export async function originalFontInfo(page, loadedName) {
  if (page.source?.type !== 'pdf' || !loadedName) return null;
  // (the answer is kept, not the parsed file it came from: that goes a little later)
  page._fontInfos ||= new Map();
  if (!page._fontInfos.has(loadedName)) page._fontInfos.set(loadedName, fontInfoOf(page, loadedName));
  return page._fontInfos.get(loadedName);
}
async function fontInfoOf(page, loadedName) {
  const parse = parsedSource(page.source);
  const refs = await (page._fontResources ||= readFontResources(page, parse).catch(() => null));
  if (!refs) return null;
  const doc = await parse.doc, ref = refs.get(loadedName);
  if (ref) return fontFileInfo(doc, doc.context.lookup(ref));
  const name = fontObject(page.pdfPage, loadedName)?.name;
  parse.fonts ||= [...doc.context.enumerateIndirectObjects()].map(([, o]) => o).filter((o) => o instanceof PDFDict && o.get(N('Type')) === N('Font'));
  const infos = parse.fonts.filter((f) => baseName(f) === name).map((f) => fontFileInfo(doc, f)).filter(Boolean);
  return infos.find((i) => restrictive(i.fsType)) || infos[0] || null;
}
const baseName = (f) => String(f.get(N('BaseFont')) ?? '').replace(/^\//, '');

// For a page: which font object each pdf.js font of it is. Every text-show
// operator is found twice, in the order pdf.js paints, scope by scope (the
// page; each form it paints, soft-mask groups included, numbered as
// textOpBoxes numbers them): in pdf.js's operator list, with the font
// pdf.js uses there, and in the page's content (streams joined as pdf.js
// joins them, back to back), with the font object its Tf names in the
// resources of that scope. Where a scope has as many shows both ways, they
// pair up; a pdf.js font paired with two objects, or never paired, isn't
// known (originalFontInfo then takes the strictest same-named font).
// One parse of the file for all of its pages' fonts (it was one per page edited), kept for a good
// while after the last page asked: a 1241-page packet of 400,000 objects takes seconds to parse and
// 0.4 GB of heap, so the last two files' only. Pages keep font references and the embedding answers.
const KEEP_PARSE = 15 * 60000, MAX_PARSES = 2;
let recentParses = []; // WeakRefs of the pdfs, last used first
const parses = new WeakMap(); // pdf -> parse and per-page resource lookups
function parsedSource(source) {
  const pdf = source.pdf;
  let p = parses.get(pdf);
  if (!p) {
    p = { doc: sourceBytes(source).then(loadShared), timer: 0 };
    parses.set(pdf, p);
    p.doc.catch(() => {
      clearTimeout(p.timer);
      if (parses.get(pdf) === p) parses.delete(pdf);
    });
  }
  recentParses = [new WeakRef(pdf), ...recentParses.filter((r) => r.deref() && r.deref() !== pdf)];
  for (const r of recentParses.splice(MAX_PARSES)) {
    clearTimeout(parses.get(r.deref())?.timer);
    parses.delete(r.deref());
  }
  clearTimeout(p.timer);
  p.timer = setTimeout(expireParse, KEEP_PARSE, new WeakRef(pdf));
  return p;
}
function expireParse(ref) {
  const pdf = ref.deref();
  if (pdf) parses.delete(pdf);
}
async function readFontResources(page, parse) {
  const { contentOps } = await import('./exporter.js');
  const { FORM_DEPTH } = await import('./pdfengine.js');
  const doc = await parse.doc;
  const node = doc.getPages()[page.index]?.node;
  if (!node) return null;
  const ctx = doc.context;
  const look = (v) => (v instanceof PDFDict || v instanceof PDFStream || v instanceof PDFArray ? v : v ? ctx.lookup(v) : null);
  const text = (st) => {
    const b = decodePDFRawStream(st).decode();
    let out = '';
    for (let i = 0; i < b.length; i += 0x8000) out += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return out;
  };
  const name = (src) => src.match(/^\s*\/([^\s/<>\[\]()%{}]+)/)?.[1]?.replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  // the content's shows: scope -> [font ref | null per show]
  const ours = [[]];
  let forms = 0;
  const walk = (s, res, scope, depth, font, seen) => {
    const fonts = look(res?.get(N('Font'))), xo = look(res?.get(N('XObject'))), gs = look(res?.get(N('ExtGState')));
    const stack = [];
    const form = (st, parentRes) => {
      if (!(st instanceof PDFStream) || seen.has(st)) return;
      const d = depth + 1;
      let k = -2; // (deeper than Save numbers forms: not counted, as in textOpBoxes)
      if (d <= FORM_DEPTH && scope !== -2) k = forms++, (ours[k + 1] = []);
      try {
        walk(text(st), look(st.dict.get(N('Resources'))) || parentRes, k, d, font, new Set([...seen, st]));
      } catch {
        if (k >= -1) ours[k + 1] = null; // (unreadable: that scope can't be paired)
      }
    };
    for (const o of contentOps(s)) {
      const src = s.slice(o.start, o.end);
      if (o.op === 'q') stack.push(font);
      else if (o.op === 'Q') font = stack.length ? stack.pop() : font;
      else if (o.op === 'Tf') {
        const r = fonts?.get(N(name(src) || ''));
        font = r && !(r instanceof PDFDict) ? r : null;
      } else if (o.op === 'gs') {
        const g = look(gs?.get(N(name(src) || '')));
        if (!(g instanceof PDFDict)) continue;
        // a soft mask's group is painted (as a form) where the gs is
        const sm = look(g.get(N('SMask')));
        if (sm instanceof PDFDict) form(look(sm.get(N('G'))), res);
        const f = look(g.get(N('Font')));
        if (f instanceof PDFArray && f.size()) font = f.get(0);
      } else if (o.op === 'Do') {
        const x = look(xo?.get(N(name(src) || '')));
        if (x instanceof PDFStream && x.dict.get(N('Subtype')) === N('Form')) form(x, res);
      } else if (o.op === 'Tj' || o.op === 'TJ' || o.op === "'" || o.op === '"') {
        if (scope >= -1 && ours[scope + 1]) ours[scope + 1].push(font);
      }
    }
  };
  const contents = look(node.get(N('Contents')));
  const streams = contents instanceof PDFArray ? contents.asArray().map(look) : contents ? [contents] : [];
  try {
    walk(streams.filter((x) => x instanceof PDFStream).map(text).join(''), node.Resources?.() || look(node.get(N('Resources'))), -1, 0, null, new Set());
  } catch {
    ours.length = 0;
  }
  // pdf.js's shows, numbered the same way
  const ol = await withPage(page.pdfPage, () => page.pdfPage.getOperatorList({ intent: 'any', isEditing: true }));
  const theirs = [[]];
  {
    let font = null, form = -1, depth = 0;
    const stack = [];
    for (let i = 0; i < ol.fnArray.length; i++) {
      const fn = ol.fnArray[i], args = ol.argsArray[i];
      if (fn === OPS.beginAnnotation) break;
      if (fn === OPS.save) stack.push([font, form, depth]);
      else if (fn === OPS.restore) [font, form, depth] = stack.pop() || [font, form, depth];
      else if (fn === OPS.paintFormXObjectBegin) {
        stack.push([font, form, depth]);
        depth++;
        if (depth <= FORM_DEPTH && form !== -2) theirs.push([]), (form = theirs.length - 2);
        else form = -2;
      } else if (fn === OPS.paintFormXObjectEnd) [font, form, depth] = stack.pop() || [font, form, depth];
      else if (fn === OPS.setFont) font = args[0];
      else if (fn === OPS.setGState) {
        for (const [k, v] of args[0] || []) if (k === 'Font' && Array.isArray(v)) font = v[0];
      } else if (fn === OPS.showText && form >= -1) theirs[form + 1].push(font);
    }
  }
  const pairs = new Map(), bad = new Set();
  if (ours.length === theirs.length) {
    ours.forEach((list, k) => {
      if (!list || list.length !== theirs[k].length) return;
      list.forEach((ref, i) => {
        const ln = theirs[k][i];
        if (!ln || bad.has(ln)) return;
        const had = pairs.get(ln);
        if (!ref || (had && had !== ref)) return bad.add(ln), pairs.delete(ln);
        pairs.set(ln, ref);
      });
    });
  }
  return pairs;
}

// { fsType, names } of font dictionary `font`'s program (Type0: its
// descendant's), or null without one.
const fileInfos = new WeakMap();
function fontFileInfo(doc, font) {
  if (!(font instanceof PDFDict)) return null;
  if (fileInfos.has(font)) return fileInfos.get(font);
  let info = null;
  try {
    const desc = font.lookupMaybe(N('DescendantFonts'), PDFArray);
    const fd = (desc ? doc.context.lookup(desc.get(0)) : font)?.lookupMaybe?.(N('FontDescriptor'), PDFDict);
    const file = fd && (fd.lookupMaybe(N('FontFile2'), PDFStream) || fd.lookupMaybe(N('FontFile3'), PDFStream) || fd.lookupMaybe(N('FontFile'), PDFStream));
    if (file) {
      const b = decodePDFRawStream(file).decode();
      const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
      const tag = String.fromCharCode(b[0], b[1], b[2], b[3]);
      // an sfnt (TrueType / OpenType): its OS/2 fsType and its names; bare CFF
      // and Type 1 programs carry no embedding flags
      if (!['\0\x01\0\0', 'OTTO', 'true'].includes(tag)) info = { fsType: 0, names: null };
      else {
        let fsType = 0;
        for (let i = 0, n = v.getUint16(4); i < n; i++) {
          const r = 12 + 16 * i;
          if (String.fromCharCode(b[r], b[r + 1], b[r + 2], b[r + 3]) === 'OS/2') fsType = v.getUint16(v.getUint32(r + 8) + 8);
        }
        let names = null;
        try {
          names = opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)).names;
        } catch {}
        info = { fsType, names };
      }
      // (how far above and below the line readers take its text to reach)
      const [asc, desc] = ['Ascent', 'Descent'].map((k) => fd.lookupMaybe(N(k), PDFNumber)?.asNumber());
      if (asc > 300 && asc < 1500 && desc < 0 && desc > -800) Object.assign(info, { asc, desc });
    }
  } catch {}
  fileInfos.set(font, info);
  return info;
}

// Families the user can pick, and that scanned text is matched against.
export const FONT_CHOICES = [
  'Helvetica', 'Helvetica Neue', 'Arial', 'Arial Narrow', 'Carlito', 'Verdana', 'Tahoma', 'Trebuchet MS',
  'Gill Sans', 'Futura', 'Avenir Next', 'Optima', 'Times New Roman', 'Times', 'Georgia', 'Caladea',
  'Palatino', 'Baskerville', 'Hoefler Text', 'Didot', 'Courier New', 'Courier', 'Menlo', 'American Typewriter',
];
const MATCH_FAMILIES = [
  'Helvetica', 'Arial', 'Carlito', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Gill Sans', 'Futura', 'Avenir Next',
  'Arial Narrow', 'Times New Roman', 'Georgia', 'Caladea', 'Palatino', 'Baskerville', 'Courier New', 'Courier', 'Menlo', 'American Typewriter',
];

// PDF family key -> closest family available on a Mac (or bundled).
const SUBST = {
  calibri: 'Carlito', carlito: 'Carlito', cambria: 'Caladea', caladea: 'Caladea', arial: 'Arial', arialnarrow: 'Arial Narrow',
  helvetica: 'Helvetica', helveticaneue: 'Helvetica Neue', timesnewroman: 'Times New Roman', times: 'Times', timesroman: 'Times',
  courier: 'Courier', couriernew: 'Courier New', georgia: 'Georgia', verdana: 'Verdana', tahoma: 'Tahoma',
  trebuchetms: 'Trebuchet MS', trebuchet: 'Trebuchet MS', bookantiqua: 'Palatino', palatino: 'Palatino',
  palatinolinotype: 'Palatino', segoeui: 'Helvetica Neue', liberationsans: 'Arial', liberationserif: 'Times New Roman',
  liberationmono: 'Courier New', liberationsansnarrow: 'Arial Narrow', dejavusans: 'Verdana', dejavuserif: 'Georgia',
  dejavusansmono: 'Menlo', consolas: 'Menlo', lucidaconsole: 'Menlo', comicsansms: 'Comic Sans MS', impact: 'Impact',
  garamond: 'Baskerville', ebgaramond: 'Baskerville', centurygothic: 'Futura', futura: 'Futura', gillsans: 'Gill Sans',
  optima: 'Optima', didot: 'Didot', baskerville: 'Baskerville', menlo: 'Menlo', monaco: 'Monaco', avenir: 'Avenir',
  avenirnext: 'Avenir Next', franklingothic: 'Arial Narrow', roboto: 'Helvetica Neue', opensans: 'Verdana',
  sourcesanspro: 'Helvetica Neue', lato: 'Helvetica Neue', nimbussans: 'Helvetica', nimbusroman: 'Times', nimbusmono: 'Courier',
  symbol: 'Symbol', zapfdingbats: 'Zapf Dingbats', minionpro: 'Palatino', myriadpro: 'Helvetica Neue', myriad: 'Helvetica Neue',
};

export const quote = (f) => (/^(serif|sans-serif|monospace|cursive)$/.test(f) ? f : `"${f.replace(/"/g, '')}"`);

export function parseFontName(raw) {
  const name = (raw || '').replace(/^[A-Z]{6}\+/, '');
  const bold = /bold|black|heavy|semibold|demi/i.test(name);
  const italic = /italic|oblique|-it$|inclined|kursiv/i.test(name);
  let family = name.split(/[-,]/)[0].replace(/(PSMT|PS|MT|Std|Pro|LT)$/g, '');
  const key = family.toLowerCase().replace(/[^a-z0-9]/g, '');
  return { name, family, key, bold, italic };
}

// The fonts behind the app's own families, for the PDF text writer
// (textpdf.js): 'lsx-…' -> { name, bold, italic } (an installed face by name),
// 'lsr-…' -> { font, bold, italic, fsType } (an embedded font rebuilt with opentype.js).
export const appFamilies = new Map();

const faceCache = new Map();
// Register an installed face (by PostScript or full name) as its own family.
async function localFace(name, bold, italic) {
  if (!name) return null;
  const k = `${name}|${bold}|${italic}`;
  if (!faceCache.has(k)) {
    const fam = 'lsx-' + name.replace(/[^A-Za-z0-9]/g, '') + (bold ? '-b' : '') + (italic ? '-i' : '');
    appFamilies.set(fam, { name, bold, italic });
    const face = new FontFace(fam, `local("${name.replace(/"/g, '')}")`, { weight: bold ? '700' : '400', style: italic ? 'italic' : 'normal' });
    faceCache.set(k, face.load().then(() => (document.fonts.add(face), fam), () => null));
  }
  return faceCache.get(k);
}

// An app family of an earlier session, registered again (features/recovery.js).
export async function restoreFamily(fam, f) {
  if (f.name) return localFace(f.name, f.bold, f.italic); // (the same name gives the same family)
  if (appFamilies.has(fam)) return;
  const face = new FontFace(fam, f.bytes, { weight: f.bold ? '700' : '400', style: f.italic ? 'italic' : 'normal' });
  await face.load();
  document.fonts.add(face);
  appFamilies.set(fam, f);
}

const measureCanvas = makeCanvas(8, 8);
const mctx = measureCanvas.getContext('2d');
export function cssFont(style, px) {
  return `${style.italic ? 'italic ' : ''}${style.weight || 400} ${px}px ${style.family}`;
}
export function measure(text, style, size = style.size) {
  mctx.font = cssFont(style, size * 10);
  return mctx.measureText(text).width / 10;
}
export function fontMetrics(style, size = style.size) {
  mctx.font = cssFont(style, size * 10);
  const m = mctx.measureText('Hg');
  return { ascent: m.fontBoundingBoxAscent / 10, descent: m.fontBoundingBoxDescent / 10 };
}

function toArrayBuffer(data) {
  if (data instanceof ArrayBuffer) return data;
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
}

// A glyph's outline box in em units ([x0, y0, x1, y1], y up), [] for a blank
// glyph, or null when
// it can't be known (Type3, no face): measured on the face pdf.js draws it
// with (its own font program, or the system font standing in for a
// standard one), else read from the font program.
const parsed = new WeakMap(), gctx = document.createElement('canvas').getContext('2d');
export function glyphBox(fo, ch) {
  if (!fo || ch == null || ch === '') return null;
  const c = typeof ch === 'string' ? ch : String.fromCodePoint(ch);
  const sys = fo.systemFontInfo, fam = sys?.css || (fo.loadedName && `"${fo.loadedName}"`);
  const font = fam && `${sys?.style?.style === 'italic' ? 'italic ' : ''}${sys?.style?.weight || 'normal'} 100px ${fam}`;
  if (font && document.fonts.check(font, c)) {
    gctx.font = font;
    const m = gctx.measureText(c), b = [-m.actualBoundingBoxLeft / 100, -m.actualBoundingBoxDescent / 100, m.actualBoundingBoxRight / 100, m.actualBoundingBoxAscent / 100];
    if (b[2] > b[0] && b[3] > b[1] && b[3] - b[1] <= 2 && b[2] - b[0] <= 3) return b;
    if (!(b[2] > b[0]) && !(b[3] > b[1])) return []; // (a blank glyph: a space)
  }
  if (!fo.data) return null;
  let f = parsed.get(fo);
  if (f === undefined) {
    try { f = opentype.parse(toArrayBuffer(fo.data)); } catch { f = null; }
    parsed.set(fo, f);
  }
  if (!f) return null;
  try {
    const gi = f.charToGlyphIndex(c);
    if (!gi) return null;
    const b = f.glyphs.get(gi).getBoundingBox(), u = f.unitsPerEm || 1000;
    if (!(b.x2 > b.x1 && b.y2 > b.y1) || (b.y2 - b.y1) / u > 2 || (b.x2 - b.x1) / u > 3) return null;
    return [b.x1 / u, b.y1 / u, b.x2 / u, b.y2 / u];
  } catch {
    return null;
  }
}

// Build a font whose cmap maps real Unicode to the embedded glyph outlines,
// so the browser can type with the PDF's own font.
// A glyph's outline drawn at `hs` times its width.
function squeeze(path, hs) {
  if (hs === 1) return path;
  const out = new opentype.Path();
  out.unitsPerEm = path.unitsPerEm;
  out.commands = path.commands.map((c) => {
    const q = { ...c };
    for (const k of ['x', 'x1', 'x2']) if (q[k] != null) q[k] *= hs;
    return q;
  });
  return out;
}
// An installed face drawn at `hs` times its width, as a family of its own (for text the page
// sets squeezed or stretched in a face it doesn't carry), or null.
const squeezed = new Map();
// A font stack's name for a person: an embedded or installed face's own, not the app's for it.
export function faceName(css) {
  const fam = String(css).split(',')[0].trim().replace(/["']/g, ''), own = appFamilies.get(fam);
  return own ? own.ps || own.name || 'Embedded font' : fam;
}
export const BUNDLED = new Set(['Carlito', 'Caladea']); // (renderer/fonts)
const LATIN = [[0x20, 0x17f], [0x2010, 0x2044], [0x20ac, 0x20ac], [0x2122, 0x2122]];
function squeezedFace(name, family, bold, italic, hs, chars) {
  const key = [name, family, bold, italic, hs].join('|');
  if (!squeezed.has(key)) squeezed.set(key, (async () => {
    const bundled = BUNDLED.has(family) && (await fetch(`fonts/${family}-${bold ? (italic ? 'BoldItalic' : 'Bold') : italic ? 'Italic' : 'Regular'}.ttf`).catch(() => null));
    const info = (name && (await window.host.feat('font-name', name))) || (bundled?.ok ? { bytes: new Uint8Array(await bundled.arrayBuffer()), ps: name || family } : family && (await window.host.feat('font-face', family, bold, italic)));
    if (!info?.bytes) return null;
    const map = new Map([...chars, ...LATIN.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => String.fromCodePoint(a + i)))].map((c) => [c, { fontChar: c, width: 0 }]));
    const made = await rebuildFont({ data: info.bytes }, map, `lsr-squeezed-${squeezed.size}`, bold, italic, hs);
    if (made) appFamilies.get(made.family).ps = info.ps;
    return made?.family || null;
  })().catch(() => null));
  return squeezed.get(key);
}

// The width a PDF gives a text in its font `loadedName`, natural (no spacing), per unit of size,
// or null when a character's isn't known.
export async function pdfTextWidth(page, loadedName, text) {
  const m = (await glyphMaps(page.pdfPage)).get(loadedName);
  let w = 0;
  for (const c of text) {
    const g = m?.get(c);
    if (!g?.width) return null;
    w += g.width / 1000;
  }
  return w;
}

// How many times as wide a font's letters are as `family`'s, when one factor says it for all (else 1).
function widthRatio(glyphMap, family, bold, italic) {
  const st = { family: quote(family), weight: bold ? 700 : 400, italic, size: 1 }, r = [];
  for (const [c, g] of glyphMap) {
    const w = g.width && c.trim() && measure(c, st);
    if (w) r.push(g.width / 1000 / w);
  }
  r.sort((a, b) => a - b);
  const m = r[r.length >> 1];
  return r.length < 4 || Math.abs(m - 1) < 0.03 || r.filter((v) => Math.abs(v / m - 1) < 0.015).length < 0.9 * r.length ? 1 : Math.round(m * 1000) / 1000;
}

async function rebuildFont(fo, glyphMap, family, bold, italic, hs = 1) {
  try {
    const f = opentype.parse(toArrayBuffer(fo.data));
    const upm = f.unitsPerEm || 1000;
    const glyphs = [new opentype.Glyph({ name: '.notdef', unicode: 0, advanceWidth: upm / 2, path: new opentype.Path() })];
    const seen = new Set();
    for (const [uni, g] of glyphMap) {
      const chars = [...uni];
      if (chars.length !== 1) continue;
      const cp = chars[0].codePointAt(0);
      if (seen.has(cp) || cp < 32) continue;
      const fc = typeof g.fontChar === 'string' ? g.fontChar : String.fromCodePoint(g.fontChar);
      const gi = f.charToGlyphIndex(fc);
      if (!gi && cp !== 32) continue;
      const src = gi ? f.glyphs.get(gi) : null;
      const adv = g.width ? (g.width / 1000) * upm : src?.advanceWidth || upm / 4;
      glyphs.push(new opentype.Glyph({ name: 'u' + cp.toString(16), unicode: cp, advanceWidth: adv * hs, path: src ? squeeze(src.path, hs) : new opentype.Path() }));
      seen.add(cp);
    }
    if (glyphs.length < 2) return null;
    let asc = f.ascender, desc = f.descender;
    if (!(asc > 0) || asc > upm * 1.5) asc = upm * 0.8;
    if (!(desc < 0) || desc < -upm) desc = -upm * 0.2;
    const nf = new opentype.Font({ familyName: family, styleName: 'Regular', unitsPerEm: upm, ascender: asc, descender: desc, glyphs });
    const bytes = new Uint8Array(nf.toArrayBuffer());
    const face = new FontFace(family, bytes, { weight: bold ? '700' : '400', style: italic ? 'italic' : 'normal' });
    await face.load();
    document.fonts.add(face);
    // the exact bytes the browser draws with (the text writer shapes and
    // subsets those), and the original's embedding flags and name records
    appFamilies.set(family, { bytes, bold, italic, fsType: f.tables.os2?.fsType ?? 0, names: f.names });
    return { family, chars: seen };
  } catch (e) {
    console.warn('font rebuild failed', e);
    return null;
  }
}

function embeddedName(fo) {
  try {
    const f = opentype.parse(toArrayBuffer(fo.data));
    return f.getEnglishName('postScriptName') || f.getEnglishName('fullName') || '';
  } catch {
    return '';
  }
}

// Pick the candidate family whose advance widths best match the PDF widths.
function widthMatch(glyphMap, generic, bold, italic) {
  const pool = generic === 'serif'
    ? ['Times New Roman', 'Georgia', 'Caladea', 'Palatino', 'Baskerville']
    : generic === 'monospace'
      ? ['Courier New', 'Menlo', 'Courier']
      : ['Helvetica', 'Arial', 'Carlito', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Gill Sans', 'Arial Narrow'];
  let best = pool[0], bestErr = Infinity;
  for (const fam of pool) {
    const style = { family: quote(fam), weight: bold ? 700 : 400, italic };
    let err = 0, n = 0;
    for (const [uni, g] of glyphMap) {
      if (!g.width || uni.length !== 1 || uni === ' ') continue;
      err += Math.abs(measure(uni, style, 1) - g.width / 1000);
      n++;
    }
    if (n && err / n < bestErr) {
      bestErr = err / n;
      best = fam;
    }
  }
  return best;
}

// Style (without size/color) for text drawn with PDF font `loadedName` on `page`.
// hs: how wide the page sets it (horizontal scaling, a text matrix with unequal scales): the face
// is rebuilt at that width, since a text editor has no such setting.
export async function pdfFontStyle(page, loadedName, hs = 1) {
  page._fontStyles ||= new Map();
  const key = hs === 1 ? loadedName : `${loadedName}|${hs}`;
  if (page._fontStyles.has(key)) return page._fontStyles.get(key);
  const p = (async () => {
    const maps = await glyphMaps(page.pdfPage); // (its fonts are here when it answers)
    const fo = fontObject(page.pdfPage, loadedName);
    const glyphMap = maps.get(loadedName) || new Map();
    const raw = (fo?.data && embeddedName(fo)) || fo?.systemFontInfo?.baseFontName || '';
    const info = parseFontName(raw);
    const bold = info.bold || !!fo?.bold || !!fo?.black;
    const italic = info.italic || !!fo?.italic;
    const generic = ['serif', 'sans-serif', 'monospace'].includes(fo?.fallbackName) ? fo.fallbackName : 'sans-serif';
    const exact = info.name ? await localFace(info.name, bold, italic) : null;
    const subst = SUBST[info.key] || widthMatch(glyphMap, generic, bold, italic);
    let rebuilt = null;
    // the document's own glyphs come first, for every character they have;
    // the installed face (then the substitute) only for the others
    if (fo?.data && !fo.isType3Font && glyphMap.size) {
      rebuilt = await rebuildFont(fo, glyphMap, `lsr-${page.id}-${loadedName}` + (hs === 1 ? '' : `-h${Math.round(hs * 1000)}`), bold, italic, hs);
      if (rebuilt) {
        const own = appFamilies.get(rebuilt.family);
        // (saved text in it carries the original name, so it matches again on reopen)
        own.ps = info.name;
        // the flags and names of the font as embedded in the file
        const orig = await originalFontInfo(page, loadedName);
        if (orig) Object.assign(own, { fsType: orig.fsType, ...(orig.names ? { names: orig.names } : {}), ...(orig.asc ? { asc: orig.asc, desc: orig.desc } : {}) });
      }
    }
    // (the page's own letters narrower or wider than that face's, all by one factor: a squeezed face
    // saved in the file. What its subset lacks is drawn at that width too)
    const set = hs * (rebuilt ? widthRatio(glyphMap, exact || subst, bold, italic) : 1);
    const wide = set === 1 ? null : await squeezedFace(info.name, subst, bold, italic, set, glyphMap.keys());
    const stack = [rebuilt?.family, wide, exact, subst, generic].filter(Boolean);
    const family = [...new Set(stack)].map(quote).join(', '), label = styleName(info.family || subst, bold, italic);
    stacks.set(stackKey(family), { page: new WeakRef(page), hs, info, bold, italic, label, family, own: rebuilt?.family, subst, generic, set });
    return {
      family,
      weight: bold ? 700 : 400,
      italic,
      label,
      source: rebuilt ? 'embedded' : exact ? 'installed' : 'substitute',
    };
  })();
  page._fontStyles.set(key, p);
  return p;
}

// ---------- a page's text in another weight or slant ----------
// A stack pdfFontStyle made starts with faces of one weight and slant: they draw the same glyphs
// whatever weight is asked of them. Each stack is known by what it was made from, so the text can
// be given the stack of the same family in another style, and the first one back (restyled).
const stacks = new Map(); // a stack without its quotes -> what it is, or { of: the one it was restyled from, bold, italic, label }
const stackKey = (css) => String(css).replace(/["']/g, '').replace(/\s*,\s*/g, ',');
const styleName = (family, bold, italic) => family + (bold ? ' Bold' : '') + (italic ? ' Italic' : '');
const familyKey = (info) => info.key.replace(/(bold|italic|oblique|regular)+$/, '');
export const stackLabel = (css) => stacks.get(stackKey(css))?.label || null;
// (a stack of an earlier session, recovered: known by its first face's name)
function knownStack(css) {
  const k = stackKey(css), fams = k.split(','), own = appFamilies.get(fams[0]);
  if (!stacks.has(k) && own) {
    const info = parseFontName(own.ps || own.name), generic = fams.find((f) => /^(serif|sans-serif|monospace)$/.test(f)) || 'sans-serif';
    stacks.set(k, { hs: 1, info, bold: !!own.bold, italic: !!own.italic, label: styleName(info.family, own.bold, own.italic), family: css, own: fams[0], subst: fams.find((f) => !/^ls[rx]-/.test(f) && f !== generic) || 'Helvetica', generic, set: 1 });
  }
  return stacks.get(k);
}
// The stack `css` is drawn with in `bold` and `italic`: null when it has that style already or
// any system font's, else { of(text): the stack for that text, or for what is typed next }, or
// the first time a promise of it.
export function restyled(css, bold, italic) {
  const rec = knownStack(css);
  if (!rec || (rec.bold === bold && rec.italic === italic)) return null;
  const org = rec.of || rec, unbold = rec.bold && !bold;
  if (org.bold === bold && org.italic === italic) return { of: () => org.family, unbold };
  if (/wingding|webding|dingbat|symbol|marlett|barcode/i.test(org.info.name)) return null; // (its letters are pictures: no other face has them)
  const k = `${bold}|${italic}`, styles = (org.styles ||= new Map());
  if (!styles.has(k)) styles.set(k, styledStacks(org, bold, italic).catch(() => null).then((v) => (styles.set(k, v), v)));
  const v = styles.get(k);
  return v?.then ? v : v && { of: v, unbold };
}
// The faces for it, in this order: the family's own face in that style embedded on the page (all
// its subsets), for a text it has every character of; the family's installed face; the app's face for the
// family, as wide as the page's. What none of them has the text's own face draws, as ever.
async function styledStacks(org, bold, italic) {
  const page = org.page?.deref(), key = familyKey(org.info), own = [], maps = page ? await glyphMaps(page.pdfPage) : new Map();
  for (const n of key ? maps.keys() : []) {
    const r = stacks.get(stackKey((await pdfFontStyle(page, n, org.hs)).family));
    if (r?.own && r !== org && r.bold === bold && r.italic === italic && familyKey(r.info) === key) own.push(r.own);
  }
  const base = org.info.family.replace(/[\s_]?(bold|italic|oblique|regular)+$/i, ''), same = org.subst.toLowerCase().replace(/[^a-z0-9]/g, '') === key;
  const tails = bold ? (italic ? ['-BoldItalic', '-BoldOblique'] : ['-Bold']) : italic ? ['-Italic', '-Oblique'] : ['-Regular', '', '-Roman'];
  let exact = null;
  for (const t of key && !same ? tails : []) exact ||= await localFace(base + t, bold, italic);
  const wide = org.set === 1 ? null : await squeezedFace(exact && appFamilies.get(exact).name, org.subst, bold, italic, org.set, [...maps.values()].flatMap((m) => [...m.keys()]));
  const make = (first) => {
    const family = [...new Set([...first, wide, exact, org.subst, org.generic, org.own].filter(Boolean))].map(quote).join(', ');
    stacks.set(stackKey(family), { of: org, bold, italic, label: styleName(first.length || exact ? base : org.subst, bold, italic) });
    return family;
  };
  const rest = make([]), first = own.length ? make(own) : rest;
  const cmaps = own.map((f) => opentype.parse(toArrayBuffer(appFamilies.get(f).bytes)));
  return (text) => (!text || [...text].every((c) => /\s/.test(c) || cmaps.some((f) => f.charToGlyphIndex(c)))) ? first : rest;
}

export const isScriptFace = (family) => SCRIPT_FONTS.includes(family?.split(',')[0].replace(/["']/g, ''));

export function familyStyle(fam, bold = false, italic = false) {
  const generic = isScriptFace(fam) ? 'cursive' : /Times|Georgia|Caladea|Palatino|Baskerville|Hoefler|Didot|American Typewriter/.test(fam) ? 'serif' : 'sans-serif';
  return { family: `${quote(fam)}, ${generic}`, weight: bold ? 700 : 400, italic };
}

let preload = null;
// Bundled webfonts load lazily; canvas silently falls back until they do.
export function preloadFonts() {
  preload ||= Promise.all(
    [...new Set([...MATCH_FAMILIES, ...FONT_CHOICES])].flatMap((f) => ['400', '700'].flatMap((w) => ['normal', 'italic'].map((st) => document.fonts.load(`${st} ${w} 16px ${quote(f)}`).catch(() => null)))),
  );
  return preload;
}

// Match a scanned line. `ink` is a 0..255 mask (w*h, 255 = ink), `gray` the
// RGBA pixels it came from and `box` ([x0, x1, y0, y1]) the line's box in them.
// OCR collapses runs of spaces (typewriter forms), so the size comes from the
// words' own ink widths, checked against the cap height. Each candidate is
// drawn word by word where the scan's words are and compared with the scan's
// darkness at about the scan's own resolution; per-word width errors tell
// monospaced from proportional text and the ink mass tells the weight.
// Returns the face, its size (px) and the text with the scan's spacing.
const MONO = new Set(['Courier New', 'Courier', 'Menlo']);
export function matchScannedFont(ink, w, h, text, { left, right, baseline, inkTop, gray, box, inkH = Infinity, preferred }) {
  // OCR reads a double quote as two singles ('') and drops the space after a
  // closing quote ("Yes"more): undo both
  const t = text.trim().replace(/''/g, '"').replace(/(?<=[\p{L}\d.,!?])(["”])(?=\p{L})/gu, '$1 ');
  const inkWidth = right - left, asc = baseline - inkTop;
  if (!t || inkWidth < 4 || asc < 3) return null;
  const [x0, x1, y0, y1] = box || [0, w, 0, h];
  const bw = x1 - x0, bh = y1 - y0;
  // darkness 0..1 between the paper and the darkest ink
  const L = new Float32Array(bw * bh);
  const paperL = [], allL = [];
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const i = (y + y0) * w + x + x0;
    const l = gray ? 0.299 * gray[i * 4] + 0.587 * gray[i * 4 + 1] + 0.114 * gray[i * 4 + 2] : 255 - ink[i];
    L[y * bw + x] = l;
    allL.push(l);
    if (!ink[i]) paperL.push(l);
  }
  allL.sort((a, b) => a - b);
  paperL.sort((a, b) => a - b);
  const paper = paperL.length ? paperL[paperL.length >> 1] : 255, inkL = allL[Math.floor(allL.length * 0.02)];
  const span = Math.abs(paper - inkL) || 1;
  const dark = L.map((l) => Math.min(1, Math.max(0, (paper - l) * Math.sign(paper - inkL) / span)));
  // The bright half of the paper grain estimates the dark half without
  // counting antialiased edges as noise.
  const paperNoise = paperL.reduce((sum, l) => sum + Math.max(0, (l - paper) / span), 0);
  const massScan = Math.max(1, dark.reduce((a, b) => a + b, 0) - paperNoise);
  // compare at ~10 px cap height, about what a 150-200 dpi scan has
  const k = Math.max(1, Math.round(asc / 10));
  const pw = Math.ceil(bw / k), ph = Math.ceil(bh / k);
  const col = Uint32Array.from({ length: bw }, (_, x) => Math.floor(x / k));
  const row = Uint32Array.from({ length: bh }, (_, y) => Math.floor(y / k) * pw);
  const target = new Float32Array(pw * ph), pooled = new Float32Array(target.length);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) target[row[y] + col[x]] += dark[y * bw + x];
  const corr = (a, b) => {
    let ma = 0, mb = 0;
    for (let i = 0; i < a.length; i++) { ma += a[i]; mb += b[i]; }
    ma /= a.length; mb /= b.length;
    let sab = 0, saa = 0, sbb = 0;
    for (let i = 0; i < a.length; i++) { const da = a[i] - ma, db = b[i] - mb; sab += da * db; saa += da * da; sbb += db * db; }
    return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0;
  };
  // slant: the shear that stands the ink's strokes up straightest (sharpest
  // column profile); italic faces where it leans, upright where it doesn't,
  // both in between (faces without an italic get the browser's oblique, as
  // the editor does)
  const slantIn = (cx0, cx1) => {
    const points = [];
    for (let y = y0; y < y1; y++) for (let x = cx0; x < cx1; x++) if (ink[y * w + x]) points.push(x - cx0, baseline - y);
    const colsAt = new Float64Array(cx1 - cx0 + Math.ceil(0.5 * bh) + 2);
    let slant = 0, sharpest = -1;
    for (let sh = -0.1; sh <= 0.401; sh += 0.025) {
      colsAt.fill(0);
      for (let i = 0; i < points.length; i += 2) colsAt[Math.round(points[i] - sh * points[i + 1] + 0.1 * bh)]++;
      const v = colsAt.reduce((a, b) => a + b * b, 0);
      if (v > sharpest) (sharpest = v), (slant = sh);
    }
    return { slant, n: points.length / 2 };
  };
  const { slant } = slantIn(x0, x1);
  // ink blobs: columns of ink split by clear gaps, as seen upright or (for
  // italic letters, which overhang the gaps between words) stood upright
  // OCR straightens quotes: typeset (proportional) faces are tried with
  // typographic ones put back by context, typewriter (monospaced) ones with
  // straight ones, and the winner's text is the one returned
  const straight = (s) => s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'");
  const textFor = (fam) => (MONO.has(fam) ? straight(t) : curlyQuotes(t));
  let words = t.split(/\s+/);
  const blobs = [];
  const minGap = Math.max(2, 0.1 * asc);
  // (stood up at the line's slant, or at a typical italic one when the line is
  // upright: an italic word inside it still overhangs its gaps)
  const shear = slant >= 0.06 ? slant : 0, gapShear = shear || 0.2;
  const filled = new Uint8Array(w + 2), plain = new Uint8Array(w + 2);
  // (cap top to baseline: with tight leading the neighbors' ascenders and
  // descenders reach into the gaps)
  for (let y = Math.max(y0, inkTop); y < Math.min(y1, baseline); y++) for (let x = left; x <= right; x++) {
    if (!ink[y * w + x]) continue;
    plain[x] = 1;
    const sx = Math.round(x - gapShear * (baseline - y));
    if (sx >= left && sx <= right) filled[sx] = 1;
  }
  for (let x = left; x <= right; x++) filled[x] &= plain[x];
  for (let x = left, g = -1, s0 = left; x <= right + 1; x++) {
    const any = x <= right && filled[x] === 1;
    if (!any && g < 0) g = x;
    if ((any || x > right) && g >= 0) {
      if (x - g >= minGap || x > right) { blobs.push([s0, g]); s0 = x; }
      g = -1;
    }
  }
  // each blob's extent is that of its real ink (italic overhang and tails
  // included, as in the candidates' own bounding boxes)
  if (shear) {
    const owner = new Int32Array(w + 2).fill(-1);
    blobs.forEach(([a, b], i) => owner.fill(i, a, b));
    const ext = blobs.map(() => [Infinity, -Infinity]);
    for (let y = y0; y < y1; y++) for (let x = left; x <= right; x++) {
      if (!ink[y * w + x]) continue;
      const o = owner[Math.round(x - shear * (baseline - y))];
      if (o >= 0) (ext[o][0] = Math.min(ext[o][0], x)), (ext[o][1] = Math.max(ext[o][1], x + 1));
    }
    ext.forEach((e, i) => e[0] < e[1] && (blobs[i] = e));
  } else {
    // upright line: a blob grows over its own adjacent ink by at most an
    // italic overhang
    const lim = Math.ceil(gapShear * (baseline - inkTop));
    for (const bl of blobs) {
      let a = bl[0], b = bl[1];
      while (a > left && plain[a - 1] && bl[0] - a < lim) a--;
      while (b <= right && plain[b] && b - bl[1] < lim) b++;
      bl[0] = a;
      bl[1] = b;
    }
  }
  const styles = slant >= 0.12 ? [true] : slant <= 0.06 ? [false] : [false, true];
  const c = makeCanvas(w, h);
  const ctx = ctxOf(c);
  let best = null;
  const all = [];
  globalThis.__matchDbg = all;
  // a line of symbols only (*****, -----) can't be fitted to its width (OCR
  // reads a run of them as any count): its ink height sizes it, upright regular
  const symbols = !/[\p{L}\p{N}]/u.test(t);
  const tries = symbols ? MATCH_FAMILIES.map((fam) => ({ fam, bold: false, italic: false })) : MATCH_FAMILIES.flatMap((fam) => [false, true].flatMap((bold) => styles.map((italic) => ({ fam, bold, italic }))));
  // A tall, compact heading can be set in a condensed display face.
  if (asc >= 18 && /\p{Lu}/u.test(t) && !/\p{Ll}/u.test(t) && inkWidth < 0.76 * asc * t.replace(/\s/g, '').length) {
    tries.push({ fam: 'DIN Condensed', bold: true, italic: false }, { fam: 'Impact', bold: false, italic: false });
  }
  // Script faces already lean in their normal style.
  if (slant >= 0.18 && /\p{Ll}/u.test(t)) tries.push(...SCRIPT_FONTS.map((fam) => ({ fam, bold: false, italic: false })));
  const uprightOnly = styles.length === 1 && !styles[0];
  const first = uprightOnly && preferred && tries.find((t) => t.fam === preferred.family && t.bold === preferred.bold);
  const tried = new Set();
  for (let pass = 0; pass < 2; pass++) {
    // pass 2: when the ink leans, the six best faces upright too, so the
    // rendering can overrule the estimate (/, A, V, 7 lean without being italic)
    const list = pass ? [...all].sort((p, q) => q.score - p.score).slice(0, 6).map((r) => ({ ...r, italic: false })) : first ? [first, ...tries] : tries;
    for (const candidate of list) {
      const { fam, bold, italic } = candidate;
      if (tried.has(`${fam}|${bold}|${italic}`)) continue;
      tried.add(`${fam}|${bold}|${italic}`);
      const style = familyStyle(fam, bold, italic);
      const tt = textFor(fam), wds = tt.split(/\s+/);
      ctx.font = cssFont(style, 100);
      const m100 = ctx.measureText(tt), tall = m100.actualBoundingBoxAscent + m100.actualBoundingBoxDescent;
      const sizeV = (100 * asc) / ((symbols ? tall : m100.actualBoundingBoxAscent) || 1);
      const wordW = wds.map((wd) => { const m = ctx.measureText(wd); return m.actualBoundingBoxLeft + m.actualBoundingBoxRight; });
      if (wordW.some((v) => v <= 0)) continue;
      // which blobs make up each word (OCR may drop or add a space): the
      // grouping whose widths fit this face best, starting from its cap-height
      // size, then again at the size those words give
      let spans = null, size = sizeV, inkW, scanW;
      const fit = (refit) => {
        spans = symbols ? null : alignWords(wordW.map((v) => (v * size) / 100), blobs);
        inkW = spans ? wordW : [m100.actualBoundingBoxLeft + m100.actualBoundingBoxRight];
        scanW = spans ? spans.map(([a, b]) => b - a) : [inkWidth];
        if (refit) size = (100 * scanW.reduce((a, b) => a + b, 0)) / inkW.reduce((a, b) => a + b, 0);
      };
      for (let it = 0; it < 3; it++) fit(!symbols);
      // the width can't outvote the height (a dropped or merged word, a
      // misread run): far off it, the height's size; and no face whose ink
      // stands taller than the line's
      if (size > 1.6 * sizeV || size < sizeV / 1.6) (size = sizeV), fit(false);
      if ((tall * size) / 100 > 1.25 * inkH) continue;
      // (symbols sit on their ink's bottom, not on a baseline)
      const lift = symbols ? (m100.actualBoundingBoxDescent * size) / 100 : 0;
      // per-word width error, in em
      const rms = Math.sqrt(inkW.reduce((e, v, i) => e + ((v * size) / 100 - scanW[i]) ** 2, 0) / inkW.length) / size;
      const heightPenalty = 0.5 * Math.abs(Math.log(size / sizeV)), widthPenalty = 1.5 * rms;
      // Correlation is at most 1, and comparing ink mass can only lower the score.
      if (uprightOnly && best && 1 - heightPenalty - widthPenalty < best.score - 1e-9) continue;
      ctx.clearRect(0, 0, w, h);
      ctx.font = cssFont(style, size);
      ctx.fillStyle = '#000';
      (spans ? wds : [tt]).forEach((wd, i) => ctx.fillText(wd, (spans ? spans[i][0] : left) + ctx.measureText(wd).actualBoundingBoxLeft, baseline - lift));
      const a = ctx.getImageData(x0, y0, bw, bh).data;
      pooled.fill(0);
      let mass = 0;
      for (let y = 0, i = 3; y < bh; y++) for (let x = 0; x < bw; x++, i += 4) {
        const alpha = a[i] / 255;
        mass += alpha;
        pooled[row[y] + col[x]] += Math.fround(alpha);
      }
      const cc = corr(pooled, target);
      const score = cc - heightPenalty - widthPenalty - 0.6 * Math.abs(Math.log((mass || 1) / massScan));
      all.push({ fam, bold, italic, slant, size: +size.toFixed(2), sizeV: +sizeV.toFixed(2), blobs: blobs.length, words: words.length, score: +score.toFixed(3), cc: +cc.toFixed(3), v: +(size / sizeV).toFixed(3), rms: +rms.toFixed(3), mass: +(mass / massScan).toFixed(2) });
      const rank = first ? tries.indexOf(candidate) : 0;
      if (!best || score > best.score || (score === best.score && rank < best.rank)) best = { family: fam, bold, italic, sizePx: size, score, spans, rms, liftPx: lift, rank };
    }
  }
  if (!best) return null;
  words = textFor(best.family).split(/\s+/);
  // how well `words[i]` drawn in the best face, upright or italic, matches
  // the scan where that word's ink is
  // (at the best of a few small shifts, so neither slant wins by alignment,
  // and at ~20 px cap height: slant is a fine detail)
  const kw = Math.max(1, Math.round(asc / 20)), phw = Math.ceil(bh / kw);
  const wordCorr = (i, italic) => {
    const [a, b] = best.spans[i], pad = Math.ceil(0.2 * best.sizePx), cx0 = Math.max(x0, a - pad), cx1 = Math.min(x1, b + pad), cw = cx1 - cx0;
    ctx.font = cssFont(familyStyle(best.family, best.bold, italic), best.sizePx);
    const pt = new Float32Array(Math.ceil(cw / kw) * phw);
    for (let y = 0; y < bh; y++) for (let x = 0; x < cw; x++) pt[Math.floor(y / kw) * Math.ceil(cw / kw) + Math.floor(x / kw)] += dark[y * bw + x + cx0 - x0];
    let top = -1;
    const reach = Math.ceil(0.15 * best.sizePx), step = Math.max(1, Math.round(reach / 4));
    for (let dx = -reach; dx <= reach; dx += step) {
      ctx.clearRect(cx0, y0, cw, bh);
      ctx.fillText(words[i], a + ctx.measureText(words[i]).actualBoundingBoxLeft + dx, baseline);
      const px = ctx.getImageData(cx0, y0, cw, bh).data;
      const pa = new Float32Array(pt.length);
      for (let y = 0; y < bh; y++) for (let x = 0; x < cw; x++) pa[Math.floor(y / kw) * Math.ceil(cw / kw) + Math.floor(x / kw)] += px[(y * cw + x) * 4 + 3] / 255;
      top = Math.max(top, corr(pa, pt));
    }
    return top;
  };
  // the scan's spacing: runs of spaces back where the gaps are that wide, and
  // what's left over as word spacing so the line ends where the scan's does
  best.text = textFor(best.family);
  best.wordSpacingPx = 0;
  const { spans } = best;
  // only when the words fit their ink; runs of spaces are certain in
  // monospaced text, in proportional text only where the gap is wide
  if (spans && words.length > 1 && best.rms < 0.12) {
    const mono = MONO.has(best.family);
    ctx.font = cssFont(familyStyle(best.family, best.bold, best.italic), best.sizePx);
    const sp = ctx.measureText(' ').width;
    const pen = (i) => spans[i][0] + ctx.measureText(words[i]).actualBoundingBoxLeft;
    const seps = [''];
    let n = 0, rest = 0;
    for (let i = 1; i < words.length; i++) {
      const extra = pen(i) - pen(i - 1) - ctx.measureText(words[i - 1] + ' ').width;
      const more = mono || extra > 1.5 * sp ? Math.max(0, Math.round(extra / sp)) : 0;
      seps.push(' '.repeat(1 + more));
      n += 1 + more;
      rest += extra - more * sp;
    }
    best.text = words.map((wd, i) => seps[i] + wd).join('');
    const ws = rest / n;
    if (Math.abs(ws) > 0.01 * best.sizePx) best.wordSpacingPx = Math.max(-0.15 * best.sizePx, Math.min(0.3 * best.sizePx, ws));
    if (isScriptFace(best.family)) return best;
    // an upright label before an italic prompt. Each word is measured (drawn
    // both ways where its ink is, and its shear), but phrases decide: an
    // opening quote or bracket starts one, a closing one or a label's colon
    // ends one. A phrase takes its measured words' majority, else its mean
    // slant; inside it only two or more words in a row measured the other
    // way keep their own style.
    const ink1 = spans.map(([a, b]) => slantIn(a, b));
    const ds = ink1.map((r, i) => (r.n < 6 * asc ? null : wordCorr(i, true) - wordCorr(i, false)));
    const measured = ink1.map((r, i) => {
      const d = ds[i];
      if (d === null) return null;
      // the rendering decides when it's clear; when it's close, the shear
      // must agree (alone it mistakes N, M, / for slant)
      if (d >= 0.12 || (d >= 0.06 && r.slant >= 0.125)) return true;
      if (d <= -0.15 || (d <= -0.06 && r.slant <= 0.06)) return false;
      return null;
    });
    // a line whose words fall in two clear groups (a short italic word among
    // upright ones scores low in itself, but well above its neighbors): the
    // undecided words go with their group
    const sorted = ds.filter((d) => d !== null).sort((a, b) => a - b);
    let cut = -1;
    for (let i = 1; i < sorted.length; i++) if (sorted[i] - sorted[i - 1] >= 0.1 && (cut < 0 || sorted[i] - sorted[i - 1] > sorted[cut] - sorted[cut - 1])) cut = i;
    if (cut > 0) {
      const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
      if (mean(sorted.slice(cut)) >= 0 && mean(sorted.slice(0, cut)) <= -0.05) ds.forEach((d, i) => d !== null && measured[i] === null && (measured[i] = d >= sorted[cut]));
    }
    const phrase = [];
    words.forEach((wd, i) => phrase.push(!i ? 0 : /^[“"‘(\[«]/.test(wd) || /[:;”"’)\]»]$/.test(words[i - 1]) ? phrase[i - 1] + 1 : phrase[i - 1]));
    const lean = words.map((_, i) => {
      const mates = words.map((_, j) => j).filter((j) => phrase[j] === phrase[i]);
      const votes = mates.reduce((v, j) => v + (measured[j] === null ? 0 : measured[j] ? 1 : -1), 0);
      return votes ? votes > 0 : mates.reduce((a, j) => a + ink1[j].slant, 0) / mates.length >= 0.1;
    });
    for (let i = 0; i < words.length; i++) {
      let j = i;
      while (j < words.length && phrase[j] === phrase[i] && measured[j] !== null && measured[j] !== lean[i]) j++;
      if (j - i >= 2) for (let k = i; k < j; k++) lean[k] = measured[k];
      i = Math.max(i, j - 1);
    }
    if (lean.some((v) => v !== lean[0])) {
      best.runs = [];
      lean.forEach((italic, i) => {
        const r = best.runs[best.runs.length - 1];
        if (r && r.italic === italic) r.text += seps[i] + words[i];
        else best.runs.push({ text: seps[i] + words[i], italic });
      });
    }
  }
  return best;
}

// "a 'b' c's" -> “a ‘b’ c’s”: opening at the start, after a space, bracket,
// dash or another opening quote; closing (and apostrophes) otherwise. Elisions
// ('twas, 'em, '90s) are apostrophes; after a digit (5'6") they're feet and
// inches and stay straight.
const ELIDED = /^'(?:(?:tis|twas|twere|em|cause|til|round|bout|\d0s)\b|n'(?![\p{L}\d]))/iu;
export function curlyQuotes(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const q = s[i], prev = out[out.length - 1] ?? '';
    if (q !== '"' && q !== "'") out += q;
    else if (/\d/.test(prev)) out += q;
    else if (q === "'" && !/[\p{L}\d]/u.test(prev) && ELIDED.test(s.slice(i))) out += '’';
    else {
      const open = !prev || /[\s(\[{\u2014\u2013\-“‘]/.test(prev);
      out += q === '"' ? (open ? '“' : '”') : open ? '‘' : '’';
    }
  }
  return out;
}

// Split blobs [[l, r], ...] into one consecutive group per word so the group
// widths fit `want` best (squared error). null if there are fewer blobs.
function alignWords(want, blobs) {
  const n = want.length, m = blobs.length;
  if (m < n) return null;
  if (n === 1) return [[blobs[0][0], blobs[m - 1][1]]];
  // cost[i][j]: words 0..i-1 using blobs 0..j-1
  const cost = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity));
  const from = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  cost[0][0] = 0;
  for (let i = 1; i <= n; i++) for (let j = i; j <= m - (n - i); j++) {
    for (let k = i - 1; k < j; k++) {
      if (cost[i - 1][k] === Infinity) continue;
      const c = cost[i - 1][k] + (blobs[j - 1][1] - blobs[k][0] - want[i - 1]) ** 2;
      if (c < cost[i][j]) { cost[i][j] = c; from[i][j] = k; }
    }
  }
  const spans = [];
  for (let i = n, j = m; i > 0; j = from[i][j], i--) spans.unshift([blobs[from[i][j]][0], blobs[j - 1][1]]);
  return spans;
}
