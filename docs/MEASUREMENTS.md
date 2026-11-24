# Measurements

Lasso Pro, packaged build of `integ` at `7a68340` (the installed copy: same app.asar), on
the five corpus packets (real audit packets, read-only; numbers only). Measured
2026-11-21 after 15:30 EST, on an Apple M1 Max with 64 GB, hidden window, one file at a
time (`PACKAGED=1 node test/probe/measure.mjs <file>`).

The machine was quieter but not idle: the 1-minute load average was 4.2 to 10.6 during
these runs (5-minute 5.8 to 8.2), with other agents' work still going.

| | waterview 455 p | putnam 723 p | putnam 961 p | oceanside 638 p | bensonhurst 481 p |
|---|---|---|---|---|---|
| Kind | vector (PDFMaker) | OCR'd scans, merged | OCRmyPDF | OCRmyPDF | scans, merged, 115 MB |
| 1-minute load average (start / end) | 4.2 / 9.5 | 9.5 / 9.1 | 9.1 / 9.8 | 9.8 / 10.6 | 10.6 / 9.2 |
| Open (file read, pages laid out) | 0.11 s | 0.14 s | 0.18 s | 0.14 s | 0.18 s |
| First page painted | 0.16 s | 0.18 s | 0.24 s | 0.18 s | 0.22 s |
| Scroll top to bottom, a screen every 16 ms | 9.2 s | 15.8 s | 17.9 s | 12.4 s | 8.3 s |
| ‑ longest main-thread stall | 37 ms | 36 ms | 31 ms | 27 ms | 32 ms |
| ‑ long tasks (> 50 ms) | 0 | 0 | 0 | 0 | 0 |
| Find "the": first hit | 0.11 s | 0.14 s | 0.13 s | 0.12 s | 0.14 s |
| Find "the": all hits (count) | 3.1 s (3,053) | 3.8 s (5,582) | 5.5 s (7,662) | 3.5 s (2,525) | 2.1 s (580) |
| Typing in a paragraph, middle page: a key's work in the page (mean / 95th pct) | 0.13 / 0.2 ms | 0.10 / 0.2 ms | 0.09 / 0.2 ms | 0.08 / 0.2 ms | 0.07 / 0.2 ms |
| ‑ real keys, wall clock per key | 0.9 ms | 2.0 ms | 2.1 ms | 2.3 ms | 3.5 ms |
| Recognize Text, 40 scanned pages (Redo on) | 4.4 pages/s | 5.1 pages/s (36 pages) | 3.9 pages/s | 4.7 pages/s | 4.1 pages/s |
| Save after one text edit | 2.3 s | 5.8 s | 5.4 s | 3.1 s | 2.1 s |
| Save after stamping every page | 7.5 s | 6.1 s | 18.0 s | 12.2 s | 22.9 s |
| Peak memory: page process / whole app | 2.1 / 3.3 GB | 2.4 / 3.6 GB | 3.1 / 4.3 GB | 2.6 / 3.7 GB | 2.3 / 3.5 GB |

On putnam 961 p, Save after stamping every page took longer here than on the loaded
machine (18.0 s against 11.5 s at `f4a6384`); not investigated. Peak memory is higher
than in the loaded run, mostly while Recognize Text reads pages faster.

How each number is taken:

- **Open** is from the open command in a running app to the document's pages being laid
  out; app launch is not included. **First page** is to the first page painted.
- **Scroll**: the view moves one screen every 16 ms from the first page to the last;
  the longest stall is the worst lateness of a 5 ms timer on the main thread, and long
  tasks are the browser's own count (over 50 ms). Pages paint behind as they come.
- **Find** types "the" into the find bar: the first hit shown, and the index of every page
  built with the final count.
- **Typing**: the Text tool opens a paragraph on the middle page (or the next page with
  one); 100 characters go in through the editor (its edit, re-wrap and layout per key),
  then 100 real key presses timed to the next frame (this includes the test driver's own
  round trips).
- **Recognize Text** runs with "Redo pages that already have text" on the first 40 pages
  that need reading (putnam 723 p has 36 such pages in the file).
