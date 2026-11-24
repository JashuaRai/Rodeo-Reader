# Integration branch (`integ`)

`integ` is the line the shipped app is built from. The feature branches
(`w1/a-perf`, `w1/b-realtext`, `w1/c-ocr`, `w1/d-search`, `w1/e-pagenumbers`,
`w2/f-textedit`) are merged into it with `git merge --no-ff`, in that order.
`rerere` is on for the repository, so a conflict resolved once is resolved
again by itself; check what it did (`git diff HEAD`) before committing.

## Re-merging newer heads

1. `git merge --no-ff <branch> -m "Merge <branch> (newer head) into integ"`,
   one branch at a time, in the order above.
2. After `w1/c-ocr`: `python3 scripts/integ_ocr_holds.py`, then commit (see
   below). It is idempotent and says when something is left to do by hand.
3. `npm install` (new dependencies), `test/.venv/bin/pip install -r test/requirements.txt`.
4. Tests: 4 shards in the background, then the corpus budget probe alone:
   ```
   for i in 1 2 3 4; do env -u ELECTRON_RUN_AS_NODE node test/run.mjs --shard $i/4 '!p111' > test/out/logs/s$i.log 2>&1 & done
   env -u ELECTRON_RUN_AS_NODE node test/driver.mjs test/scenarios/p111_perf_corpus.mjs
   ```
   (`--shard i/n` gives each shard its own temp folder and profile through
   `LP_TMP_SUFFIX`; `!name` leaves scenarios out; plain names select.) p111
   wedges when it runs beside other shards on a loaded machine; a timing budget
   that fails once is re-run alone before it counts.
5. `f-textedit` once committed `test/.venv` as a symlink into another checkout:
   if a merge brings it back, `git rm --cached test/.venv` (it is ignored).

## The c-ocr page-hold seam (re-applied after every c-ocr merge)

There is one pdf.js page-holder mechanism, `holdPage`/`withPage` in
`pdfengine.js`: a page is cleaned up when its last holder lets go, whoever else
(a view in another tab, a thumbnail) still uses it. c-ocr keeps its own set of
on-screen pages and calls `page.pdfPage.cleanup()` itself, which can free a page
another holder is using. Until c-ocr adopts holds, `scripts/integ_ocr_holds.py`
makes these edits:

- `renderer/js/ocrpage.js`: delete `onScreen` and `release(page)` and every
  `release(page);` call; a `pp.getOperatorList()` read goes through
  `withPage(pp, ...)`.
- `renderer/js/features/ocr.js`: import `withPage`; drop `onScreen` and
  `release` from the ocrpage.js import; in `run()`,
  `onePage(ctx, j, page, redo).finally(() => release(page))` becomes
  `withPage(page.pdfPage, () => onePage(ctx, j, page, redo))`; `replaceable`'s
  `page.pdfPage.getOperatorList()` goes through `withPage`; delete the other
  `release(page);` calls, the `view-visible` / `view-hidden` / `tab-switch` /
  `doc-close` listeners that maintain `onScreen`, and `onScreen` in
  `window.__lsOcr`.

`test/scenarios/p159_ocr_memory.mjs` checks the result (no page left held beyond
the mounted views; none after the tab closes) instead of counting `onScreen`;
keep integ's version of it if a merge conflicts there.

## Decisions taken at integration

- Text objects are laid out, drawn and saved with kerning and optional
  ligatures off (see "Text objects" in ARCHITECTURE.md).
- A flattened page whose old OCR layer Recognize Text kept (Redo could not
  replace it) carries all of that layer: the OCR export hook writes the words
  b-realtext's exporter left out (it carries invisible text only over ink).
- Remove Page Numbers on a scan takes its footprint from what Save writes for the
  patch (the exporter's `savedPatch`: b-realtext's paper ring included), and runs
  its paper and ownership checks on that. Where the ring reaches past the checked
  zone (a coarse scan), the number is judged once more in a zone that holds it all.
- The text edit copy (a second pdf.js parse of the file) is warmed at open only
  when the Text tool is already chosen; choosing the Text tool warms it.

- Fleet merge of 2026-11-24 (c-nav, perf/ready, d-ocr, a-text, b-moves):
  - Edit Text on a page with text of its own asks for recognition only when that text could not be
    read, twice; a click on its pictures, marks or logos never does (perf's rule; d-ocr recognized
    for ink of a picture under the click). A scan's click recognizes as before.
  - A close or quit while the open editor's text runs past its page stops with that warning before any
    question (`offPage`, main.js and waitIdleForClose; p411). One close prompt, c-nav's.
  - A model line's glyph ink is read only on pages with pixel edits (perf); the lift (lifttext.js) reads
    it itself.
  - A scan line's kept words count as its ink when a selection takes placed text (p413).

## Save with every page stamped: where the time goes (2026-11-21)

Profiled with timers around the exporter's phases (not committed), every page given a
page-number stamp, then Save:

- putnam 961 p (OCR'd scans, stamps in blank margins): 45 s before `0bba0c6`, 10 s after.
  The text writer used to run the raster survey (`rasterInfo`) on every page with an
  image just to ask whether a stamp lies over one; it now asks the image placements first
  (c-ocr's classifier, nothing decoded) and surveys only where a placement touches the
  stamp. Same picture/real-text decisions on the 245 fixtures and the five corpus files.
- bensonhurst 481 p (scans under nearly every stamp): 28 s. `rasterInfo` 20.2 s for 291
  pages (about 70 ms each), of which pdf.js's operator list (where its worker decodes
  the page's scan) is 16.4 s and the vector-ink mask 3.7 s; writing the 291 picture stamps
  (`drawOverlays`, one PNG each) 4.7 s; everything else under 2 s. A stamp over a scan
  is saved as a picture at the scan's resolution, and the exporter itself needs the
  survey for that. pdf.js has no way to build an operator list without decoding its
  images, or to decode at reduced size, so cutting this means building the survey from
  the placements (c-ocr's classifier) instead of pdf.js: a rewrite of a-perf's
  `rasterInfo`, which every tool uses. Left as it is.
