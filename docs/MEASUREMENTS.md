# Measurements

Lasso Pro, packaged build of `integ` at `f4a6384`, on the five corpus packets (real
audit packets, read-only; numbers only). Measured 2026-11-21, 13:31–13:52 EST, on an
Apple M1 Max with 64 GB, hidden window, one file at a time
(`PACKAGED=1 node test/probe/measure.mjs <file>`).

**The machine was heavily loaded**: other test runs were going on, and the 1-minute load
average was 55–87 during these runs (it never fell under 6 in the 20 minutes waited). Times
that depend on spare cores (Recognize Text, Save, Find's full index, the wall-clock part of
typing) will be shorter on a quiet machine; numbers measured inside the page (open, first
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
