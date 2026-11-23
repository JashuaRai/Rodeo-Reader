# post/kept-layer

Branch from `e7df612` (the 2026-11-21 release), in review rounds with Codex. Nothing
from it has shipped. Review notes are in `/tmp/lasso-review-*.md`; the fixtures they
name are copied as `test/fixtures/post_*.pdf` (two are made by `test/gen/make_post_*.py`).

## Find on a recognized page: its saved form

A page with a recognition result is indexed from the page as a normal Save writes it
(`search-index.js savedText`). The page goes alone with its text objects (other objects
carry no text Save writes; their `textSpans` are indexed as before), saved in memory by
the exporter, then opened with pdf.js. Its text content goes through the same path as a
page read from a file. So Find in the session and Find on the saved file read the same
items by construction, typed text beside a recognized word included (`schedule today`).
Pages without recognized text keep the object path.

- **When it runs.** The index's worker makes the saved form, visible pages first, four
  at a time. It is tagged with the recognition result, layers and objects it was made
  for. The sweep drops an entry whose saved form is out of date, and the build reads that
  page again. If the saved form can't be made, the file's text stands in, tagged all the
  same, so the page isn't asked for again until it changes.
- **Every reply is checked.** The worker notes the page's result and layers (and objects,
  for a saved form) when a read starts, and drops any reply, the file's own text too,
  that no longer matches; the page is read again (p341: recognition finishing while the
  first text read is pending).
- **A dropped entry's hits go at once** from the count, the list and the page
  (`pageDropped`). The selection stays on its page until the page is back, then is
  mapped as for any re-indexed page (p341).
- **Exports overlap.** `shareStreams` is reference-counted, so an in-memory page save
  and a real Save can run at once. There is no export queue: an earlier one kept its
  slot when a Save stalled and was abandoned, so no Save could follow (p145). Each export
  has its own progress callback: pdf-lib writers find it by their document context, the
  text writer is given it, so Find's export can't clear a Save's (p342, at the real 60 s).
- **Edits while saving.** A saved form made for a result, layers or objects the page no
  longer has is dropped, and the page is read again (p265, p345).
- **Geometry.** The saved form's text is mapped into the page's own units, as the
  exporter placed it: a PDF page by its source's base viewport (whatever rotation the
  app added), an image or blank page by `ptPerUnit`; item advances by the same scale
  (p340; they stayed in points, so image highlights were off their words).
- **Highlights** (`savedPositions`). An item's words are placed, in order along the line,
  on: a recognized word Save wrote (where `placeWords` put it), on its box; a typed word,
  on its own characters (the object's layout); a word of the page's own text (`findOwn`,
  from `ownWords`/`glyphBoxes`), on its glyph box, or, when a recognized word pairs with
  it (`pageText`'s `pairedAt`), on the recognized word's box, where the print is (a kept
  layer out of register). What none of these place is drawn as its whole item.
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
  each reopened, per page, over page kinds × actions; each hit's highlight has its centre
  inside the printed word's box (the recognized, typed or own words that spell it). The
  machinery is `lib_session_saved.mjs`; the matrix goes on in p344 (images, 72/150/300
  dpi, portrait and landscape, rotated in the app), p346/p347 (a scan rotated in the app
  before and after recognition; text typed beside, above and between recognized words)
  and p345 (recognition finishing with Find open and closed, two windows recognizing at
  once, an erase, a type and Undos while Find's save of the page is held, Save, Save As
  and Export Flattened while it is held). Split so each stays under the runner's 600 s.
- **p264:** the older findings: tilted partial erase, IT beside a painted IT, a kept
  word in two fonts, painted labels with repeated tiles, accents carried, short words,
  NOW on a rotated scan. Two fonts, short words and NOW already pass on `dabfceb`.
- **p340-p343:** round 5's items (image highlights, replies checked against the page,
  hits of a dropped entry, each export's own progress, typed text beside a recognized
  word). Each fails on `d97680b`.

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

## Where it stopped (2026-11-21, review r5 of `1a96de1`: FAIL)

The extension ended here. Nothing from the branch shipped; the installed build is
`7a68340`. Review notes: `/tmp/lasso-review-post-r5.md`. Fixtures and probes are in
`/tmp/lasso-post-r5/`: `fresh-image.png`, `recognize-while-indexing.mjs`,
`watchdog-concurrency.mjs`, `erase-reindex.mjs` and `typed-seam.mjs` (copy what you
need into `test/fixtures` first; `/tmp` may be gone).

What the branch does now is described above. Round 5 passed:
- the stalled-Save retry (p145);
- the erase-during-indexing race;
- all 54 highlight checks on PDF pages, every rotation included;
- concurrent saves, with `qpdf --check` clean;
- 66 of 66 scenarios, and 217 of 217 in the reviewer's shards.

### Open, in the order I would do them

1. **Major: Find misses newly recognized text** (`search.js:99`). Find `schedule` on
   `fresh-clean.pdf` and let recognition finish on page 1 while Find's first text read
   of that page is still pending (`recognize-while-indexing.mjs`). Find says Done with
   0 hits, and the word is found only after Save and reopen.
   - Fix: check every response against the page's current result and layers before it
     is accepted, the file-text read too, not only saved forms. Drop anything stale and
     read the page again. This is the same rule as the `forR`/`forLayers` check in the
     worker, extended to plain `pdfText` reads.
2. **Major: highlights off their word on an image opened as a document**
   (`search-index.js:66`). On `fresh-image.png`, `schedule`'s highlight ends at x 532 px
   while the word starts at x 650 px. All 24 image checks fail; the release passes.
   - Cause: `savedText`'s matrix converts item positions to image pixels, but
     `textOf` keeps item widths (advances) in PDF points.
   - Fix: scale `it.width`/`it.height` by the same matrix (divide by `ptPerUnit`), or
     carry the matrix's scale into geo[6].
3. **Minor: an in-memory export can clear a Save's progress callback**
   (`exporter.js:3318`). The progress callback is module state, so a Find export
   started during a Save can clear it, and the watchdog can fire on a Save that is
   still writing (`watchdog-concurrency.mjs`; shown at 2 s, unverified at 60 s).
   - Fix: give each export its own callback (pass it through the export's state, not a
     module variable).
4. **Minor: the hit count keeps an erased word until re-indexing finishes**
   (`search.js:49`). The highlight is already gone (`erase-reindex.mjs`).
   - Fix: when the sweep drops a stale entry, clear that page's hits from the
     displayed results (`S.res`, total, list) at once.
5. **Older, on both builds: typed text beside a recognized word**
   (`search-index.js:453`, `typed-seam.mjs`). `schedule today` isn't found as a phrase
   in the session, only after reopening.
   - Fix: put a recognized page's typed text objects through the saved form too (export
     the view with its objects), and leave the object path for pages without
     recognized text.
