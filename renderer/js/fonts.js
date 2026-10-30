// Font matching: rebuild embedded PDF fonts with real Unicode cmaps, find
// installed equivalents, and match scanned text against candidate fonts.
import * as opentype from '../vendor/opentype.mjs';
import { fontObject, glyphMaps } from './pdfengine.js';
import { makeCanvas, ctxOf } from './raster.js';

// Families the user can pick, and that scanned text is matched against.
export const FONT_CHOICES = [
  'Helvetica', 'Helvetica Neue', 'Arial', 'Arial Narrow', 'Carlito', 'Verdana', 'Tahoma', 'Trebuchet MS',
  'Gill Sans', 'Futura', 'Avenir Next', 'Optima', 'Times New Roman', 'Times', 'Georgia', 'Caladea',
  'Palatino', 'Baskerville', 'Hoefler Text', 'Didot', 'Courier New', 'Courier', 'Menlo', 'American Typewriter',
];
const MATCH_FAMILIES = [
  'Helvetica', 'Arial', 'Carlito', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Gill Sans', 'Futura', 'Avenir Next',
  'Arial Narrow', 'Times New Roman', 'Georgia', 'Caladea', 'Palatino', 'Baskerville', 'Courier New', 'Menlo',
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

const faceCache = new Map();
// Register an installed face (by PostScript or full name) as its own family.
async function localFace(name, bold, italic) {
  if (!name) return null;
  const k = `${name}|${bold}|${italic}`;
  if (!faceCache.has(k)) {
    const fam = 'lsx-' + name.replace(/[^A-Za-z0-9]/g, '') + (bold ? '-b' : '') + (italic ? '-i' : '');
    const face = new FontFace(fam, `local("${name.replace(/"/g, '')}")`, { weight: bold ? '700' : '400', style: italic ? 'italic' : 'normal' });
    faceCache.set(k, face.load().then(() => (document.fonts.add(face), fam), () => null));
  }
  return faceCache.get(k);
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

// Build a font whose cmap maps real Unicode to the embedded glyph outlines,
// so the browser can type with the PDF's own font.
async function rebuildFont(fo, glyphMap, family, bold, italic) {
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
      glyphs.push(new opentype.Glyph({ name: 'u' + cp.toString(16), unicode: cp, advanceWidth: adv, path: src ? src.path : new opentype.Path() }));
      seen.add(cp);
    }
    if (glyphs.length < 2) return null;
    let asc = f.ascender, desc = f.descender;
    if (!(asc > 0) || asc > upm * 1.5) asc = upm * 0.8;
    if (!(desc < 0) || desc < -upm) desc = -upm * 0.2;
    const nf = new opentype.Font({ familyName: family, styleName: 'Regular', unitsPerEm: upm, ascender: asc, descender: desc, glyphs });
    const face = new FontFace(family, nf.toArrayBuffer(), { weight: bold ? '700' : '400', style: italic ? 'italic' : 'normal' });
    await face.load();
    document.fonts.add(face);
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
export async function pdfFontStyle(page, loadedName) {
  page._fontStyles ||= new Map();
  if (page._fontStyles.has(loadedName)) return page._fontStyles.get(loadedName);
  const p = (async () => {
    const fo = fontObject(page.pdfPage, loadedName);
    const maps = await glyphMaps(page.pdfPage);
    const glyphMap = maps.get(loadedName) || new Map();
    const raw = (fo?.data && embeddedName(fo)) || fo?.systemFontInfo?.baseFontName || '';
    const info = parseFontName(raw);
    const bold = info.bold || !!fo?.bold || !!fo?.black;
    const italic = info.italic || !!fo?.italic;
    const generic = ['serif', 'sans-serif', 'monospace'].includes(fo?.fallbackName) ? fo.fallbackName : 'sans-serif';
    const exact = info.name ? await localFace(info.name, bold, italic) : null;
    const subst = SUBST[info.key] || widthMatch(glyphMap, generic, bold, italic);
    let rebuilt = null;
    if (!exact && fo?.data && !fo.isType3Font && glyphMap.size) {
      rebuilt = await rebuildFont(fo, glyphMap, `lsr-${page.id}-${loadedName}`, bold, italic);
    }
    const stack = [exact || rebuilt?.family, subst, generic].filter(Boolean);
    return {
      family: [...new Set(stack)].map(quote).join(', '),
      weight: bold ? 700 : 400,
      italic,
      label: (info.family || subst) + (bold ? ' Bold' : '') + (italic ? ' Italic' : ''),
      source: exact ? 'installed' : rebuilt ? 'embedded' : 'substitute',
    };
  })();
  page._fontStyles.set(loadedName, p);
  return p;
}

export function familyStyle(fam, bold = false, italic = false) {
  return { family: `${quote(fam)}, ${/Times|Georgia|Caladea|Palatino|Baskerville|Hoefler|Didot/.test(fam) ? 'serif' : 'sans-serif'}`, weight: bold ? 700 : 400, italic };
}

function boxBlur(a, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < w && yy < h) { sum += a[yy * w + xx]; n++; }
    }
    out[y * w + x] = sum / n;
  }
  return out;
}

