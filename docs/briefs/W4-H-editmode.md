# W4-H: show what can be edited, and the page box (scenarios p290 to p299)

Branch `w4/h-editmode`, cut from the released commit e7df612. Read `docs/PRO-PLAN.md`,
`docs/ARCHITECTURE.md` (registry, events, overlay painters, the edit queue, the anchor
rule, page holds) and the README's Text editing limits first.

## Files

Mine: `renderer/js/features/editboxes.js` + `.css` (new), `renderer/js/features/gotopage.js`
+ `.css` (the sample feature, now the page control), one line in `features/index.js`,
scenarios `p290..p299`, this brief, the Quick Start and tutorial lines.
Small hooks: `app.js` (a `tool` event, the status-bar page box moved out),
`textmodel.js` (a model read without ink, and a release for models it built),
`features.js` + `main.js` (a checked menu item). Not touched: `ocr.js`, `ocrpage.js`,
`search-index.js`, the OCR parts of `exporter.js` (another branch).

## Part 1: Show Editable Boxes

With the Text tool, every block a click would open is outlined on the pages in view,
without hovering (Acrobat's edit mode).

- One 1 px blue-gray box per paragraph the click would open: the page's model lines
  grouped by the click's own `editableRun` (each untouched line belongs to exactly one
  maximal run in its block, so the runs partition the lines), boxed by `linesBox`, the
  hover's box. Typed text objects get `objectBounds`. Recognized paragraphs come with the
  model on pages with `page.ocr`. Other placed objects (images, signatures, pieces) get a
  lighter box; the Text tool still treats a click on them as today.
