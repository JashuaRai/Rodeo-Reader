// Copy the browser builds we need out of node_modules into renderer/vendor.
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const nm = fileURLToPath(new URL('../node_modules/', import.meta.url));
const out = fileURLToPath(new URL('../renderer/vendor/', import.meta.url));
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
  // Form previews pass an isolated snapshot so shared source PDFs can stay open in multiple tabs.
  patch('renderingIntent & RenderingIntentFlag.PRINT && printAnnotationStorage instanceof PrintAnnotationStorage', 'printAnnotationStorage instanceof PrintAnnotationStorage');
  src += '\nexport { AnnotationStorage };\n';
  writeFileSync(out + 'pdf.mjs', src);
}
// pdf.js's worker, keeping a soft hyphen in text content (it drops every format character):
// Find reads one at a line end as a hyphen there, so a word broken by one is found whole
{
  let src = readFileSync(nm + 'pdfjs-dist/build/pdf.worker.mjs', 'utf8');
  const was = '        if (category.isInvisibleFormatMark) {\n          continue;\n        }';
  if (src.split(was).length !== 2) throw new Error('pdf.worker.mjs changed: update the soft hyphen patch in scripts/vendor.mjs');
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
  // a filled field whose border width is 0 has no border (pdf.js drew one 1 pt wide)
  patch('    if (this.borderColor) {\n      const borderWidth = this.borderStyle.width || 1;', '    if (this.borderColor && this.borderStyle.width > 0) {\n      const borderWidth = this.borderStyle.width;');
  // JPEGs are decoded by the browser's libjpeg through createImageBitmap (perf): a quarter of the
  // CPU of pdf.js's own decoder in JavaScript (a 300 dpi page 25 ms, not 100), and its pixels are
  // libjpeg's, as other viewers show them. Not through WebCodecs' ImageDecoder (pdf.js's option):
  // that keeps ~0.6 GB of native memory per pass over a scan packet. What it can't take (a colour
  // transform libjpeg wouldn't apply, a missing height, a broken file, a picture too big for one
  // canvas) still goes to pdf.js's decoder. Screen and edits get the same pixels (p118).
  patch('    if (!(await JpegStream.canUseImageDecoder)) {\n      return null;\n    }\n    const jpegOptions', '    const jpegOptions');
  const from = '      const init = {\n        data,\n        type: "image/jpeg",\n        preferAnimation: false\n      };', to = '      return (await decoder.decode()).image;\n';
  const a = src.indexOf(from), b = src.indexOf(to, a);
  if (a < 0 || b < 0 || src.lastIndexOf(from) !== a || src.lastIndexOf(to) !== b)
    throw new Error('pdf.worker.mjs changed: update the JPEG patch in scripts/vendor.mjs');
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
  // Merged OCR packets can repeat a complete Unicode map on every page. Check the
  // decoded entries, including surrogate handling, and keep one identical copy.
  // For a short, standalone Flate stream, compare the exact compressed bytes first.
  patch('class ToUnicodeMap {', 'let lsFullUnicode, lsFullUnicodeBytes;\nclass ToUnicodeMap {');
  patch('  amend(map) {\n    for (const [charCode, entry] of map) {', `  amend(map) {
    if (map.size && this.#map === lsFullUnicode) {
      this.#map = new Map(this.#map);
    }
    for (const [charCode, entry] of map) {`);
  patch('    if (cmapObj instanceof BaseStream) {\n      try {\n        const cmap = ', `    if (cmapObj instanceof BaseStream) {
      try {
        const raw = cmapObj instanceof FlateStream && cmapObj.isAsync ? cmapObj.stream : null;
        const key = raw?.constructor === Stream && raw.length <= 1024
          ? bytesToString(raw.bytes.subarray(raw.start, raw.end))
          : null;
        if (key !== null && key === lsFullUnicodeBytes) {
          raw.pos = raw.end;
          return new ToUnicodeMap(lsFullUnicode);
        }
        const cmap = `);
  patch('        return new ToUnicodeMap(map);\n      } catch (reason) {', `        if (map.size === 0x10000) {
          let code = 0;
          for (const [key, text] of map) {
            if (key !== code || (lsFullUnicode && lsFullUnicode.get(key) !== text)) {
              break;
            }
            code++;
          }
          if (code === 0x10000) {
            if (key !== null && cmapObj.isAsync && !cmap.useCMap) lsFullUnicodeBytes = key;
            return new ToUnicodeMap(lsFullUnicode ||= map);
          }
        }
        return new ToUnicodeMap(map);
      } catch (reason) {`);
  // The viewer uses the already mapped glyphs in each operator list. It does not
  // use the font's full conversion table, which the worker keeps for those lists.
  patch('"seacMap", "subtype", "toFontChar", "type", "vmetrics", "widths"', '"seacMap", "subtype", "type", "vmetrics", "widths"');
  // The raster analysis (render.js rasterInfo: the operator list alone, asked for with isEditing)
  // gets no pixels for an opaque image: it only needs where the image is and its size, and the
  // page's own paint has already decoded it once. (cacheGlobally: one repeated on many pages is
  // asked for among the document's objects; answered among the page's, the analysis waited for ever)
  patch('    this._streamSink = streamSink;\n    this.fnArray = [];', '    this._streamSink = streamSink;\n    this.lsNoPixels = (intent & (RenderingIntentFlag.OPLIST | RenderingIntentFlag.IS_EDITING)) === (RenderingIntentFlag.OPLIST | RenderingIntentFlag.IS_EDITING);\n    this.fnArray = [];');
  patch('    operatorList.addImageOps(fn, args, optionalContent, hasMask);\n    if (cacheGlobally) {', `    operatorList.addImageOps(fn, args, optionalContent, hasMask);
    if (!hasMask && !isInline && !this.parsingType3Font && operatorList.lsNoPixels && !(image instanceof JpxStream)) {
      this._sendImgData(objId, null, cacheGlobally);
      return;
    }
    if (cacheGlobally) {`);
  // A field moved or resized in the app (features/form.js): its storage entry's rect, in PDF space,
  // stands for the widget's own, so pdf.js lays its value out, draws and saves it there (Save
  // writes the new /Rect). Read through a copy of the widget per call, never by changing it: a
  // render without the entry may be under way at the same time.
  patch('class TextAnnotation extends MarkupAnnotation {', `const lsMoved = (a, storage) => {
  const rect = storage?.get(a.data.id)?.rect;
  return Array.isArray(rect) && a.data.rect !== rect ? Object.create(a, { data: { value: { ...a.data, rect } } }) : null;
};
for (const { prototype: p } of [WidgetAnnotation, TextWidgetAnnotation, ButtonWidgetAnnotation, ChoiceWidgetAnnotation]) {
  const { getOperatorList, save } = p;
  if (Object.hasOwn(p, "getOperatorList")) p.getOperatorList = function (evaluator, task, intent, storage) {
    return getOperatorList.call(lsMoved(this, storage) || this, evaluator, task, intent, storage);
  };
  if (Object.hasOwn(p, "save")) p.save = async function (evaluator, task, storage, changes) {
    const moved = lsMoved(this, storage), done = await save.call(moved || this, evaluator, task, storage, changes);
    if (moved) changes.get(this.ref)?.data?.set("Rect", moved.data.rect);
    return done;
  };
}
class TextAnnotation extends MarkupAnnotation {`);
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
// The Markdown editor's libraries (CodeMirror, markdown-it, DOMPurify) as one ES module: CodeMirror's
// packages import each other by name, which a page can't resolve
await build({
  stdin: {
    resolveDir: nm,
    contents: `
      export { EditorState, EditorSelection } from '@codemirror/state';
      export { EditorView, keymap, drawSelection, dropCursor, highlightActiveLine } from '@codemirror/view';
      export { history, defaultKeymap, historyKeymap, indentWithTab, undo, redo, undoDepth, redoDepth, selectAll } from '@codemirror/commands';
      export { search, searchKeymap, openSearchPanel, findNext, findPrevious } from '@codemirror/search';
      export { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
      export { markdown, markdownLanguage } from '@codemirror/lang-markdown';
      export { tags } from '@lezer/highlight';
      export { default as MarkdownIt } from 'markdown-it';
      export { default as DOMPurify } from 'dompurify';`,
  },
  bundle: true, minify: true, format: 'esm', target: 'chrome140', legalComments: 'inline', outfile: out + 'mdkit.mjs',
});