let preload = null;
// Bundled webfonts load lazily; canvas silently falls back until they do.
export function preloadFonts() {
  preload ||= Promise.all(
    [...new Set([...MATCH_FAMILIES, ...FONT_CHOICES])].flatMap((f) => ['400', '700'].flatMap((w) => ['normal', 'italic'].map((st) => document.fonts.load(`${st} ${w} 16px ${quote(f)}`).catch(() => null)))),
  );
  return preload;
}

// Match a scanned line. `ink` is a 0..255 array (w*h) where 255 = ink.
// Width fixes the size; the ascender height and pixel overlap pick the face.
export function matchScannedFont(ink, w, h, text, { left, right, baseline, inkTop }) {
  const raw = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) raw[i] = ink[i] / 255;
  const target = boxBlur(raw, w, h);
  const inkWidth = right - left;
  const asc = baseline - inkTop;
  const c = makeCanvas(w, h);
  const ctx = ctxOf(c);
  let best = null;
  const all = [];
  globalThis.__matchDbg = all;
  const t = text.trim();
  if (!t || inkWidth < 4) return null;
  for (const fam of MATCH_FAMILIES) {
    for (const bold of [false, true]) {
      const style = familyStyle(fam, bold);
      ctx.font = cssFont(style, 100);
      const m0 = ctx.measureText(t);
      const w0 = m0.actualBoundingBoxLeft + m0.actualBoundingBoxRight;
      if (w0 <= 0) continue;
      const size = (100 * inkWidth) / w0;
      const vRatio = asc > 2 ? (m0.actualBoundingBoxAscent * size) / 100 / asc : 1;
      ctx.clearRect(0, 0, w, h);
      ctx.font = cssFont(style, size);
      const m = ctx.measureText(t);
      ctx.fillStyle = '#000';
      ctx.fillText(t, left + m.actualBoundingBoxLeft, baseline);
      const a = ctx.getImageData(0, 0, w, h).data;
      const tmp = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) tmp[i] = a[i * 4 + 3] / 255;
      const p = boxBlur(tmp, w, h);
      let inter = 0, union = 0;
      for (let i = 0; i < w * h; i++) {
        inter += Math.min(p[i], target[i]);
        union += Math.max(p[i], target[i]);
      }
      const iou = union ? inter / union : 0;
      const score = iou - 1.2 * Math.abs(1 - vRatio);
      all.push({ fam, bold, size: +size.toFixed(1), score: +score.toFixed(3), iou: +iou.toFixed(3), v: +vRatio.toFixed(3) });
      if (!best || score > best.score) best = { family: fam, bold, sizePx: size, score, iou, vRatio };
    }
  }
  return best;
}
