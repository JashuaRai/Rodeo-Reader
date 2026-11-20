# W1-B: edited text is saved as real PDF text, and saving big files is fast (scenarios p130 to p149)

Read `docs/PRO-PLAN.md` and `docs/ARCHITECTURE.md` first, then `README.md`
("Known limits"), `renderer/js/exporter.js`, `renderer/js/fonts.js`,
`renderer/js/render.js` (`layoutText`, `drawObject`, `textRaster`) and
`renderer/js/textmodel.js` (`buildTextEdit`, `vectorEdit`, `rasterEdit`).

## Part 1: real text

Today every edited or new text object is saved as a 450 dpi picture with an
invisible Helvetica text layer on top. Acrobat saves real text; the owner wants
the same: crisp at any zoom, selectable where the glyphs are, small files.

Build: on **vector pages**, a text object is written into the page content as
real text operators with an embedded font.

- **Which font.** In this order: (1) the document's own embedded font program,
  when it can be reused and has a glyph for every character needed (the app
  already rebuilds embedded fonts with opentype.js to draw them on screen; the
  saved text must use the same glyphs it showed); (2) the installed system font
  the editor matched or the user picked (you need its file: add a main-process
  module `main/fonts.js` that returns the font file bytes for a family + bold +
  italic; CoreText through a small Swift helper is fine, name it `bin/lsfont`,
  build script next to the `ocr` one, bundle it like `lsocr`); (3) the bundled
  fonts in `renderer/fonts`. Subset what you embed. Mixed runs (one word bold,
  one character from a fallback font because the original lacks the glyph) each
  get the right font. Include a correct `ToUnicode` map so copy and search
  return the typed characters, including non-Latin text.
- **Exact parity with the screen.** Run positions, baselines, letter and word
  spacing (justified lines), color, opacity, underline/strike, rotation and the
  page's own rotation come from the same layout the screen uses. Add a check
  that renders the saved page with pdf.js and compares it to the on-screen
  composite of the same region (tolerance for antialiasing only).
- **What stays a picture.** Text on scans and photos keeps today's behavior
  (the scan look with ink grain is a feature), including its invisible text
  layer. Text whose font can't be embedded legally or technically (say which
  cases you found: Type3, bitmap fonts, fonts with the no-embedding flag) falls
  back to the picture path. A "Flattened PDF" export is unchanged.
- **Erasing the original.** The existing logic that removes the original
  glyphs under an edit stays; make sure the white patch that used to cover them
  is only drawn when something is actually left under it (a patch over vector
  art is still needed; a patch over nothing just bloats the file).
- Reopening a saved file in the app and clicking the edited text must give an
  editable paragraph in the same font again (it's now ordinary PDF text).
- The saved file passes `qpdf --check`, opens in pdf.js with no warnings about
  the fonts, and its text extraction (use the Python tools in `test/.venv`,
  add what you need to `test/requirements.txt`) returns the new words in
  reading order.

## Part 2: saving big files

Measure first (add `test/perf/save_big.mjs`): open each corpus file, make one
small text edit on a middle page and one lasso move on another, save to
`test/out/`, record wall time, peak memory of every process, output size versus
input size, and how long the UI thread was blocked.

Budgets: saving a 455-page document with edits on 3 pages takes under 10 s and
blocks the UI thread for no stretch longer than 200 ms (progress visible, app
responsive; move the heavy work to a worker if it isn't already); the 961-page
and the 120 MB files under 25 s; peak tab memory under 2x the file size plus
600 MB; output size within 5% of input plus the size of what was added.
Untouched pages must be carried over without decoding or re-encoding anything.
If the library in use (pdf-lib) can't meet this for big files, say so with
numbers and propose the fix (for example an incremental-update writer that
appends changed objects), then build the fix if it fits your time.

Save must stay atomic and crash-safe as it is today (`s20`, `s21`, `s22`,
`s23` scenarios).

## Constraints

Files you own: `renderer/js/exporter.js`, `renderer/js/fonts.js`, a new
`renderer/js/textpdf.js` (or similar), `main/fonts.js`, `native/` font helper,
your scenarios and probes. Someone else (W1-C, OCR) will add one import and one
call in `exportPdf` to write an OCR text layer; leave a clearly named place for
it: after a page's own content is final, call every function registered through
`registerPageExportHook(fn)` (export that from `exporter.js`;
`fn({ out, pg, page, doc, fontCache })` may add content and resources to the
output page). Put that hook in early and commit it first, so the OCR work can
rely on its shape.

The interactive editor (`texteditor.js`, the text parts of `app.js`) is not
yours this round; a later step rebuilds the editing experience on top of your
export. Keep `layoutText` the single source of truth for where glyphs go.
