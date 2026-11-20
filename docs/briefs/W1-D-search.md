# W1-D: search (scenarios p170 to p189)

Read `docs/PRO-PLAN.md` and `docs/ARCHITECTURE.md` first, then
`renderer/js/pdfengine.js` (`textContent`, `textOpBoxes`), `textmodel.js`
(`getTextModel`, `isConsumed`) and how text objects are stored on a page
(`page.objects`, `layoutText` in `render.js`).

There is no Find today. Build the one from Acrobat, minus the lag.

## Build

1. **Find bar** (Cmd+F; Esc closes; Cmd+G / Shift+Cmd+G and Enter /
   Shift+Enter step through matches; `Edit > Find…`). Results update as the
   user types (debounced), with a count like `3 of 127` and a "searching…"
   state while pages are still being indexed. Options: match case, whole words.
   Matching ignores differences a reader wouldn't see: runs of whitespace,
   line breaks inside a phrase, hyphenation at a line end, ligatures (ﬁ/fi),
   curly vs straight quotes, accents when the query has none.
2. **Index.** Text per page comes from, in this order of truth: the user's
   text objects on the page (edited or new text), the page's original text
   that edits have not consumed or erased, and OCR results on `page.ocr`
   (another person, W1-C, fills that in; the shape will be in
   `docs/ARCHITECTURE.md`, and an `ocr-page` event fires when a page gets
   results; until that lands, code against the documented shape and test with
   a stub). Build it lazily in the background, nearest pages first, without
   blocking typing or scrolling: a 961-page document is fully indexed in under
   10 s, and the first results for nearby pages show within 300 ms. Keep the
   index current: when a page's objects or layers change (the `history` event),
   re-index only that page. Memory for the index of the largest corpus file:
   under 100 MB.
3. **Highlights.** Every match on the visible pages is highlighted through
   `ctx.addOverlayPainter`; the current match is distinct and scrolled into
   view with some margin. Highlight boxes come from the real glyph positions
   (rotated text and rotated pages included), and for OCR text from the word
   boxes.
4. **Results list** in a sidebar tab: matches grouped by page with a short
   snippet around each; clicking jumps there. It must stay fast with 10,000
   matches (render only what's visible).
5. **Find and replace (second priority):** `Replace` and `Replace All` for
   matches in text the editor can edit. Go through the same code path the text
   tool uses to turn original text into an editable object and commit a change
   (see `textToolDownNow`, `buildTextEdit`, `commitText` in `app.js` /
   `textmodel.js`), so the result is identical to the user retyping the word.
   One undo step for Replace All. If that path can't be driven without the
   interactive editor, say so and leave Replace for the next round.

## Checks

Synthetic fixtures with known text (multi-column, rotated page, hyphenated
line ends, ligature fonts, a font with no ToUnicode map, text inside form
XObjects, a 600-page file for timing). On the corpus: time to full index and
memory for each file, and spot-check that the match count for a common word
equals what `pdftotext`-style extraction through the Python tools reports
(report numbers only, never the text).

Files you own: `renderer/js/features/search.js` (+ css, + an index module, a
worker if you need one), your scenarios. Everything else through the registry;
list any hook you had to add elsewhere.
