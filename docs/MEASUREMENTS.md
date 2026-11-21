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

