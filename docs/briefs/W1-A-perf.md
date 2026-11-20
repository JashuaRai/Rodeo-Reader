# W1-A: large documents stay fast (scenarios p110 to p129)

Read `docs/PRO-PLAN.md` and `docs/ARCHITECTURE.md` first.

The owner works on 400 to 1000 page audit packets. Today the app builds a
`PageView` (four DOM layers, canvases) for every page, renders a thumbnail for
every page, and several code paths loop over all pages (`buildViews`,
`refreshAll`, `buildThumbs`, tab switches). Baseline measured on this machine
(M1 Max, 64 GB) with `test/probe/open_big.mjs`: the 455-page corpus file opens
in 1.3 s but the tab process reaches 1.36 GB and the GPU process 610 MB just
from opening; 1365 canvases exist.

## Goal

Any corpus document (up to 961 pages, 120 MB) behaves like a 5-page document.

## Budgets (write a probe for each under `test/perf/`, wired into a scenario that fails when missed; run against every corpus file that exists, and against a synthetic 600-page fixture you generate under `test/gen` so the scenario also runs without the corpus)

- Open to first page painted: under 3 s for every corpus file (the 120 MB one: under 6 s).
- After open and 5 s idle: tab process working set under 500 MB plus the size of the file bytes it must hold; GPU process under 300 MB.
- Scroll from first page to last in 40 jumps, waiting for each landing page to paint: every landing page painted within 400 ms (vector) / 800 ms (scan page), no jump blocks the main thread longer than 100 ms (measure long tasks with `PerformanceObserver`), and memory after the full pass stays under 1.2 GB (tab) with no growth on a second pass (leak check).
- Thumbnail sidebar: only thumbnails near the visible range are rendered and kept; scrolling the sidebar through all pages stays under the same long-task limit.
- Editing on page 400 of a 455-page document: lasso drag, object move, text typing and undo/redo each cost the same as on a 5-page document (measure the per-action main-thread time; within 1.5x of the small-document number). Find and fix every O(pages) step on the edit path (history snapshot, `refresh`, `updateCurrentPage`, thumb scheduling, title/dirty tracking, tab stash).
- Tab switch between a big document and a small one: under 300 ms.
- Zoom change on a big document: under 200 ms to repaint the visible pages.

If a budget is physically out of reach, say why with numbers and propose the nearest reachable one; don't silently loosen it.

## Also build (after the budgets hold)

- **Page navigation**: a page box in the status bar or title bar showing `212 / 455`; typing a number and Enter jumps there. Home/End/PageUp/PageDown, Cmd+Up/Down for first/last page. The W0 `page.goto` command stays and uses the same code.
- **Organize pages in the sidebar**: click selects a thumbnail, Shift-click a range, Cmd-click toggles; drag moves all selected pages; the context menu and Page menu act on the selection: rotate, delete, extract to a new tab, insert blank after, insert pages from file after. One undo step per action. Works on a 961-page document without lag.
- **Sidebar width** draggable, remembered.

## Constraints

- Every existing scenario still passes. The test hooks on `window.__ls` that scenarios use (`doc`, `views`, `toClient`, ...) must keep working for pages that are on screen; if virtualization means a view doesn't exist until the page is scrolled to, update `test/driver.mjs` helpers so they scroll the page into view first, rather than rewriting scenarios.
- Text editing internals (`textmodel.js`, `texteditor.js`), export (`exporter.js`), fonts and OCR belong to other people this round. If the edit path is slow because of something in those files, measure it, write it down, and leave a note for them rather than rewriting it.

Files you own: `renderer/js/app.js` (views, thumbs, tabs, navigation), `renderer/js/model.js`, `renderer/js/render.js`, `renderer/index.html`, `renderer/styles.css`, `test/perf/*`, `test/driver.mjs`, your scenarios, a synthetic big fixture generator in `test/gen`.
