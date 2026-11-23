# W5-I: Edit Text / Add Text, moving blocks, alignment guides (scenarios p300 to p319)

Branch `w5/i-edit2`, cut from b271084 (W4-H edit boxes). Read `docs/PRO-PLAN.md`,
`docs/ARCHITECTURE.md` and `docs/briefs/W4-H-editmode.md` first. The user's words:
(1) "creating a new text box should be a different button", (2) "Acrobat lets you move the
boxes with the words in them", (3) "these grid lines when I move things ... it is essential".

## Files

New: `renderer/js/features/blockmove.js` (+ `.css`: block selection, its keys, its drag),
`renderer/js/features/guides.js` (+ `.css`: alignment guides and snapping, View ▸ Snap to
Guides), scenarios `p300..p319`, this brief. Small hooks: `app.js` (the Add Text tool, the
Edit Text click, the pointer-down / move hooks, the guide calls in the existing drags, the
deps the block feature needs), `editboxes.js` (active in both text tools; the painted boxes
of a view for the outline hit test), `index.html` (one button under Text), `icons.js` (one
icon), `main.js` (one Tools menu line), `styles.css` (the tool cursor), Quick Start,
tutorial, README. Not touched: `gotopage.js`, `organize.js`, the sidebar, scroll and zoom
code (the `w5/j-nav` branch).

## Part 1: two tools

- `app.tool` names: `text` stays Edit Text (key T), `addtext` is Add Text (⇧T, Tools ▸ Add
  Text, a button with a T-plus icon right under Text). Everything that asked "is the Text
  tool on" (hover, type-ahead, editor commits, the mousedown focus rule, warm-up) asks
  "either text tool" (`isTextTool`).
- Edit Text: a click opens what it opens today (a text object, a block of lines, a scan's
  line through a click's own recognition when the page has no Recognize Text results). Any
  other click creates nothing: it commits an open editor, clears selections, and stops. The
  refused-line path (`newBoxHere`), the blank-paper box and the draw-out are gone from this
  tool, and so is the "erased or covered" toast that came with the refused box. When the
  page's model is already read and nothing is under the click, no type-ahead starts at all;
  when the model is still being read the type-ahead starts as before (we cannot know yet)
  and its keys are dropped if the click turns out to open nothing. On a scan without
  results, a click recognizes only where there is ink near the point (`inkNear`), as an
  existing-text click always did; a click on empty paper there does nothing.
- Add Text: a click on a text object (with the usual 3 px margin) opens it; anywhere else
  (blank paper, the page's own text, an image) a click places a new box there and a drag
  draws one out (the release's code, unchanged: style from the last typed text, the scan
  look on raster). The tool stays Add Text after a commit; Escape with no editor and no
  waiting click goes back to Edit Text. Boxes are shown in both tools; the hover outline in Add
  Text comes only over a text object (what its click opens; elsewhere it makes a box).
- Hints, panel text, tooltips, Quick Start, tutorial and README follow.

## Part 2: moving a block with its words

`blockmove.js`, in both text tools (in Add Text only for text objects):

- Outline zone: outside a painted box (its 2 px padding), at most 5 CSS px beyond it, at a
  point the caret test (`textTarget`) does not take. The caret test takes up to 3 px around
  a line or object, so the usable band is about 4 px. The move cursor shows there (the
  hover outline goes). Boxes come from Show Editable Boxes; with the boxes turned off there
  is no outline to grab (README limit).
- Press there and drag: moves the block. Plain click: selects it (a 2 px outline, side
  handles on a text object). Arrows 1 pt, ⇧ 10 pt; Escape or any press elsewhere
  deselects; Delete / Backspace remove it. The selection is our own state, never
  `app.selObj`, so the Move tool's key paths can't reach it.
- The lessons: keys act only while `document.activeElement` is the page area (`#viewport`)
  and no dialog is open; a capture-phase pointer-down anywhere that is not this block's
  outline or handles clears it; focus moving to anything other than the page area clears
  it; `tool`, `tab-switch`, `pages-changed`, `history` (any checkpoint: any edit, Undo,
  Redo, rotate), `page-edited` of that page, `drag` by anything else, and the editor
  opening clear it; a press the caret would take never selects; only Delete or Backspace
  while it is visibly selected removes it.
- What a move does (pure drag: nothing changes until release, the commit is one queued
  edit with one checkpoint, so Undo puts it all back and a cancel only drops the preview):
  - a text object: translated (`translateObj`), or placed on the page it was dropped on
    (`placeAt`), as the object move does;
  - the page's own lines (vector): `buildTextEdit(page, run)` (what opening the block for
    editing does), its patches added, its text object translated by the move; no editor
    opens, the text is unchanged. Saved as real text at the new place; Find indexes it as a
    text object;
  - recognized lines on a scan: the box's rectangle lifted as a marquee selection would be
    (`liftSelectionNow` on a rect mask) and translated. The recognized words are not
    carried (the lasso rule: dropped at the old place); README limit.
  A drop within 0.5 pt of where it started changes nothing.
- Preview while dragging: a text object moves itself (`previewTransform`); page lines move
  as a picture cut from the rendered page with a 1 px frame, and their old place is covered
  with the paper colour sampled around the box.

## Part 3: alignment guides

`guides.js`. For an object move, a resize (corner handles), a text box's side handle, a
lasso or marquee selection move and a block move:

- At drag start, collect the page's candidate lines once: model blocks (Show Editable
  Boxes' boxes when painted, else the read model's lines; no reads are started), text
  objects and other objects (`objectBounds`), the page's centre lines and its content's
  outer edges. x: left, centre, right; y: top, middle, bottom, and the first baseline of
  text. Sorted arrays.
