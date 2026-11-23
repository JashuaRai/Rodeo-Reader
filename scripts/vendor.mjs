// Copy the browser builds we need out of node_modules into renderer/vendor.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const nm = new URL('../node_modules/', import.meta.url).pathname;
const out = new URL('../renderer/vendor/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const copy = (from, to) => cpSync(nm + from, out + to, { recursive: true });
copy('pdfjs-dist/build/pdf.mjs', 'pdf.mjs');
// pdf.js's worker, keeping a soft hyphen in text content (it drops every format character):
// Find reads one at a line end as a hyphen there, so a word broken by one is found whole
{
  let src = readFileSync(nm + 'pdfjs-dist/build/pdf.worker.mjs', 'utf8');
  const was = '        if (category.isInvisibleFormatMark) {\n          continue;\n        }';
  if (!src.includes(was)) throw new Error('pdf.worker.mjs changed: update the soft hyphen patch in scripts/vendor.mjs');
  src = src.replace(was, '        if (category.isInvisibleFormatMark && glyph.unicode !== "\\u00ad") {\n          continue;\n        }');
  // Text content starts a new item at every font, also between two fonts of one name (a bold and a
  // regular program both named ArialMT): pdf.js joined them, and the second took the first's face
  // when the line was edited (p396)
  {
    const was2 = 'currentTextState.font.name !== textState.font.name || ';
    if (src.split(was2).length !== 2) throw new Error('pdf.worker.mjs changed: update the same-name font patch in scripts/vendor.mjs');
    src = src.replace(was2, () => 'currentTextState.font.name !== textState.font.name || currentTextState.loadedName !== textState.loadedName || ');
  }
  writeFileSync(out + 'pdf.worker.mjs', src);
}
copy('pdfjs-dist/cmaps', 'cmaps');
copy('pdfjs-dist/standard_fonts', 'standard_fonts');
copy('pdfjs-dist/wasm', 'wasm');
copy('pdf-lib/dist/pdf-lib.esm.min.js', 'pdf-lib.mjs');
copy('opentype.js/dist/opentype.mjs', 'opentype.mjs');
copy('acorn/dist/acorn.mjs', 'acorn.mjs');
copy('acorn-walk/dist/walk.mjs', 'acorn-walk.mjs');
// HarfBuzz (the shaper Chromium uses): the text writer shapes runs the way the screen does
copy('harfbuzzjs/dist/index.mjs', 'harfbuzz/index.mjs');
copy('harfbuzzjs/dist/harfbuzz.js', 'harfbuzz/harfbuzz.js');
copy('harfbuzzjs/dist/harfbuzz.wasm', 'harfbuzz/harfbuzz.wasm');
// tiny-inflate (raw deflate) as an ES module that also says how many source
// bytes the data used: the exporter finds where a Flate inline image ends
{
  let src = readFileSync(nm + 'tiny-inflate/index.js', 'utf8');
  src = src.replace('  if (d.destLen < d.dest.length) {', '  // (bytes read into the bit buffer but not used are not consumed)\n  tinf_uncompress.consumed = d.sourceIndex - (d.bitcount >> 3);\n  if (d.destLen < d.dest.length) {');
  src = src.replace('module.exports = tinf_uncompress;', 'export default tinf_uncompress;');
  if (!src.includes('tinf_uncompress.consumed') || !src.includes('export default')) throw new Error('tiny-inflate changed: update scripts/vendor.mjs');
  writeFileSync(out + 'tiny-inflate.mjs', src);
}
