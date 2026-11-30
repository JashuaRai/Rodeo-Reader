# Rodeo Reader architecture: the feature registry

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
- `menu: [{ menu, label, accelerator, cmd, separatorBefore, checked, submenu }]`. `submenu` (a name)
  puts the item in a submenu of that name inside `menu`, made where its first item goes (View ▸
  Page Sidebar ▸ Left). With a boolean `checked` the
  item is a checkbox; `ctx.setMenuChecked(cmd, on)` changes its mark (main rebuilds the menu). `menu` is a top-level
  label (`File`, `Edit`, `Tools`, `Page`, `View`, `Window`, `Help`, or the app name,
  `Rodeo Reader`). An unknown label makes a new top-level menu placed before `Window`.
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
| `runCommand(name, arg)` | run any command (built-in or feature); `arg` reaches the command. Refused while a dialog is open or a drag is live (see Dialogs and Drags) |
| `setTool(name)` | `move`, `lasso`, `marquee`, `wand`, `heal`, `text` (Edit Text), `addtext` (Add Text), `sign`, `hand`; `app.isTextTool()` is true for both text tools |
| `mutate(fn, owner?)` | run a document edit in the one-at-a-time edit queue. `fn({ history, doc, page })`. Without an owner it belongs to the tab in front (a live drag there is cancelled first); with `{ doc, page }` it belongs to that document, even in a background tab (see below) |
| `guard(fn)` | wraps fn: errors toast, counts as pending for tests |
| `busy(text, fn)` | spinner with text while fn runs (after 150 ms) |
| `toast(msg, ms)` / `fail(err)` | messages |
| `withTabLock(fn)` | work bound to the current file; tab switches wait for it |
| `refresh(page)` / `refreshAll()` | recompose one page / after an edit that may touch any page: views follow `doc.pages`, boxes follow rotations, the views on screen recompose (cheap on 1000 pages) |
| `scrollToPage(page, smooth = true)` | scroll there and make it current |
| `unitsToClient(view, x, y)` | page units → client (screen) coordinates |
| `askText(message, value, password)` | text prompt, resolves the string (OK, Enter) or null (Cancel, Escape) |
| `modal({ title, body, buttons, width })` | dialog in the signature dialog's style; resolves the clicked button's `value`, null on backdrop / Escape |
| `history()` | inside a `mutate`: the history of the document that edit belongs to; elsewhere the front tab's. `ctx.history().push()` before mutating |
| `getTextModel(page)`, `newTextObject(...)`, `newTextLike(page, x, y, base)`, `editTextObject(page, obj)`, `commitText()` | text (see `textmodel.js`) |
| `addImageObject(canvas, w, h, { page, x, y })` | add a placed image object |
| `renderPanel()` | redraw the properties in the left panel |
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
While a dialog is open:

- It owns the keyboard. Escape closes it wherever focus is (drawing on the signature pad
  leaves focus on the page), Tab and ⇧Tab follow the browser's own order and wrap at the
  ends (two focus sentinels), and no key reaches
  the app's shortcuts. When nothing in the dialog can take focus, the dialog itself does.
- The app behind it (`#titlebar`, `#main`) is `inert`: no focus, clicks or keys.
- Commands are refused (`runCommand`), including the ones the native menu sends. Undo,
  Redo and Select All act on the focused field instead (`document.execCommand`); Cut, Copy
  and Paste are native roles and act on the field anyway; paste and cut never reach the
  document. `save-and-close` (the answer to a close prompt) still runs.

Typing in an editable control outside the page works the same way for Undo and Redo:
they act on the field, never on the document. That is any `contenteditable`, a textarea,
a select, or an input of a text-like type (text, search, url, tel, email, password,
number), in the title bar, a panel, a sidebar tab or a dialog. Cut, Copy and Paste go to
the field too. The text editor and its type-ahead keep their own undo. A range or
checkbox input is not a field: ⌘Z after moving a slider undoes the document.

A feature dialog built by hand should use `ctx.modal`, never write into `#modal-root`
itself.

Feature work that finishes later (a recognition result, a background job) names the
document and page it was started for. The edit then lands in that document with its undo
step, even if the user has switched tabs meanwhile; the front tab is untouched; it is
skipped (with a toast) only if that document's tab was closed or the page left it.
`page-edited`, the dirty state and the tab's Edited mark follow that document:

