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
- **Highlights and identity** (`savedPositions`, worked out once per saved form; review r8).
  Nothing is looked up by spelling or by nearness. pdf.js reads the saved form's content
  in order, and its glyphs are known in that order: the page's own (`ownSequence`:
  `textOpBoxes` in content order, `glyphBoxes(b, 'full')`, less what the exporter took out:
  `hiddenGlyphs`, and all of an old layer when the OCR hook stripped it), then what the
  exporter wrote after them, as it wrote it (`exportPdf({ glyphs })`: the typed-text writer
  logs each glyph with its characters' `typedCharId`s, the text layer each word, the OCR
  layer each recognized word, its box and baseline start; in memory only). One walk pairs
  pdf.js's characters, one after another, with those glyphs, comparing each glyph's text as
  is or NFKC'd (a ligature is two letters in pdf.js's text), past the spaces pdf.js makes up
  and the glyphs it leaves out. What it leaves out, from its source and held to its output
  by p363: whitespace glyphs, format characters (but the vendored soft hyphen), and glyphs
  off the page (`ocrpage.js leftOut`, its own test in PDF space; `ownWords` uses it too). A
  glyph drawn twice in one place is kept twice (67539f1's comment and this file said
  otherwise; that was never checked, and wrong). Position only checks the walk: an item
  whose first glyph lies off its start, or text that stops agreeing, starts it again at the
  next glyph that spells the item and lies on it. `raw.walk { resync, lost }` (`geomStats`,
  `search.walk(i)`, which is null for a page without a saved form) counts those restarts and
  the visible characters left without a glyph's box: both zero on all 143 saved forms of the
  33 `post_*` fixtures and on every generated page, and failed on by p263, p344 to p347 and
  p356 to p363 (67539f1 counted restarts only, and its checks passed a page never walked;
  `post_spacing` p4 and p8 restarted, for letters off the page). Each character then has its glyph's box
  and identity: a page glyph by operator and element (the same as a page read from the file
  gives once its glyphs are placed), a recognized word by its values, a typed character by
  its object, text revision and offset (`typedCharId`, render.js). An invisible kept word a
  recognized word pairs with is drawn on that word's box. Merged items, repeated words,
  style runs and boxes on one baseline need no rule of their own.
