# post/kept-layer

Branch from `e7df612` (the 2026-11-21 release), in review rounds with Codex. Nothing
from it has shipped. Review notes are in `/tmp/lasso-review-*.md`; the fixtures they
name are copied as `test/fixtures/post_*.pdf` (two are made by `test/gen/make_post_*.py`).

## Find on a recognized page: its saved form

A page with a recognition result is indexed from the page as a normal Save writes it
(`search-index.js savedText`). The page goes alone, its objects left out (Find indexes
those as objects), saved in memory by the exporter, then opened with pdf.js. Its text
content goes through the same path as a page read from a file. So Find in the session
and Find on the saved file read the same items by construction.

- **When it runs.** The index's worker makes the saved form, visible pages first, four
  at a time. It is tagged with the recognition result and layers it was made for. The
  sweep drops an entry whose saved form is out of date, and the build reads that page
  again. If the saved form can't be made, the file's text stands in, tagged all the
  same, so the page isn't asked for again until it changes.
- **Exports overlap.** `shareStreams` is reference-counted, so an in-memory page save
  and a real Save can run at once. There is no export queue: an earlier one kept its
  slot when a Save stalled and was abandoned, so no Save could follow (p145).
- **Edits while saving.** A saved form made for a result or layers the page no longer has
  is dropped, and the page is read again (p265).
- **Geometry.** The saved form's text is mapped into the page's own units, as the
  exporter placed it: a PDF page by its source's base viewport (whatever rotation the
  app added), an image or blank page by `ptPerUnit` (p265).
- **Highlights.** A word of an item that is a recognized word Save wrote is drawn on
  that word's own box (`savedPositions`: same text, in order along the line where
  `placeWords` put it). The page's own text is drawn as its whole item.
- **Export Flattened** is held to the session too, in p263. The one page marked
  `flatOpen` is where its rules differ by design: a letter-spaced painted label is
  carried whole.

## Single sources

- **A kept layer's words.** `exporter.js glyphWords` is the only word rule. Glyphs are in
  content order across operators, by advance boxes. A word breaks at a gap over
  0.102 em (pdf.js's), 0.3 em back or across. Combining marks join the letter before
  them, and text is NFC. `ownWords` and Export Flattened's carry (`wordsOf`) call it.
  In the carry, a combining mark shows when its letter does.
- **Where recognized words go.** `ocrlayer.js placeWords`, which Save's text layer and
  Find's highlights both use. A recognized word next to the page's own text on its
  line leaves the gap a reader needs (0.24 em): the page's text can't move, so the
  recognized word gives it all. A word gives up at most 15% of its length to make that
  gap, and a one- or two-letter word up to 45%.
- **Painted glyphs.** `glyphBoxes(b, 'painted')`. Glyph text, widths and spaces come from
  `textOpBoxes` (`allUni`). There is no second operator list.
- **Pairing** (`ocrpage.js pageText`). A kept invisible word pairs with a recognized word
  within two text heights. A painted word pairs only when its centre lies in the
  recognized word's box.
- **Find's reading of any file** (`readingOrders`):
  - A whitespace item is a word break.
  - Two items that overlap by over 0.3 em are two words.
  - A drawing-order block never steps back a line.
  - `sourceText` gives each source glyph once.

## Scenarios

- **p261, p262:** earlier findings.
- **p263:** Find in the session equals Find on the normal Save and on Export Flattened,
  each reopened, per page, over page kinds × actions.
- **p264:** the older findings: tilted partial erase, IT beside a painted IT, a kept
  word in two fonts, painted labels with repeated tiles, accents carried, short words,
  NOW on a rotated scan. Two fonts, short words and NOW already pass on `dabfceb`.

## Settled, and still open

- **Phrases across blocks.** A phrase found across unrelated blocks or columns
  (`post_paragraph_gap` p4 "warehouse address change", `post_fresh_clean` p7 "schedule
  keep inspection") is Find's rule for any file, recall over precision. The release
  (e7df612) reading its own saved files finds 4 and 1 hits, the same as this branch.
  The session now agrees with the file.
- **A stale kept word under its replacement** (`post_matrix_kept`, "keep this
  replacement"): still open, listed in README Known limits.

## Measurements

- `test/probe/find_saved_cover.mjs` times a 60-page scan recognized in the session: the
  time per page and Find's full coverage.
