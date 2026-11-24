// Text objects written as real PDF text: the glyphs the screen draws, from the
// same font files, shaped the way the screen draws text objects (HarfBuzz,
// the shaper Chromium uses, with kerning and optional ligatures off, as
// drawObject draws: fontKerning 'none', textRendering 'optimizeSpeed'), at
// the positions layoutText gives each run, in embedded subset
// fonts (Type0, Identity-H, CFF in OpenType) with a ToUnicode map, so the
// saved page is crisp, small, and copy/search return what was typed.
//
// Which font file each character uses is resolved the way Chromium resolves
// the run's CSS font stack (fonts.js builds that stack: the document's own
// embedded font first, then the installed face, then a substitute, then the
// generic family): the first family that has a glyph for it.
//   'lsr-…'  the document's own embedded font, rebuilt by fonts.js (its bytes)
//   'lsx-…'  an installed face by PostScript/full name (main/fonts.js, lsfont)
//   Carlito / Caladea: the bundled files in renderer/fonts
//   any other family: the installed face CoreText picks for it; serif,
//   sans-serif and monospace are Times, Helvetica and Courier
//   nothing in the stack: the system fallback font for that character
// A missing bold or italic face is synthesized like the browser does it
// (stroke the outline; shear by 1/4).
//
// Every run is checked before it is written: its shaped width must equal the
// canvas measurement layoutText uses, and its glyphs, drawn from their
// outlines at the computed positions, must match the canvas drawing the run
// the way the screen does, window by window. Anything else (bidi reordering,
// shaping this can't reproduce, a fallback the browser resolves differently)
// sends the object to the picture path. So do objects placed over raster
// content (scans, photos), scan-look text, blurred text, and fonts that may
// not be embedded (restricted license without preview/edit rights,
// no-subsetting, bitmap-only, color glyphs).
//
// Fonts are built at the end (finish), split so no subset exceeds
// MAX_GLYPHS, and each is parsed back and checked before any page uses it;
// objects whose font fails the check are drawn as pictures instead.
import * as opentype from '../vendor/opentype.mjs';
import { PDFName, PDFString, PDFDict } from '../vendor/pdf-lib.mjs';
import { copiesOf, drawnRun, layoutText, objectBounds, rasterAt, rasterInfo, runWidth, textWidth, typedCharId, underlineOf } from './render.js';
import { appFamilies, BUNDLED, cssFont } from './fonts.js';

const N = (k) => PDFName.of(k);
const num = (v) => String(+(+v).toFixed(4));
const GENERIC = { serif: 'Times', 'sans-serif': 'Helvetica', monospace: 'Courier' };
const INK = /[\p{L}\p{N}\p{P}\p{S}]/u;
const WORD_SEP = /[  ፡\u{10100}\u{10101}\u{1039f}\u{1091f}]/gu;
export const MAX_GLYPHS = 3000; // per subset font (well inside opentype.js's cmap and CFF limits)

let hbModule = null;
const hb = () => (hbModule ||= import('../vendor/harfbuzz/index.mjs'));

