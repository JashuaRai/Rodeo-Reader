# Lasso Pro architecture: the feature registry

Features plug in from their own files. A new feature should not need to edit
`renderer/js/app.js` or `main.js`. If it really needs a hook there, keep it to one
line (an `emit(...)` or a call) and list it in your report.

```
renderer/js/features.js        registerFeature, events, overlay painters, sidebar tabs, modal
renderer/js/features.css       the sidebar tab strip
renderer/js/features/index.js  one import per feature, sorted (merge=union)
renderer/js/features/<id>.js   a feature
renderer/js/features/<id>.css  its CSS, loaded when the feature says css: true
main/index.js                  one require per main-process module, sorted (merge=union)
main/<name>.js                 exports register(api)
```

`.gitattributes` marks both index files `merge=union`, so two branches that each
add a line merge without a conflict. Keep one entry per line, with a trailing comma
in `main/index.js`.

## A feature

```js
// renderer/js/features/pagecount.js
import { registerFeature } from '../features.js';

registerFeature({
  id: 'pagecount',
  css: true, // loads renderer/js/features/pagecount.css
  menu: [
    { menu: 'View', label: 'Show Page Count', accelerator: 'CmdOrCtrl+Shift+K', cmd: 'pagecount.show', separatorBefore: true },
    { menu: 'Tools', label: 'Count Mode', accelerator: 'K', cmd: 'pagecount.mode' }, // single key: shown, handled by the renderer
  ],
  commands: {
    'pagecount.show': (ctx) => ctx.toast(`${ctx.app.doc.pages.length} pages`),
    'pagecount.mode': (ctx) => ctx.setTool('move'),
    'pagecount.about': (ctx) => ctx.modal({ title: 'Page count', body: '<p>Counts pages.</p>', buttons: [{ label: 'OK', value: true, primary: true }] }),
  },
  noDoc: ['pagecount.about'], // these run with no file open; all others need a document
  keys: { 'Mod+Alt+k': 'pagecount.about' }, // renderer-only shortcuts (not in any menu)
  on: { 'doc-open': (ctx, doc) => console.debug('opened', doc.name) }, // same as ctx.on in init
  init(ctx) {
    ctx.on('page-current', (page) => ctx.redrawOverlays());
    ctx.addOverlayPainter((g, page, view) => {
      if (page !== ctx.app.current) return;
      g.strokeStyle = 'rgba(47,111,224,.8)';
      g.lineWidth = 2 / ctx.app.zoom; // 2 CSS pixels, in page units
      g.strokeRect(4, 4, page.width - 8, page.height - 8);
    });
    ctx.addSidebarTab({ id: 'pagecount', title: 'Count', icon: 'text', render: (el) => (el.textContent = `${ctx.app.doc?.pages.length ?? 0} pages`) });
    ctx.host.feat('pagecount-hello').catch(() => {}); // a main/ module's handler
  },
});
```

Then add `import './pagecount.js';` to `renderer/js/features/index.js`. The real
sample is `renderer/js/features/gotopage.js` (Go to Page…, ⌥⌘G, View menu).

### Definition fields

- `id` (required, unique).
- `commands: { name: (ctx, arg) => ... }`. Merged into the app's command table, so
  `ctx.runCommand('name', arg)`, menu items and `data-cmd="name"` buttons all work.
  A name that already exists throws. Use a `feature.verb` name. The command runs
  through `guard` (errors toast, `app.pending` counts it). `arg` is whatever the caller
  passed: nothing from menus, keys and `data-cmd` buttons, the button element from panel
  `data-pcmd` buttons, the value from a `ctx.runCommand(name, arg)` call
  (`ctx.runCommand('page.goto', 2)` goes to page 2 without asking).
- `noDoc: ['name']`. Commands that run with no document open. Every other
  command is dropped when no file is open.
