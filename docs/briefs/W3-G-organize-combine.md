# W3-G: Organize Pages and Combine Files (scenarios p270 to p289)

Branch `w3/g-organize`, cut from `integ` at 2d15c6a. Read `docs/PRO-PLAN.md`,
`docs/ARCHITECTURE.md` (registry, events, `ctx.mutate`, the edit queue, the anchor
rule, drags and dialogs, page holds) and `docs/INTEGRATION.md` first, then the page
commands in `renderer/js/app.js` (sidebar thumbnails and selection, `deletePages`,
`movePagesTo`, `insertBlank`, `addPagesFromFileNow`, `extractPages`, `rotatePages`).

The owner knows both tools from Acrobat. Neither adds a page operation: the new
view and the dialog drive the existing ones.

## Files

Mine: `renderer/js/features/organize.js`, `organize.css`, `combine.js`,
`combine.css`, one line each in `renderer/js/features/index.js`, scenarios
`test/scenarios/p270..p289`, this brief, README / tutorial / Quick Start entries.
`app.js`: small hooks only (another branch is editing its layout and scroll code),
each listed in the report.

## Feature 1: Organize Pages

- **Open / close.** View menu "Organize Pages" (⇧⌘O, free), a title-bar button,
  Escape or the same command closes. Double-click a thumbnail: close and go there.
  Closing returns to the page that was current, or the first selected page.
- **Grid.** Every page in order, its number under it, a size slider (4 to 12
  across), the current page marked. At 1,200 pages: only rows near the viewport
  are in the DOM, only thumbnails within about a screen hold pixels, one render at
  a time nearest the viewport first, pixels released when they scroll away.
  Thumbnails come from `renderComposite` (`render.js`), the sidebar's renderer, so
  edits show; a thumbnail re-renders when its page's layers, objects or rotation
  change.
- **Selection.** Click, ⌘-click, ⇧-click, ⌘A, click on empty space clears,
  arrows move, ⇧arrows extend. Count shown. The grid's selection is the sidebar's
  (`app.setPageSelection`), so the Page menu acts on it too.
- **Actions** (toolbar strip and context menu, one Undo step each, all through the
  existing functions): Delete (Backspace / Delete; refusing to delete every page as
  `deletePages` does), Rotate left / right, Move by dragging to a gap (insertion
  marker, auto-scroll at the edges), Insert in a gap (a "+" on hover, at the start
  and the end too: Blank Page, Pages from File… with several files in the order
  picked; no clipboard), the same two in the strip after the last selected page (at
  the end with none), Extract to a new tab (no Undo step, as today), Finder files
  dropped on the grid inserted at the gap under the pointer.
- After an action the grid keeps its scroll position; the moved or inserted pages
  are selected (nothing after a delete). Undo / Redo work while it is open and the
  grid follows (`pages-changed`, `history`, `page-edited`).
- Other features keep working: a pending text edit is settled before the view
  opens; the page views leave the render window while it covers them
  (`view-hidden` for each shown view, `view-visible` when it closes); a feature that
  scrolls to a page (Find's hits, Go to Page, Header & Footer's preview) closes it
  first.

## Feature 2: Combine Files

- File menu "Combine Files…" (also in the Organize strip) opens a dialog through
  the registry's dialog helper (background inert, the dialog owns the keyboard).
- Rows in order: Add Files… (picker, several), Add Open Documents (every open tab
  with its unsaved edits as shown), Finder files dropped on the dialog, remove a
  row, reorder by drag and by Move Up / Move Down. Each row: name, page count (read
  without rendering), a page range field ("all"; `1-5, 8, 12-`), validated with a
  message. Total pages shown.
- File kinds: whatever `host.loadFile` opens (PDF, images, the converted kinds),
  read by `pagesFromFile`, the reader Open and Insert Pages from File use. A
  password-protected PDF asks with the existing prompt; an unreadable file gets an
  error on its row and the others still combine.
- Combine makes a new unsaved tab "Combined" (Save asks where) holding the chosen
  pages in order, copied the way Insert Pages from File and Extract copy them (the
  pdf.js reader of each file; Save copies each page with pdf-lib, keeping its text,
  recognized text, links, form fields and rotation). Nothing renders. The sources
  and their tabs are unchanged. A progress line with Cancel; after Cancel no tab is
  left and the staged readers are destroyed.
- Started from Organize, the result opens in Organize.
- Bookmarks / outlines are not carried (README Known limits).

## Decisions

1. **Covering the page view.** The Organize view is an element over `#main`; the
   page view underneath keeps its layout and scroll position (no resize, so the
   anchor rule never runs for it). A hook in `app.js` (`app.coverPages(on)`) takes
   every shown view out of the render window while it is covered (pinned pages
   excepted) and puts the ones in the window back after.
2. **One selection.** The grid reads and writes the sidebar's selection set, so
   every existing page command sees the same pages.
3. **Moves are pure drags.** Nothing changes until release; the drop queues one
   `movePagesTo`, which already drops pages that left the document. Escape cancels.
   Pointer events (not HTML5 drag and drop) so the marker and auto-scroll work and
   tests can drive it.
4. **Inserting at a gap.** `insertBlank(ref, before)` and
   `addPagesFromFileNow(after, { before, paths })` get a `before` flag (the start of
   the document has no page to follow) and a path list (dropped files skip the
   picker); both return the new pages for the selection.
5. **Combine reads at add time, builds at Combine.** A row loads its file and opens
   it with pdf.js when added (the page count is `numPages`); Combine makes the pages
   from those readers (`pdfPagesFrom` takes an already opened document, a two-token
   hook), copies open tabs' pages with `copyPage` in a queue slot, and adds the tab
   like Extract does (a shared `addBuiltTab` hook). Memory: each file costs what an
   open tab costs (the app's copy of the bytes plus pdf.js's worker copy, the p110
   rule `2 x file size`).
6. **Commands while open.** ⌘A (native Select All), Backspace / Delete and the Page
   menu's page commands act on the grid while it is open; with nothing selected the
   page commands do nothing there instead of acting on the current page.
