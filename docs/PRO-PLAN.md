# Lasso Pro: plan and shared rules

Lasso Pro is a fork of Lasso Studio (`~/Developer/lasso-studio`, never touch that
folder or `/Applications/Lasso Studio.app`). The owner edits nursing-home audit
packets: 300 to 1000 page PDFs, a mix of scans, OCR'd scans and vector pages with
odd embedded fonts. Lasso Studio is good for one-off edits. Lasso Pro has to be
the daily tool that replaces Adobe Acrobat for him, without Acrobat's lag.

## What "done" means (in priority order)

1. **Big documents stay fast.** A 400 to 1000 page packet opens in seconds,
   scrolls smoothly, and every tool (lasso, move, erase, text, signatures) works
   on any page without lag or runaway memory.
2. **Text editing like Acrobat.** Click any text anywhere in the document and
   edit it as a paragraph. Fonts are matched automatically. Typing more text
   than was there reflows. On vector pages the saved result is real PDF text in
   an embedded font, not a picture.
3. **Page numbers.** Add, restyle and remove page numbers / headers / footers /
   Bates-style numbers across a page range.
4. **Search.** Cmd+F finds text across the whole document as you type, with
   match counts, next/previous and highlights. Works on OCR'd scans and on text
   the user has edited.
5. **Scan and OCR.** Recognize text on a whole document or a page range in the
   background, so scans become searchable and editable, and the saved PDF
   carries the text layer.
6. **Save always works** and stays fast on big files. Nothing from Lasso Studio
   is lost: every existing scenario in `test/scenarios` keeps passing.

## Rules for everyone working in this repo

- **Run from source:** `npm start`. Tests: `env -u ELECTRON_RUN_AS_NODE node test/driver.mjs test/scenarios/<name>.mjs`
  for one scenario, `npm test` for all (about 20 minutes, run it in the
  background). The shell exports `ELECTRON_RUN_AS_NODE=1`; always unset it for
  electron (the npm scripts do).
- **Tests run hidden** (`LS_HIDDEN=1`, the driver's default). Never set
  `LS_VISIBLE`, never move the user's cursor, never take keyboard focus, never
  write the real clipboard, never open app windows on the user's screen. The
  machine is in use.
- **Never call `webContents.setZoomFactor`** and never use the real profile in
  tests (the driver passes its own `--user-data-dir`).
- Use synthetic PDF fixtures for testing. Store generated output in test/out/.
- **No new heavyweight dependencies** without a reason written in your report.
  Vendored browser libs go through `scripts/vendor.mjs` into `renderer/vendor`.
- **Every behavior you add gets a scenario** in `test/scenarios` (name it
  `p<NN>_<topic>.mjs`; numbers 100+ so they don't collide with the old `s*`
  files; your brief gives your range). Performance work gets a probe with a
  budget that fails when the budget is missed.
- **Commit small and often** on your branch with plain messages. Don't amend or
  rebase after you report. Never commit `node_modules`, `dist.noindex`,
  `test/out`, or anything from the corpus.
- **Stay in your lane.** Your brief lists the files you own. If you need a
  change in a file you don't own, keep it to the smallest possible hook (an
  import and a call) and list it in your report under "Touched outside my
  files", so the merge is easy.
- **Report at the end** (and it must be true): branch name, head commit, what
  works, what doesn't yet, which scenarios you added and their result, the
  result of the full `npm test` run, measurements, files touched outside your
  lane, open questions.
- A reviewer (a different model) reads every branch against its brief and the
  code. Work isn't merged until the review passes.

## Architecture notes

See `docs/ARCHITECTURE.md` (written in step W0) for the feature registry: how a
feature adds commands, menu items, panels, per-page overlay drawing and
main-process handlers without editing `app.js` or `main.js`.