- `menu: [{ menu, label, accelerator, cmd, separatorBefore }]`. `menu` is a top-level
  label (`File`, `Edit`, `Tools`, `Page`, `View`, `Window`, `Help`, or the app name,
  `Lasso Pro`). An unknown label makes a new top-level menu placed before `Window`.
  Items are appended at the end of the menu, except in the app menu, where they go in
  their own group after About (Electron's default app menu items stay). The renderer
  sends the whole list to main at startup and again when a feature registers later
  (`host.setFeatureMenu`), and main rebuilds the application menu.
  - Main validates the list: an array of plain objects with non-empty string `menu`,
    `label` and `cmd`, an optional supported `accelerator` (see Accelerators) and an
    optional boolean `separatorBefore`. Other entries are dropped, a non-array is
    ignored, and the list is kept only once a menu built from it is in place.
    `registerFeature` checks the same things and throws, so a bad entry fails at once
    in your feature instead of vanishing from the menu.
  - Clicking a feature entry only sends `cmd` to the document window's renderer, where
    it runs through `runCommand`. Nothing runs in the main process, and nothing happens
    when the focused window is not a document window (the tutorial). This holds for a
    built-in name like `closeTab` too.
  - Bare keys: an accelerator without ⌘/Ctrl (`'K'`, `'4'`, `'Shift+K'`, `'Alt+K'`,
    `'Space'`, `'Esc'`, `'Backspace'`) is typing in a text box, so the renderer handles
    it, only when the user is not typing in an input or the text editor. The menu shows
    it but never registers it: on macOS, where Electron ignores
    `registerAccelerator: false`, the key goes in the label (`Count Mode  K`,
    `Close  ⎋`) with no native key equivalent; on Windows and Linux it is an
    unregistered accelerator. The built-in tool keys and Backspace follow the same rule.
    Accelerators with ⌘/Ctrl are native menu shortcuts.
- `keys: { 'Mod+Alt+Shift+k': 'commandName' | (ctx, keyEvent) => ... }`. Handled in the
  renderer keydown path when the user is not typing in an input or the text editor.
  `Mod` is ⌘ (or Ctrl). Letters, digits and punctuation match the physical key, so ⌥
  combos work. Don't bind the same combo in both `menu` and `keys`, or it runs twice.
  The plain tool letters (`v l m w b t s h`) belong to the tools: registering one of
  them, in `keys` or as a single-key `menu` accelerator, throws.
- `css: true` loads `renderer/js/features/<id>.css`.
- `on: { event: (ctx, ...args) => ... }` and `init(ctx)`, which runs once after the app is
  ready. A feature registered later (from a test) is installed right away.

### Accelerators

`renderer/js/accel.mjs` (`parseAccel`, `comboOf`) is the one parser for both sides:
`main.js` requires it and the renderer imports it.

- Tokens are joined by `+`; spaces around them don't matter (`' CmdOrCtrl + K '` is
  `CmdOrCtrl+K`). Case doesn't matter.
- Modifiers, each at most once: `CmdOrCtrl` (also `CommandOrControl`, `Mod`), `Cmd` (also
  `Command`, `Meta`, `Super`), `Ctrl` (also `Control`), `Alt` (also `Option`), `Shift`.
- One key, last: `A`–`Z`, `0`–`9`, `F1`–`F24`, `Space`, `Tab`, `Enter` (`Return`),
  `Escape` (`Esc`), `Backspace`, `Delete`, `Up`, `Down`, `Left`, `Right`, `Home`, `End`,
  `PageUp`, `PageDown`, and the punctuation keys `=`, `-`, `[`, `]`, `;`, `'`, `,`, `.`,
  `/`, `\` and `` ` ``. Anything else (`Plus`, `AltGr`, `CmdOrCtrl+Frob`, a doubled
  modifier) is unsupported: `registerFeature` throws and main
  drops the entry.
- In the renderer, `Cmd`, `Ctrl` and `CmdOrCtrl` all mean "⌘ or Ctrl" (`Mod`).

## ctx