- Each move: the dragged rectangle's features against the arrays (binary search), snap
  within 5 CSS px on each axis, guides (1 CSS px, green) drawn across the page for every
  candidate that then lines up. Holding Control suspends snapping and hides the guides
  (Control is free during these drags: ⇧ is aspect for resize, ⌥ decides copy at press).
  Arrow nudges never snap. The guide layer is emptied at the end or cancel of any drag.
- View ▸ Snap to Guides, a checked menu item, on by default, kept in `localStorage`.
- Budget (p306, 416 boxes): candidates collected at drag start under 15 ms; per move mean
  under 0.3 ms, worst under 3 ms.

## Scenarios

p300 Edit Text creates nothing (grid of points on several fixtures, before and after
edits), p301 Add Text, p302 the tool, keys, menu, hints, p303 moving each kind of block
(drag, arrows, pixels back, Undo/Redo, Save and reopen), p304 the selection lessons, one
check each, p305 guides on each drag kind, p306 guide cost, p307 the screenshots.

## Review round 3 (mechanisms)

- Line gaps after an edit: one mapping, markers carried through the editing session
  (texteditor.js `trackLines` / `mapLines`), checked by generated sessions (p312: seeded, one
  to four operations, in place, after a move and followed by a move, 295 sessions).
- Moving across pages: one frame function per event (features/dragmove.js `moveDrag`), the
  page under the pointer decides guides and snap, the preview in one layer over the pages, the
  last frame lands; checked by generated drags (p313: mixed page sizes in four rotations,
  50/100/300/700%, four kinds of thing, gutter stops, the page group boundary, wheel scrolls,
  Control). The app has no edge auto-scroll during a drag; any scroll runs the frame.

## Review round 4

- A drop with no page under the pointer cancels, for every kind of drag, wherever the source
  page is (dragmove.js `md.release`); every commit path refuses a placement outside its page
  (`assertOnPage`). The drag never owns the source element's canvas (`ownPicture`). The paper
  patch is in page fractions; Control's state is read in every frame; source handles stay
  hidden through a redraw; guide candidates follow the active tool.
- Markers carry their own gap and start for the session; changes are taken at the input
  itself; a wrapped line's gap is shown by a wrapper that is a block only at a natural line
  start (the paragraph flows as one).
- p315: one section per finding, each failing on b7afaab. p316: cancel by Escape, a tool key,
  a pointer cancel and a release in the gutter, for a note by Move, the note by its outline, a
  page block and a marquee piece, on vector, scan and image pages (48 drags). p312 adds
  the panel controls and caret moves (arrows, Home/End, a click, Shift-selections, then an edit
  at the caret) as operations, and after every operation checks that the open editor's lines
  are where a commit then puts them, and that no wrapped line breaks before the next word
  needs it; the editor's own Undo and Redo are operations too.

## After the user's live test

- The guides are the moving box's own four edges, across the whole view, for the whole drag;
  an edge that sits on something is drawn stronger (p317; p305, p306, p308, p310, p313, p314).
- Shift keeps a move on one axis (p318).
- Grabbing is forgiving (p319). Text boxes have width handles, selected and open (p320, p321).
