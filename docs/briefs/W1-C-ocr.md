# W1-C: Scan and OCR (scenarios p150 to p169)

Read `docs/PRO-PLAN.md` and `docs/ARCHITECTURE.md` first, then
`native/ocr.swift`, the `ocr` handler in `main.js`, and `ocrLines` /
`getTextModel` in `renderer/js/textmodel.js`.

Today OCR happens one page at a time, only when the user clicks text on a scan:
the renderer sends a PNG, main writes a temp file, runs `bin/lsocr` (Apple
Vision) and returns lines with word boxes. Nothing is kept or saved, and a
400-page scan can't be made searchable.

## Build

1. **Document OCR engine.** `Recognize Text` for the whole document, a page
   range, or the current page, in a new top-level menu `Document` (and a
   toolbar/sidebar entry). It runs in the background: the user keeps scrolling
   and editing while it works; progress ("OCR 212 / 455, about 1 min left") in
   the status bar; cancel; a failure on one page doesn't stop the rest.
   - Speed: a persistent helper process (or a small pool) instead of one
     process and one PNG temp file per page. Target on this machine: at least
     8 pages per second for letter-size 300 dpi scans at `.accurate`. Measure
     and report; choose concurrency from the core count, leave the UI smooth.
   - It decides per page whether OCR is needed: pages that already have a
     usable text layer (the OCRmyPDF and Acrobat files in the corpus do) are
     skipped unless the user ticks "redo pages that already have text"; pages
     whose content is an image with no text are done. Mixed pages (a vector
     letterhead over a scan) are done for the image area only.
   - Results live on the page model (`page.ocr = { lines, words, source,
     scale }` in page units; document the shape in `docs/ARCHITECTURE.md`),
     survive undo/redo and tab switches, are dropped for a region when the user
     edits pixels there (lasso move, erase, heal), and are freed with the page.
   - Emit a registry event (`ocr-page`) when a page gets results so search can
     index it and the text tool can use it.
2. **The text tool uses it.** `ocrLines` in `textmodel.js` uses `page.ocr`
   when present instead of calling the helper again (smallest possible change
   in that file; someone else owns it). Clicking text on an OCR'd page is then
   instant.
3. **The saved PDF is searchable.** On save, pages with OCR results get an
   invisible text layer (render mode 3) positioned word by word, in a font with
   a `ToUnicode` map so any character round-trips (not Helvetica/WinAnsi: names
   and accents must survive). Use `registerPageExportHook` from `exporter.js`
   (W1-B adds it; if it isn't on `main` yet when you get there, add the same
   three-line hook yourself and note it). Don't write a second layer over a
   page that already has one; don't write words where the user's edits removed
   or replaced the text (the exporter already knows which original text an
   edit hides; follow the same rule for OCR words). The layer must select in
   the right place in Preview and Acrobat: check word boxes after a round trip
   through pdf.js against the OCR boxes (within 2 pt).
4. **Quality.** Compare against the existing text layer on the corpus files
   that have one (treat the existing layer as a rough reference, report
   character agreement), and against ground truth on synthetic scans you
   generate (rotated 90/180, skewed 2 degrees, two columns, small print, a
   table). Rotated pages must come back with boxes in the right orientation.
5. **Scan clean-up (second priority, do it if time allows):** `Straighten
   Page` (deskew by the detected text angle) and `Whiten Background` for the
   current page or a range, as ordinary undoable edits.

## Constraints

Files you own: `native/ocr.swift` (and new helper sources), `main/ocr.js`,
`renderer/js/features/ocr.js` (+ css), a new `renderer/js/ocrlayer.js`, your
scenarios. The old `host.ocr` call must keep working for existing scenarios
(`s6_scan`, `s9_scanlasso`, `s35`, `s39`, `s49`).
