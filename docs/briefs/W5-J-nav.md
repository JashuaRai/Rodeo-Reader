# W5-J: getting around a long document (scenarios p320 to p339)

Branch `w5/j-nav`, cut from b271084. Read `docs/PRO-PLAN.md`, `docs/ARCHITECTURE.md`
(registry, events, the anchor rule, drags and dialogs, page holds), `docs/briefs/W1-A-perf.md`,
`docs/briefs/W3-G-organize-combine.md` first.

The owner reads 500 to 1,300 page records daily and comes from Acrobat. Four requests, from
their screenshots: a lock against sideways drift, Acrobat's page navigator at the right edge,
a sidebar that can be resized, moved, hidden and that follows the document, and an Organize
Pages they can find.

## Files

Mine: `renderer/js/features/navigator.js` + `.css` (the lock, Fit Width, the right-edge
navigator), `renderer/js/features/sidebar.js` + `.css` (sidebar head, side, hide, follow,
drag and drop), `renderer/js/features/pagedrag.js` (the one page drag-and-drop, used by the
sidebar and the Organize grid), scenarios `p320..p339`, this brief, README / tutorial / Quick
Start lines.
Shared, small hunks: `app.js` (lock reads, Fit Width, sidebar columns and side, the thumbnail
layout model, the HTML5 thumbnail drag removed), `gotopage.js` (exports the one `PageField`
binder and the step queue), `organize.js` (the shared drag, the Organize button, hover
controls, the strip's page field), `features.js` + `main.js` (a `submenu` field for feature
menu items), `index.html` (two buttons in the zoom group), `styles.css`.
Not touched: the Text tool, `editboxes.js`, `textmodel.js`, object drags, the tool column
(another branch, `w5/i-edit2`).

## 1. Sideways lock

- View ▸ Lock Sideways Scrolling (⌥⌘L, checked), a padlock button in the title bar's zoom group
  and on the navigator ("Lock sideways scrolling"). On by default; remembered per application
  (localStorage, like Show Editable Boxes).
- Locked and the pages wider than the view (there is a sideways range): every wheel/trackpad
  event without ⌘/Ctrl is taken (`preventDefault`) and only its vertical delta scrolls.
  Decision: all of them, not only the ones with a sideways delta, because Chromium makes only
  the first wheel event of a gesture cancelable; a gesture that starts straight and drifts
  could not be stopped later. With no sideways range nothing is taken (native scrolling, no
  cost). ←/→ on the page do not scroll; page jumps (navigation keys, page boxes, thumbnails,
  Go to Page) keep `scrollLeft`. Find's reveal of a match keeps its sideways reveal (it shows
  a point the user asked for).
- Moves both ways when locked: the horizontal scrollbar, the Hand tool, Space-drag, Fit Width.
- Zoom keeps the anchor rule; locked, a zoom that leaves the anchor page narrower than the
  view centres it (inside the same `relayout`, before the current page is worked out).
- View ▸ Fit Width (⌘2) and a toolbar button: the current page's width fills the view
  (`clientWidth - 64`), through the anchor rule, the page centred. Fit Page (⌘0) exists.

## 2. The navigator

(Review r1 change: the navigator has its own rail, 60 px (46 at first; the user found it too small), right after the view in `#main`, full
height, the controls at its lower end; the view ends where it begins, so no page is ever under
it, and a wheel over it scrolls the document. It shows with a document (`#main.has-doc`, set by
`showTab` before the views are laid out) and is invisible, its room kept, under the Organize
grid. The floating, fading control described below was replaced.)

A slim vertical control at the right edge of the document view, low: ▲, the page box, "of N",
▼, then zoom in, zoom out, Fit Width, the lock. The page box is a third `PageField` from
gotopage.js (same states, same queue, same rules). It is `position: fixed` over the
viewport's right gutter (placed from the viewport's box, so it never covers the right-hand
panel or the scrollbar), 34 px wide, 55% opaque until the pointer comes within 60 px. Only its
own box takes pointer events. Hidden with no document and while the Organize grid is open.
It follows `page-current` (one value write per change).