One object, built at the end of `app.js` (`featureCtx`). Everything is the real
function or object, by reference.

| name | what |
| --- | --- |
| `app` | the state: `doc`, `current` (current page), `zoom`, `views` (Map page → PageView, see "Page views"), `tabs`, `history`, `tool`, `sel`, `selObj`; `pageSelection()` (sidebar-selected pages in document order, or the current page), `goToPage(n)` (1-based) |
| `host` | the preload bridge (`window.host`), including `feat` / `onFeat` |
| `runCommand(name, arg)` | run any command (built-in or feature); `arg` reaches the command |
| `setTool(name)` | `move`, `lasso`, `marquee`, `wand`, `heal`, `text`, `sign`, `hand` |
| `mutate(fn)` | run a document edit in the one-at-a-time edit queue |
| `guard(fn)` | wraps fn: errors toast, counts as pending for tests |
| `busy(text, fn)` | spinner with text while fn runs (after 150 ms) |
| `toast(msg, ms)` / `fail(err)` | messages |
| `withTabLock(fn)` | work bound to the current file; tab switches wait for it |
| `refresh(page)` / `refreshAll()` | recompose one page / after an edit that may touch any page: views follow `doc.pages`, boxes follow rotations, the views on screen recompose (cheap on 1000 pages) |
| `scrollToPage(page, smooth = true)` | scroll there and make it current |
| `unitsToClient(view, x, y)` | page units → client (screen) coordinates |
| `askText(message, value, password)` | text prompt, resolves the string (OK, Enter) or null (Cancel, Escape) |
| `modal({ title, body, buttons, width })` | dialog in the signature dialog's style; resolves the clicked button's `value`, null on backdrop / Escape |
| `history()` | the active `History` (`ctx.history().push()` before mutating, inside `mutate`) |
| `getTextModel(page)`, `newTextObject(...)`, `newTextLike(page, x, y, base)`, `editTextObject(page, obj)`, `commitText()` | text (see `textmodel.js`) |
| `addImageObject(canvas, w, h, { page, x, y })` | add a placed image object |
| `renderPanel()` | redraw the right-hand panel |
| `redrawOverlays(page?)` | redraw the overlay of one page view, or of every visible one |
| `addOverlayPainter(fn)` | see below, returns a remove function |
| `addSidebarTab(def)` / `showSidebarTab(id)` | see below |
| `on(event, fn)` | subscribe, returns an unsubscribe function |
| `registerFeature(def)` | same as the import |

Every dialog goes through one helper (`showDialog` in `features.js`): `askText`, `modal`,
the save-warning note and the signature dialog. There is one dialog at a time, and opening
one resolves the one on screen as cancelled (null), so the command that was waiting on it
finishes. Focus moves into the dialog (its first visible, enabled field, else the primary
button) and goes back to where it was when the dialog closes. Escape cancels. Enter and
Escape that end an IME composition don't close it.
While a dialog is open it owns the keyboard: Escape closes it wherever focus is (drawing
on the signature pad leaves focus on the page), and no key reaches the app's shortcuts.
When nothing in the dialog can take focus, the dialog itself does. A feature dialog built
by hand should use `ctx.modal`, never write into `#modal-root` itself.

An edit looks like this:

```js
await ctx.mutate(() => {
  if (!ctx.app.doc?.pages.includes(page)) return; // the page can be gone by now
  ctx.history().push();                            // before changing anything
  page.objects = [...page.objects, obj];          // arrays are replaced, never mutated (undo relies on it)
  ctx.refresh(page);
});
```

## Events

