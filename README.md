# Lasso Studio

A Mac app for lassoing, moving and erasing anything on a page, retyping PDF text in its original font (scans too, via Apple's OCR), and stamping signatures. Open `renderer/tutorial.html` (Help → Lasso Studio Tutorial in the app) for the user guide.

## Develop
```
npm install
npm start            # runs from source (unsets ELECTRON_RUN_AS_NODE)
npm test             # runs every scenario in test/scenarios through Playwright
```

Tests run hidden (`LS_HIDDEN=1`: no window, no dock icon, a private in-memory clipboard), so they never touch your cursor, focus, or clipboard. Set `LS_VISIBLE=1` to watch them.

```
npm run dist         # builds + ad-hoc signs dist.noindex/mac-arm64/Lasso Studio.app
```
Install: `rm -rf "/Applications/Lasso Studio.app" && cp -R "dist.noindex/mac-arm64/Lasso Studio.app" /Applications/`

## Layout
- `main.js`: windows, menus, file conversion (LibreOffice for Office files, `sips` for HEIC/TIFF), OCR helper, clipboard, signatures store
- `native/ocr.swift`: Apple Vision OCR helper (`bin/lsocr`)
- `renderer/js/app.js`: UI, tools, selection, objects, saving
- `renderer/js/textmodel.js` + `fonts.js` + `texteditor.js`: finding text, font matching, in-place editing
- `renderer/js/pdfengine.js`: pdf.js wrapper (incl. renders with chosen text ops made invisible)
- `renderer/js/raster.js` + `inpaint-worker.js`: masks, background fill, PatchMatch content-aware fill
- `renderer/js/exporter.js`: PDF (vector original + overlays), flattened PDF, PNG/JPEG
- `test/fixtures`: generated test documents (`test/gen/build_all.sh` rebuilds them)

## Known limits
- Edited text is saved as a high-resolution image overlay (450 dpi) with an invisible Helvetica text layer on top, so Find and copy return the new words, though the selection box follows Helvetica widths rather than the drawn glyphs. Characters Helvetica can't encode (outside Windows-1252) are searchable as `?`.
- Save drops original text the edits hide completely, visible or invisible (OCR layers), from the page content and from form XObjects the page paints directly. Text that is only partly covered stays, as does hidden text deeper inside nested forms, in a form the page paints twice, or in a stream pdf.js and the exporter don't read identically (then that stream is left as is). Export Flattened PDF removes all of it.
- Annotations and form fields that touch an edit are baked into the page under the edit and stop being interactive; ones without an appearance stream stay as they are. A form field on a page that appears twice in the document is kept only on its first copy.
- Horizontally scaled PDF text (`Tz`) is edited at normal width.
- Saving an Office document produces a PDF, not a .docx.