- **Save** writes the whole file: once after the one text edit, once after a page number
  on every page. bensonhurst is mostly scans: a stamp over a scan is saved as a picture
  with the scan's look, which decodes each scan page (see the profile in the integration
  notes).
- **Peak memory** is the largest working set seen during the whole run: the page (tab)
  process, and every process of the app together.

## On a loaded machine (`f4a6384`, 13:31 to 13:52 EST)

The packaged build of `f4a6384`, measured the same way while other test runs were going
on: the 1-minute load average was 55 to 87 (it never fell under 6 in the 20 minutes
waited). Times that depend on spare cores (Recognize Text, Save, Find's full index, the
wall-clock part of typing) are longer there; numbers measured inside the page (open, first
page, stalls, a keystroke's own work) are less affected.

| | waterview 455 p | putnam 723 p | putnam 961 p | oceanside 638 p | bensonhurst 481 p |
|---|---|---|---|---|---|
| Kind | vector (PDFMaker) | OCR'd scans, merged | OCRmyPDF | OCRmyPDF | scans, merged, 115 MB |
| Open (file read, pages laid out) | 0.15 s | 0.17 s | 0.25 s | 0.24 s | 0.21 s |
| First page painted | 0.24 s | 0.22 s | 0.33 s | 0.28 s | 0.26 s |
| Scroll top to bottom, a screen every 16 ms | 9.1 s | 15.3 s | 17.5 s | 12.2 s | 8.1 s |
| ‑ longest main-thread stall | 31 ms | 35 ms | 38 ms | 35 ms | 25 ms |
| ‑ long tasks (> 50 ms) | 0 | 0 | 0 | 0 | 0 |
| Find "the": first hit | 0.12 s | 0.14 s | 0.11 s | 0.14 s | 0.14 s |
| Find "the": all hits (count) | 3.4 s (3,053) | 4.0 s (5,582) | 6.0 s (7,662) | 3.7 s (2,525) | 2.5 s (580) |
| Typing in a paragraph, middle page: a key's work in the page (mean / 95th pct) | 0.10 / 0.2 ms | 0.12 / 0.2 ms | 0.12 / 0.2 ms | 0.09 / 0.2 ms | 0.08 / 0.2 ms |
| ‑ real keys, wall clock per key | 11.7 ms | 21.4 ms | 7.3 ms | 11.4 ms | 5.2 ms |
| Recognize Text, 40 scanned pages (Redo on) | 1.3 pages/s | 2.3 pages/s (36 pages) | 2.3 pages/s | 2.6 pages/s | 1.6 pages/s |
| Save after one text edit | 2.7 s | 5.7 s | 5.7 s | 3.0 s | 1.2 s |
| Save after stamping every page | 8.8 s | 7.0 s | 11.5 s | 13.9 s | 27.6 s |
| Peak memory: page process / whole app | 1.5 / 2.5 GB | 2.1 / 3.0 GB | 3.1 / 4.1 GB | 2.2 / 3.1 GB | 2.1 / 3.0 GB |


## CPU and memory by process (perf/cpu-ram)

`test/perf/usage.mjs` (hidden window, made-up documents, device pixel ratio 2, M1 Max 64 GB,
2026-11-23, 1-minute load average 20 to 40 from other agents' work). CPU is the CPU time the
processes used (`ps`), as CPU-seconds per minute over a 60 s window (0.6 = 1% of one core), so
it means the same on a loaded machine. Memory is macOS's physical footprint of each process
(`footprint`: what `vmmap -summary` and Activity Monitor call it), in MB; the resident size that
p111 looks at is about 130 MB higher for the renderer (shared libraries, freed pages). The
renderer column is the one page process: the page, pdf.js's workers (they are threads of it) and
Find's indexing. The utility process (network service) is 7 MB in every state; "helpers" are the
OCR helpers. "b" is the same idle window with background throttling on: a window that was never
shown can't be hidden, so Chromium still calls it visible there.

### Before (5fb6981)

Scan document (500 pages, 100 MB: 300 dpi gray JPEG, 200 dpi colour JPEG, 300 dpi 1-bit), 5fb6981:

| state | CPU-s/min: app | main | renderer | GPU | MB: app | main | renderer | GPU | helpers |
|---|---|---|---|---|---|---|---|---|---|
| 0 empty window |  |  |  |  | 191 | 65 | 80 | 39 |  |
| a opened |  |  |  |  | 930 | 156 | 420 | 347 |  |
| a opened, idle, in front | 0.13 | 0.05 | 0.08 | 0.00 | 635 | 43 | 342 | 243 |  |
| b idle, background throttling on | 0.04 | 0.02 | 0.02 | 0.00 | 635 | 43 | 342 | 243 |  |
| c scrolled through (cpu: seconds for the whole scroll, 53 s; longest stall 10 ms) | 59.27 | 0.19 | 49.69 | 9.39 | 915 | 44 | 476 | 389 |  |
| d at rest after the scroll | 28.74 | 0.09 | 25.51 | 3.13 | 674 | 44 | 388 | 236 |  |
| e sidebar hidden (width 132 -> 0) | 0.03 | 0.01 | 0.02 | 0.00 | 668 | 44 | 383 | 233 |  |
| e sidebar shown (width 132) | 0.05 | 0.01 | 0.04 | 0.00 | 675 | 45 | 387 | 236 |  |
| f Edit Text, boxes showing, pointer still (3 pages with boxes) | 0.14 | 0.01 | 0.12 | 0.01 | 910 | 46 | 534 | 322 |  |
| g Find, all pages indexed (0 hits) |  |  |  |  | 998 | 47 | 550 | 395 |  |
| g Find open, idle | 0.42 | 0.03 | 0.11 | 0.28 | 962 | 47 | 544 | 364 |  |
| h OCR of 20 pages just done |  |  |  |  | 2800 | 91 | 1113 | 599 | 991 |
| h 60 s after OCR | 0.31 | 0.06 | 0.24 | 0.01 | 1023 | 43 | 618 | 354 |  |
| h 120 s after OCR | 0.04 | 0.02 | 0.02 | 0.00 | 1023 | 43 | 618 | 354 |  |
| j Organize open |  |  |  |  | 1185 | 43 | 653 | 481 |  |
| j Organize closed | 0.08 | 0.03 | 0.04 | 0.01 | 1025 | 43 | 619 | 355 |  |

Vector document (1000 dense text pages, 3 MB), 5fb6981:

| state | CPU-s/min: app | main | renderer | GPU | MB: app | main | renderer | GPU | helpers |
|---|---|---|---|---|---|---|---|---|---|
| 0 empty window |  |  |  |  | 192 | 67 | 78 | 39 |  |
| a opened |  |  |  |  | 354 | 72 | 167 | 108 |  |
| a opened, idle, in front | 0.15 | 0.05 | 0.10 | 0.00 | 249 | 43 | 142 | 57 |  |
| b idle, background throttling on | 0.04 | 0.01 | 0.02 | 0.01 | 245 | 43 | 138 | 57 |  |
| c scrolled through (cpu: seconds for the whole scroll, 31 s; longest stall 11 ms) | 24.62 | 0.15 | 18.54 | 5.93 | 817 | 43 | 384 | 383 |  |
| d at rest after the scroll | 0.19 | 0.02 | 0.15 | 0.01 | 386 | 44 | 280 | 56 |  |
| e sidebar hidden (width 132 -> 0) | 0.04 | 0.02 | 0.02 | 0.00 | 384 | 44 | 280 | 53 |  |
| e sidebar shown (width 132) | 0.03 | 0.01 | 0.02 | 0.00 | 381 | 44 | 275 | 56 |  |
| f Edit Text, boxes showing, pointer still (3 pages with boxes) | 0.19 | 0.01 | 0.17 | 0.01 | 464 | 45 | 342 | 69 |  |
| g Find, all pages indexed (22949 hits) |  |  |  |  | 655 | 45 | 471 | 132 |  |
| g Find open, idle | 0.54 | 0.02 | 0.26 | 0.26 | 552 | 45 | 390 | 109 |  |
| j Organize open |  |  |  |  | 646 | 45 | 386 | 207 |  |
| j Organize closed | 0.05 | 0.02 | 0.02 | 0.01 | 521 | 46 | 401 | 67 |  |

Tabs: that scan document open 1, 2 and 3 times (separate files), each scrolled through, the last in front, 5fb6981:

| state | CPU-s/min: app | main | renderer | GPU | MB: app | main | renderer | GPU | helpers |
|---|---|---|---|---|---|---|---|---|---|
| 0 empty window |  |  |  |  | 196 | 68 | 82 | 40 |  |
| i 1 tabs, the last scrolled through |  |  |  |  | 805 | 45 | 513 | 240 |  |
| i 1 tabs, idle | 0.11 | 0.03 | 0.07 | 0.01 | 679 | 45 | 391 | 237 |  |
| i 2 tabs, the last scrolled through |  |  |  |  | 1146 | 45 | 806 | 288 |  |
| i 2 tabs, idle | 0.08 | 0.03 | 0.05 | 0.00 | 1025 | 45 | 687 | 286 |  |
| i 3 tabs, the last scrolled through |  |  |  |  | 1559 | 44 | 1089 | 419 |  |
| i 3 tabs, idle | 0.09 | 0.03 | 0.04 | 0.01 | 1354 | 44 | 971 | 333 |  |

## Synthetic mixed-packet and scan measurements, 2026-11-23

Hidden Electron windows on an M1 Max with 64 GB of RAM. The laptop was running other
test jobs. The packet had 1,200 Letter pages and was 50 MiB. It had paragraph pages,
dense tables with as many as eight separate embedded font subsets, and 36 scan pages
in three runs. The 500-page scan file was 100 MiB and mixed grayscale JPEGs, color
JPEGs and one-bit scans.

`test/perf/packet-usage.mjs` ran at 100% zoom and device pixel ratio 2. It opened the
document, scrolled through one screen at a time, waited 60 seconds, then entered Edit
Text. The second and third tabs were distinct copies of the same document. Each was
scrolled through before sampling. No garbage collection was forced. The candidate
was `perf/codex` at `662a110`. The build-line reference was `w6/integ` at `56ccb6b`.

Footprint cells show total / main / renderer / GPU / utility / OCR helper, in MiB.
CPU cells show total / main / renderer / GPU in CPU-seconds. The build-line scan
run timed out waiting for the third tab to settle. Its third-tab footprint comes
from the retry.

| Fixture | State | `5fb6981` | `w6/integ` | `perf/codex` |
| --- | --- | ---: | ---: | ---: |
| Mixed packet | Open | 537 / 108 / 280 / 142 / 7 / 0 | 535 / 110 / 265 / 153 / 7 / 0 | 377 / 60 / 214 / 96 / 7 / 0 |
| Mixed packet | After scroll | 2341 / 44 / 1666 / 624 / 7 / 0 | 2395 / 45 / 1686 / 657 / 7 / 0 | 1122 / 45 / 937 / 133 / 7 / 0 |
| Mixed packet | After 60 s | 1303 / 44 / 1096 / 155 / 7 / 0 | 1321 / 45 / 1103 / 166 / 7 / 0 | 1119 / 45 / 941 / 126 / 7 / 0 |
| Mixed packet | Edit Text | 1546 / 47 / 1330 / 162 / 7 / 0 | 1592 / 46 / 1333 / 206 / 7 / 0 | 1377 / 46 / 1168 / 156 / 7 / 0 |
| Mixed packet | Two tabs | 2496 / 44 / 2238 / 207 / 7 / 0 | 2480 / 45 / 2210 / 218 / 7 / 0 | 2097 / 44 / 1916 / 130 / 7 / 0 |
| Mixed packet | Three tabs | 4051 / 44 / 3471 / 529 / 7 / 0 | 3967 / 45 / 3375 / 539 / 7 / 0 | 3189 / 46 / 2960 / 176 / 7 / 0 |
| Mixed packet | Full scroll CPU-s | 91.97 / 0.32 / 46.77 / 44.88 | 89.34 / 0.31 / 43.72 / 45.31 | 50.16 / 0.24 / 37.09 / 12.83 |
| Mixed packet | Next minute CPU-s | 17.32 / 0.06 / 6.82 / 10.44 | 20.02 / 0.07 / 8.41 / 11.54 | 0.70 / 0.02 / 0.67 / 0.01 |
| Scans | Open | 944 / 153 / 418 / 366 / 7 / 0 | 873 / 156 / 447 / 263 / 7 / 0 | 651 / 154 / 314 / 176 / 7 / 0 |
| Scans | After scroll | 891 / 42 / 433 / 409 / 7 / 0 | 904 / 44 / 458 / 395 / 7 / 0 | 544 / 44 / 311 / 182 / 7 / 0 |
| Scans | After 60 s | 691 / 42 / 390 / 251 / 7 / 0 | 738 / 44 / 404 / 283 / 7 / 0 | 511 / 44 / 279 / 181 / 7 / 0 |
| Scans | Edit Text | 946 / 44 / 559 / 336 / 7 / 0 | 897 / 46 / 545 / 299 / 7 / 0 | 746 / 46 / 496 / 198 / 7 / 0 |
| Scans | Two tabs | 1348 / 42 / 860 / 439 / 7 / 0 | 1283 / 43 / 870 / 363 / 7 / 0 | 825 / 43 / 565 / 209 / 7 / 0 |
| Scans | Three tabs | 1654 / 42 / 1224 / 381 / 7 / 0 | 1593 / 42 / 1148 / 396 / 7 / 0 | 1044 / 44 / 763 / 230 / 7 / 0 |
| Scans | Full scroll CPU-s | 67.59 / 0.27 / 56.64 / 10.68 | 69.84 / 0.28 / 58.73 / 10.83 | 54.28 / 0.56 / 41.88 / 11.84 |
| Scans | Next minute CPU-s | 30.02 / 0.10 / 26.61 / 3.31 | 31.97 / 0.10 / 28.58 / 3.29 | 0.10 / 0.02 / 0.07 / 0.01 |

The mixed packet used 45% less CPU than `5fb6981` while scrolling and 96% less CPU in
the following minute. At rest its footprint was 14% smaller. Three scrolled tabs
used 21% less memory. The scan fixture used 20% less scroll CPU and 37% less memory
across three scrolled tabs. Scroll stall timing requires a one-minute load below
12 and was discarded from these loaded runs.

### Edit Text on the mixed packet

`p406_edit_big_packet.mjs` visits ten printed pages spread through the packet at
100%, 150% and 700%. The hidden viewport is tall enough to show at least four
pages. The probe clicks the printed heading immediately after navigation. It
starts the box stopwatch at navigation, stops the caret stopwatch when the
editor is focused with a collapsed selection, and times the typed character
through the editor's DOM input event. It also checks automatic boxes on separate
pages without clicking.

Each run visits 40 other pages before the return sample. The 15-second,
120-second, and minute-away waits are document-wide. The first sample after
each wait is on the page left in view. The other nine are revisits. Each build
has a run with the full waits at each zoom. Two additional interleaved runs
repeat the visits without the idle waits. The reader counts and CPU time below
come from these runs. Wall-clock comparison requires a one-minute load below
12. The loaded runs do not supply those timings. A click on a table's drawn
tick checks for unintended OCR.

Request counts below are for the ten sampled pages in each phase. Within a cell
the order is first / return / 15 seconds / 120 seconds / one minute away.
The display reader asks for a new render list when a page returns after its view
was released. Display text streams and the edit reader's operator lists are
counted separately. CPU totals include neighboring pages and the 40 intervening
jumps. OCR request counts are shown per completed run.

| Zoom | Build | Runs | Main reader lists | Main reader text streams | Edit reader page proxies | Edit reader lists | Edit readers opened again | OCR requests | CPU-s first + return | CPU-s rest phases |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100% | 5fb6981 | 3 | 30 / 10 / 9 / 9 / 9 | 10 / 0 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 | 1/1/1 | 115 | 35 |
| 100% | cb4d0c4 | 3 | 20 / 10 / 9 / 9 / 9 | 10 / 0 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 | 10 / 10 / 9 / 10 / 10 | 0 / 0 / 0 / 0 / 0 | 1/1/1 | 84 | 44 |
| 100% | codex | 3 | 20 / 10 / 9 / 9 / 9 | 10 / 0 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 | 0/0/0 | 72 | 22 |
| 150% | 5fb6981 | 3 | 30 / 10 / 9 / 9 / 9 | 10 / 0 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 | 1/1/1 | 123 | 41 |
| 150% | cb4d0c4 | 3 | 20 / 10 / 9 / 9 / 9 | 10 / 0 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 | 10 / 10 / 9 / 9 / 9 | 0 / 0 / 0 / 0 / 0 | 1/1/1 | 89 | 53 |
| 150% | codex | 3 | 20 / 10 / 9 / 9 / 9 | 10 / 0 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 | 0/0/0 | 76 | 30 |
| 700% | 5fb6981 | 3 | 30 / 10 / 9 / 9 / 9 | 10 / 0 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 | 1/1/1 | 189 | 94 |
| 700% | cb4d0c4 | 3 | 20 / 10 / 9 / 9 / 9 | 10 / 0 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 | 10 / 10 / 9 / 9 / 9 | 0 / 0 / 0 / 0 / 0 | 1/1/1 | 196 | 162 |
| 700% | codex | 3 | 20 / 10 / 9 / 9 / 9 | 10 / 0 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 | 10 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 | 0/0/0 | 134 | 70 |

The candidate had no extra edit-reader requests for a sampled page on return, and
no OCR requests on printed pages. The shipped build requested a fresh edit operator
list on all ten first return visits at each zoom. It also requested OCR after the
drawn-tick click. Its edit document reopened in the full-wait 150% run.

#### Wall-clock samples below the load limit

The timing reruns opened one Lasso instance at a time. `uptime` was sampled every
five seconds and before and after each visit. The table includes visits whose
one-minute load was below 12 at both ends. Cells show median boxes / caret /
typed character in milliseconds, followed by the sample count in parentheses.
The numbers are medians across pages within each run, then across runs where
there were repeated samples.

| Zoom | Phase | `5fb6981` | `cb4d0c4` | `perf/codex` |
| --- | --- | ---: | ---: | ---: |
| 100% | first | 754 / 1766 / 0.5 (10) | 180 / 329 / 0.5 (20) | 139 / 212 / 0.4 (10) |
| 100% | return | 32 / 403 / 0.5 (10) | 51 / 197 / 0.4 (20) | 34 / 49 / 0.4 (10) |
| 100% | 15s | 29 / 199 / 0.5 (10) | 37 / 197 / 0.4 (10) | 28 / 44 / 0.4 (10) |
| 100% | 120s | 34 / 428 / 0.4 (10) | 32 / 203 / 0.5 (10) | 31 / 48 / 0.4 (10) |
| 100% | away | 38 / 437 / 0.5 (10) | 47 / 229 / 0.4 (10) | 31 / 44 / 0.5 (10) |
| 150% | first | 745 / 1704 / 0.4 (10) | 230 / 336 / 0.4 (10) | 132 / 179 / 0.5 (10) |
| 150% | return | 33 / 391 / 0.5 (10) | 48 / 203 / 0.4 (10) | 34 / 53 / 0.4 (10) |
| 150% | 15s | 35 / 207 / 0.4 (10) | 44 / 235 / 0.5 (10) | 31 / 47 / 0.4 (10) |
| 150% | 120s | 32 / 402 / 0.5 (10) | 43 / 201 / 0.4 (10) | 28 / 41 / 0.4 (10) |
| 150% | away | 32 / 411 / 0.5 (10) | 50 / 236 / 0.4 (10) | 27 / 46 / 0.4 (10) |
| 700% | first | 688 / 2194 / 0.4 (10) | 222 / 510 / 0.5 (10) | 226 / 344 / 0.5 (10) |
| 700% | return | 74 / 424 / 0.5 (10) | 116 / 358 / 0.5 (10) | 71 / 79 / 0.5 (10) |
| 700% | 15s | 70 / 249 / 0.5 (10) | 108 / 355 / 0.6 (10) | 70 / 69 / 0.4 (10) |
| 700% | 120s | 65 / 432 / 0.5 (10) | 106 / 355 / 0.5 (10) | 64 / 71 / 0.5 (10) |
| 700% | away | 68 / 438 / 0.5 (10) | 118 / 433 / 0.4 (10) | 63 / 69 / 0.5 (10) |

The candidate's return boxes took 1–2 ms longer at 100% and 150% in these
samples. The 700% return boxes took 3 ms less. The candidate reached the caret
sooner in every phase. Most low-load cells have ten samples from one run.

#### Full-scroll reruns below the load limit

These six single-instance runs stopped after the full scroll. Their highest
one-minute load was 7.36. The stall is the largest renderer timer gap above the
5 ms interval.

| Fixture and measure | `5fb6981` | `w6/integ` | `perf/codex` |
| --- | ---: | ---: | ---: |
| Mixed packet, longest stall in ms | 33 | 29 | 17 |
| Mixed packet, full-scroll CPU-s | 80.58 | 79.01 | 30.13 |
| Scans, longest stall in ms | 10 | 10 | 5 |
| Scans, full-scroll CPU-s | 51.80 | 52.06 | 29.18 |

### Packet of 400,000 objects (links), merged tip

A made-up 1,241-page packet with 160 small objects a page (402,028 objects, `make_packet.mjs`),
100%, four pages in view, 5 s of rest on a page before its first click. Milliseconds from click to
focused editor, two runs each, one-minute load 8 to 13.

| Build | First page | Second page | Third page | Back on the first |
| --- | ---: | ---: | ---: | ---: |
| `5fb6981` | 22361, 22208 | 21549, 21504 | 21684, 21404 | 399, 351 |
| `cb4d0c4` | 17253, 17627 | 473, 487 | 424, 467 | 356, 442 |
| `ec6985c` (base) | 17142, 17326 | 21410, 21565 | 21523, 21622 | 359, 435 |
| tip before the parse pauses (`f742254`) | 16994, 16995 | 253, 321 | 311, 316 | 192, 365 |
| tip (`f1aa8c9`, one run, load 14) | 309 | 231 | 299 | 189 |

pdf-lib pauses every 100 objects it reads and every 50 it writes, a timer of 4 ms at least. Reading
this file took 20.5 s at 100 objects a pause and 2.9 s at 1,500; the work is 1.7 s. p408 counts pauses.

### Long Edit Text sessions

200 rests of the Text tool on the mixed packet, each three pages on; after a forced collection, MB:

| Build | JavaScript heap at 50 / 200 | Renderer footprint at 50 / 200 |
| --- | ---: | ---: |
| `ec6985c` | 57 / 125 | 808 / 1253 |
| tip before the 150-page bound (`c03b5c7`) | 69 / 181 | 814 / 1526 |
| tip (`f1aa8c9`) | 70 / 164 | 896 / 1402 |

Past the bound the tip grows 0.34 MB of heap and 3 MB of footprint a rest (350 rests: 214, 1841), the
base 0.4 and 2 to 3: what is left grows on both (fonts, by their size; not traced).

### Interleaved p406 on the merged tip

100%, waits left out, one run each in turn with another test app open, load 17 to 22 (so an order,
not a clock). Median boxes / click to caret / key, ms, and app CPU-seconds.

| Build | First | Return | CPU-s visits / rest | OCR on printed pages |
| --- | ---: | ---: | ---: | ---: |
| `5fb6981` | 817 / 1839 / 0.5 | 52 / 467 / 0.5 | 106 / 30 | 1 |
| `ec6985c` | 153 / 975 / 0.6 | 50 / 477 / 0.6 | 79 / 32 | 1 |
| tip | 181 / 248 / 0.6 | 38 / 59 / 0.6 | 67 / 21 | 0 |

The same three builds one after the other with no other test of ours running; load 7 to 8 for the tip,
8 to 14 for `5fb6981`, 14 for the base (above the limit of 12 at its end):

| Build | First | Return | after "15s" | after "120s" | after "away" |
| --- | ---: | ---: | ---: | ---: | ---: |
| `5fb6981` | 810 / 1884 / 0.5 | 40 / 459 / 0.5 | 38 / 191 | 33 / 464 | 33 / 407 |
| `ec6985c` | 256 / 1012 / 0.5 | 56 / 541 / 0.6 | 44 / 202 | 41 / 442 | 41 / 469 |
| tip | 150 / 230 / 0.5 | 38 / 66 / 0.6 | 36 / 46 | 38 / 58 | 39 / 69 |
