# W1-E: page numbers, headers and footers (scenarios p190 to p209)

Read `docs/PRO-PLAN.md` and `docs/ARCHITECTURE.md` first, then how text
objects work (`newTextObject` in `textmodel.js`, `layoutText` / `drawObject` in
`render.js`, the text panel in `app.js`).

The owner compiles audit packets and has to number them, often after removing
the numbers a previous system printed. Acrobat's Header & Footer and Bates
tools are what he uses today.

## Build

1. **`Document > Header & Footer…`** dialog (same modal style as the
   signature dialog):
   - Six slots: top/bottom by left/center/right. Each takes free text with
     tokens inserted from buttons: page number, total pages, date, file name.
     So "Page 12 of 455", "12", "- 12 -", "Smith ADR 000012" all work.
   - Number format: start at N, zero-pad to N digits, prefix/suffix (Bates
     style). Numbering can count from the first page of the range or use the
     real page index.
   - Page range: all, from/to, odd/even, skip first page.
   - Font (the app's font list), size, color, margins (inches from each edge).
     Margins and positions respect each page's own size and rotation, including
     pages the user rotated; mixed page sizes in one document are normal.
   - Live preview on the current page while the dialog is open; a page stepper
     in the dialog to check other pages.
   - "Shrink page content to make room" is not needed.
2. **How it's stored.** As ordinary text objects on each page, tagged
   (`o.tag = { kind: 'hf', set: <id>, slot }`), so they render, save and export
   through the existing text path and the user can still nudge or retype one
   by hand. One undo step for the whole operation. Applying to 961 pages takes
   under 1 s and doesn't render pages that aren't on screen.
3. **Update and remove.** Opening the dialog again when the document has a
   set offers "Update" (replaces that set) and "Remove". Sets from this session
   are found by tag. After save and reopen the tag is gone (it's page text),
   so also write a small private marker into the saved PDF that lets the app
   find them again: coordinate with the exporter through the smallest hook you
   can (list it in your report); if that can't be done cleanly, do item 4 well
   and say so.
4. **Remove existing page numbers** (`Document > Remove Page Numbers…`):
   finds text in the top and bottom margins that looks like numbering across
   pages (a number, "Page N", "N of M", a Bates pattern, increasing by one from
   page to page, at a stable position), shows what it found as highlights on
   the pages and a count, lets the user restrict it to a slot or page range,
   and removes them through the same code path the text tool uses to erase
   original text (vector pages: the glyphs go; scans: the area is filled like
   the eraser does it, using OCR text or ink detection in the margin). One undo
   step. This is the feature he has needed most, so get the detection right:
   test on synthetic fixtures (numbers that skip, roman numerals in front
   matter, two numbering systems on one page, numbers inside body text that
   must not be touched) and report detection counts per corpus file (numbers
   only).
5. **Page labels (small):** the page box and thumbnails can show the printed
   number next to the physical one when a set exists. Only if trivial.

Files you own: `renderer/js/features/pagenumbers.js` (+ css, helpers), your
scenarios. Everything else through the registry; list any hook you had to add
elsewhere.
