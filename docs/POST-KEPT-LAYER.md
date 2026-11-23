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
- **Highlights and identity** (`savedPositions`, worked out once per saved form). Each
  word of an item is matched, in order along the line and as NFKC (a ligature glyph is two
  letters in pdf.js's text), to a word of its source, each source word once: a recognized
  word Save wrote (where `placeWords` put it), on its box; a word of the page's own text
  (`findOwn`, from `ownWords`/`glyphBoxes`, which now carry each word's glyphs), on its
  glyphs, or, an invisible one a recognized word pairs with (`pageText`'s `pairedAt`), on
  the recognized word's box, where the print is; a typed word, on its characters. A source
  word may be spelled by several tokens across items (small caps in two sizes, a
  letter-spaced heading read letter by letter). Each matched character takes its source's
  identity (`glyphKey`): a recognized word by its values, a glyph of the page by operator
  and element (the same on a page read from the file once its glyphs are placed, so a
  printed word stays itself when recognition begins or ends), a typed character by object
  id, the object's text revision and its offset in the whole text (`typedCharId`: no line,
  no run; the same on a page indexed from its objects). Typed text in a saved form is not
  matched by words: an item that is typed text is found by where it starts (the typed
  character on its baseline nearest the item's start) and read character by character
  along that layout line, so style runs and wrapping take no part. An edit elsewhere,
  one that splits the line's item or moves a box, leaves those alone, so the selection
  stays on its hit (p349). What no source word matches is placed by its share of its item,
  never the whole item; right-to-left and vertical text stay whole (`geomStats` counts
  both; zero on the glyph fixtures, p344).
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

## Round 6 (2026-11-23, from `d97680b`)

Round 5's review (`/tmp/lasso-review-post-r5.md`, FAIL) left five items. Each is fixed
and has a check that fails on `d97680b`:

1. Image highlights off their word: the saved form's advances scaled with its matrix
   (`textOf`). p340: every recognized word and pair on five images (portrait and
   landscape, 72, 150, 300 dpi), upright and rotated in the app before and after
   recognition; 78 checks fail on `d97680b`.
2. Newly recognized text missed: every reply checked against the page when its read
   began (`DocIndex.build` worker). p341 case 1 (the reviewer's held first read).
3. A Find export clearing a Save's progress: each export's own callback. p342, at 2 s
   and at the real 60 s watchdog (`d97680b` fails at the 61st second).
4. An erased word still counted while re-indexing: `pageDropped`. p341 case 2.
5. `schedule today` not found in the session: a recognized page's text objects go
   through the saved form. p343.

Found while hardening, also fixed:
- A kept layer's hits were drawn as their whole item (a line), off the word: the saved
  form's own words are placed (`savedPositions`, `findOwn`); an invisible kept word
  paired with a recognized word is drawn on the recognized word's box. p263's highlight
  check.
- An edit anywhere on a recognized page moved the selection off its hit (the release
  kept it): saved-form glyphs keyed by content. p348.

## Round 7 (2026-11-23, review r6 of `6256b4a`: FAIL, two majors)

1. The selection jumped to another hit when an edit split its line's item (erase
   `shipping` beside a selected `the`) or moved a typed box: identity came from pdf.js's
   item grouping. Now from the hit's source (above). p349: every kind of hit (kept layer,
   recognized, painted label, typed) × erase on its line, another line, another page, type
   beside, move and delete another box, move its own box; each undone and redone; its own
   word erased hands it to the next hit. 72 checks.
2. A ligature made the highlight cover the whole heading (`Oﬁce of Emergency
   Management`): words are matched as NFKC, and the fallback is the item's share. p344
   adds `post_painted_forms` (ligatures fi, fl, ffi; small caps of two sizes; a soft
   hyphen at a line end; accents composed and decomposed; a letter-spaced heading, on a
   recognized and a vector page) and the review's two-column table; the highlight check
   also holds each highlight to its word's width and height (plus a margin), and those
   kinds may place nothing without its glyphs.

Found on the way and fixed: a decomposed accent with an advance of its own split its word
in `glyphWords` (`ré` + `sumé`, in the session and in Export Flattened's carried text;
pdf.js reads one word), and a word ended before such a mark; on a vector page pdf.js leaves
the marks' advances out of the item's width, so the item's glyphs weren't placed; a kept
word in two fonts (two pdf.js items) paired with a recognized word was looked for at the
recognized word's box, so its second item fell back to a whole item (`post_pieces` p6).

The matrix (`lib_session_saved.mjs`) now fails any hit placed without its glyphs, on every
kind, unless the kind says `noFallback: false` (none does): zero across p263 and p344 to
p347. p263, p340 to p349, three rounds in a row: 33 of 33.

Still open (README Known limits, unchanged): a stale word in a kept layer that Redo could
not replace can block a phrase printed in its place (`post_matrix_kept`); a kept layer
more than two text heights out of register doubles its words.

Probes from round 5 still in `/tmp/lasso-post-r5/` while it lasts; everything they
showed is now a scenario (p340 to p343), with the fixtures copied or generated
(`test/gen/make_post_images.py`).

## Round 8 (2026-11-23, review r7 of `a15503a`: FAIL)

1. Major: a word formatted across runs (`reg` `ister` `ed`) lost the selection on a move,
   and `fee` with `ee` bold was highlighted off its word: typed identity and placement as
   above. p350 (bold and colour; recognized and vector pages; move, Undo, Redo; `fee`).
2. Major: deleting `Distribution: ` before a typed hit moved the selection to a later `the`:
   the text revision is part of a typed character's identity, so an exact match holds only
   for the same text, and a changed text is mapped through the edit first. p350.
3. Minor: `I completed` took the standalone `I` beside it: of the source words that spell a
   token, the nearest along the item and on its baseline. p351.
4. Older: a soft hyphen at a line end: pdf.js drops every format character from its text,
   U+00AD too, so Find never saw it. The vendored worker keeps it (`scripts/vendor.mjs`,
   one line, checked when vendoring); Find's builder already reads one at a line end as an
   optional hyphen. p352: soft hyphen, hyphen, compound (`follow-up` / `followup`), hyphen
   before a capital, on vector, painted-over-scan and scan pages and in typed boxes, in the
   session and in both saved files.
5. Older: recognizing the page of a selected printed word sent the selection to another
   page: glyph identity shared between the file's text and the saved form, and a last
   resort before "gone": the same words in the same place. p353 (painted label, old
   layer, vector, typed; recognize its page, another, again; erase elsewhere; Undo; Redo).

Hardening: p354 and p355, seeded typed sessions (recognized and vector page; LP_SEED runs
one): two boxes of the same text, the word two to four times, style runs at, in and across
it; one to four steps (insert or delete before, after, inside; delete the hit; restyle;
move; resize; delete the box), each undone and redone; after each, the selection on its
word (or, once gone, any hit or none), the hits equal to the reopened normal Save, Next and
Previous in list order.
