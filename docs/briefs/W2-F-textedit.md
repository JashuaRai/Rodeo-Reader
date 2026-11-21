# W2-F: text editing like a word processor (scenarios p210 to p239)

Read `docs/PRO-PLAN.md` and `docs/ARCHITECTURE.md` first (including "Drags
and dialogs" and the `page-edited` contract), then `renderer/js/texteditor.js`,
`renderer/js/textmodel.js` (`getTextModel`, `groupBlocks`, `detectAlign`,
`buildTextEdit`, `vectorEdit`, `rasterEdit`, `rejustify`, `newTextObject`),
`renderer/js/render.js` (`layoutText`, `drawObject`, `withBox`), the text parts
of `renderer/js/app.js` (`textToolDownNow`, type-ahead, `commitText`,
`cancelText`, `textPanel`) and the scenarios `s2`, `s17`, `s40` to `s49`.

## Why

This is the owner's second priority, after speed: "Acrobat has really good text
editing, so that the fonts change automatically and writing larger texts is
less and less of an issue." Today the editor is a `white-space: pre` box: a
line is a line. Clicking a paragraph gives its lines as fixed lines; typing a
longer sentence just runs off past the right margin, and the user has to break
and re-balance lines by hand. Fonts are matched well, but only per clicked
block.

## Build

1. **Paragraphs that reflow.** Clicking text opens the whole paragraph (the
   block the text model already finds: same column, consistent leading and
   style) as one editable box with the paragraph's own width. Typing, deleting
   and pasting re-wrap the text inside that width as in a word processor.
   Alignment (left, right, centre, justified) is detected as today and kept;
   justified paragraphs stay justified while you type, with a ragged last line.
   A first-line indent or hanging indent that the paragraph had is kept. Lines
   that were separate items (a list, an address block, table cells) stay
   separate lines: a hard break is a hard break; only soft wraps reflow. Get
   the "is this a wrap or a real line end" decision right: use the line's fill
   (would the next line's first word have fit), end punctuation, list markers,
   indents, and leading.
   - The object model keeps explicit lines (`o.lines`), because rendering,
     export, search and page numbers all read them and must not change. Add
     what reflow needs on top: a wrap width (`o.wrap`), a per-line "soft" flag
     for wrap-made breaks, and paragraph indents. `layoutText` stays the single
     source of truth for where glyphs go: whatever the editor shows while
     typing, the committed object must lay out to the same lines and positions
     through `layoutText` (assert this in scenarios by comparing the editor's
     glyph boxes with the committed render). Another branch writes real PDF
     text from `layoutText`'s output, so do not change its return shape; only
     add fields.
   - Text that grows past the paragraph's old bottom edge simply extends
     downward (as in Acrobat). Nothing else on the page moves. Show a soft
     warning tint on the box edge when the text now overlaps other page
     content, so the user sees it.
   - The box has side handles: dragging one changes the wrap width and the
     text re-wraps live. Corner handles keep today's behaviour (scale).
2. **New text boxes** (click on empty paper with the Text tool, or drag out a
   box): click gives an auto-width box that grows with typing, as today; drag
   gives a fixed-width box that wraps. Style comes from nearby text as today.
3. **Editing across the whole document without waiting.** Opening a paragraph
   must feel instant on any page of a 1000-page document: under 150 ms from
   click to caret on a vector page whose text model is warm, under 400 ms cold;
   on OCR'd scans use `page.ocr` when present (another branch provides it; the
   shape is in `docs/ARCHITECTURE.md` once merged: `page.ocr.lines[].words[]`
   in page units; code against it and test with a stub). Keystrokes cost under
   8 ms each in a 2,000-character paragraph (measure with a batch of 200 keys).
   Type-ahead (keys typed while the paragraph loads) keeps working (`s41`).
4. **Fonts change automatically.** Already true for the clicked block; extend
   it: when the user types a character the matched font has no glyph for, that
   character (and only it) falls back to the closest installed font with the
   same weight and slant, on screen and in the saved file, with no tofu and no
   dialog. When the caret moves into a run with a different font, size or
   colour, typing continues in that run's style (as a word processor does).
   Pasting plain text takes the style at the caret; pasting from another
   paragraph in the app keeps its runs.
5. **A format bar** in the side panel that is always usable while the caret is
   in text: font family with the matched font on top, size, bold, italic,
   underline, colour, alignment including justified, line spacing, and
   increase/decrease indent. Keyboard: Cmd+B/I/U, Cmd+Shift+> and < for size,
   Cmd+A selects the paragraph's text. Each change applies to the selection or,
   with no selection, to what is typed next.
6. **Show what is editable.** With the Text tool active, hovering a paragraph
   shows its box outline before the click (from the text model, without
   opening it), so the user sees what will open, the way Acrobat's Edit mode
   outlines blocks. Don't compute models for off-screen pages.
7. **Spelling.** Turn on the system spell checker in the editor (red
   underlines while editing only; nothing is drawn into the page), with the
   usual context menu suggestions. A menu item toggles it; remember the choice.
8. **Undo.** One paragraph edit is one undo step in the document's history;
   inside the open editor Cmd+Z undoes typing as it does today.

## Must not break

- Everything `s2`, `s17`, `s40` to `s49` check: scan text keeps its scan look,
  type-ahead, colours, rotated text, pasted lines, IME, click-to-switch between
  paragraphs, columns, stroked text. If a scenario encodes the old "lines never
  re-wrap" behaviour, change the scenario deliberately and say so in the report.
- Rotated text and text on rotated pages reflow along their own baseline.
- A paragraph on a scan re-wraps too, with the scan look applied to the new
  line layout.
- The rules on `main`: dialogs own the keyboard; while a drag is live commands
  are refused; `page-edited` fires after changes (the open editor commits
  through the existing `commitText` path so events stay right).

## Constraints

Files you own: `renderer/js/texteditor.js`, `renderer/js/textmodel.js`, the
text parts of `renderer/js/app.js`, the text parts of `renderer/js/render.js`
(`layoutText`, `withBox`, `drawObject` for text), `renderer/styles.css` rules
for the editor, your scenarios. Four other branches are being merged while you
work and touch nearby code: one virtualizes page views (a page with an open
editor keeps its view), one rewrites export (`exporter.js`, `fonts.js`,
`textpdf.js`: it reads `layoutText` and the font stack from `pdfFontStyle`),
one adds OCR (`ocrLines`, `getTextModel`, `isConsumed` in `textmodel.js`: it
changed those three functions, so keep your edits there small and local), one
adds search. Keep changes outside your files to small hooks and list them.
Don't touch the drag, dialog or command-dispatch code in `app.js`.
