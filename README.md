# Lasso Studio

A Mac app for lassoing, moving and erasing anything on a page, retyping PDF text in its original font (scans too, via Apple's OCR), and stamping signatures. Open `renderer/tutorial.html` (Help → Lasso Studio Tutorial in the app) for the user guide.

## Develop
```
npm install
npm start            # runs from source (unsets ELECTRON_RUN_AS_NODE)
npm test             # runs every scenario in test/scenarios through Playwright
```

Tests run hidden (`LS_HIDDEN=1`: no window, no dock icon, a private in-memory clipboard), so they never touch your cursor, focus, or clipboard. Set `LS_VISIBLE=1` to watch them.

```
npm run dist         # builds + ad-hoc signs dist.noindex/mac-arm64/Lasso Studio.app
```
Install: `rm -rf "/Applications/Lasso Studio.app" && cp -R "dist.noindex/mac-arm64/Lasso Studio.app" /Applications/`

## Layout
- `main.js`: windows, menus, file conversion (LibreOffice for Office files, `sips` for HEIC/TIFF), OCR helper, clipboard, signatures store
- `native/ocr.swift`: Apple Vision OCR helper (`bin/lsocr`)
- `renderer/js/app.js`: UI, tools, selection, objects, saving
- `renderer/js/textmodel.js` + `fonts.js` + `texteditor.js`: finding text, font matching, in-place editing
- `renderer/js/pdfengine.js`: pdf.js wrapper (incl. renders with chosen text ops made invisible)
- `renderer/js/raster.js` + `inpaint-worker.js`: masks, background fill, PatchMatch content-aware fill
- `renderer/js/exporter.js`: PDF (vector original + overlays), flattened PDF, PNG/JPEG
- `test/fixtures`: generated test documents (`test/gen/build_all.sh` rebuilds them)

## Known limits
- Edited text is saved as an image overlay with an invisible Helvetica text layer on top: 450 dpi on vector pages; on scans and photos at the scan's own resolution, with its measured edge blur and ink grain (on a 1-bit text layer: 1-bit, with that layer's ink weight). New text typed on a scan gets the same look, from retyped text nearby or the scan itself. Every other edit on raster content (lifted pieces, erase and heal patches, signatures, inserted images) is saved at the resolution of the raster under it too; on a mixed-raster scan (gray background plus sharper 1-bit text layer) that is the sharper layer. The invisible text layer means Find and copy return the new words, though the selection box follows Helvetica widths rather than the drawn glyphs. Characters Helvetica can't encode (outside Windows-1252) are searchable as `?`.
- Image files open at the physical resolution they declare (JPEG JFIF/EXIF, PNG pHYs). Files that declare none, or 72 dpi (the placeholder cameras and most tools write), are laid out at 150 dpi.
- Save drops original text the edits hide completely, visible or invisible (OCR layers), from the page content and from form XObjects the page paints directly, glyph by glyph. A visible glyph goes only when everything it could paint (its font's bounding box at its place) is under the edits; otherwise it stays, under the patch. An invisible glyph (its box: its advance by the font's ascent, where the OCR text lies) stays while 15% of the page's ink in that box still shows, ink being whatever differs from the dominant background color around it (so pale print counts and a highlight band doesn't); without ink under it, it goes when the edits cover 90% of its box. Text deeper inside nested forms, in a form the page paints twice, in a font whose codes aren't 1 or 2 bytes, or in a stream pdf.js and the exporter don't read identically stays. Export Flattened PDF removes all of it.
- Annotations and form fields that touch an edit are baked into the page under the edit (in their own layer, if they have one) and stop being interactive (a radio group as a whole, on every page); ones without an appearance stream stay as they are. On a page that appears twice, form fields stay interactive on the first copy and are painted into the later ones.
- Combining PDFs whose form fields share a name renames the later ones (`name_2`, `name_3`, ...) so each keeps its own value. That document's scripts follow: field names inside `getField(...)` and the field lists of `AFSimple_Calculate(...)` are rewritten, and global names its document scripts declare again (functions, classes, `var` anywhere outside functions, top-level `let/const`, assignments to undeclared names) get a suffix no script of any document uses yet, wherever a reference resolves to that global (scripts are parsed with acorn and scope-resolved: shadowing parameters and locals keep their names, a `{name}` shorthand becomes `{name: name_2}`, properties, keys, methods, class members and labels stay). Renaming is only attempted in scripts written in a plain subset (sloppy mode; functions with plain parameters; plain `var/let/const` and `catch` names; no destructuring, getters/setters or classes; no `eval`, `Function` or `with`; `this` only as `this.name`; no `globalThis`, `global`, `self`, `window`, `top`, `parent` or `frames`, and viewer objects like `app` and `event` only to look into or call; no property `x.name` or word inside a string that is a clashing name, and no `x[key]` with a key other than a string or number literal, unless `x` is a variable its scripts only set to literals, objects or functions; no redefinition of a name the viewer provides). In a document with any other script no global name is renamed, and Save shows a message that its scripts may conflict; field names in its scripts still follow its renamed fields. Calculation order, document JavaScript, attachments, named destinations and the other name trees are merged (colliding keys get ` (2)`, and that document's links follow); bookmarks and open/close actions come from the first document. Open actions, destinations and links to pages that were removed, directly or by name, are dropped (a later document's link to a destination it lost is dropped, never pointed at another document's); links to other files and the web are left alone.
- A form field widget with no appearance stream gets one generated (with its /DA font if that's a standard font, else Helvetica) when it's painted into a page, so it can differ slightly from a viewer's own rendering. Check boxes and radio buttons keep their state names; a widget that still can't be painted becomes a second widget of its field.
- Images whose ICC profile can't be embedded with their pixels (gray PNGs, mismatched profiles) are saved as the colors the app shows (sRGB, 8 bit).
- Horizontally scaled PDF text (`Tz`) is edited at normal width.
- Saving an Office document produces a PDF, not a .docx.
