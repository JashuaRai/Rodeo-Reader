// Copy the browser builds we need out of node_modules into renderer/vendor.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const nm = new URL('../node_modules/', import.meta.url).pathname;
const out = new URL('../renderer/vendor/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const copy = (from, to) => cpSync(nm + from, out + to, { recursive: true });
// pdf.js's page side: a decoded picture goes through lsToGpu (pdfengine.js) before the page gets it
{
  let src = readFileSync(nm + 'pdfjs-dist/build/pdf.mjs', 'utf8');
  const patch = (was, now) => {
    if (src.split(was).length !== 2) throw new Error('pdf.mjs changed: update the patch of ' + JSON.stringify(was) + ' in scripts/vendor.mjs');
    src = src.replace(was, () => now);
  };
  patch('        case "Image":\n        case "Pattern":\n          pageProxy.objs.resolve(id, imageData);', `        case "Image":
          if (globalThis.lsToGpu && imageData?.bitmap) {
            globalThis.lsToGpu(imageData.bitmap).then(bitmap => {
              imageData.bitmap = bitmap;
              if (this.destroyed || pageProxy._intentStates.size === 0 || pageProxy.objs.has(id)) {
                bitmap?.close();
              } else {
                pageProxy.objs.resolve(id, bitmap ? imageData : null);
              }
            });
            break;
          }
        case "Pattern":
          pageProxy.objs.resolve(id, imageData);`);
  patch('        case "Image":\n          this.commonObjs.resolve(id, exportedData);', `        case "Image":
          if (globalThis.lsToGpu && exportedData?.bitmap) {
            globalThis.lsToGpu(exportedData.bitmap).then(bitmap => {
              exportedData.bitmap = bitmap;
              if (this.destroyed || this.commonObjs.has(id)) {
                bitmap?.close();
              } else {
                this.commonObjs.resolve(id, bitmap ? exportedData : null);
              }
            });
            break;
          }
          this.commonObjs.resolve(id, exportedData);`);
  // Fonts come again (the worker's cache is bounded, below; trimFonts lets them go here): one that is
  // still being loaded isn't loaded twice, trimFonts hears of every one sent, and a font knows its face
  patch('      if (this.commonObjs.has(id)) {\n        return null;\n      }\n      switch (type) {\n        case "Font":', `      if (type === "Font") {
        this.lsSent?.add(id);
        if (this.lsBinding?.has(id)) {
          return null;
        }
      }
      if (this.commonObjs.has(id)) {
        return null;
      }
      switch (type) {
        case "Font":`);
  patch('          this.fontLoader.bind(font).catch(', '          (this.lsBinding ||= new Set()).add(id);\n          this.fontLoader.bind(font).catch(');
  patch('            this.commonObjs.resolve(id, font);\n          });', '            this.lsBinding.delete(id);\n            this.commonObjs.resolve(id, font);\n          });');
  patch('        this.addNativeFontFace(nativeFontFace);\n        try {', '        this.addNativeFontFace(nativeFontFace);\n        font.lsFace = nativeFontFace;\n        try {');
  writeFileSync(out + 'pdf.mjs', src);
}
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
  const patch = (was, now) => {
    if (src.split(was).length !== 2) throw new Error('pdf.worker.mjs changed: update the patch of ' + JSON.stringify(was) + ' in scripts/vendor.mjs');
    src = src.replace(was, () => now);
  };
  // JPEGs are decoded by the browser's libjpeg through createImageBitmap (perf): a quarter of the
  // CPU of pdf.js's own decoder in JavaScript (a 300 dpi page 25 ms, not 100), and its pixels are
  // libjpeg's, as other viewers show them. Not through WebCodecs' ImageDecoder (pdf.js's option):
  // that keeps ~0.6 GB of native memory per pass over a scan packet. What it can't take (a colour
  // transform libjpeg wouldn't apply, a missing height, a broken file, a picture too big for one
  // canvas) still goes to pdf.js's decoder. Screen and edits get the same pixels (p118).
  patch('    if (!(await JpegStream.canUseImageDecoder)) {\n      return null;\n    }\n    const jpegOptions', '    const jpegOptions');
  const from = '      const init = {\n        data,\n        type: "image/jpeg",\n        preferAnimation: false\n      };', to = '      return (await decoder.decode()).image;\n';
  const a = src.indexOf(from), b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error('pdf.worker.mjs changed: update the JPEG patch in scripts/vendor.mjs');
  src = src.slice(0, a) + `      if (reducePower) {
        return null;
      }
      return await createImageBitmap(new Blob([data], { type: "image/jpeg" }), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
` + src.slice(b + to.length);
  // Every other decoded picture stays a software bitmap in the worker too (perf): lsToGpu uploads
  // them all, in one worker for the app. Uploading in each document's worker left each of them
  // ~100 MB of transfer buffers, for as long as the document was open.
  const SOFT = 'getContext("2d", { willReadFrequently: true })';
  for (const was of ['  createBitmap(kind, width, height, src) {\n    const canvas = new OffscreenCanvas(width, height);\n    const ctx = canvas.', '      canvas = new OffscreenCanvas(drawWidth, drawHeight);\n      ctx = canvas.'])
    patch(was + 'getContext("2d");', was + SOFT + ';');
  patch('      const ctx = canvas.getContext("2d");\n      const imgData = ctx.createImageData(width, height);\n      convertBlackAndWhiteToRGBA({', `      const ctx = canvas.${SOFT};\n      const imgData = ctx.createImageData(width, height);\n      convertBlackAndWhiteToRGBA({`);
  // Fonts (perf): the worker kept every font of every page it had read, for the life of the
  // document, with its maps (an OCR layer's font: 2 MB a page, 65,536 codes mapped one by one).
  // The last 64 used stay; one that is needed again is read again, under the same name (the page
  // side keeps what it was sent, and takes no second copy).
  patch('class Catalog {\n', `class LsFontCache {
  #map = new Map();
  #names = new Map();
  #kept = new Set();
  get size() {
    return this.#map.size;
  }
  get(ref) {
    const key = ref.toString(), font = this.#map.get(key);
    if (font) {
      this.#map.delete(key);
      this.#map.set(key, font);
    }
    return font;
  }
  has(ref) {
    return this.#map.has(ref.toString());
  }
  put(ref, font) {
    this.#map.set(ref.toString(), font);
    for (const key of this.#map.keys()) {
      if (this.#map.size - this.#kept.size <= 64) {
        break;
      }
      if (!this.#kept.has(key)) {
        this.#map.delete(key);
      }
    }
  }
  keep(ref) {
    this.#kept.add(ref.toString());
  }
  setName(ref, name) {
    this.#names.set(ref.toString(), name);
  }
  forget(names) {
    names = new Set(names);
    for (const [key, name] of this.#names) {
      if (names.has(name) && !this.#kept.has(key)) {
        this.#map.delete(key);
      }
    }
  }
  putAlias(ref, aliasRef) {
    this.setName(ref, this.#names.get(aliasRef.toString()));
    this.put(ref, this.get(aliasRef));
  }
  [Symbol.iterator]() {
    return this.#map.values();
  }
  clear() {
    this.#map.clear();
    this.#names.clear();
    this.#kept.clear();
  }
}
class Catalog {
`);
  patch('  fontCache = new RefMap();', '  fontCache = new LsFontCache();');
  patch('    } else {\n      fontID = this.idFactory.createFontId();\n    }', '    } else {\n      fontID = font.lsFontID ||= this.idFactory.createFontId();\n    }');
  patch('    font.loadedName = `${this.idFactory.getDocId()}_${fontID}`;\n    this.translateFont', '    font.loadedName = `${this.idFactory.getDocId()}_${fontID}`;\n    this.fontCache.setName(fontRefIsRef ? fontRef : font.cacheKey, font.loadedName);\n    this.translateFont');
  // (pdfengine.js trimFonts: the page side lets these go, so they are read and sent again)
  patch('    handler.on("Cleanup", function () {', `    handler.on("LsForgetFonts", function (names) {
      pdfManager.pdfDocument.catalog.fontCache.forget(names);
    });
    handler.on("Cleanup", function () {`);
  // (a Type3 font's glyphs are sent as they are read, under new names each time: it stays)
  patch('      if (translatedFont.isType3Font) {\n        try {\n          await translated.loadType3Data', '      if (translatedFont.isType3Font) {\n        this.fontCache.keep(fontRefIsRef ? fontRef : font.cacheKey);\n        try {\n          await translated.loadType3Data');
  // (the one map from every code to itself, which each such font had its own copy of: nothing is ever added to a full one)
  patch('        return new ToUnicodeMap(map);\n      } catch (reason) {', `        if (map.size === 65536) {
          let same = true;
          for (const [code, text] of map) {
            if (text.length !== 1 || text.charCodeAt(0) !== code) {
              same = false;
              break;
            }
          }
          if (same) {
            return globalThis.lsEveryCode ||= new ToUnicodeMap(map);
          }
        }
        return new ToUnicodeMap(map);
      } catch (reason) {`);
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