| event | args | fired from |
| --- | --- | --- |
| `doc-open` | doc | a file finished opening in a tab |
| `doc-close` | doc | its tab was closed |
| `tab-switch` | tab record (or null) | a tab came forward (also the empty New Tab) |
| `page-current` | page or null | the current page changed: scrolling, a click on another page, Go to Page / the page box / navigation keys, deletion, undo, tab switch; null when the last tab closes. Once per real change: every assignment of `app.current` goes through one setter (an accessor), and a tab switch announces only its final page |
| `pages-changed` | doc | pages added, removed or reordered, including by undo/redo (fires after the views are rebuilt). Only for a real change: undo/redo of an object edit restores a new array with the same pages in the same order and fires nothing |
| `history` | none | a checkpoint was taken (`history.push()`, **before** the edit changes anything), or an undo, redo or rollback (`revertLast`) restored a checkpoint (**after** the restore) |
| `page-edited` | page, doc | this page's `objects` or `layers` changed since you were last told: look at the page now (details below) |
| `saved` | doc, path | the checkpoint frozen for the write is on disk at `path` |
| `view-visible` / `view-hidden` | page, view | a page view entered/left the render window (viewport plus 600 px). Every `view-visible(page)` is followed by exactly one `view-hidden(page)` before the next `view-visible(page)`, and there is never a `view-hidden` without one: scrolled away, page deleted, tab switched away or closed all go through one setter, which clears `view.visible` before the event |
| `zoom` | zoom | the zoom on screen changed: setting the same zoom again fires nothing, and a tab switch fires it only when the new tab shows another zoom than the old one |
| `sidebar-tab` | id | a sidebar tab was shown |

Listener errors are caught and logged with `console.error`, so one feature can't
break another. Check `t.errors()` in your scenario to catch them.

`history` versus `page-edited`. Because `history` fires at the checkpoint, before the
edit, a listener that reads the page on `history` sees the old content. To keep something
in step with page content (a search index, OCR state), listen to `page-edited`.

What `page-edited` promises:

- It means "this page's `objects` or `layers` changed since the last time you were told;
  look at the page now". The changes come from the `Page.objects` / `Page.layers` setters
  (`model.js`). Those arrays are replaced on every change, never mutated in place, so
  nothing is missed.
