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
  'Arial Narrow', 'Times New Roman', 'Georgia', 'Caladea', 'Palatino', 'Baskerville', 'Courier New', 'Courier', 'Menlo',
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
export function matchScannedFont(ink, w, h, text, { left, right, baseline, inkTop, gray, box }) {
  const t = text.trim();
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
  const massScan = dark.reduce((a, b) => a + b, 0) || 1;
  // ink blobs: columns of ink split by clear gaps
  const words = t.split(/\s+/);
  const blobs = [];
  const minGap = Math.max(2, 0.15 * asc);
  for (let x = left, g = -1, s0 = left; x <= right + 1; x++) {
    let any = false;
    for (let y = y0; y < y1 && !any && x <= right; y++) any = ink[y * w + x] > 0;
    if (!any && g < 0) g = x;
    if ((any || x > right) && g >= 0) {
      if (x - g >= minGap || x > right) { blobs.push([s0, g]); s0 = x; }
      g = -1;
    }
  }
  // compare at ~10 px cap height, about what a 150-200 dpi scan has
  const k = Math.max(1, Math.round(asc / 10));
  const pw = Math.ceil(bw / k), ph = Math.ceil(bh / k);
  const pool = (v) => {
    const out = new Float32Array(pw * ph);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) out[Math.floor(y / k) * pw + Math.floor(x / k)] += v[y * bw + x];
    return out;
  };
  const target = pool(dark);
  const corr = (a, b) => {
    let ma = 0, mb = 0;
    for (let i = 0; i < a.length; i++) { ma += a[i]; mb += b[i]; }
    ma /= a.length; mb /= b.length;
    let sab = 0, saa = 0, sbb = 0;
    for (let i = 0; i < a.length; i++) { const da = a[i] - ma, db = b[i] - mb; sab += da * db; saa += da * da; sbb += db * db; }
    return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0;
  };
  const c = makeCanvas(w, h);
  const ctx = ctxOf(c);
  let best = null;
  const all = [];
  globalThis.__matchDbg = all;
  for (const fam of MATCH_FAMILIES) {
    for (const bold of [false, true]) {
      const style = familyStyle(fam, bold);
      ctx.font = cssFont(style, 100);
      const sizeV = (100 * asc) / (ctx.measureText(t).actualBoundingBoxAscent || 1);
      const wordW = words.map((wd) => { const m = ctx.measureText(wd); return m.actualBoundingBoxLeft + m.actualBoundingBoxRight; });
      if (wordW.some((v) => v <= 0)) continue;
      // which blobs make up each word (OCR may drop or add a space): the
      // grouping whose widths fit this face best, starting from its cap-height
      // size, then again at the size those words give
      let spans = null, size = sizeV, inkW, scanW;
      for (let it = 0; it < 3; it++) {
        spans = alignWords(wordW.map((v) => (v * size) / 100), blobs);
        inkW = spans ? wordW : [ctx.measureText(t)].map((m) => m.actualBoundingBoxLeft + m.actualBoundingBoxRight);
        scanW = spans ? spans.map(([a, b]) => b - a) : [inkWidth];
        size = (100 * scanW.reduce((a, b) => a + b, 0)) / inkW.reduce((a, b) => a + b, 0);
      }
      // per-word width error, in em
      const rms = Math.sqrt(inkW.reduce((e, v, i) => e + ((v * size) / 100 - scanW[i]) ** 2, 0) / inkW.length) / size;
      ctx.clearRect(0, 0, w, h);
      ctx.font = cssFont(style, size);
      ctx.fillStyle = '#000';
      (spans ? words : [t]).forEach((wd, i) => ctx.fillText(wd, (spans ? spans[i][0] : left) + ctx.measureText(wd).actualBoundingBoxLeft, baseline));
      const a = ctx.getImageData(x0, y0, bw, bh).data;
      const alpha = new Float32Array(bw * bh);
      let mass = 0;
      for (let i = 0; i < bw * bh; i++) mass += alpha[i] = a[i * 4 + 3] / 255;
      const cc = corr(pool(alpha), target);
      const score = cc - 0.5 * Math.abs(Math.log(size / sizeV)) - 1.5 * rms - 0.6 * Math.abs(Math.log((mass || 1) / massScan));
      all.push({ fam, bold, size: +size.toFixed(2), sizeV: +sizeV.toFixed(2), blobs: blobs.length, words: words.length, score: +score.toFixed(3), cc: +cc.toFixed(3), v: +(size / sizeV).toFixed(3), rms: +rms.toFixed(3), mass: +(mass / massScan).toFixed(2) });
      if (!best || score > best.score) best = { family: fam, bold, sizePx: size, score, spans, rms };
    }
  }
  if (!best) return null;
  // the scan's spacing: runs of spaces back where the gaps are that wide, and
  // what's left over as word spacing so the line ends where the scan's does
  best.text = t;
  best.wordSpacingPx = 0;
  const { spans } = best;
  // only when the words fit their ink; runs of spaces are certain in
  // monospaced text, in proportional text only where the gap is wide
  if (spans && words.length > 1 && best.rms < 0.12) {
    const mono = MONO.has(best.family);
    ctx.font = cssFont(familyStyle(best.family, best.bold), best.sizePx);
    const sp = ctx.measureText(' ').width;
    const pen = (i) => spans[i][0] + ctx.measureText(words[i]).actualBoundingBoxLeft;
    let out = words[0], n = 0, rest = 0;
    for (let i = 1; i < words.length; i++) {
      const extra = pen(i) - pen(i - 1) - ctx.measureText(words[i - 1] + ' ').width;
      const more = mono || extra > 1.5 * sp ? Math.max(0, Math.round(extra / sp)) : 0;
      out += ' '.repeat(1 + more) + words[i];
      n += 1 + more;
      rest += extra - more * sp;
    }
    best.text = out;
    const ws = rest / n;
    if (Math.abs(ws) > 0.01 * best.sizePx) best.wordSpacingPx = Math.max(-0.15 * best.sizePx, Math.min(0.3 * best.sizePx, ws));
  }
  return best;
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