// '"lsr-p1-F1", "Times New Roman", serif' -> ['lsr-p1-F1', 'Times New Roman', 'serif']
export function cssFamilies(css) {
  return (String(css || '').match(/"[^"]*"|'[^']*'|[^,]+/g) || []).map((f) => f.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
}

const toAB = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
function sfntTags(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = v.getUint16(4), tags = new Set();
  for (let i = 0; i < n; i++) tags.add(String.fromCharCode(...bytes.subarray(12 + 16 * i, 16 + 16 * i)));
  return tags;
}

// face: { key, ps, bytes, font (opentype.js, from those bytes), bold, italic
// (the face's own), fsType, names, bitmap, system }
const faces = new Map();
// (at most FACES of them, least recently used dropped: their bytes, outlines
// and HarfBuzz objects go with them; an export still using one keeps it)
const FACES = 32;
function face(fam, bold, italic) {
  const k = `${fam}|${bold}|${italic}`;
  let p = faces.get(k);
  if (p) {
    faces.delete(k);
    faces.set(k, p);
    return p;
  }
  p = loadFace(fam, bold, italic).catch((e) => (console.debug('font load failed', fam, e), null));
  faces.set(k, p);
  // a failed lookup is retried next time (the helper may have been busy)
  p.then((f) => f || faces.delete(k));
  while (faces.size > FACES) {
    const [old, op] = faces.entries().next().value;
    faces.delete(old);
    op.then((f) => f && (f.hb = null));
    for (const [rk] of runCache) runCache.delete(rk); // (its runs too)
  }
  return p;
}
function makeFace(key, ps, bytes, bold, italic, extra = {}) {
  const font = opentype.parse(toAB(bytes));
  const tags = sfntTags(bytes);
  // color glyphs, or bitmaps without outlines (strikes next to outlines are fine)
  const bitmap = ['sbix', 'CBDT', 'COLR', 'SVG '].some((t) => tags.has(t)) || !['glyf', 'CFF ', 'CFF2'].some((t) => tags.has(t));
  return { key, ps, bytes, font, bold, italic, fsType: font.tables.os2?.fsType ?? 0, names: font.names, bitmap, ...extra };
}
async function loadFace(fam, bold, italic) {
  if (fam.startsWith('\u0000')) {
    const info = await window.host.feat('font-name', fam.slice(1));
    return info?.bytes ? makeFace(info.ps, info.ps, info.bytes, info.bold, info.italic, { system: true }) : null;
  }
  const own = appFamilies.get(fam);
  if (own?.bytes) {
    // the embedding flags and names are the original font's
    const f = makeFace(fam, own.ps || fam, own.bytes, own.bold, own.italic);
    return { ...f, fsType: own.fsType ?? f.fsType, names: own.names || f.names, asc: own.asc, desc: own.desc };
  }
  if (BUNDLED.has(fam)) {
    const style = bold ? (italic ? 'BoldItalic' : 'Bold') : italic ? 'Italic' : 'Regular';
    const res = await fetch(`fonts/${fam}-${style}.ttf`);
    if (!res.ok) return null;
    const ps = `${fam}-${style}`;
    return makeFace(ps, ps, new Uint8Array(await res.arrayBuffer()), bold, italic);
  }
  if (fam.startsWith('lsx-') && !own) return null; // never registered: the browser skips it too
  const info = own ? await window.host.feat('font-name', own.name) : await window.host.feat('font-face', GENERIC[fam] || fam, bold, italic);
  if (!info?.bytes) return null;
  // a registered face's style is what it was registered as
  return makeFace(info.ps, info.ps, info.bytes, own ? own.bold : info.bold, own ? own.italic : info.italic, { system: true });
}
// the system fallback font, by PostScript name; base font + character -> its name
const fallbackPs = new Map();
const faceByName = (ps) => face('\u0000' + ps, false, false);

// Embedding allowed: installable (0), preview & print (4), editable (8).
// Not: restricted license (2 without 4 or 8), no subsetting (0x100),
// bitmap only (0x200), or a face whose glyphs are color/bitmaps.
export const embeddable = (f) => !((f.fsType & 2) && !(f.fsType & 12)) && !(f.fsType & 0x300) && !f.bitmap;
const glyphOf = (f, ch) => f.font.charToGlyphIndex(ch) || 0;

// HarfBuzz font for a face, made once (kept on the face so it isn't collected).
async function hbFont(f) {
  if (!f.hb) {
    const H = await hb();
    const blob = new H.Blob(toAB(f.bytes));
    const hface = new H.Face(blob, 0);
    const font = new H.Font(hface);
    font.setScale(hface.upem, hface.upem);
    f.hb = { H, blob, hface, font, upem: hface.upem };
  }
  return f.hb;
}

// The run shaped: glyphs { f, gid, x, y, adv, text, synthBold, synthItalic }
// with x/y in the run's units from its pen start (y up), or null when it can't
// be written as the screen draws it.
async function shapeRun(r) {
  const st = r.style, size = st.size;
  if (!(size > 0)) return null;
  const bold = (st.weight || 400) >= 600, italic = !!st.italic;
  // canvas draws ASCII whitespace as spaces
  const text = r.text.replace(/[\t\n\f\r]/g, ' ');
  if (/\p{Bidi_Control}/u.test(text)) return null; // explicit reordering
  const stack = [];
  for (const fam of cssFamilies(st.family)) {
    const f = await face(fam, bold, italic);
    if (f) stack.push(f);
  }
  // grapheme clusters, each drawn with the first face that can draw all of
  // it: has a glyph for every character, or (a mark that composes, say)
  // shapes it without .notdef, as the browser falls back per cluster
  const clusters = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((x) => ({ g: x.segment, at: x.index }));
  const draws = async (f, g) => {
    const cps = [...g];
    if (cps.every((c) => glyphOf(f, c))) return true;
    if (cps.length < 2) return false;
    try {
      const { H, font } = await hbFont(f);
      const buf = new H.Buffer();
      buf.addText(g);
      buf.guessSegmentProperties();
      H.shape(font, buf);
      return buf.getGlyphInfos().every((i) => i.codepoint);
    } catch {
      return false;
    }
  };
  const pick = async (g) => {
    for (const f of stack) if (await draws(f, g)) return f;
    return null;
  };
  const chosen = [];
  for (const c of clusters) chosen.push(await pick(c.g));
  // what nothing in the stack draws: the system fallback, one lsfont call per run
  const base = stack.find((s) => s.system)?.ps || 'Helvetica';
  const missing = [...new Set(clusters.filter((c, i) => !chosen[i] && !fallbackPs.has(base + c.g)).map((c) => c.g))];
  // (in pieces the font service accepts)
  for (let i = 0; i < missing.length; i += 256) {
    const part = missing.slice(i, i + 256);
    const ps = (await window.host.feat('font-fallback', base, part.join(''))) || [];
    let u = 0;
    for (const g of part) fallbackPs.set(base + g, ps[u] || null), (u += g.length);
  }
  // segments of consecutive clusters drawn with one face (UTF-16 offsets)
  const segs = [];
  for (const [i, c] of clusters.entries()) {
    let f = chosen[i];
    if (!f) {
      const ps = fallbackPs.get(base + c.g);
      f = ps ? await faceByName(ps) : null;
      if (!f || !(await draws(f, c.g))) {
        if (INK.test(c.g)) return null;
        f = stack[0];
        if (!f) return null;
      }
    }
    const last = segs[segs.length - 1];
    if (last && last.f === f) last.len += c.g.length;
    else segs.push({ f, start: c.at, len: c.g.length });
  }
  const spacing = st.spacing || 0, wordSpacing = st.wordSpacing || 0;
  const glyphs = [];
  let pen = 0;
  for (const sg of segs) {
    const { H, font, upem } = await hbFont(sg.f);
    const k = size / upem;
    const buf = new H.Buffer();
    buf.addText(text, sg.start, sg.len);
    buf.setDirection(H.Direction.LTR);
    buf.guessSegmentProperties();
    // text objects are laid out and drawn without kerning or optional
    // ligatures (render.js textWidth, drawObject: fontKerning 'none',
    // textRendering 'optimizeSpeed'), so they are shaped without them too
    const feats = ['kern', 'liga', 'clig', 'dlig', 'hlig', 'calt'].map((t) => new H.Feature(t, 0));
    H.shape(font, buf, feats);
    const infos = buf.getGlyphInfos(), pos = buf.getGlyphPositions();
    const end = sg.start + sg.len;
    for (let i = 0; i < infos.length; i++) {
      const gid = infos[i].codepoint, cl = infos[i].cluster;
      if (!gid) return null; // .notdef: the browser would have fallen back
      // the characters of this glyph's cluster go with its first glyph
      const first = i === 0 || infos[i - 1].cluster !== cl;
      let next = end;
      for (let j = i + 1; j < infos.length; j++) if (infos[j].cluster !== cl) { next = infos[j].cluster; break; }
      if (next < cl) return null; // not left to right
      const chars = first ? r.text.slice(cl, next) : '';
      glyphs.push({
        f: sg.f, gid, x: pen + pos[i].xOffset * k, y: pos[i].yOffset * k, adv: (sg.f.font.glyphs.get(gid)?.advanceWidth ?? 0) / (sg.f.font.unitsPerEm || upem),
        text: chars, cl, first, synthBold: bold && !sg.f.bold, synthItalic: italic && !sg.f.italic, hb: font, upem,
      });
      pen += pos[i].xAdvance * k + (first ? spacing * [...chars].length + wordSpacing * (chars.replace(/[\t\n\f\r]/g, ' ').match(WORD_SEP) || []).length : 0);
    }
  }
  // The canvas measurement layoutText uses decides where clusters go. When
  // HarfBuzz's advances add up to it, they are used; otherwise (kerning from a
  // legacy 'kern' table or AAT, which this HarfBuzz build doesn't apply but
  // the browser does) each cluster goes where the canvas puts it: the width of
  // the text through it, less its own width. runMatches then checks the glyphs.
  const tol = Math.max(0.02, 0.003 * size);
  if (Math.abs(pen - runWidth(r)) > tol) {
    let dx = 0, spaces = 0, cps = 0;
    for (const g of glyphs) {
      if (g.first) {
        const before = r.text.slice(0, g.cl);
        cps = [...before].length;
        spaces = (before.replace(/[\t\n\f\r]/g, ' ').match(WORD_SEP) || []).length;
        const nx = textWidth(r.text.slice(0, g.cl + g.text.length), st) - textWidth(g.text, st) + spacing * cps + wordSpacing * spaces;
        dx = nx - g.x;
      }
      g.x += dx;
    }
  }
  return glyphs;
}

// Skia's fake bold: the outline grows by an interpolated share of the size
// (1/24 at 9 px and below, 1/32 at 36 and above), stroked and filled.
const fakeBoldWidth = (size) => size * (size <= 9 ? 1 / 24 : size >= 36 ? 1 / 32 : 1 / 24 + ((size - 9) / 27) * (1 / 32 - 1 / 24));

// Does the run, drawn from the shaped glyphs' outlines, look like the canvas
// drawing it the way drawObject does? Compared in windows about one em wide,
// at about 32 px per em, after a 3x3 blur, at the best vertical shift of up to
// one pixel (the canvas snaps baselines to pixels).
const pathCache = new WeakMap();
function glyphPath(g) {
  let m = pathCache.get(g.hb);
  if (!m) pathCache.set(g.hb, (m = new Map()));
  if (!m.has(g.gid)) m.set(g.gid, new Path2D(g.hb.glyphToPath(g.gid)));
  return m.get(g.gid);
}
export async function runMatches(r, glyphs, tick = null) {
  const st = r.style, size = st.size;
  const S = Math.max(1, Math.min(8, 32 / size));
  const w = runWidth(r);
  const pad = Math.ceil(size * S * 0.6);
  const W = Math.ceil(w * S) + 2 * pad, H = Math.ceil(size * 2.2 * S);
  const base = size * 1.5; // baseline, in units from the top
  const win = Math.max(8, Math.round(size * S));
  const nwin = Math.ceil(W / win);
  const shifts = [0, 1, -1];
  const bad = shifts.map(() => new Float64Array(nwin)), ink = shifts.map(() => new Float64Array(nwin));
  // (in tiles at most 4096 px wide, with a margin for the blur, yielding
  // between them: a long run never blocks the page for long)
  const TW = 4096, M = 2;
  for (let tx = 0; tx < W; tx += TW) {
    const tw = Math.min(TW, W - tx) + 2 * M;
    const draw = (fn) => {
      const c = new OffscreenCanvas(tw, H);
      const g = c.getContext('2d', { willReadFrequently: true });
      fn(g, pad - tx + M);
      return g.getImageData(0, 0, tw, H).data;
    };
    // both in black whatever the text's color: only the shapes are compared
    const shown = draw((g, ox) => {
      g.setTransform(S, 0, 0, S, ox, 0);
      g.font = cssFont(st, size);
      g.fontKerning = 'none';
      g.textRendering = 'optimizeSpeed'; // (as drawObject)
      g.letterSpacing = `${st.spacing || 0}px`;
      g.wordSpacing = `${st.wordSpacing || 0}px`;
      g.fillStyle = '#000';
      g.textBaseline = 'alphabetic';
      const dr = drawnRun(r);
      g.fillText(dr.text, dr.dx, base);
    });
    const ours = draw((g, ox) => {
      g.fillStyle = '#000';
      g.strokeStyle = '#000';
      for (const gl of glyphs) {
        const k = size / gl.upem;
        g.setTransform(S, 0, 0, S, ox, 0);
        g.translate(gl.x, base - gl.y);
        g.transform(k, 0, gl.synthItalic ? 0.25 * k : 0, -k, 0, 0); // (glyph space is y up)
        const p = glyphPath(gl);
        g.fill(p);
        if (gl.synthBold) {
          g.lineWidth = fakeBoldWidth(size) / k;
          g.lineJoin = 'miter';
          g.stroke(p);
        }
      }
    });
    const blur = (d) => {
      const o = new Float32Array(tw * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < tw; x++) {
        let sum = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const X = x + dx, Y = y + dy;
          if (X >= 0 && Y >= 0 && X < tw && Y < H) (sum += d[(Y * tw + X) * 4 + 3]), n++;
        }
        o[y * tw + x] = sum / n;
      }
      return o;
    };
    const a = blur(shown), b = blur(ours);
    shifts.forEach((dy, si) => {
      for (let y = 1; y < H - 1; y++) for (let x = M; x < tw - M; x++) {
        const p = y * tw + x, q = (y + dy) * tw + x, wi = ((x - M + tx) / win) | 0;
        if (Math.abs(a[p] - b[q]) > 64) bad[si][wi]++;
        if (a[p] > 64 || b[q] > 64) ink[si][wi]++;
      }
    });
    await breathe(tick);
  }
  return shifts.some((_, si) => {
    for (let i = 0; i < nwin; i++) if (bad[si][i] > 0.06 * ink[si][i] + 3) return false;
    return true;
  });
}