- It fires one microtask after a change, once per changed page per flush, for pages in an
  open tab (`doc` is that tab's document). A page is skipped when its `layers` and
  `objects` arrays are the same ones last reported for it (or, before its first report,
  the ones it had before it changed). No two events in a row for a page show the same
  state.
- **Intermediate states are possible.** Nothing waits for an operation to finish. An
  erase that bakes objects and then awaits its fill patch can give one event for the
  baked page and another once the patch is in. A lasso move gives one when the piece is
  lifted (while the mouse is still down) and one at the drop.
- **The last event is the final state.** After the last change to a page another event
  always follows within a microtask, so the last event a listener got for a page matches
  what the page holds. No open editor, drag, dialog, `busy` or pending command can hold
  it back.
- Listeners must be idempotent (the same page can come several times during one user
  action) and should debounce expensive work (search re-indexing, OCR) themselves.
- A listener that edits pages during a flush: those changes are reported in the next
  flush, a microtask later. A page whose turn in the current flush comes after the change
  is reported once, already changed, and not again with the same state. Nothing is lost.
- Pages that left the document before the flush are skipped. A page that comes back (undo
  of a delete) arrives with `pages-changed`.
- The bookkeeping is a WeakMap keyed by page, so it never keeps a page or document alive.

Text, under this contract:

- New text: the click adds an empty text object while the editor opens (one event). The
  commit replaces it with the typed text (one event).
- Editing an existing text object: opening the editor takes a checkpoint (`history`) and
  changes no page arrays, so no event. The commit (`commitText`) gives one event with the
  new text. Cancelling rolls the checkpoint back (`history` again) and the page never
  changed, so no event.
- The PDF's own (embedded) text: opening it covers the original with patches and adds an
  editable copy, so one event (the page now shows the copy over a patch). Cancelling puts
  the original arrays back, so one more event. The page is as it was, but a listener sees
  the open state and then the restored one. Committing gives one event with the new text.
- Undo and redo: `history` first, then `page-edited` for each page whose content changed.
  Adding, removing or moving pages is `pages-changed`, not `page-edited`.

`saved` does not mean the tab is clean. The save writes a frozen copy of the document as
it was when the save started and marks that checkpoint clean. An edit made while the
file is being written keeps the tab dirty.

## Overlay painters

`ctx.addOverlayPainter(fn)`, with `fn(g, page, view)` called at the end of
`PageView.drawOverlay` for every visible (mounted) page view.

- `g` is the overlay canvas 2D context, transformed so **one unit is one page unit**:
  the same units as `page.width` / `page.height`, object `x/y/w/h`, and
  `window.__ls.toClient(pageIndex, x, y)`. The origin is the top-left of the
  unrotated page, y points down. Page rotation (`page.userRotation`) is applied by
  CSS on the whole page, so don't rotate yourself.
- The transform is `setTransform(s, 0, 0, s, 0, 0)` with
  `s = min(app.zoom * devicePixelRatio, 6000 / max(page.width, page.height))`
  (`overlayCtx` in `app.js`). The backing canvas is `round(page.width * s)` by
  `round(page.height * s)`, so `view.overlay.width / page.width` is only close to `s`
  (the rounding is computed after `s`). Read the real value with `g.getTransform().a`.
- CSS stretches the canvas over the page, `page.width * app.zoom` CSS pixels wide. Below
  the 6000 px cap one backing pixel is about one device pixel. Above it (zoomed far in on
  a big page) one backing pixel covers `app.zoom * devicePixelRatio / s` device pixels, so
  a one-backing-pixel line gets thicker on screen. For a line that looks the same at every
  zoom, give it a width in CSS pixels: `lineWidth = 1 / ctx.app.zoom` is one CSS pixel.
  The thinnest line possible is `1 / g.getTransform().a`, one backing pixel.
- The overlay is cleared before each draw, and `g.save()` / `g.restore()` wrap each
  painter. Draw only what you need; it redraws on selection ants (every 180 ms while a
  selection exists), zoom, tool changes and `ctx.redrawOverlays()`.
- While any painter is registered, every visible page keeps an overlay canvas
  (without painters, pages with nothing to show free theirs). Off-screen views
  are released and repainted when they come back.

## Page views (big documents)

Every page of the active document has a `PageView` in `app.views`, but only the
views inside the render window (viewport plus 600 px, `view.visible`) are mounted
(`view.mounted`): their layers (`base`, `objs`, `overlay`, `handles`) are in the DOM
and hold bitmaps. The others are empty boxes of the right size. So:

- Don't keep references to `view.base` / `view.overlay` pixels of a page that isn't
  visible; listen to `view-visible` and draw then. `ctx.redrawOverlays()` only
  touches visible views.
- `view.paintedAt` is the `performance.now()` of the view's last paint (0 when
  released). Tests wait on it.