- **Reading order** (`readingOrders`): items are grouped by direction within a degree of a
  group's first (rounding the angle put 4.998 and 5.003 degrees in two groups), and pdf.js's
  line-end flag between two items is no word break when the second goes on exactly where the
  first ended (a styled word's pieces on a turned line).
- **Hyphens at a line end** (`search-text.js` Builder): a soft hyphen, or a hyphen after a
  letter or digit, with spaces before the wrap aside (an editor's wrap space), is optional
  before a letter and kept before a digit (10-12); a dash standing alone is a word. A soft
  hyphen inside a line stays invisible (p174).
- **Editing a paragraph with a soft hyphen at a wrap** (`textmodel.js paragraphize`): the
  soft hyphen stays and no space is added after it, so the word is one; the editor breaks it
  there with a hyphen as the page did, and anywhere else it is whole. Save writes the soft
  hyphen, which draws nothing: where the paragraph still breaks there, the screen and the
  file show `inspec` / `tion` with no hyphen (the release showed and saved two words,
  `inspec tion`; 79da5f2 kept the soft hyphen with a space after it, two words in the
  editor and a soft hyphen in the middle of a line after a re-wrap).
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

## Round 9 (2026-11-23, review r8 of `79da5f2`: FAIL, three majors)

1. Repeated printed words moved after recognition (`is` twice on a line): the saved form
   is read by order (above). p358 case 1; p356/p357, invariant a: 160 generated pages
   (short repeated words, lines, columns, tables), every hit's rectangle within half a point
   and in order before recognition, after it, after Undo and Redo of the erases it was read
   with, the selected hit the same word, the walk clean. Undo and Redo run on every page. At `79da5f2` seed
   35601 differs in 924 of its comparisons: 918 in the box's height only (it left out the
   descent), 6 in place, which is the bug.
2. Two typed boxes on one baseline (pdf.js merges them) took the label's position and lost
   the selection on a move: the same. p358 case 2; p359/p360, invariant b: 80 generated
   layouts of two to five boxes (one baseline touching, 0.01 pt, small and large gaps;
   stacked; overlapping; wrapped; turned; same or continuing texts; style runs anywhere),
   every hit's rectangle on the recognized page equal to the vector page's; p361/p362 the
   r7 edit sessions on such layouts.
3. An edit before a soft hyphen at a wrap lost `inspection`: the builder keeps a soft
   hyphen through the spaces before a wrap, and the editor keeps the word one. p358 case 3.

Found on the way and fixed: a word's pieces in sizes put their highlight's box short
(boxes merged across different heights), the direction-grouping edge and the turned-line
word breaks above, list order on a saved form from its glyphs, and a selection whose box
was removed with no other hit left came back to the first hit, not to its word, on Redo.
Out of this round's list and left as they were: a column's last line ending in `follow-`
read on into the next column's first (reading order between columns); a soft hyphen inside
a line is invisible (p174's rule; the review asks for an optional hyphen there).

Read with these checks: a hit recognition adds (a word of the scan line, a table rule read
as `I`) may come between the printed ones, so the order is checked as a subsequence; the
sessions re-select their word by Find's own identity after each save-and-reopen trip, after
the geometric check of the step; once its word is gone in a session, any hit or none passes.
Each session file makes every kind of step (it fails otherwise: before that check, "delete
after" had never been made).

After `b4e4989`: p360 failed on one layout (a box turned under 3 degrees listed two hits in
another order than the vector page): a typed character in a saved form is listed by its
object's own line. Swept past the committed seeds: 380 typed layouts (one
difference: a box the generator ran off the page, since kept on it), 200 generated pages,
342 session states. Not run on this commit: three rounds and the four shards (left to the
integrator).


## After `60a8f96`: the count after Undo and Redo, and Find's settled signal

1. The count (0 of a page's one hit after Redo, then -1): `67539f1` let `moveBack` run on
   past its test for a selection and read the page of a selection that wasn't there, and
   the total, a number kept beside the hits, was updated after that line. The total is now
   counted from the hits stored per page, and selection handling runs after a page's hits
   are in and can't stop them (`guarded`: it logs, and drops the selection). The sessions
   missed it because they left out the states with no hit at all. p364: typed text on a
   plain, a recognized and a vector page, with and without a selected hit, Undo and Redo
   five times each, and every way of asking Find while it has no hit: count, list, rows and
   highlights equal a fresh reading; an error thrown on purpose in selection handling too.
2. The signal (`search.state().done`): settled means every page read as it is now, worked
   out from the pages (`DocIndex.settled`), so it turns off with the assignment an edit,
   Undo or Redo makes; nothing is scheduled; every page searched and shown. Before, it
   stayed on until the sweep 120 ms later. A page that must be read again (a recognized
   one) drops its entry and hits at the edit (`DocIndex.drop`); a plain page keeps its hits
   until the sweep rebuilds it, unsettled. "No results" waits for settled too. No hit was
   ever missing once indexing had finished: p350 and p358 read too early because the signal
   said they could. The scenarios wait on it (`settled` in lib_find.mjs).
   p365 holds the re-read with an export hook and samples every 7 ms through Undo, Redo, a
   move and a delete, stepping, listing, repainting and clicking rows meanwhile.
3. Found looking for the rest: a results row took the k-th hit of whatever the page then
   had (a click within 120 ms of an Undo selected another box's hit); it finds its own hit
   by identity. A query change during a re-read lost the selected hit's earlier place. The
   entry a page gets when its text can't be built had no recognition stamp, so it would
   have read as out of date for good.

## Batch review A, item 1: text left after a second edit

A glyphless font's glyphs paint nothing, so `textOpBoxes` left every operator of the text
Save writes itself out: an edit of a reopened line kept the first save's text beside its own.
Invisible text (modes 3 and 7) that paints nothing has its bounds from the text matrix, the
pen's advance and the font's ascent and descent, so every reader of the boxes (the erase
rules, pairing, Find's saved form) has the app's own layers too. p450: four edits through
save and reopen, then an erase; saved text, Find in the session and reopened agree.