// Let the page breathe during long work (no task over ~25 ms of it), and
// tell the save the work is for that it is moving (`tick`: its onProgress, exporter.js).
let lastBreath = 0;
async function breathe(tick) {
  tick?.();
  if (performance.now() - lastBreath < 25) return;
  await new Promise((r) => setTimeout(r, 0));
  lastBreath = performance.now();
}

// Shaped and checked runs, by everything that decides them, across pages and
// saves (the same header on every page is shaped and checked once).
const runCache = new Map();
const RUN_CACHE = 4000;
async function shapedRun(r, tick = null) {
  const st = r.style;
  const key = JSON.stringify([st.family, st.weight || 400, !!st.italic, st.size, st.spacing || 0, st.wordSpacing || 0, r.text]);
  let v = runCache.get(key);
  if (v) {
    runCache.delete(key);
    runCache.set(key, v);
    return v;
  }
  await breathe(tick);
  const glyphs = await shapeRun(r);
  v = glyphs && glyphs.every((g) => embeddable(g.f) && !(INK.test(g.text) && !g.f.font.glyphs.get(g.gid)?.path?.commands?.length)) && (await runMatches(r, glyphs, tick)) ? glyphs : null;
  runCache.set(key, v);
  if (runCache.size > RUN_CACHE) runCache.delete(runCache.keys().next().value);
  return v;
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

const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');
const utf16hex = (s) => {
  let h = '';
  for (let i = 0; i < s.length; i++) h += hex4(s.charCodeAt(i));
  return h;
};

// A name record in English from any platform (opentype.js's getEnglishName
// stops at the first platform, which may lack it).
const nameOf = (names, key) => {
  for (const plat of ['windows', 'macintosh', 'unicode']) {
    const v = names?.[plat]?.[key];
    if (v && (v.en ?? Object.values(v)[0])) return v.en ?? Object.values(v)[0];
  }
  return null;
};

// A built font, parsed back: table directory, checksums, glyph count, advance
// widths, outlines' extent, cmap round trip, embedding flags and copyright.
// Returns '' when it is sound, else what is wrong.
export function checkFont(bytes, want, fsType, copyright) {
  try {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const n = v.getUint16(4);
    if (12 + 16 * n > bytes.length) return 'table directory';
    const sum = (o, len, head) => {
      let s = 0;
      for (let i = 0; i < len; i += 4) {
        let w = 0;
        for (let j = 0; j < 4; j++) w = (w << 8) | (i + j < len ? bytes[o + i + j] : 0);
        if (head && i === 8) w = 0;
        s = (s + (w >>> 0)) >>> 0;
      }
      return s;
    };
    const tags = new Set();
    for (let i = 0; i < n; i++) {
      const r = 12 + 16 * i;
      const tag = String.fromCharCode(...bytes.subarray(r, r + 4));
      const cs = v.getUint32(r + 4), o = v.getUint32(r + 8), len = v.getUint32(r + 12);
      if (o % 4 || o + len > bytes.length) return `table ${tag} outside the file`;
      if (sum(o, len, tag === 'head') !== cs) return `table ${tag} checksum`;
      tags.add(tag);
    }
    for (const t of ['head', 'hhea', 'maxp', 'hmtx', 'cmap', 'name', 'post', 'OS/2']) if (!tags.has(t)) return 'no ' + t;
    if (!tags.has('CFF ') && !tags.has('glyf')) return 'no outlines';
    const f = opentype.parse(toAB(bytes));
    if (f.glyphs.length !== want.length) return `glyph count ${f.glyphs.length} != ${want.length}`;
    const seen = new Map();
    for (const w of want) if (w.uni != null) seen.set(w.uni, (seen.get(w.uni) || 0) + 1);
    for (let k = 0; k < want.length; k++) {
      const g = f.glyphs.get(k), w = want[k];
      if (Math.abs((g.advanceWidth ?? 0) - w.adv) > 0.5) return `glyph ${k} advance`;
      const a = g.getBoundingBox(), b = w.box;
      if (b && Math.max(Math.abs(a.x1 - b.x1), Math.abs(a.y1 - b.y1), Math.abs(a.x2 - b.x2), Math.abs(a.y2 - b.y2)) > 2) return `glyph ${k} outline`;
      if (w.uni != null && seen.get(w.uni) === 1 && f.charToGlyphIndex(String.fromCodePoint(w.uni)) !== k) return `cmap for glyph ${k}`;
    }
    if ((f.tables.os2?.fsType ?? 0) !== fsType) return 'fsType';
    if (copyright && nameOf(f.names, 'copyright') !== copyright) return 'copyright';
    return '';
  } catch (e) {
    return 'unreadable: ' + e.message;
  }
}

// One writer per export: fonts are shared by every page and embedded, as
// subsets, at the end (finish).
// Can `r` (page units) lie over an image of `page`? From the page's image
// placements as c-ocr's page classifier reads them (ocrpage.js makeup: the
// content walked by pdf-lib in a worker, no image decoded). Only where one
// may does the raster survey (rasterInfo, which decodes the page's images)
// decide; rasterAt needs images painting 90% of `r`, which nothing outside
// every placement can. Unsure (unreadable content, a failure): true. (integ)
async function mayLieOverImage(page, r) {
  if (page._infoDone) return true; // (surveyed already: rasterAt answers at no cost)
  try {
    const { makeup } = await import('./ocrpage.js');
    const m = await makeup(page);
    usedMakeup = true;
    if (!m || m.incomplete) return true; // (a form or stream it couldn't walk: the survey decides)
    return m.images.some((im) => im.x < r.x + r.w + 1 && r.x - 1 < im.x + im.w && im.y < r.y + r.h + 1 && r.y - 1 < im.y + im.h);
  } catch {
    return true;
  }
}
let usedMakeup = false;

export function textWriter(out, tick = null) {
  const entries = new Map(); // face key -> [{ face, ref, codes: Map, list: [{ gid, text }], widths }]
  const pageNames = new WeakMap(); // page node -> Map(entry | 'gs'+a -> resource name)
  const resName = (pg, key, make) => {
    let m = pageNames.get(pg.node);
    if (!m) pageNames.set(pg.node, (m = new Map()));
    if (!m.has(key)) m.set(key, make());
    return m.get(key);
  };
  // the face's subset with room for these (gid, text) pairs
  const entryFor = (f, pairs) => {
    let list = entries.get(f.key);
    if (!list) entries.set(f.key, (list = []));
    let e = list[list.length - 1];
    const fresh = e ? new Set(pairs.filter((p) => !e.codes.has(p))).size : Infinity;
    if (!e || e.list.length + fresh > MAX_GLYPHS) list.push((e = { face: f, ref: out.context.nextRef(), codes: new Map(), list: [], widths: [] }));
    return e;
  };
  const codeFor = (e, gid, text, adv) => {
    const k = gid + '|' + text;
    if (!e.codes.has(k)) {
      e.list.push({ gid, text });
      e.widths.push(adv * 1000);
      e.codes.set(k, e.list.length); // code = glyph index in the subset (0 is .notdef)
    }
    return e.codes.get(k);
  };

  // Content-stream operators that draw text object `o` on output page `pg`
  // (page units -> PDF by `toPdf`), as { ops, entries } (the fonts they use),
  // or null if it must be saved as a picture.
  async function textObjectOps(pg, page, o, toPdf, { raster = true } = {}) {
    if (o.kind !== 'text' || o.rasterScale || o.texture || o.bilevel || o.softness > 0) return null;
    // where it is now: over a scan or photo it is drawn like scan text (a
    // page with no raster content at all needs no survey)
    if (raster && (await mayLieOverImage(page, objectBounds(o)))) {
      await rasterInfo(page);
      if (rasterAt(page, objectBounds(o))) return null;
    }
    const lay = layoutText(o);
    const lines = [];
    for (const [li, ln] of lay.lines.entries()) {
      const runs = [];
      for (const [ri, r] of ln.runs.entries()) {
        if (!r.text || (!r.text.trim() && !r.style.underline)) continue;
        const glyphs = await shapedRun(r, tick);
        if (!glyphs) return null;
        runs.push({ r, glyphs, li, ri });
      }
      lines.push({ ln, runs });
    }
    // (each glyph written, in order, with the typed character its cluster starts at: what Find
    // reads the saved form by, exporter.js glyphs)
    const log = [];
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
    const used = new Set();
    for (const { ln, runs } of lines) {
      for (const { r, glyphs, li, ri } of runs) {
        const st = r.style, size = st.size;
        const col = rgb(st.color).map(num).join(' '), line = rgb(st.strokeColor || st.color).map(num).join(' ');
        const x0 = ln.x + r.x, base = ln.baseline - (st.rise || 0); // (a raised or lowered run: drawObject)
        // pieces of glyphs sharing a face, synthesized style and baseline offset
        // (and at most half a subset's glyphs each, so one always fits)
        const pieces = [];
        for (const g of glyphs) {
          const last = pieces[pieces.length - 1];
          if (last && last.f === g.f && last.synthBold === g.synthBold && last.synthItalic === g.synthItalic && last.y === g.y && last.glyphs.length < MAX_GLYPHS / 2) last.glyphs.push(g);
          else pieces.push({ f: g.f, synthBold: g.synthBold, synthItalic: g.synthItalic, y: g.y, glyphs: [g] });
        }
        let body = '';
        for (const [dx, dy] of copiesOf(st)) for (const pc of pieces) {
          const e = entryFor(pc.f, pc.glyphs.map((g) => g.gid + '|' + g.text));
          used.add(e);
          const name = resName(pg, e, () => String(pg.node.newFontDictionary('LsF', e.ref)));
          const stroke = (st.stroke > 0 ? st.stroke : 0) + (pc.synthBold ? fakeBoldWidth(size) : 0);
          body += `BT ${name} ${num(size)} Tf ${stroke ? `${st.hollow ? 1 : 2} Tr ${num(stroke)} w 10 M 0 j ` : '0 Tr '}`;
          body += `1 0 ${pc.synthItalic ? '0.25' : '0'} 1 ${num(x0 + dx + pc.glyphs[0].x)} ${num(pc.y - base - dy)} Tm [`;
          pc.glyphs.forEach((g, k) => {
            body += `<${hex4(codeFor(e, g.gid, g.text, g.adv))}>`;
            log.push({ t: g.text, ids: Array.from({ length: g.text.length }, (_, c) => typedCharId(o, li, ri, g.cl + c)) });
            const nx = pc.glyphs[k + 1];
            if (nx) {
              const tj = (-(nx.x - g.x - g.adv * size) / size) * 1000;
              if (Math.abs(tj) > 0.0005) body += num(tj);
            }
          });
          body += '] TJ ET\n';
        }
        if (body) ops += `${col} rg ${line} RG\n${body}`;
        if (st.underline) {
          const u = underlineOf(st), t = u.t, y = base + u.y;
          ops += `${rgb(u.color).map(num).join(' ')} rg ${num(x0)} ${num(-(y + t))} ${num(r.w)} ${num(t)} re f\n`;
        }
      }
    }
    return { ops: ops + 'Q\n', entries: used, glyphs: log };
  }

  // Embed every font used, as subsets of the glyphs the pages show, each
  // checked after it is built. Returns the entries that failed (their objects
  // must be drawn as pictures instead).
  function finish() {
    // (the classifier's worker holds a parsed copy of the file: let it go,
    // unless Recognize Text is using it)
    if (usedMakeup) (usedMakeup = false), import('./ocrpage.js').then((m) => m.releaseMakeupIfIdle()).catch(() => {});
    const ctx = out.context;
    const failed = new Set();
    // subset tags already in the file (copied fonts), so ours are unique
    const tags = new Set();
    for (const [, obj] of ctx.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFDict)) continue;
      for (const key of ['BaseFont', 'FontName']) {
        const m = String(obj.get(N(key)) ?? '').match(/^\/([A-Z]{6})\+/);
        if (m) tags.add(m[1]);
      }
    }
    for (const list of entries.values()) for (const e of list) {
      if (!e.list.length) continue;
      try {
        build(e);
      } catch (err) {
        console.warn('font build failed', e.face.ps, err);
        failed.add(e);
      }
    }
    function build(e) {
      const f = e.face, src = f.font, upm = src.unitsPerEm || 1000;
      const g0 = src.glyphs.get(0);
      const glyphs = [new opentype.Glyph({ name: '.notdef', advanceWidth: g0?.advanceWidth ?? upm / 2, path: g0?.path || new opentype.Path() })];
      const want = [{ adv: glyphs[0].advanceWidth, box: null, uni: null }];
      e.list.forEach(({ gid, text }, k) => {
        const g = src.glyphs.get(gid);
        const uni = text ? text.codePointAt(0) : undefined;
        glyphs.push(new opentype.Glyph({ name: 'g' + (k + 1), unicode: uni, advanceWidth: g.advanceWidth, path: g.path }));
        want.push({ adv: g.advanceWidth ?? 0, box: g.path.commands.length ? g.path.getBoundingBox() : null, uni: uni ?? null });
      });
      const ps = (f.ps || 'Font').replace(/[^\x21-\x7e]|[[\]()<>{}/%]/g, '') || 'Font';
      let asc = src.ascender, desc = src.descender;
      if (!(asc > 0)) asc = upm * 0.8;
      if (!(desc < 0)) desc = -upm * 0.2;
      const sub = new opentype.Font({ familyName: ps, styleName: 'Regular', postScriptName: ps, unitsPerEm: upm, ascender: asc, descender: desc, glyphs });
      // the source's embedding flags and name records, unchanged (only the
      // PostScript name is the one the PDF uses)
      if (f.names) {
        const names = structuredClone(f.names);
        for (const plat of Object.values(names)) if (plat && typeof plat === 'object' && plat.postScriptName) plat.postScriptName = { en: ps };
        sub.names = names;
      }
      sub.tables.os2 = { ...(sub.tables.os2 || {}), fsType: f.fsType };
      let bytes;
      try {
        bytes = new Uint8Array(sub.toArrayBuffer());
      } catch (err) {
        console.warn('font build failed', ps, err);
        failed.add(e);
        return;
      }
      const copyright = f.names ? nameOf(f.names, 'copyright') : null;
      const problem = checkFont(bytes, want, f.fsType, copyright);
      if (problem) {
        console.warn(`font ${ps} failed its check (${problem}); its text is saved as pictures`);
        failed.add(e);
        return;
      }
      // a subset tag of its own: from its content, moved on until unused
      let h = 2166136261;
      for (const c of ps) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
      for (const { gid, text } of e.list) for (const v of [gid, ...[...text].map((c) => c.codePointAt(0))]) h = Math.imul(h ^ v, 16777619);
      let tag;
      for (let bump = 0; ; bump++) {
        let x = (h ^ Math.imul(bump, 2654435761)) >>> 0;
        tag = '';
        for (let i = 0; i < 6; i++) (tag += String.fromCharCode(65 + (x % 26))), (x = Math.floor(x / 26) + bump * 31);
        if (!tags.has(tag)) break;
      }
      tags.add(tag);
      const name = `${tag}+${ps}`;
      const k = 1000 / upm;
      let bb = [Infinity, Infinity, -Infinity, -Infinity];
      for (const w of want) if (w.box) bb = [Math.min(bb[0], w.box.x1), Math.min(bb[1], w.box.y1), Math.max(bb[2], w.box.x2), Math.max(bb[3], w.box.y2)];
      if (!isFinite(bb[0])) bb = [0, desc, upm, asc];
      const os2 = src.tables.os2 || {};
      const italic = f.italic || (src.tables.post?.italicAngle ?? 0) !== 0;
      const serif = /Times|Georgia|Caladea|Palatino|Baskerville|Didot|Hoefler|Garamond|Serif|Roman|Cambria|Minion/i.test(ps) && !/Sans/i.test(ps);
      const fixed = !!src.tables.post?.isFixedPitch;
      const file = ctx.flateStream(bytes, { Subtype: 'OpenType' });
      const desc0 = ctx.obj({
        Type: 'FontDescriptor', FontName: name,
        Flags: 4 | (fixed ? 1 : 0) | (serif ? 2 : 0) | (italic ? 64 : 0),
        FontBBox: bb.map((v) => Math.round(v * k)),
        ItalicAngle: src.tables.post?.italicAngle ?? 0,
        Ascent: f.asc ?? Math.round(asc * k), Descent: f.desc ?? Math.round(desc * k), // (an embedded face's as its file had them)
        CapHeight: Math.round((os2.sCapHeight || asc * 0.7) * k),
        StemV: f.bold ? 120 : 80,
        ...(f.bold ? { FontWeight: 700 } : {}),
        FontFile3: ctx.register(file),
      });
      const cid = ctx.obj({
        Type: 'Font', Subtype: 'CIDFontType0', BaseFont: name,
        CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 },
        FontDescriptor: ctx.register(desc0),
        DW: 0,
        W: [1, e.widths.map((w) => +w.toFixed(3))],
      });
      let cmap = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';
      // (glyphs after the first of a cluster carry no text of their own: an
      // empty mapping, so extraction gives nothing for them, not a glyph id)
      const mapped = e.list.map(({ text }, j) => [j + 1, text.replace(/[\t\n\f\r]/g, ' ')]);
      for (let i = 0; i < mapped.length; i += 100) {
        const part = mapped.slice(i, i + 100);
        cmap += `${part.length} beginbfchar\n` + part.map(([c, t]) => `<${hex4(c)}> <${utf16hex(t)}>`).join('\n') + '\nendbfchar\n';
      }
      cmap += 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
      ctx.assign(e.ref, ctx.obj({
        Type: 'Font', Subtype: 'Type0', BaseFont: name, Encoding: 'Identity-H',
        DescendantFonts: [ctx.register(cid)],
        ToUnicode: ctx.register(ctx.flateStream(cmap)),
      }));
    }
    // (a failed font's name may already be in page resources: a plain
    // stand-in keeps the file valid; nothing draws with it)
    for (const e of failed) ctx.assign(e.ref, ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' }));
    return failed;
  }
  // (every font of this export: all of them count as failed if finish throws)
  const allEntries = () => {
    const all = new Set([...entries.values()].flat());
    for (const e of all) if (!out.context.lookup(e.ref)) out.context.assign(e.ref, out.context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' }));
    return all;
  };
  return { textObjectOps, finish, allEntries };
}

export const _test = { cssFamilies, shapeRun, runMatches, checkFont, embeddable };
