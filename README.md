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
- Edited text is saved as a high-resolution image overlay (450 dpi), so it isn't selectable in the saved PDF. The original text underneath remains in the file unless you use Export Flattened PDF.
- Horizontally scaled PDF text (`Tz`) is edited at normal width.
- Saving an Office document produces a PDF, not a .docx.