```js
const doc = ctx.app.doc, page = ctx.app.current;          // what the job is for, read now
const text = await recognize(page);                         // the user may switch tabs meanwhile
await ctx.mutate(({ history, page }) => {
  history.push();                                           // that document's undo step
  page.objects = [...page.objects, ctx.newTextObject(/* ... */)];
  ctx.refresh(page);                                        // a no-op if its tab is in the back
}, { doc, page });
```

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
| `doc-closing` | doc | closing its tab (or the window's Save-and-close) has started, before the prompt; work that would keep changing it should stop |
| `doc-close` | doc | its tab was closed |
| `tab-switch` | tab record (or null) | a tab came forward (also the empty New Tab) |
| `page-current` | page or null | the current page changed: scrolling, a click on another page, Go to Page / the page box / navigation keys, deletion, undo, tab switch; null when the last tab closes. Once per real change: every assignment of `app.current` goes through one setter (an accessor), and a tab switch announces only its final page |
| `history-step` | { doc, page, pages, whole, still } | an Undo or Redo ran and the view shows its change (app.js `showStep`): `page` the page shown, `pages` every page it changed, `whole` a page operation, `still` a press or drag was held, so nothing scrolled |
| `pages-changed` | doc | pages added, removed or reordered, including by undo/redo (fires after the views are rebuilt). Only for a real change: undo/redo of an object edit restores a new array with the same pages in the same order and fires nothing |
| `history` | none | a checkpoint was taken (`history.push()`, **before** the edit changes anything), or an undo, redo or rollback (`revertLast`) restored a checkpoint (**after** the restore) |
| `page-edited` | page, doc | this page's `objects` or `layers` changed since you were last told: look at the page now (details below) |
| `saved` | doc, path | the checkpoint frozen for the write is on disk at `path` |
| `view-visible` / `view-hidden` | page, view | a page view entered/left the render window (viewport plus 600 px). Every `view-visible(page)` is followed by exactly one `view-hidden(page)` before the next `view-visible(page)`, and there is never a `view-hidden` without one: scrolled away, page deleted, tab switched away or closed all go through one setter, which clears `view.visible` before the event |
| `zoom` | zoom | the zoom on screen changed: setting the same zoom again fires nothing, and a tab switch fires it only when the new tab shows another zoom than the old one |
| `sidebar-tab` | id | a sidebar tab was shown |
| `drag` | the drag, or null | a drag started or ended (cancels too): every assignment of `app.drag` (block moves included), and Add Text drawing out a new box (`{ page, textBox: true }`) |
| `tool` | name | the tool changed (`setTool`: keys, buttons, menus, `ctx.setTool`); once per real change |
| `stage` | command name, or `'dialog'` | a command is about to run or a dialog to open: a page drag in the sidebar or the Organize grid is cancelled (pagedrag.js, which also cancels it for another button, a context click and the window's blur, and refuses a Finder drop until it leaves the list and comes back). From a press on a page of a list until that pointer is up, every key is the list's (the first listener on the window, pagedrag.js) and `runCommand` only cancels (`app.pageHold`); only `save-and-close` goes on |
| `page-selection` | none | the sidebar's (and the Organize grid's) page selection was set |
| `sidebar-layout` | none | the page sidebar's width, side or shown state, or the left panel's width, changed (after its `relayout`); the view may have moved without resizing |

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
- It fires one microtask after a change, for pages in an open tab (`doc` is that tab's
  document). Whether a subscriber is told is decided **per subscriber**: it gets the event
  whenever the page's `layers` and `objects` arrays differ from the ones *that subscriber*
  last saw (or, if it never saw the page, from the ones the page had before its first
  change). So no subscriber ever gets the same state twice in a row, and every
  subscriber's last event matches the page's final state, whatever other subscribers do
  to the page in between.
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
- Writes made by listeners during a flush start the next flush, a microtask later. A
  listener that already read the new arrays live (another listener changed the page just
  before it) is skipped for them then. Nothing is lost.
- Pages that left the document before the flush are skipped. When pages come back
  (`pages-changed`, e.g. undo of a delete), every page that ever changed goes through the
  same per-subscriber check. A page edited and then deleted before the flush gets its
  event when undo brings it back.
- The bookkeeping is WeakMaps (per subscriber, dropped when it unsubscribes; and the
  pages' first state), so it never keeps a page or document alive.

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
- Positions come from the layout model (`pageRect`, `viewFromPoint`): page sizes stacked
  in the `#pages` column. Use `window.__ls.toClient` / `ctx.unitsToClient` rather than a
  page box's `getBoundingClientRect()`: a far page's box is a spacer or out of the DOM.
- Page boxes and thumbnails sit in groups of 8 (`.page-chunk`, `.thumb-chunk`). Only
  the groups within about a screen of what is shown (and any group holding a page with
  work in progress, or the current page) are in the DOM; the others are replaced by
  spacers of the same size, and only boxes in the DOM are observed. So a page's
  `view.el` (and its thumbnail's element) may be out of the document:
  `ctx.scrollToPage` brings it in. Don't count `#thumbs .thumb` to get the page count,
  and don't read a far page's position from its box. In a group the browser still
  skips (`content-visibility: auto`), a page box can report a stale position right
  after its group comes in; `offsetTop` is relative to the group.
- Every group and spacer has an explicit height from the layout model (`sizeChunks`), so a
  group the browser skips can't keep the height it was last laid out at (p119 checks the
  model's page under a point against `elementFromPoint` after zooms and jumps).
- Every layout change goes through one rule (`relayout`: `captureAnchor`, the change,
  `applyAnchor`, then the current page): zoom by any means, Fit, Actual Size, rotate,
  reorder, delete, insert, undo/redo of those, a window or sidebar resize, and coming back
  to a tab. Before it, the anchor page A is the current page if any of it is in the
  viewport, else the first page with any part in it (a pointer zoom: the page under the
  pointer, since the page gaps don't scale). Its reference point is the pointer, else the
  viewport's top edge if A's top is above it, else A's top edge; across, the pointer, else
  the viewport's centre if A spans it, else the middle of A's visible part (kept as a
  fraction of the viewport's width, so a resize keeps it in view). With the sideways lock on
  (`app.lockX`, navigator.js), and for Fit Width, a zoom then centres the page holding the anchor
  when it fits across (`relayout`'s `after` step, before the current page is worked out). Locked,
  one rule places a page that becomes current, by scrolling (`lockAcross`, when the page a third
  of the way down changes) or by a jump (`scrollToPage`): `scrollLeft` stays if the page shows
  across a third of the view (all of it if narrower), else moves only as far as that takes
  (`acrossLeft`). Code that scrolls the view itself (a jump, Find's reveal, the lock's own
  correction; a layout change through `settledAt`) records where it left it (`markProg`); a
  scroll event at exactly that position is the program's, every other one is the user's
  (wheel, momentum, scrollbar thumb or track, keys, touch, a drag's edge scrolling). On the
  user's scrolls a jump's page stops being held, and, locked, the page at the anchor height
  (vertical position alone) is current and gets the rule when it changes (`lockAcross`); a jump
  sets that page to its target. When the view's own width or left edge changed (the sidebar, the
  window, Find's results, the left panel narrowed or widened; not a zoom), the page is then placed across again
  (`placeBeside`, locked or not): centred if it fits, else its left edge stays where it was from
  the view's left edge (or the same page point, if it was out of view) and the rest is cut off on
  the right. A
  document shown for the first time places its first page across (`placeAcross`) once the
  rail and the sidebar have their sizes. After it, that point of
  A goes back where it was, clamped to the scroll range; a deleted A gives way to the
  nearest page left after its old place (else before), its top at the same height. Only
  then is the current page worked out from what is visible (both axes): the old one if
  still visible, else the page that took its place, else the page a third of the way
  down; a jump's page (Go to Page, the page box, the navigation keys) stays current only
  while it is visible. `page-current` is announced once. Nothing else sets the scroll
  position after a layout change, except a command's own navigation: Fit brings in a
  fitted page that was off screen, and Insert Blank Page after a page in view shows the
  new page. p122 measures each case in pixels.
- Undo and Redo show what they changed (app.js `showStep`, p335). A history step is two
  snapshots; `stepChanges` (model.js) compares them: pages that came, turned or moved as
  wholes (a reorder passes the pages it moves to `history.push(moved)`), else each changed
  page with the boxes of its changed objects and patches. Part of it out of view: the view
  jumps there (`scrollToPage` with an area); all of it in view: nothing scrolls. Of several
  pages, the first not in view, unless the current page is one of them. Not while a press or
  drag is held. A `.change-mark` lies over the area for 600 ms, and `.changed` on the
  thumbnail and the grid cell of a page operation; both are DOM above the page, in no canvas.
  Recognized text is not in the undo history, so there is no step to show for it.
- Each tab keeps its views while in the background; switching tabs re-attaches them.
- Renders run one at a time, nearest the middle of the viewport first. The raster
  analysis (`rasterInfo`: work scale, scan or vector) runs for the pages showing once the
  view has rested 200 ms, and on demand: tools await it on pointer down. A page a scroll
  only passed is never analysed (perf: that work ran for minutes after a scroll).
- `view.base` is the canvas shown. With no layers it is the rendered page itself
  (`view.pristine === view.base`), so the element changes with every paint; with layers it is a
  canvas of its own drawn from `pristine`. A released view gets a fresh 1 x 1 base.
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

A shown view whose page has decoded pictures lets its hold go once the user has left the window
for 30 s (`releaseAtRest`): its bitmap stays, the pictures go, and the next paint of the page (a
zoom) decodes them again (~0.1 s). While the user is in the window every shown page keeps its own.

The page is cleaned up when the last hold is released, once pdf.js has no render
or operator list in flight for it (otherwise it retries). Shown views, `rasterInfo`
and thumbnail renders hold. Save/export, OCR, search text extraction and the text
model should hold a page while they wait on its objects, and must not call
`pdfPage.cleanup()` themselves: release the hold instead, so pages read in bulk
(OCR of a page range) are freed as soon as each is done. `pageHeld(pp)` tells
whether anyone holds it.

### A document's bytes, the edit copy, pdf.js patches (perf/cpu-ram)

- The file's bytes are in memory once, in pdf.js's worker. `doc.sources[].bytes` and
  `page.source.bytes` are null for a PDF opened from a file (an image page's bytes, and the
  unlocked copy of a protected file inserted into another document, are there as before). What
  needs them asks: `await sourceBytes(src)` (a source or a page's source; shared while anyone has them,
  never written to) or `await takeBytes(src)` (the caller's own, to transfer to a
  worker; null when the source has bytes of its own). They come from pdf.js (`getData`, the file
  byte for byte); should its worker not answer, from the file on disk, if that is still the
  one opened (`noteFile`). Don't keep a parse of them (`loadShared`): its streams are views into
  them.
- The edit copy (`acquireEdit`) keeps what it has read (text boxes, operator lists) of the last 150
  pages used: a click, or coming back to a page, must read nothing again (p406 counts), and a session
  over a whole packet must not fill the page's 4 GB of heap (p338, p407). Decoded pictures are bounded
  too (400 MB; the pages used longest ago go first). It closes 15 minutes after its last user, except
  the front document's while a Text tool is chosen (features/rest.js: `keepEditDocs`, looked at again
  by `settleEditDocs` on a tool change and a tab switch). Hold it (`acquireEdit`) while you use one of
  its pages. The parse of the file for its font programs (fonts.js) is one for all pages and lives 15
  minutes too, the last two files' only: nothing but plain results and PDFRefs of it may stay anywhere.
- Parsing (`loadShared`) and writing a file pause every 2,000 and 500 objects: each pause is a timer of
  4 ms at least, and pdf-lib's defaults of 100 and 50 made a big packet wait for nothing else (p408).
- `getOperatorList({ intent: 'any', isEditing: true })` is the list without the pixels of opaque
  images (a patch of the worker in scripts/vendor.mjs): the raster analysis and OCR's layer check
  ask for that one. The plain call decodes every image again.
- `glyphMaps` waits for the fonts its list names to be there (`fontsOf`): `fontObject` is null until
  the browser has made a font's face.
- A click with Edit Text waits for the page's analysis and text model. On a scan (`page.scan`) a click
  no line answers is recognized, also where the page has printed text over it (p409). On any other
  page painted text prevents it: a miss on rules, logos or artwork never starts OCR (p406). The model
  reads glyph ink for erasure checks when the page contains pixel edits.
- JPEGs are decoded by the browser's libjpeg through `createImageBitmap` in pdf.js's worker (also
  scripts/vendor.mjs). Each patch there is checked on its own: vendoring a pdf.js it doesn't apply
  to fails.
- pdf.js's workers decode into software bitmaps; `lsToGpu` (pdfengine.js, called by a patch of
  pdf.mjs) has one worker, upload-worker.js, make GPU bitmaps of them, which is what pages are
  drawn from. Never stop that worker: the bitmaps it made go blank with it.
- Nothing of ours runs at rest: no interval, no animation frame. p400 counts the callbacks and the
  CPU-seconds; p401 to p403 hold the memory, p404
  that nothing is lost by it, p406 that editing pays nothing for it.

## Sidebar tabs

`ctx.addSidebarTab({ id, title, icon, render(el), minWidth })` returns the pane element.

- The thumbnails (`#thumbs`, id `thumbs`) stay the default tab. The strip
  (`#side-strip`) is the switch at the top of the rail (navigator.js's `.rail-top`).
- The first added tab (Find's Results, at startup) wraps `#thumbs` in `#sidebar` and makes the strip of
  `.side-tab` buttons. `icon` is a name from `icons.js` or an `<svg>` string.
  Without one, the button shows `title`.
- `render(el)` is called each time the tab is shown. `ctx.showSidebarTab(id)` shows
  one from code (`search.results`).
- `#sidebar` wraps `#thumbs` from startup (`sidebarBox()`, features.js).
  features/sidebar.js puts a head at its top (a grip to dock it on the other
  side, hide), docks it right, the default, or left (`#main.side-right`, CSS `order`), hides it
  (`#main.side-hidden`), all through `app.relayoutSide(fn)` (the anchor rule), and keeps the
  current page's thumbnail in view (`app.revealThumb`), unless the pointer is over it or the
  user scrolled it and has not come back to the document 2 s later.
- The user sets the sidebar width by dragging its edge facing the document (152 px by default,
  remembered; double-click the edge for the default). From 272 px the thumbnails come in 2
  columns, from 536 px in 4 (counts that divide the groups of 8). `app.thumbLayout()` is their
  layout model (row tops and heights, the row of each page); the groups are flex items, so the
  model is exact.
- Dragging thumbnails (one, or the selection it belongs to) and Finder files dropped between
  them go through features/pagedrag.js (`PageDrag`, `gapRef`, `moveToGap`, `filesToGap`), the
  one page drag the Organize grid uses too: pure until release, one `movePagesTo` or one
  `addPagesFromFile` with `paths`. `pageOps.replacePages(pages, paths?)` inserts a file's pages
  after the last of `pages` and removes them in one Undo step. A tab that needs more room
  passes `minWidth` (px): while it is shown the sidebar is at least that wide
  (`--side-min` on `#main`), and back at the user's width when another tab shows.
- The thumbnails tab is also the page organizer: click selects, Shift-click a range,
  Cmd-click toggles; dragging moves the selection; the context menu and the Page
  menu act on `app.pageSelection()`.
- Extract to New Tab has no Undo step, by design: the original is unchanged and the new
  tab is the result; closing that tab takes it back.

## The interface's look

- `renderer/tokens.css` is the one place for colours, radii, spacing, type sizes and shadows. No other
  CSS names a colour or a radius of its own (grep for `#` and `rgba` to check). The two appearances are
  its two first blocks; `js/theme.js` (a classic script ahead of the styles) sets `data-theme` from the
  one setting (`appearance`), `features/theme.js` is the button and the menu item. A new colour token
  needs a value in both blocks. What lies on the paper is the same in both. Canvas colours on the paper are `js/papercolors.js`. Icons are `js/icons.js`
  (Phosphor, `vendor/phosphor/LICENSE`); their size is the CSS's.
- `#titlebar` is two rows: the tabs (`#tab-row`, with `#tb-end`) and the document's commands (`#cmd-row`:
  `#tb-side`, `#tb-file`, `#tb-edit`, `#tb-doc`, and Find's field, `#find`, always there: `#find-bar` is the
  buttons in it, hidden while Find is closed). A button that works with no document has `data-nodoc`. Save has
  `.unsaved` (solid) while there is something to save (`renderTabs`).
- The rail (navigator.js) is `#main`'s last column on every layout, and the only page box, zoom, Fit
  Width and lock.
- Context menus: `pageMenu(x, y, items)` (features.js), for the sidebar and the grid. The menu in the DOM
  is the only record of it; it closes on a press outside, a tab switch, a document closing, a change of
  the pages or of the page selection, any command or dialog, a wheel, a resize and a window blur, and a
  row acts only while the menu is up and its document is in front (before any file picker). A menu built
  elsewhere gets the same closing and keys with `menuKeys(m, close)` (selbar.js).
- The sideways lock's one rule is `acrossLeft` (app.js): onto a page of another width, one that fits is
  shown whole, a wider one at its left edge, unless the user moved the view sideways (`uiOf(doc).panned`,
  set by a user's scroll that changed `scrollLeft`, ended by what places a page across). p336.
  With the text editor open nothing done in it moves the view sideways (`editorStays`, app.js: put back
  before paint), but typing with the caret out of view, by the least that shows it. p424.
- `#left` is the left panel: the tools, `#panel` (the properties) and `#status` (the hint line). It is always
  there, so nothing opens beside the page and choosing or selecting anything never moves it (p420).
  `renderPanel` (app.js) fills `#panel`; features/inspector.js has the page and its document (`page`), a
  selection's commands (`selection`), the hints (`app.hint`: a field's own, else what is under way, else the
  tool's) and the narrowing to a column of icons (`#main.left-narrow`, `leftNarrow`, ⌥⌘I), through
  `app.relayoutSide`. The page's commands act on the page the heading names, or on the pages selected in the
  list when there are several; as pages go by only its texts change.
- Organize Pages lies over `#left`, the view and the rail: `.org-bar` at the left, `.org-rail` at the right with
  the page box exactly where the rail has it. Its Pages field (`#org-range`) uses combine.js's `parseRange`. p426.
- The commands of a pixel selection are on the bar under it (features/selbar.js, `app.selCmd(cmd, sel)`: for the selection it shows, not the current page).

## Text objects

Text objects are laid out, drawn and saved with kerning and optional ligatures
off: `layoutText` measures with `render.js` `textWidth` (canvas `fontKerning
'none'`, `textRendering 'optimizeSpeed'`), `drawObject` draws the same way, the
editor uses CSS `font-kerning: none; font-variant-ligatures: none`, and the
real-text writer (`textpdf.js`) shapes with HarfBuzz's `kern`, `liga`, `clig`,
`dlig`, `hlig` and `calt` off. Letter spacing goes after every character, word
spacing on spaces; a soft-wrapped line's last run ends with its break space;
a raised or lowered run carries `style.rise` (drawn and saved at
`baseline - rise`). A line may carry `gap`: extra space above it (units), so a block taken
from the page keeps each line's own baseline where the source's leading is uneven; layout,
the editor (a block's `margin-top`, `data-gap`), scaling and Save all follow it (W5-I r1).
Which line keeps which gap after an edit is one mapping (texteditor.js, r3): each original
line start is a marker carried through every edit of the session (`trackLines`: each input's
change from the text before it and the selection it started from; the editor's own Undo and
Redo put back the markers of the text they restore). Text typed at a marker goes after it; a
deletion removes the markers strictly inside it, and one at its end wins over one at its start.
At commit (`mapLines`) a line that starts at a surviving marker takes that line's own gap (and
own start, fixed lines); any other line (Enter, a re-wrap) the normal leading; the first line
keeps its top, as the editor shows it while typing (its baseline moves only when its own line
box changes: a size or a raised mark in it). Should the session lose track (the editor's markup in a shape it doesn't
follow), the opened and committed texts are compared by words instead. The side handle's
re-wrap uses the same `mapLines`. Each marker carries its own line's gap and start (r4), so a
panel change that rebuilds the line array (alignment, font, size) never refers back to it; an
indent moves the start of the markers at the indented lines' starts. A change is taken at the
input itself (`beforeinput`'s target range, or the selection at a paste, cut or drop), never
at a key press that makes no edit. A
wrapping paragraph stays one flowing block: its text from a gapped line on sits in a nested
wrapper (`.ln-tail`), plain inline text, and `showTails` draws it that much lower
(`position: relative`, so no break moves), with all that follows it in the paragraph, only
while its text starts a visual line at a surviving marker; the next block's margin takes the
paragraph's growth. The wrappers are back in place for every edit (`beforeinput`, the panel's
styles), so Backspace, Enter and Undo work on an ordinary paragraph; the markup itself is never
changed by it. A blank line keeps its own style (its
`<br>`'s), which `layoutText` counts.

**Which lines are one box** (`textmodel.js` `groupBlocks`, the only place that decides; the
boxes, the click, the hover, the block move and the guides all read `line.block`). Two steps.
`chainBlocks` finds the paragraphs: single pitch, one font, a list marker starts a new one.
`stackBlocks` (the file's own text only; recognized lines stop at the paragraphs, since a
scan's lines are retyped in a matched face) then joins what stacks in one column: line b joins
the box whose last line a is nearest above it when
- they overlap sideways (30% of the narrower) and their left edges are within 3 em (4 at up to
  1.6 em of pitch, a half-inch first-line indent), or b starts within 0.5 em of an earlier line
  of the box; at that tight pitch equal right edges or centres (0.5 em) will do;
- sizes within 15% (or 40% between the same four walls of one cell: `inCell`); baselines 0.8 to 2.4 em apart (or 2.1 times the page's own single spacing
  when that is more, at most 3.2 em: `pitchLimit`); two amounts also need an edge in common;
- a right-aligned or centred paragraph only meets lines on its own edge (0.8 unit);
- nothing is drawn between them (`markBarriers`: a rule over half of what they share, or a
  picture, read from the page without text that the line reader renders anyway);
- the box it makes holds no other text (`intruder`): another column's or cell's. A paragraph's
  own next line needs only no bar, unless it heads two columns.
Fonts, weight and colour never split. Inside a block each line knows its paragraph (`l.para`);
`paragraphs` wraps each one on its own as if it were the whole block: hard lines stay hard,
wrapped ones wrap in their own column (`inset`, from the box's right) and their own
justification (`just`, when the block mixes), and the line spacing is the paragraphs' own, so
a blank line is a `gap`. A line joined onto a paragraph by deleting its hard break loses its
marker with the break (`moveMarks`). A marker with a gap that no line starts at any more (the box
was made narrower) waits on the line it lies in (`ln.held`, its place in the line's text) and is a
marker again for the next re-wrap or session (p407).

**Line spacing and space before.** A line's baseline lies its line spacing plus its space before
under the one above: `ln.lh` (a paragraph's own line spacing; the object's `lineHeight` without
one; `render.js` `leadGap`) and `ln.gap` (the marker's). `textmodel.js` `spacings` reads them off
a page: a blank line is space before. In the editor both belong to blocks (`data-lh`, the marker
at the block's start) and change in place (`changeSpacing`); Backspace at a gapped line's start,
and Delete before it, take the gap first; a deletion that takes the break takes a blank gap
(half an em or more) too. Undo and Redo in an open box are the editor's own list of steps
(`TextEditor.step`, `snapshot`, `undo`), for typing and the inspector alike; the browser's is
not used.

**What an edit of printed text keeps** (`textmodel.js` `vectorEdit`; p402, p403, p409). Every
character stands where its operator put it: `charSpans` reads each glyph's place, `spread` turns
them into letter spacing (Tc) and word spacing (Tw), one of each per run, and a word or a space
set otherwise (TJ) has its own. A justified line is read the same way and carries its stretch
(`ln.tw`: what most of its spaces have on top of the font's); the editor gets it without the stretch
(the browser justifies), and at commit a line whose runs read as they did at opening is the opened
line again, while a changed one keeps all before the change and makes up its width in the spaces
after it (`texteditor.js` `asSet`, `partSet`); `rejustify` solves only lines without `tw` (p456).
Columns are told from word spaces as they are set: `splitAtOps` cuts an item where its glyphs are. A run's paint is its operator's: fill, outline width and colour,
outline alone (`style.stroke`, `strokeColor`, `hollow`; the editor's `-webkit-text-stroke`, the
canvas, Save's `Tr`), its colour the operator's own where that is what shows. ZapfDingbats codes
are read as Unicode (`pdfengine.js` `dingbat`), so a check mark stays one in the saved text. A
thin rule just under the baseline that starts and ends with words and touches nothing is their
underline (`underlines`): out of the background, onto the runs (`style.underline` with `ulY`,
`ulT`, `ulColor`). A letter typed into a squeezed face is drawn squeezed, also from a file saved
with that face (`fonts.js` `widthRatio`).

**Bold and italic on a page's own text** (p457). A stack from `pdfFontStyle` starts with faces of
one weight and slant, which draw the same glyphs whatever weight is asked of them. `fonts.js`
keeps what each stack was made from (`stacks`); after B or I the editor (`refit`) gives every run
whose weight or slant no longer is its stack's the one `restyled` names: the family's own face in that
style embedded on the page, if it has all the run's letters; the installed one; the app's, as wide
as the page's; the first stack again when the style is the first one's. The faces are looked for
at the first press (asynchronously), then known. Only the page's own fonts are looked through, not the
file's other pages.

**Text outside its page is never committed** (p404). `commitText` returns false when the edit
would put ink past an edge of the page (further than it was printed): the editor stays open with
a warning and a message, and whatever asked for the commit (a click, a tool, Save, a page command,
a tab switch, `pageOps.settleText`, any new checkpoint through `beforePush`, which then throws an
error with `refused`) stops there. Cancel discards. An edit's checkpoint is provisional until it
commits (`History.push(null, { provisional: true })`, `finishPush`), so opening and closing a box
never evicts an Undo step.

**Cells.** Lines and boxes end at cell walls, read from the page without its text (`textFree`,
the render `visibleOnly` needs anyway). Across: `linesFrom` starts a new line where `walls` finds
a rule (solid or dashed, taller than the line of text) or the edge of a fill (over two and a half
lines) between two words, and cuts an item pdf.js read across one. Down: `markBarriers` (a solid,
dashed or dotted rule, a picture, two cells' different fills). A drawn check box, a highlight, an
underline are no walls.

**A box opened without typing is as printed**: every line, shown and as a commit would write
it, starts and ends within 1 pt of its first and last printed glyph (`test/scenarios/lib_printed.mjs`,
run on every fixture). What holds it up: a glyph's width is read in its font's own units
everywhere (`pdfengine.js` `widthUnit`: pdf.js gives 1/2048 em for a CFF program on that em, which
is what Save embeds); text set wider or narrower than it is tall (Tz, an unequal matrix), or in a
face the page doesn't carry whose widths differ, is edited in that face redrawn at that width
(`pdfFontStyle(page, font, hs)`), so a run's spacing (`spacingFor`, no cap) is the page's own.
Should the browser still draw a line off (`buildTextEdit`, `shownWidths`), that line and its
neighbours fall back to the boxes they have without the stack (`l.alone`).

## Pages

`page.layers` and `page.objects` are own enumerable properties of every `Page` (accessors
that report changes, with the arrays kept in a private store), so `{ ...page }`,
`Object.assign` and `structuredClone` give plain objects with `layers` and `objects` as
before. Replace the arrays, never push into them.

## The edit queue, drags and dialogs

Two invariants hold everything below together.

1. **The edit queue is the only place where the document, its page list, a history or the
   active tab change** (`mutate` in `app.js`). Every edit runs there, one at a time, and
   so does every tab switch (`activate`), and a tab switch also waits for the queue to be
   idle first. So no queued edit ever runs while a different tab is in front than the one
   it was made in, and its undo step always lands in its own document's history. The one
   exception is deliberate: a feature edit with an explicit owner (`ctx.mutate(fn, { doc,
   page })`) runs against that document while another tab is in front, using that
   document's history, and touches nothing of the front tab (not its open text editor, not
   a drag unless the drag's source or front document is the owner). Opening
   the text editor on existing text takes a checkpoint, so it is an edit too. It waits its
   turn, while the keys typed meanwhile wait in the type-ahead, and then Cancel Text can
   only roll back the text edit.
2. **Every queued edit and every held gesture knows what it belongs to, and is dropped if
   that is gone.** `mutate(fn, owner)` records the tab, the document and (when given) the
   page when the user acted (`here(page)`, the default; `null` for the queue's own tab
   bookkeeping). When its turn comes and that tab is closed, or that page has left its
   document, the edit is skipped: no checkpoint, and a short toast ("That page was
   removed; the edit was not applied."). A feature's `ctx.mutate(fn)` gets the same
   default owner. Pure drags record their tab and page at pointer-down and are discarded
   at release (or when `pages-changed` shows the page gone) if the page left the
   document.

Every path that changes the active tab, the tab or page list, or a history:

| path | where it runs | reads its target when? | check in `p100_registry.mjs` |
| --- | --- | --- | --- |
| tab switch: tab click, Ctrl+Tab / ⇧⌘[ ], Window menu, `app.showTab`, a release over a tab, an external open, closing a tab, New Tab | a tab request, in order (next/previous resolved when its turn comes); `activate` waits for an idle queue, then switches in the queue | when its turn comes (relative switches), at the request (a named tab) | "strokes queued around a tab switch", "a signature stamped behind a queued tab switch", "a pending close, then Ctrl+Tab", "two Ctrl+Tab presses during an edit", "a dropped waiting drag does not leave a tab switch stuck" |
| the carry hover | `activate` directly (part of the drag) | the hovered tab, at the hover | "source tab after cancelling a carry" |
| closing a window, quitting | main waits while the renderer reports `busy` (an edit queued or running), then decides with the state it leaves | at the decision, after the edits | "a window close while an edit runs waits", s29_quit_save |
| a tab added or replaced (`loadDocument`, New Tab) or removed (`closeTab`) | in the queue | at its turn | "a document that finished loading during a stroke", "a waiting drag whose document closed", s10_tabs |
| page delete, insert blank, move, rotate (`pageOp`) | in the queue, owned by the page | the current page at the command | "on a page that a queued Delete Page removed", "queued edits for a removed page are skipped", s24_page_queue |
| thumbnail drag reorder (`movePagesTo`), sidebar actions on a page selection (`pagesOp`: rotate, delete) | their queue slot taken at the action (`pageSlot`; only a text click still loading goes first), owned by the tab they were asked in | the pages at the drop / the selection at the command | s24_page_queue, p113_organize, p121 ("then Undo in the same task") |
| Insert Pages from File | its queue slot taken when the file picker returns, the files loading inside it (the document is busy: Close and Quit wait, a later Undo or Delete Page queues behind); read into a staging list, the pages and their sources go in together in one undo step (a failed or skipped insert destroys the staged readers) | the target page at the command (the right-clicked selection, else the current page); if an edit ahead of it removed that page, after the nearest page before it that is left, and the toast says so | s8_misc, p113_organize, p121_page_action_slots |
| Extract to New Tab | its queue slot taken at the command; built and added there, owned by the tab it was asked in; comes forward like an opened file (`untilFree`, `activate(t, isFree)`) | the selection at the command | p113_organize ("a dialog opens while it waits") |
| undo, redo | in the queue | at its turn (the history itself) | "undo", "redo" checks |
| a cancelled drag's restore | in the queue (no owner; it checks its own tab) | the drag's snapshot | "after the cancel" loop |
| lift, erase, remove brush | in the queue, owned by their page | the selection / stroke at the user's action | opCheck block, "two fast strokes both landed" |
| the PDF's own text, new text | in the queue, owned by the page | the click point at the click (the text model is read before the slot) | "text click and typing while an edit runs" |
| editing existing text (double-click, Enter, the panel's Edit) | in the queue | the object at the action, resolved by id | "Cancel Text after a queued edit keeps that edit" |
| signature placement | in the queue, owned by the page | the click point at the click | "signature stamp", "a signature stamped behind a queued tab switch" |
| paste (image, object, text) | its queue slot taken at the paste event, decoding inside it | the pointer (or view center) at the paste | "paste lands at the pointer of the paste" |
| Insert Image | its queue slot taken when the file is chosen, loading inside it | the view center when the file is chosen | (same path as paste) |
| images dropped on a page | its queue slot taken at the drop, decoding inside it | the drop point at the drop | (same path) |
| `addImageObject` (features) | in the queue, owned by its page | its arguments | "queued edits for a removed page are skipped" |
| Remove background (knockout) | in the queue, the worker inside it | the selected object at the click, by id | s13_bgcopy, s8_misc |
| duplicate, delete, arrow nudge, the panel's object commands | in the queue | the selected object at the action, by id | "panel Delete during a drag", opCheck block |
| a panel field (x, y, w, h, rotation, opacity) | in the queue | the object the panel was made for, by id, at the field's change | "a panel field edit followed by a click on blank space" |
| wand | a selection, not an edit | the click point at the click; dropped if its page left meanwhile | s9_scanlasso |
| a provisional drag's commit on release (move, handle, selection drop, carry to another page or tab) | in the queue, right behind its own lift | the drag's start and release points | "one undo step" block, "source tab after cancelling a carry" |
| ⌥-drag's copy at pointer-down | only on an idle queue (a provisional drag never starts otherwise) | at pointer-down | "⌥-drag of an object, Escape, mouse-up", "an object drag waits for a busy queue" |
| a feature's `ctx.mutate(fn, { doc, page })` | in the queue, against that document | its owner, named by the feature | "a feature edit for a background document" |
| `commitText` / `cancelText` | synchronous, on the editor's own checkpoint: the open was queued, and any later checkpoint commits the text first (`beforePush`) | n/a | "cancelled edit", "Cancel Text after a queued edit keeps that edit" |
| saving | waits for the queue (`await queue`) before it freezes the snapshot | at its turn | "events of a save with an edit after its snapshot" |

Closing and quitting:

- The renderer reports `busy` (with a sequence number) while its edit queue or its
  tab-request chain has work. A window close or quit that arrives while busy is deferred.
  It belongs to the quit attempt that asked for it, or is a plain close. Main asks the
  renderer to report when it is done, with a numbered question. While any window is busy,
  a quit closes and asks no window: the others (clean or edited) wait with it and stay
  open if the quit is cancelled. The quit goes on once no window is busy.
- The renderer answers only when the edit queue and the tab-request chain are both
  empty, checked again a macrotask later (finishing one item can queue another), with the
  edited state they leave. Main ignores an answer to an older question, and asks again if
  busy was reported after the answer.
- While it waits the window shows "Finishing edits… (Esc to cancel)". That is the whole
  wait: there is no timeout and no way to close with an edit still running. Escape
  cancels the close or quit and keeps everything open. The busy indicator shows the
  newest task still running, so when the wait ends the task under it (a text read) shows
  again.
- Cancelling a quit attempt anywhere (a prompt's Cancel, a failed Save, Escape while
  waiting) ends it completely: nothing of it stays in progress, so a later plain Close
  only closes that window. Every close it deferred is dropped, and main tells those
  windows to dismiss their wait (`wait-cancel`).
- Edited state is per document: every tab's Edited mark and the window's flag are
  recomputed after any edit to any document, also with an empty tab in front.

Two more rules: the waiter set is woken whenever a wait ends (the queue goes idle, a drag
ends or is dropped, a waiting drag starts or fails, a dialog closes). In test runs a check
logs an error if, with the queue idle, no drag and no dialog, anything is still waiting a
macrotask later; p100 asserts that after every section.

## Drags and dialogs

A drag is live from pointer-down to pointer-up (`app.drag`). There are two kinds.

- **Pure until release.** Lasso and marquee drawing, the remove-brush stroke, and panning
  (the hand tool, space or the middle button). Nothing in the document changes until the
  button comes up; until then it is only an overlay. A pure drag starts at once, whatever
  the edit queue is doing, and its edit joins the queue on release, so two quick strokes
  both land, in order. Cancelling one only drops the overlay. There is nothing to roll back,
  so an earlier stroke still in the queue is never touched. A marquee or lasso can start off
  the page (the gutter, the gap between two): a marquee draws on the first page it reaches over, a
  lasso on the first its stroke crosses, and selects there, or if it covers nothing there on the
  next page it covers (`startDrawing`, p381, p389). What was selected goes at its release, not at
  its press: Escape keeps it.
- **Provisional.** Object move and ⌥-copy, resize and rotate handles, selection move and
  copy (the lift), and a piece carried to another page or tab. The document changes while
  the button is down, so each is a transaction. It takes a snapshot when it starts (the tab
  and document, the owning page, `history.snap()`, both undo stacks, the state id, and the
  selection), and `cancelDrag(true)` restores exactly that, including the source tab's
  selection and the window's edited state.
  - A transaction only begins on an idle edit queue. If an edit is still running at
    pointer-down, the cursor shows "wait". The drag starts when the queue goes idle, and
    only if everything still holds: the same pointer is still down, the same tab (open,
    not closing), document and tool, and the same object, handle or selection under the
    original down point. When it does start, it re-hit-tests the live target (the handle
    under the point now, the same page point, the same selection). Any scroll or zoom
    while it waits, Space, a move of its pointer with no button down, or a change of the
    selection drops it: no click, no drag. Nothing is recorded or replayed. While it waits
    the wait cursor wins over page and handle cursors.
- **Clicks that are not drags** happen when they happen, in event order, as they always
  did: a text click (and type-ahead), signature placement, plain selection clicks, a
  double-click to edit text, a wand click.

Rules for every live drag:

- It ends where the button comes up. The release is its last point: one that lies somewhere the
  drag's last move did not (a quick flick can have no move event at all, or the page scrolled under
  a still pointer) is given to `drag.move` first (`onPointerUp`, `drag.at`, p380). A marquee under
  3 screen px on an axis is a click: it ends the selection and selects nothing.
- It belongs to its pointer: moves, release, cancel, carrying over tabs and the "no button
  down" check only count for the pointer that started it. Another pointer's pointer-down is
  ignored until it ends.
- What it puts back, or an undo or redo ends, is the selection of its own time: one drawn since,
  while the work waited in the edit queue, stays (p384).
- What it moves lies wholly inside the page under the pointer, in the preview and in the drop (dragmove.js
  `boundTo`; arrow keys and Duplicate, `boundStep`; a resize stops at the edge, and a turned, pasted,
  stamped, inserted or typed-in place is brought in, `keepObj`, p389; a side that hung over already
  goes no further out), and its place is worked out before anything
  changes: a drop where no page is, here or in a tab it was carried to, changes nothing anywhere (p387).
- A selection's erase, lift or move, and a brush stroke, bake only the objects whose painted pixels
  the mask covers (and what those pixels overlap below), never by bounding boxes (p388).
- What a selection lifts (a move, Float, Duplicate, ⌥-drag, Copy; not an erase) is worked out by
  `selectionParts`, with nothing on the page changed: the page's own lines whose glyph ink lies wholly
  inside the mask (`lifttext.js maskText`, built by `buildTextEdits`, as a block move builds one) and placed text
  wholly inside it (`textsHeld`) travel as text objects; everything else (rules, pictures, scans, lines
  partly inside) as one picture, made of the page without that text, under them. A selection with only
  text in it leaves no picture and paints over nothing. Several objects lifted together are a group
  (`app.group`, `groupOf`, `selectGroup`) while one of them stays selected: one box, moved, scaled,
  nudged, duplicated, copied and deleted together; each is on its own after that (p440).
- It commits into the document it started in, unless the user carried it to another tab
  on purpose (hovered a tab until it came forward, or released over one). A drag whose page
  or tab is gone at mouse-up is cancelled, not committed.
- Window blur does not end it. Releasing outside the window still delivers the pointer-up
  (the viewport captures the pointer), and a release we never saw shows up as a move with
  no button down, which cancels.
- An ordinary drag commits exactly one undo step; a marquee or lasso drawing, and panning
  (the hand tool, space, the middle button), commit none.

**A press that activates the window** (the main button went down while the window was not focused;
`acceptFirstMouse` in main.js lets it through) starts only what changes nothing until a deliberate
gesture is completed: a marquee, lasso or wand selection, a move of the selection, the Select tool's
click and drag (not its ⌥-copy, made at the press), the Hand tool's and Space's pan, a scrollbar, a
click on a thumbnail (no page drag) or a tab, the caret in the open text editor. Anything else (the
brush, the Text tools, a signature, a handle, any button, field or control, Organize, a dialog, a
context click) never sees the press, its release or its click: it only activates the window. The
decision is `activation.passes` (app.js), made before every other listener (`activation.js`); whether
a press activates is told from `document.hasFocus()` and from the time the button went down against
the time the focus came, since macOS may focus the window before it hands over the press (p386).

A press on a scrollbar only scrolls: nothing is deselected, drawn or committed by it (`onScrollbar`).

**Waiting** has one mechanism: a set of waiters, each a condition and a callback. They are
woken when the edit queue goes idle, when a drag ends, when a dialog closes, or when a page's
raster analysis (its work scale, `rasterInfo`) arrives. There are no timers. Analysis runs for
pages as they show or are hovered (idle slices, nearest first), so a tool rarely meets a page
without it; when one does:

- a provisional drag waits for it as it waits for an idle queue (the same waiter);
- a pure drag starts at once; a brush stroke's release awaits it before it reads the work scale. A
  marquee or lasso is selected at its release all the same (`app.sel.make`): its mask is made again
  at the page's work scale the moment that is known (`analysis.done`, before anything can read the
  new scale), and what acts on its pixels (lift, erase, copy) awaits the analysis first (p382);
- a click that needs it (the wand) runs when it arrives, for its own gesture only: a newer
  pointer-down, a real tool change, a tab switch or a dialog opening drops it (`whenAnalyzed`);
- a text click starts type-ahead at once; keys typed while it waits are kept. A provisional drag waits for an idle queue. An external open waits for "no drag
and no dialog" twice: before it loads the file, and again at the moment its tab would come
forward. Escape, the pointer coming up, or a dialog opening drops a waiting drag and its
waiter.

While a dialog is open, see Dialogs under `ctx` above: it owns the keyboard, the app behind
it is inert, and commands are refused.

What happens when a second thing comes along (each row has a check in
`p100_registry.mjs`; search for the quoted name):

| while a drag is live (or about to start), this happens | rule | check |
| --- | --- | --- |
| an edit is still running at pointer-down, pure drag | starts at once; its edit queues behind | "two fast strokes both landed", "Escape during the second stroke" |
| an edit is still running at pointer-down, provisional drag | waits (wait cursor), starts on an idle queue if nothing changed, else dropped (also on scroll, zoom, Space, a selection change, a missed release) | "a waiting resize after a scroll / zoom", "waiting selection drag: selection replaced / space / missed release", "an object drag waits for a busy queue", "waiting drag dropped: released first / tool change / scroll / Escape", "a waiting drag after a tab switch", "a waiting drag whose document closed", "Escape after an earlier edit" |
| a click (text, signature, double-click) with an edit running | handled at once, in order | "text click and typing while an edit runs", "double-click with Move while an edit runs" |
| Escape, `pointercancel`, lost capture, a move with no button | cancels (a provisional one is restored) | "after the cancel" loop |
| Undo / Redo (keys, native menu) | only cancels the drag, like Escape; redo branch kept | "native Redo during an ⌥-drag", "native Undo during a carry" |
| a tool's key | cancels (a provisional one is restored), then chooses the tool | p389 section 2, p316 |
| any other command (menu, key, button, panel button), other keys, paste, cut | refused | "commands and keys during a drag", "panel Delete during a drag" |
| the page of a pure drag (stroke, marquee) leaves its document | the drag is discarded | "heal / marquee on a page that a queued Delete Page removed" |
| Escape on a marquee drawing | the drawing is discarded; the selected object stays | "Escape on a marquee keeps the selected object" |
| the close prompt's Save (`save-and-close`) | cancels, then runs | "save-and-close during a drag" |
| an external open (Finder, second instance, menu Open, files dropped) | waits before loading and again when its tab would come forward; a password prompt waits too | "an external open during a drag waits", "a document that finished loading during a stroke waits for it", "the password prompt waits for a live stroke" |
| quit while an external open is still queued | quit goes ahead; the queued open is dropped with the window | (by design; no test, quitting ends the run) |
| a feature's `ctx.mutate` (e.g. OCR results arriving) | cancels (restored), then runs | "a feature edit during a drag" |
| a feature's `ctx.addImageObject` / `ctx.editTextObject` | cancels (restored), then runs | "addImageObject during a drag" |
| a dialog opens (`ctx.modal`, `ctx.askText`, ...) | cancels (restored), then shows | "a dialog opening during a drag" |
| the dragged page leaves its document | cancels | "resize whose page vanished" |
| a tab switch by keyboard (Ctrl+Tab, ⇧⌘]) or by another pointer | refused | "tab switches during a drag" |
| another pointer hovers a tab, moves, releases, cancels | ignored | "a second pointer over the tab strip", "another pointer ended the drag" |
| the drag's own pointer hovers another tab (carry) | that tab comes forward; the drop may commit there | "source tab after cancelling a carry" |
| zoom (⌘-wheel) | harmless: drags work in page units | "zoom (⌘-wheel) during a drag is harmless" |
| window blur, leaving the window and coming back | harmless | "selection move with blur / leave and return / release outside" |
| the text editor opening | only through a feature (`ctx.editTextObject`, cancels first); keys and clicks can't open it | as above |

| while a dialog is open, this happens | rule | check |
| --- | --- | --- |
| a menu or key command | refused; Undo, Redo, Select All go to the focused field | "commands while a dialog is open", "menu Undo in a dialog field" |
| Escape, Tab, ⇧Tab | close it / the browser's order inside it, wrapping at the ends (a radio group counts once) | "Escape with focus on body", "Tab order inside the dialog", "Tab wraps to the checked radio" |
| a click or focus on the app behind it | inert; a click on the backdrop cancels the dialog | "a tab click under a dialog" |
| another dialog opens | the open one resolves as cancelled | "two prompts on screen", "Go to Page replacing New Signature" |
| an external open, its password prompt | waits until it closes, also when the file finished loading meanwhile | "an external open under a dialog waits", "a document that finished loading under a dialog waits for it", "the password prompt waits for an open dialog" |
| a feature's `ctx.mutate` | goes ahead (the dialog stays) | "a feature edit under a dialog" |
| the close prompt's Save (`save-and-close`) | runs | (same path as above) |

## Text blocks and alignment guides (W5-I)

- A text box's width (`.tb-h` handles: a selected block's, `data-bm`; the open editor's; a corner is
  its side's): a drag moves one limit and scales nothing. `asWrapped` gives a box of fixed lines a
  width (every line a hard line at its own start); each paragraph wraps within the limits, its indent
  kept from the left; a paragraph's narrower column (`inset`) keeps its width until the limit
  reaches it (`insetAt`); never under three ems or past the page's edge (`limits`). Selected:
  `startWrapDrag` (`rewrapped`, `mapLines`), for the page's own lines with what `buildTextEdit`
  reads, put on the page at the release (blockmove.js `linesWidth`). Open: `sideDrag` changes the
  editor's width in place (no re-render: the caret, the selection and native Undo stay); text and width
  commit as one step. Once a narrower width is committed, a wrapped line that no longer starts a
  line has lost its own gap (the markers' rule).
- Grabbing (`dragmove.js` `GRAB`, `boxDist`; screen px at any zoom): a selected object or a pixel
  selection moves from anywhere in its box and 8 px around it, before anything else there (the
  wand's: its own pixels only), off the page too (`viewFromPoint`, a text block's band as well); a press that doesn't travel 4 px does what a click there does
  anyway. Handles come first, 14 px squares (`.sel-box.small`: a box too small to hold them has
  them outside it). `provisionalKind` follows the same rule as the press.
- `features/blockmove.js`: in the Text tools a press on a block's outline (as Show Editable
  Boxes paints it, or up to 8 px outside, never on a glyph box, the nearest edge of several; inside
  the outline every press is the caret's; not inside another box unless the block lies in it) or anywhere inside the selected
  block (a press there that doesn't travel is a Text click) moves the block (a pure drag; one
  queued edit at release) or, as a plain click on the edge, selects it. The selection is the feature's own state, never `app.selObj`; its keys
  (arrows, ⇧arrows, Delete, Backspace, Escape) act only while `#viewport` has the focus and
  no dialog, drag or editor is open, and any other press, focus leaving the page area, a tool
  change, a tab switch, `pages-changed`, `history`, `page-edited` of its page or another drag
  clears it. Hooks in app.js: `app.blockPress(e, hit)` (onPointerDown, before the editor
  commit) and `app.blockHover(e, hit)` (onPointerMove, the move cursor instead of the hover);
  the internals it uses are `app.blockOps`. Taking the page's own lines uses `buildTextEdit`
  (what opening them for editing does) and keeps its patches and text object; a recognized
  scan block is lifted as a marquee would lift its rectangle, taking the page's own picture
  only (`liftSelectionNow(sel, copy, { objects: false })`: placed objects stay as they are).
  The selection lasts only while it is visibly selected (a piece of its drawn outline, one of
  the four border strips, or a handle in the viewport, the page area at that point; not the
  block's area, r2); a scroll, zoom or resize that takes it out of view, or any
  command (`runCommand` calls `app.blockClear`), clears it. Arrows move it in screen
  directions, 1 pt (⇧ 10 pt) in the page's own units. Escape in Add Text with a block
  selected clears the selection; the next Escape goes back to Edit Text.
- Choosing a text tool ends a pixel selection (as it drops an object selection), and with a
  text tool `delete` never erases one (one made meanwhile, by Select All, stays). In the
  release (e7df612) Backspace erased the selection with any tool (r2).
- Selecting in the open editor (`texteditor.js` `selectDrag`): the browser's own, until a
  held press first leaves the text; from then on the selection is made from `pointAt` (the
  nearest line, between the two drawn glyphs nearest the pointer; above the box the text's
  start, below it its end), because the page around the editor is `user-select: none` and the
  browser updates no selection there. A press on the open box's outline (at most 3 CSS px
  around it, where a click would only open that text again) is a press in its text; the
  width handles (2 to 9 px out, middle of the sides) are not part of it.
- `features/guides.js`: the moving box's lines (`edgeLines().place(view, rect, hit)`): four 1 px
  lines at its left, right, top and bottom edges as the last frame placed it, across the whole
  view, in one fixed layer (`.guides-layer`), moved by transforms at whole device pixels, from the
  first frame of a drag to its end, over pages and between them. Every `moveDrag`, a corner resize
  and a side handle draw them (a turned box: its bounding box). `startGuides(page, view, r0,
  skipIds)` collects the page's candidate lines once (the painted boxes, else a read model's
  blocks; objects; the page's centre lines and content edges; nothing inside `r0`) into sorted
  arrays and returns `{ move(r0, dx, dy, ev, baseline), edges(xs, ys, ev), hits(rect, ev,
  moving), end() }`; `move` and `edges` snap within 5 CSS px (not with Control held, not with View
  ▸ Snap to Guides off), `hits` says which of the box's features sit on a candidate: those lines
  are drawn fuller, all 1 px (a centre's line only when neither edge of that axis does; a first
  baseline that snapped has no line of its own). Control pressed or let go during a resize
  runs the drag's `move` again at the pointer's last place with the key's new state, so a
  release applies what is shown. While a drag is
  live, the viewport's, the pages' and the tab strip's boxes are read once
  (`dragRect`) and kept until a scroll, zoom, resize, relayout or tab switch.
  With the Move, Lasso, Marquee and Wand tools a page the pointer rests on has its text runs
  read (pdf.js's text content of the document itself, `textContent`) as candidates; never the
  text model, whose read opens the PDF's edit copy.
  Used by corner handles and the text box side handle (on their own page).
- `features/dragmove.js` (r3): every drag that moves something across the pages (an object, a
  typed box, a text block, a lasso or marquee piece) is `moveDrag({ page, view, box, grab,
  base, skipIds, picture, hide })`. Its `frame(x, y, ctrl)` runs on every event that can change
  what is under the pointer (a pointer move, a scroll, a zoom, a resize, Control after a move):
  the page whose own box is under the pointer (`app.pageUnder`; none in the gutter: no guides,
  no snap), the box placed there by its grab point (in that page's units, scaled by
  `ptPerUnit`), snapped to that page's guides only, and the picture placed through that page's
  transform (rotation, zoom) in one fixed layer over all the pages (`.drag-layer`, the view's
  size). The last frame is what the release lands (`md.last`, `md.hit()`): nothing is worked
  out again then. A Control press replays the drag only after a pointer move of this drag.
  Shift (read like Control, in every frame) keeps the box to one axis of the screen from where
  it started: the larger of the pointer's offsets from the press point, chosen again with 4 px
  of hysteresis; the other coordinate is the start's, bit for bit, and doesn't snap; the box
  stays on its own page (the grab point kept on it), and the release cancels only when that page is
  out of the view. A Shift-press starts a move only where one starts today (the Move tool, a
  block's or typed box's outline); with Lasso, Marquee and Wand it adds to the selection.
  r4: the release (`md.release`) is the settled frame and the end, null when no page is under
  the pointer: every kind of drag then cancels, wherever its own page is; each commit path
  refuses a placement whose box misses its page (`app.js` `assertOnPage`) before anything
  changes. The drag shows its own copy of the picture (`ownPicture`): a rasterized object's
  cached canvas stays with its element. Control's state is the drag's own (a pointer event's,
  or Control pressed or let go), read by every frame, the ones a scroll or zoom runs too. A
  printed block's paper patch is placed in the page's own fractions, so it follows a zoom;
  an object's handles redrawn mid-drag stay hidden (`v.dragHidden`). Guide candidates follow
  the active tool: the Text tools the painted boxes or the read model's blocks, the other
  tools the PDF's text runs read while the pointer rested (until a line of the page was
  edited: then the model's blocks), whichever is cached.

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

## Crash recovery

`main/recovery.js` (what is on disk), `renderer/js/features/recovery.js` (what it holds),
`renderer/js/recovery-worker.js` (pixels to PNG). p430 to p432.

- Each document with unsaved changes has a journal, `userData/Recovery/<random id>/` (0700, no
  document names): `state.json` (the page list, document settings, sources, fonts, a version;
  written whole to a temporary file, fsynced, renamed) and the parts it names by SHA-256, each
  stored once: page contents (one part per write, of the pages that changed), canvases as PNG,
  recognized text, image files, fonts rebuilt from the file. `src-<n>` is a file the pages come
  from: an APFS clone if the file on disk is still the one opened (size and the hashes of its first
  and last megabyte), else the bytes the renderer holds. It stays while the document is open, also
  after a Save: the pages still come from it, and the file on disk is then another one.
- `doc.disk` (path and print: size, hashes of the first and last megabyte) is the file as its tab
  opened or last saved it. A Save over another file than that asks (`diskConflict`: Cancel, Replace,
  Save As…), so two tabs of one file, or an older state restored, never replace newer work unasked.
- A file opened by any way that a journal holds changes to brings the sheet (`offer`; not within a
  minute of Not Now). A state whose file changed or went is offered as a copy: a document of no file.
- Written 250 ms after the last key in an open text box (1 s at most); 400 ms after the last `history`, `page-edited`, `pages-changed`, `ocr-page` or end of a
  drag (2 s at most), and every 20 s. The edit queue's slot only takes references (the pages'
  arrays); encoding follows in slices of 6 ms. The history is not read, but for
  `undoStack.length` (the count of changes shown). An open text box is written as a commit would
  leave it, once something was typed in it. A failing write is said once and tried again.
- Gone after Save, Undo to the saved state, closing, and Discard.
- `render-process-gone`: main loads the window again and the renderer asks (`recovery-startup`)
  what it showed: files are reopened, journals restored, the page kept, and a message says so
  (the third time in two minutes only the sheet is shown). A normal launch shows the sheet if
  journals are left (hidden test runs only with `LS_RECOVERY`).
- A restored document is a tab never saved: Edited, with an empty history, writing on into the
  same journal. If its file changed or went, or a part is damaged, it is not restored, that is
  said, and the journal stays (restored as a copy on request). A password is asked for again, never stored.

## Markdown tabs

`.md` and `.markdown` files open as text (`features/markdown.js`, `main/markdown.js`), not as pages:
the source in CodeMirror, a preview made by markdown-it and cleaned by DOMPurify, or both. The
libraries are one bundle, `renderer/vendor/mdkit.mjs` (`scripts/vendor.mjs`), loaded with the first
such file.

- The tab's record is `{ doc: null, md }`. With no document every page command is refused as in a
  New Tab; `isNewTab(t)` tells an empty tab apart, `fileOf(t)` is either kind's name and path.
  app.js asks `md` for `name`, `path`, `dirty`, `canUndo`, `canRedo`, `save(as)`, `close()` and
  `command(cmd)` (true: it took the command); `#main.has-md` shows `#md` in place of the rest.
- `openPath` asks `app.openMarkdown` first. Text that isn't UTF-8 is left to the conversion to pages
  (`app.openAsPages`, also the bar's Open as pages). Insert Pages and Combine Files convert as before.
- A save changes nothing but the edit: the byte order mark and `\r\n` line ends are put back, mixed
  line ends stay in the lines. Before Save the file is read again; one that isn't what the tab read
  or saved is asked about (`askReplace`). An unedited tab follows its file when the window gets the
  focus or the tab comes forward.
- Unsaved text is kept in userData's `Markdown drafts` (one file a path, written 400 ms after a
  change). A draft no living window owns was left by a crash; the next window opens it.
- The preview may show anyone's file: scripts, styles, classes, ids and form fields are dropped,
  pictures come only from the disk, a picture on the web is a link to it.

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

## The Remove tool's two modes

`app.opts.eraseMode`: `brush` (healDown's stroke) or `mark` (Whole mark, features/erasemark.js; ⇧B
switches while Remove is active). Both end in `removeNow(page, mask, keep)`: one fill patch, one history
step. Whole mark reads the page's ink once when the pointer comes over it (inkmark.js `readInk`, the page
without its objects at the work scale, one page kept), and `markAt` grows the mark from the pixel pointed
at: the wand's flood (`floodSpans`) over ink, across gaps of `GAP_STROKES` stroke widths up to `GAP_PT`.
Never taken: ruled lines (long straight thin runs, the part under a crossing too), ink in the boxes of
text lines the page knows (its own text, visible or not, `page.ocr`, placed objects) unless the click was
in that box, and letters in a row that nobody recognized. A mark whose box is over `MAX_SHARE` of the page
removes nothing. A click on a placed picture or signature deletes that object.
p460_erase_whole_mark, p461_erase_whole_mark_limits.

## What removes text

One rule for every kind of text (the file's own, visible or invisible, and recognized
words), used by `page.ocr`, search and Save:

- Pixel edits remove text: the eraser and fills, the remove brush, cutting or moving a
  region away with the lasso or marquee (the layers these make). A word whose original ink
  no longer shows after those edits is gone, from `page.ocr` and from the saved text.
- Things placed on top don't, in a normal Save: an inserted image, a signature, a text box,
  a lifted piece dropped over other text. They are separate objects the user can still move
  away, and the words under them stay in the text.
- Export Flattened PDF bakes everything into the picture, so there a word under an object
  is gone too: its text layer is judged on the final picture, objects included.
- Once an object is baked into a layer (the remove brush over an image does this) it is
  pixels, and the pixel rule applies: the test is whether the word's original ink still
  shows, not whether something contrasting is painted where it was.

One implementation decides "still shows" for every kind of text: the glyph rule in
exporter.js (`editedArea`, `paperInk`, `scanInk`, `inkGone`, `hiddenGlyphs`; its case
table is p153_glyph_rule). K is the edited area: pixels where the layers' combined alpha
is at least 0.5, and the soft edge right around those; a translucent fill alone (a 40%
highlight) is no erase. A glyph's ink M is what it paints (for recognized and invisible
text: the scan's ink in its box, corrected for striped or shaded paper, or the box itself
over blank paper). It's gone when at least 90% of M lies in K for printed glyphs (and none
of the rest clearly shows), 60% for recognized and invisible text.

- The file's own text, visible or invisible, is the exporter's: judged glyph by glyph,
  removed from a normal Save's copy, and carried into a flattened page's text where it
  still shows (half of `TARGETWORD` erased leaves `TWORD` in both).
- A recognized word has no glyph boxes, so it is judged as one unit: M is the scan's ink
  in the word's box (ocrpage.js stillShows, the wrapper around the rule). It's gone only
  when, as well, the edited pixels reach across at least half its length inside its own
  turned box on its line (any angle; its length there is its box's extent along the
  baseline less what its height adds at that angle, or its ink's extent: always for one
  letter, for longer words when the ink reaches across half the box): a
  speck erased inside a letter of a faint word (its strokes too pale to count as ink)
  leaves the word, and so does a thin strike-through (little of its ink). For a flattened
  file the objects' cover joins K, so an object can hide a word but never bring a removed
  one back.

## Document OCR (`page.ocr`, `ocr-page`)

Owned by W1-C: `renderer/js/features/ocr.js` (the feature and its runs),
`renderer/js/ocrpage.js` (page.ocr state, the ink rule, the page classifier client),
`renderer/js/ocrscan-worker.js` (page classifier), `renderer/js/ocrlayer.js` (the saved
text layer), `main/ocr.js` (helper pool), `native/ocr.swift` (`bin/lsocr`).

```js
page.ocr = {
  lines: [{
    text,              // the recognized line, words separated by single spaces
    x, y, w, h,        // line box (axis-aligned)
    quad,              // [tlx, tly, trx, try, brx, bry, blx, bly], the line's rotated box
                       // (assigning page.ocr without it: the box's corners)
    words: [{ text, x, y, w, h }],  // axis-aligned word boxes
  }],
  source: 'vision',    // who made it
  scale,               // device pixels per page unit the page was rendered at for OCR
  baseLayers,          // (added in review round 1) the page layers its pixels were read with
  sig,                 // (added in review round 1) changes whenever lines/words change
}
```

Coordinates are page units (the same units as `page.width` / `page.height` and object
`x/y/w/h`; for PDF pages, points of the page as pdf.js shows it with its own `/Rotate`
and `/UserUnit`), top-left origin, y down, before the app's Rotate Page
(`page.userRotation`). The quad's tl→tr edge is the reading direction, so a page scanned
sideways has quads pointing down (90°) or left (180°). A page without results that apply
has no `ocr` (`undefined`); a page that was read and had no text has `lines: []`.

- Read-only for other features. `page.ocr` is a getter (on `Page.prototype`, installed by
  ocrpage.js) over `page._ocr = { results }`, which is replaced, never changed, on every
  update (so a Save's frozen page copy keeps the results it was frozen with). Each result
  remembers the layers the page had when its pixels were read. The getter returns the
  newest result whose layers are all still on the page (undo/redo switch to the result
  read from those pixels, or to none), minus the words that layers added since remove (see
  "What removes text"). Until that exact view is computed (async, right after the edit)
  the getter returns a provisional one that drops every word a new layer paints over at
  all. The same set of words is always the same object.
- Results live as long as some state the undo history can still reach has their pixels.
- When a lasso move drags a region, the words it carried are dropped at the old place
  and not added at the new one. A recognized block moved by its outline (blockmove.js) takes
  its words along: `object.scanText` (ocrpage.js `scanTextIn`, `withScanText`), in fractions of
  its picture's box; `liftedText` places them for Save's text layer and Find. Baked into a layer
  (an erase over it), it is pixels, and its words are gone (p453).
- Event `ocr-page` (args: `page`) fires when a page gets results, and after any edit,
  undo or redo that changes what `page.ocr` returns (compared with what was last
  announced, by `sig`; `page.ocr` may be undefined then).
- OCR results are unsaved work: `ctx.sideChange(doc)` (app.js) marks the tab and the
  window Edited, in whichever tab they arrive, until a Save that started after them.
- Which pages are read, from the page's makeup (ocrscan-worker.js: image placements and
  text-show operators with their render mode, read by pdf-lib in a worker on one copy of
  the file's bytes; no image is decoded; encrypted files fall back to pdf.js): blank pages
  and pages with no image that could hold a line of text (at least 100 x 20 pt at 100 dpi
  or more) are skipped ('vector'); pages whose invisible text
  covers 2% of the image area and, as pdf.js extracts it, holds 20 letters or digits there
  already have an OCR layer ('text') and are skipped unless "Redo pages that already have
  text" is ticked; recognized words over painted text are dropped (a letterhead over a
  scan), word by word, when at least half the word's box lies under painted text (the
  union of the boxes, each counted once; their real extent: each painted glyph's box,
  from `textOpBoxes`, so the gaps of a TJ array hide nothing), or when it spells a painted
  word that lies inside its box; a line that loses some cut down to the rest (text, box,
  quad). The second pdf.js reader this reads through closes when the run settles or its
  document closes.
  pdf.js page caches are released as each page off screen completes.
- A scan edit redraws only what it changed (scanwords.js, p451, p456). The edit still takes whole
  lines: each line's patch (`layer.canvas`, unchanged, what every rule about taken text goes by)
  has the line's ink taken out, the text object draws the line again. At each commit `keepWords`
  finds what of the opened text is still there (the words in order, in a changed word the letters
  before and after the change): in its place it keeps the scan's pixels (the patch painted leaves
  them, `layerCanvas`); moved by the edit it is its own ink, moved by whole pixels (`kept.moved`,
  `drawMoved`); only the rest is drawn in the matched face (`drawObject`), at its letters' place in
  the scan along and down (`off`, `dy`). `lineCells` says where the words and letters are and always
  answers: one unclear gap used to give a whole line up. `whole` in `drawLayers` asks for the unkept
  patch (recognition, the glyph rule; a line open or dragged). What is drawn is of its scan: 1-bit
  print (`bitPrint`: the page at twice the picture's resolution, where pdf.js draws each of its pixels
  as a block, has two tones; at the work scale it is drawn smoothly and looks soft) is thresholded on
  the picture's own pixel grid (`o.grid`), with the scan's amount of ink and its raggedness
  (`likeBits`); a soft scan has its blur (`slopeBlur` where the strokes are thin) and a colour that is
  as dark as its ink once blurred. The open editor shows its text sharp.
  Lines under two degrees off level keep level boxes and are edited in their true frame
  (textmodel.js `tilted`); the words under a picture are written level, in steps.
- A scan this app recognized and saved has its boxes when reopened: its invisible lines
  (glyphless font) are model lines of source `ocr`, `layer: true` (textmodel.js
  `savedScanLines`), each word where the content stream puts it; Recognize Text's results
  replace them. Another program's layer gives none: its pages are read at the click (p452).
- The text tool: `ocrLines` in `textmodel.js` uses `page.ocr` when present (no helper
  call); the cached model's OCR lines are rebuilt whenever `page.ocr` changes, and layers
  that were there when the page was read don't consume its lines.
- Save (`registerPageExportHook`, `{ out, pg, page, doc, fontCache, toPdf, sourceTextKept,
  sourceText }`, run once the file is otherwise complete, from a clean graphics state
  whatever the page's content leaves behind): an invisible (Tr 3) text layer of the
  recognized words for each page with results, word by word in the glyphless Type0 font
  (glyphless.js); a space character ends each word but the last of a line, and words
  whose boxes all but touch end a little short (at most 15% of a word) so a gap of 0.24 em
  separates them (Poppler breaks words by gaps alone). Recognized words go only where the
  page's own text isn't: a copied page's words less those pixel edits removed, or, on a
  flattened or raster-fallback page, the words the exporter carried (`sourceText`); and
  not where that text has the same word (case and punctuation aside) within two text
  heights (an old layer out of register with the print): only words with the same
  letters pair (canonically equal forms one, case, accents and punctuation aside), never by position alone (a stale word doesn't hide a different one read
  in its place), one to one, closest first: one own word cancels one recognized word. After Redo the page's old invisible layer
  is no text of the page (`page.ocrReplacesLayer`, for the exporter's flattened text; a
  value assigned to it is the page's own).
- Redo replaces the file's old layer only on pages where every text-show is invisible
  (render mode 3, as pdf.js reads the page), each in the page's own content or in a form
  the content draws directly that holds invisible text only, no painting, is drawn once on
  that page and is used nowhere else (it, the page's Resources and XObject dictionaries each
  referred to once in the whole file: no shared dictionary, annotation appearance or
  pattern) (the usual OCRmyPDF layer); every inline image on the page is read to its exact
  end (`contentOps`: no `exact: false`, no `unreadable`); and the tokenizers count the
  same shows and `Do`s, when checked and again at Save (forms the resources name but the
  content never draws don't count). Then those shows and that form's one `Do` go, whole;
  everything else stays byte for byte. Other pages keep their layer (new words only where
  it has none); the end-of-run message names them, by reason.
- Commands: `ocr.recognize` (dialog, or `{ from, to, redo }`), `ocr.page`, `ocr.stop`.
  Main: `feat:ocr-recognize`, `feat:ocr-cancel`, `feat:ocr-info`, `feat:ocr-warm`
  (main/ocr.js: a pool of `lsocr --serve 1` helpers, one page each; work belongs to the
  sending window plus its page session token, so Stop, a reload or closing the window
  ends only that window's work and kills its running helpers).