- Page boxes and thumbnails sit in groups of 8 (`.page-chunk`, `.thumb-chunk`). Only
  the groups within about a screen of what is shown (and any group holding a page with
  work in progress, or the current page) are in the DOM; the others are replaced by
  spacers of the same size, and only boxes in the DOM are observed. So a page's
  `view.el` (and its thumbnail's element) may be out of the document:
  `ctx.scrollToPage` brings it in. Don't count `#thumbs .thumb` to get the page count,
  and don't read a far page's position from its box. In a group the browser still
  skips (`content-visibility: auto`), a page box can report a stale position right
  after its group comes in; `offsetTop` is relative to the group.
- Each tab keeps its views while in the background; switching tabs re-attaches them.
- Renders run one at a time, nearest the middle of the viewport first. The raster
  analysis (`rasterInfo`: work scale, scan or vector) runs for the current page after
  it paints, and on demand: tools await it on pointer down.
- Thumbnails exist for every page, but only those near the visible part of the
  sidebar hold pixels.
- A page with work in progress is pinned: its view keeps its layers and bitmaps
  outside the render window while a text edit is open or loading on it, it holds
  the pixel selection, a drag uses it, or a click on it waits for its analysis.

### pdf.js page holds (`pdfengine.js`)

pdf.js keeps a page's decoded images and operator lists until `cleanup()`, and a
`PDFPageProxy` can be shared by two tabs (Extract). Code that needs a page's
decoded objects to stay while it works holds the proxy:

```js
import { holdPage, withPage } from './pdfengine.js';
const release = holdPage(page.pdfPage); try { /* ... */ } finally { release(); }
await withPage(page.pdfPage, () => readSomething(page)); // the same
```

The page is cleaned up when the last hold is released, once pdf.js has no render
or operator list in flight for it (otherwise it retries). Shown views, `rasterInfo`
and thumbnail renders hold. Save/export, OCR, search text extraction and the text
model should hold a page while they wait on its objects, and must not call
`pdfPage.cleanup()` themselves: release the hold instead, so pages read in bulk
(OCR of a page range) are freed as soon as each is done. `pageHeld(pp)` tells
whether anyone holds it.

## Sidebar tabs

`ctx.addSidebarTab({ id, title, icon, render(el), minWidth })` returns the pane element.

- The thumbnails (`#thumbs`, id `thumbs`) stay the default tab. Until a second tab
  is added there is no strip and the sidebar looks as it always did.
- The first added tab wraps `#thumbs` in `#sidebar` with a strip (`#side-strip`) of
  `.side-tab` buttons. `icon` is a name from `icons.js` or an `<svg>` string.
  Without one, the button shows `title`.
- `render(el)` is called each time the tab is shown. `ctx.showSidebarTab(id)` shows
  one from code (for example, search shows its results tab on ⌘F).
- The user sets the sidebar width by dragging its right edge (132 px by default,
  remembered; double-click the edge for the default). A tab that needs more room
  passes `minWidth` (px): while it is shown the sidebar is at least that wide
  (`--side-min` on `#main`), and back at the user's width when another tab shows.
- The thumbnails tab is also the page organizer: click selects, Shift-click a range,
  Cmd-click toggles; dragging moves the selection; the context menu and the Page
  menu act on `app.pageSelection()`.

## Pages

`page.layers` and `page.objects` are own enumerable properties of every `Page` (accessors
that report changes, with the arrays kept in a private store), so `{ ...page }`,
`Object.assign` and `structuredClone` give plain objects with `layers` and `objects` as
before. Replace the arrays, never push into them.

## Drags

A drag in progress is `app.drag` (pointer down to pointer up); the viewport captures the
pointer while it lasts. Escape, `pointercancel`, window blur, a lost pointer capture and
the dragged page leaving its document all end it through `cancelDrag(true)`, which also
puts the document back as it was before the drag (a lifted selection is rolled back if
nothing was checkpointed after the lift). Undo and redo during a drag only drop it; the
undo does the rest.

## Main-process modules

`main/<name>.js`:

```js
exports.register = (api) => {
  api.handle('ocr-page', async (event, pageNo, png) => {
    const dir = api.tmpDir();                  // fresh mkdtemp folder, you remove it
    api.send(event.sender, 'ocr-progress', { pageNo, done: 0.5 });
    return JSON.parse(await api.run(api.resourcePath('lsocr'), [/* ... */]));
  });
};
```

and a line `require('./<name>.js'),` in `main/index.js`. The `api`:

- `handle(channel, fn)`: `ipcMain.handle('feat:' + channel, fn)`. The renderer calls
  `host.feat(channel, ...args)` (a promise).
- `send(webContents, channel, ...args)`: an event to the renderer, received with
  `host.onFeat(channel, (...args) => ...)`.
- `ipcMain`, `app`, `BrowserWindow`, `windows` (the set of document windows).
- `run(cmd, args, opts)`: execFile as a promise (64 MB buffer, 3 minute timeout).
- `tmpDir()`: a new `os.tmpdir()/lasso-XXXX` folder.
- `HIDDEN`: true in test runs. Never show windows, dialogs or touch the clipboard then.
- `resourcePath(name)`: a bundled helper binary. `bin/<name>` in dev,
  `Contents/Resources/<name>` in the packaged app. Add an `extraResources` entry in
  `package.json` for a new binary.

`main/**/*` is in the electron-builder `files` list.

## Scenarios

`test/scenarios/p<NN>_<topic>.mjs` (your brief gives the range) exports
`default async ({ launch, OUT }) => { ... }`. `launch(file)` starts a hidden app
with a private profile and returns helpers (`t.eval`, `t.click(page, x, y)`,
`t.drag`, `t.key`, `t.save(path)`, `t.idle()`, `t.app` for the main process). See
`test/driver.mjs` and `p100_registry.mjs`. Throw to fail; a page error fails the run
(`test/run.mjs`), and `t.errors()` lists console errors and warnings to assert on.

- Run one: `env -u ELECTRON_RUN_AS_NODE node test/driver.mjs test/scenarios/p100_registry.mjs`.
  `npm test` runs every `s*` and `p*` file.
- Temp files: `import { TMP } from '../tmp.mjs'` and write under `TMP`
  (`/tmp/lp-<hash of repo root>/`), or under `OUT` (`test/out/`). Never a fixed `/tmp/...`
  path: several checkouts run tests at the same time. The default test profile is
  `TMP + 'profile'`.
- Drive the app through `window.__ls` (the `app` object; `window.__ls.features` is
  ctx) and through `t.app.evaluate` for menus (`Menu.getApplicationMenu()`, then
  `item.click(undefined, BrowserWindow.getAllWindows()[0])`). No real mouse outside the
  hidden window, no focus stealing, no clipboard.

## Map of app.js

Line numbers as of W0. They drift, so search for the section comment.

| lines | section |
| --- | --- |
| 1-58 | imports, `app` state object (`window.__ls`) |
| 59-103 | small UI helpers: `busy`, `toast`, `fail`, `mutate`, `guard` |
| 104-406 | `PageView` (render, compose, objects, handles, `drawOverlay`), the IntersectionObserver render window, `buildViews`, `refresh`, `refreshAll` |
| 407-518 | thumbnails, page context menu |
| 519-620 | zoom, `unitsToClient`, `scrollToPage`, `updateCurrentPage` |
| 621-692 | opening documents: `openPath`, `pdfPagesFrom`, `loadDocument` |
| 693-976 | tabs: `showTab`, `withTabLock`, `activate`, `save` chain, `renderTabs`, `closeTab`, drag between tabs, `onHistory`, `updateTitle` |
| 977-1113 | tools (`setTool`, hints) and pointer handling |
| 1114-1348 | objects: hit-testing, select, drag, resize, flatten |
| 1349-1715 | pixel selection (lasso, marquee, wand), lift/move/erase, remove brush |
| 1716-1936 | text: `textToolDownNow`, type-ahead, `commitText` |
| 1937-2036 | signatures |
| 2037-2235 | copy / paste, insert image |
| 2236-2288 | page operations (rotate, delete, move, blank, add from file) |
| 2289-2418 | saving: `saveNow`, `writeDoc`, exports |
| 2419-2579 | `commands` table, `runCommand`, `noDocCommands` |
| 2580-2663 | keyboard (feature keys come right after the "typing" check) |
| 2664-2699 | drag and drop files |
| 2700-2957 | the right-hand panel (`renderPanel` and per-tool panels) |
| 2958-2985 | `askText`, startup |
| 2986-end | `featureCtx` and `startFeatures` |

Other renderer files: `pdfengine.js` (pdf.js open), `model.js` (`Doc`, `Page`,
`History`), `render.js` (page and object rasterizing), `textmodel.js` (text runs,
lines, font matching), `texteditor.js` (the inline editor), `exporter.js` (saving PDF
and images), `fonts.js`, `raster.js` (masks, inpaint), `signature.js`.
