# post/kept-layer

Branch from `e7df612` (the 2026-11-21 release). It did not pass review and nothing
from it shipped. Fixtures named below were in `/tmp` and may be gone; the review notes
were `/tmp/lasso-review-post-r1.md` and `/tmp/lasso-review-post-r2.md`.

## What it does

- **Glyph boxes for painted text** (`features/ocr.js`). Recognition's painted-glyph
  boxes take widths and space flags from `textOpBoxes`' `gl`, the same rendering list
  as the bounds. There is no second operator list, whose indices shift when images
  repeat, and that second read was also what left a reader open after its tab closed.
- **Kept-layer words** (`ocrpage.js` `ownWords`). A kept layer's words are built from
  its surviving glyphs across text operators. A gap of 0.1 text height ahead (or 0.3
  back), a space, another line or render mode, or an erased glyph ends a word, and a
  combining mark joins the letter before it. In Export Flattened, carried pieces that
  butt into a word pair only as that whole word.
- **Exporter word breaks** (`exporter.js`). The flattened carry breaks words in a TJ
  by the same gap rule as `ownWords`.
- **Find** (`search-index.js`). Recognized lines are indexed as the recognizer gave
  them, and kept words are placed into the line whose band holds them, in that line's
  frame. A page without kept words indexes as on `e7df612`.
- **Scenarios.** p261 and p262 use the review fixtures, copied as
  `test/fixtures/post_*.pdf`.

## Open majors (review r2 of `dae7869`)

- **Export Flattened still doubles tightly spaced kept words.** In `tj-threshold.pdf`
  page 2, the old layer's 24 pt Silver TJ has a 2 pt gap: the carry and `ownWords` are
  still two rules (`exporter.js:343`).
- **Live Find reverses an untouched heading on a page with kept words.** In
  `mixed-labels.pdf` page 2, "ANNUAL REPORT" is drawn REPORT first, and live Find
  matches "report annual", not "annual report" (`search-index.js:470`). It worked on
  `94a821b`.

## Outside that round

- **Wrapped phrases on turned and skewed scans.** These are missed in the session and
  found after Save and reopen (`rotations.pdf`, "schedule before"; also on
  `e7df612`). Paragraph adjacency should use the recognized line's reading frame.
- **A backward cross-line hit after reopening.** In `kept-offsets.pdf`, "Silver
  lantern" gives two hits after reopening, the second stitched from Silver on the next
  line and lantern on the line before (`search-index.js:231-247`, the drawing-order
  index; same on `e7df612`). Break that block at backward line transitions.

## Design note

The flattened carry should call `ownWords` instead of repeating its rule, so that
pairing, Find and the carried text all use one set of kept-layer words.