(Review r2: the lock's correction runs only for the user's own scrolling; jumps place themselves
once. A page drag or Finder drop counts only where `elementFromPoint` is inside the list, the
same test for the marker, the release and the edge scrolling. Organize's hover controls sit in
the strip under the picture and don't show in cells too narrow for them; a control acts only on
a press that began on it. Closing Organize without a choice leaves the page view where it was.)

(Review r3: program scrolls record their position; every other scroll is the user's. A drop
commits the gap its marker shows, the marker following the list's own scrolling. "Open this
page" is two presses on the same page's picture, tracked by the grid, not the browser's
dblclick. The grip has its own 6 px; the sidebar's minimum fits a thumbnail beside its
scrollbar.)

## 3. The page sidebar

- A head at its top: a grip to drag it to the other side, "Organize pages", hide.
- Resize: the existing edge grip, now visible (a line and a wider hit area), on whichever
  edge faces the document. Width 100 to 520 px, remembered. Thumbnails come in 1, 2 or 4
  columns (decision: the counts that divide the groups of 8 thumbnails, so every group fills
  whole rows and the layout model stays a sum of row heights).
- Side: View ▸ Page Sidebar ▸ Left / Right, or drag the head's grip past the middle of the
  window. Hide: View ▸ Page Sidebar ▸ Show Page Sidebar (⌥⌘S), the head's button, a title-bar
  button. All through `relayout` (the anchor rule), remembered.
- Follow: on `page-current` the current thumbnail is scrolled into view, unless the pointer
  is over the sidebar, or the user scrolled the sidebar and has not come back to the document
  (a wheel, press or key there) at least 2 s after that scroll. A run of page changes under
  250 ms apart (a flick, jumps in quick succession) is followed once it pauses: following every
  page of it rendered the thumbnails around each one and pushed p111's tab memory past its
  budget. Positions from the thumbnail layout model, never from a box. (Decision during the
  work: the thumbnail groups became flex items; in a block their -4 px margins collapsed and the
  model drifted 4 px a group, 650 px by page 1,300.)
- Drag and drop: `pagedrag.js` is the one implementation for the sidebar and the grid:
  pointer drags with a marker at the gap and auto-scroll at the edges (pure until release, one
  `movePagesTo`), and Finder files dropped at a gap (one `addPagesFromFile` with `paths`).
  The gap-to-operation code (`gapRef`, `place`) moves there from organize.js. The sidebar's
  HTML5 drag is removed.

## 4. Organize Pages

- Title-bar button "Organize" with the grid icon; "Organize pages" at the sidebar's top;
  ⇧⌘O stays.
- Hover controls on a thumbnail: rotate left, rotate right, delete, ⋯ (insert before / after:
  blank page or from file; extract; replace with pages from a file). On a selected page they
  act on the selection. They obey the grid's menu rules (closed on selection change, tab
  switch, page-order change; act only on the pages they were opened for). Replace is one
  Undo step: a new `replacePages(pages, paths?)` page op in app.js that inserts the file's
  pages after the last one and deletes the old ones inside one queue slot and one checkpoint.
- The strip: a page count and the same `PageField` ("go to page" there scrolls the grid to
  the page and selects it; it does not close the grid).

## Budgets

- Navigator following a fast scroll (40 jumps a frame apart and a continuous scroll through
  1,300 pages): right at every frame, no long task over 100 ms (p321). Sidebar: right at every
  jump 400 ms apart, once after a fast run pauses, under 2 ms a follow, no long task (p325).
- Review r16 of b271084 (gotopage.js, now mine): steps enabled by the page the navigation queue
  will reach; a draft kept through a reorder with the same page count (p323).
- p110/p112 to p123 unchanged.