- A line `editableRun` refuses (erased or covered, `erasedPart`) gets no box and no
  marker of any kind (changed during the task, the owner's words: "like the edit mode of
  Acrobat, where it just stays off"); a click there still starts a new text box. Lines an
  edit took (`isConsumed`) get no box: their replacement object has one. Whatever the user
  takes out (an emptied paragraph, a deleted object, an erase or lasso) leaves nothing.
- A click anywhere inside a block's box as painted (border and its 2 px padding included)
  opens that block, with the caret at the click (`hitBlock`); in blank space shared by
  overlapping upright boxes the nearest editable line of those blocks decides, so a point
  inside a box never starts a new text box; for turned text (not a multiple of 90
  degrees, drawn as its own turned rectangle), only the line under the point opens, as
  before (`hitLine`), and turned text keeps the caret at its end. The hover follows the
  same function, so hover and click agree at every point (p290 checks a grid on every
  fixture). Hit margins are at most 3 screen px at any zoom. (Review round 2: the outline
  pick of round 1 was taken out; it is on `parked/outline-pick`. A block is taken out by
  opening it, selecting all, deleting and committing.)
- Line ids name the line's place and text, so a model read again gives the same ids and
  the edits' record of which lines they took (srcLines) still holds after Undo and Redo.
  On scans, boxes come only from Recognize Text (`page.ocr`); lines a single click
  recognized open as in the release but get no box (review round 4 took out the kept
  click recognition of rounds 2 and 3). The click's order, hover alike: an editable line
  under the point (a text object or a line, no margin), then the boxes containing it, then
  the outside margins (a text object's, then a line's; the 3 px cap is for boxed lines only,
  unboxed lines keep the release's margin). Boxes and a resting pointer's hover follow every
  model install (`modelListeners` in textmodel.js), and the hover never uses a model whose
  recognized lines no longer match `page.ocr` (`freshModel`).
  The hover comes only from a pointer move, as released (Text tool, no drag, Space not
  held, the page's own surface under the pointer, and `textTarget`'s order). Anything that
  can change what lies under a resting pointer only clears it (registry events, scroll,
  relayout, editor open or close, key presses and releases but Option, paste, tool
  change; a model install only re-draws the hover the pointer's last move made, from the
  new model, as the release does after its warm-up; Option switches the outline to single
  lines as released); review round 9 took out the refresh at rest.
  A page that changes drops its boxes at once until its model reflects the change.
  While any drag is in progress (`app.drag`'s setter emits a `drag` event; the Text tool's
  drag-out emits it too) the boxes in view are hidden and no hover is made; they are drawn
  again from the pages as they are when it ends or is cancelled. Lines without
  a box never win the first step: they come last, after a text object's margin, as
  released. Choosing Text drops an object selection (its handles would take the click).
- The hover outline stays as it is (stronger, on top). With Option held the boxes are
  single lines, as the click and the hover are.
- The block open in the editor has no box (its lines are consumed; the edited object is
  skipped while `editor.active` holds it). The editor's open and close redraw that page.
- Boxes live in a layer inside each mounted page view (`v.inner`), placed in percent of
  the page: zoom needs no redraw, rotation is the page's own CSS, reorder moves the
  views. `page-edited` (edit, Undo, Redo, erase) rebuilds that page. `view-hidden` drops a
  page's boxes (scrolled away, tab switch, Organize grid, close); a tool change away from
  Text and the toggle drop all.
- View ▸ Show Editable Boxes, a checked item, on by default, kept in `localStorage` like
  the sidebar width. Off, the Text tool works as before.

Performance (1,000 pages): only pages with a mounted view (`view-visible`) are built,
nearest the viewport middle first, one page per macrotask. Pages without pixel edits
read the model without the ink pass (`textModelFor(..., { ink: false })`: same chain,
same lines, so a later click sees the same identities; `erasedPart` cannot be true
without a patch or image, so the boxes are the same). Pages with pixel edits read the
ink, as a click does. Image pages are built only when they carry `page.ocr` (no OCR is
run to draw boxes). On `view-hidden`, the page's boxes go and so does a model that this
feature caused, unless the page is warmed, edited, being edited or still loading
(`releaseModel` in textmodel.js, the warm list's own rule). `forgetDoc` and `doc-close`
drop everything held for a closed document. The edit copy is not opened for boxes
(the earlier decision on warming stays: at open only with the Text tool already chosen;
choosing it later warms the current page as before).

Budgets (p294): time to boxes for a visible page under 300 ms after its model is asked
for; scroll landings and the worst long task with the Text tool on, on the 600- and
1,200-page synthetic files, within the Select tool's p110 budgets (land 400 / 800 ms,
long task 100 ms) and no more than 1.25x + 20 ms of the Select tool's numbers in the
same run; nothing held after the tab closes.

- A Text click still loading is sealed when the user leaves the page (a press outside the
  pages, the focus moving into a control outside them, a menu-bar command): without keys
  it is cancelled; with keys it opens (off screen if need be), takes its keys at its click
  point (the caret measured from the editor's own text, not a screen hit test) and commits,
  leaving the focused control exactly as it was (focus, value, selection); no later key goes
  into it. Under a dialog a click with keys waits and opens afterwards, as released.

## Part 2: the page control

- Title bar, beside the zoom group: previous / next page buttons, the page box and
  "of N". Typing a number and Enter jumps (`app.goToPage`); Escape puts the number back
  and gives focus back to the page; a click selects the box; a bad number gets the
  existing "No page N" toast and the number back; Up / Down step a page (Up = previous,
  as up the document). Both boxes (title bar and status bar) are one implementation and
  follow `page-current`.
- ⌥⌘G focuses the title-bar box with its text selected when a document is open (the
  prompt is kept for when the box can't be shown); the menu item stays.
- A text edit is settled before the jump (`pageOps.settleText`). In the Organize grid a
  jump closes the grid and goes to the page (`app.goToPage`, which Organize wraps), so
  the status box now does that too (it used to scroll behind the grid). Each tab shows
  its own page; with no document both are hidden.

## Scenarios

p290 boxes = clicks on nine fixtures and a recognized scan, and with Option; p291 edits,
Undo, Redo, an erase, zoom, rotate, reorder; p292 tabs, tool change, grid, the toggle,
nothing kept after close; p293 the page control; p294 performance; p295 what is taken
out leaves nothing; p296, p297 the review rounds' checks.
