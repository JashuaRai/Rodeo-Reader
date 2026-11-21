// Copy the browser builds we need out of node_modules into renderer/vendor.
import { cpSync, mkdirSync } from 'node:fs';
const nm = new URL('../node_modules/', import.meta.url).pathname;
const out = new URL('../renderer/vendor/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const copy = (from, to) => cpSync(nm + from, out + to, { recursive: true });
copy('pdfjs-dist/build/pdf.mjs', 'pdf.mjs');
copy('pdfjs-dist/build/pdf.worker.mjs', 'pdf.worker.mjs');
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
