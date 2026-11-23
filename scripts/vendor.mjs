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
  const patch = (was, now) => {
    if (src.split(was).length !== 2) throw new Error('pdf.worker.mjs changed: update the patch of ' + JSON.stringify(was) + ' in scripts/vendor.mjs');
    src = src.replace(was, () => now);
  };
  // Decoded images stay in this process (perf): the worker's canvases are software ones. On the
  // GPU each page picture (33 MB for a 300 dpi scan) was uploaded, kept there while the page
  // showed, and read back to be drawn into the page's own canvas, which is a software one.
  const SOFT = 'getContext("2d", { willReadFrequently: true })';
  patch('  createBitmap(kind, width, height, src) {\n    const canvas = new OffscreenCanvas(width, height);\n    const ctx = canvas.getContext("2d");', `  createBitmap(kind, width, height, src) {\n    const canvas = new OffscreenCanvas(width, height);\n    const ctx = canvas.${SOFT};`);
  patch('      canvas = new OffscreenCanvas(drawWidth, drawHeight);\n      ctx = canvas.getContext("2d");', `      canvas = new OffscreenCanvas(drawWidth, drawHeight);\n      ctx = canvas.${SOFT};`);
  patch('      const canvas = new OffscreenCanvas(width, height);\n      const ctx = canvas.getContext("2d");\n      const imgData = ctx.createImageData(width, height);\n      convertBlackAndWhiteToRGBA({', `      const canvas = new OffscreenCanvas(width, height);\n      const ctx = canvas.${SOFT};\n      const imgData = ctx.createImageData(width, height);\n      convertBlackAndWhiteToRGBA({`);
  // JPEGs are decoded by the browser's libjpeg through createImageBitmap (perf): 4 times less CPU
  // than pdf.js's own decoder in JavaScript (a 300 dpi page 25 ms, not 100), and its pixels are
  // libjpeg's, as other viewers show them. Not through WebCodecs' ImageDecoder (pdf.js's option):
  // that keeps ~0.6 GB of native memory per pass over a scan packet. What it can't take (a colour
  // transform libjpeg wouldn't apply, a missing height, a broken file, a picture too big for one
  // canvas) still goes to pdf.js's decoder. Screen and edits get the same pixels (p118).
  patch('    if (!(await JpegStream.canUseImageDecoder)) {\n      return null;\n    }\n    const jpegOptions', '    const jpegOptions');
  const from = '      const init = {\n        data,\n        type: "image/jpeg",\n        preferAnimation: false\n      };', to = '      return (await decoder.decode()).image;\n';
  const a = src.indexOf(from), b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error('pdf.worker.mjs changed: update the JPEG patch in scripts/vendor.mjs');
  src = src.slice(0, a) + '      if (reducePower) {\n        return null;\n      }\n      return await createImageBitmap(new Blob([data], { type: "image/jpeg" }), { colorSpaceConversion: "none", premultiplyAlpha: "none" });\n' + src.slice(b + to.length);
  // The raster analysis (render.js rasterInfo: the operator list alone, asked for with isEditing)
  // gets no pixels for an opaque image: it only needs where the image is and its size, and the
  // page's own paint has already decoded it once.
  patch('    this._streamSink = streamSink;\n    this.fnArray = [];', '    this._streamSink = streamSink;\n    this.lsNoPixels = (intent & (RenderingIntentFlag.OPLIST | RenderingIntentFlag.IS_EDITING)) === (RenderingIntentFlag.OPLIST | RenderingIntentFlag.IS_EDITING);\n    this.fnArray = [];');
  patch('    operatorList.addImageOps(fn, args, optionalContent, hasMask);\n    if (cacheGlobally) {', `    operatorList.addImageOps(fn, args, optionalContent, hasMask);
    if (!hasMask && !isInline && !this.parsingType3Font && operatorList.lsNoPixels && !(image instanceof JpxStream)) {
      this._sendImgData(objId, null);
      return;
    }
    if (cacheGlobally) {`);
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
