# W0: feature registry (do this first, on `main`, in `~/Developer/lasso-pro`)

Read `docs/PRO-PLAN.md` first. Then read `main.js`, `preload.js`,
`renderer/index.html` and `renderer/js/app.js` fully.

Five people will add features in parallel right after you (large-document
performance, real-text export, OCR, search, page numbers). `app.js` (2900 lines)
and `main.js` are monoliths, so today every feature would edit the same two
files. Your job: give features a way to plug in from their own files. Keep it
small. No rewrite of `app.js`, no behavior change, all existing scenarios pass.

## Build

1. **`renderer/js/features.js`**: `registerFeature(def)` and the list. A
   feature definition can have:
   - `id`
   - `commands: { name: (ctx, arg) => ... }` merged into the app's command
     table, so `runCommand('search.open')` and `data-cmd="search.open"` work.
     Commands that need a document vs. ones that work with none: a flag
     (`noDoc: ['name']` or similar).
   - `menu: [{ menu: 'Edit', label, accelerator, cmd, separatorBefore }]`.
     `menu` is the top-level label; an unknown label creates a new top-level
     menu placed before `Window`. The renderer sends the collected list to the
     main process once at startup; `main.js` merges it into the template and
     rebuilds the application menu. Single-key accelerators keep the existing
     "shown but not registered" rule.
   - `keys`: shortcuts handled in the renderer keydown path when not typing.
   - `init(ctx)`: called once after the app is ready.
   - event subscriptions through `ctx.on(event, fn)`.
2. **`ctx`**: one object, built in `app.js`, handed to every feature. Expose
   what a feature realistically needs, by reference to the real functions:
   `app` (state: doc, current page, zoom, views, tabs), `host`, `runCommand`,
   `setTool`, `mutate`, `guard`, `busy`, `toast`, `fail`, `withTabLock`,
   `refresh(page)`, `refreshAll()`, `scrollToPage`, `unitsToClient`,
   `askText`, the modal helper the signature dialog uses (so features can show
   dialogs in the same style), `history` access (`app.history.push()`),
   `getTextModel`, `newTextObject`/the function that adds a text object to a
   page, `renderPanel`. Events (emit them from the existing code paths, one
   line each): `doc-open`, `doc-close`, `tab-switch`, `page-current` (current
   page changed), `pages-changed` (pages added/removed/reordered),
   `history` (any undo/redo/push), `saved`, `view-visible` / `view-hidden`
   (a page view entered/left the render window), `zoom`.
3. **Per-page overlay painters**: `ctx.addOverlayPainter(fn)` where
   `fn(ctx2d, page, view)` is called at the end of `PageView.drawOverlay` with
   the context already scaled so page units map to the page (document that
   exactly), and `ctx.redrawOverlays(page?)`. Search highlights and OCR status
   badges will use this.
4. **Side panel tabs**: the left sidebar (`#thumbs`) will get siblings
   (search results, later bookmarks). Add `ctx.addSidebarTab({ id, title, icon,
   render(el) })` with a small tab strip that only appears once a second tab is
   registered; thumbnails stay the default tab and look the same as today when
   they're the only one.
5. **Feature CSS**: `renderer/js/features/<id>.css` loaded by the registry
   when the feature declares `css: true`, so features don't edit `styles.css`.
6. **`renderer/js/features/index.js`**: imports each feature file, one import
   per line, sorted. Add a `.gitattributes` entry `renderer/js/features/index.js merge=union`
   and the same for `main/index.js`, so parallel branches merge cleanly.
7. **Main process modules**: a `main/` folder. `main/index.js` requires each
   module; a module exports `register(api)` where `api` has `ipcMain`, `app`,
   `BrowserWindow`, `run` (the execFile helper), `tmpDir`, `HIDDEN`,
   `resourcePath(name)` (finds a bundled helper binary in dev and in the
   packaged app, the way `lsocr` is found today), and `handle(channel, fn)`
   which registers `feat:<channel>`. `preload.js` gets
   `host.feat(channel, ...args)` (invoke) and `host.onFeat(channel, fn)`
   (events from main, e.g. progress). Add `main/**/*` to the electron-builder
   `files` list.
8. **Test profile per checkout**: in `test/driver.mjs` make the default
   `userData` unique per repo root (for example
   `/tmp/lp-test-profile-<short hash of root>`), because several checkouts will
   run tests at the same time. Same for any other fixed `/tmp` path the tests
   or the app use (grep for `/tmp/` and `os.tmpdir`): no two checkouts may
   collide.
9. **`docs/ARCHITECTURE.md`**: the registry API with a 30-line example
   feature, the event list, the overlay painter coordinate contract, the
   sidebar tab API, the main-module API, how to add a scenario, and a short map
   of `app.js` (which line ranges hold views, tabs, tools, text, save) so the
   next people find their way fast.
10. **One sample feature that stays**: `renderer/js/features/gotopage.js`:
    command `page.goto` (Go to Page…, Cmd+Alt+G, in the `View` menu), asks for
    a number with `askText`, scrolls there. Scenario `p100_registry.mjs`
    covers: the menu item exists in the application menu, the command runs,
    an overlay painter draws, a sidebar tab appears when registered from the
    test, `host.feat` round-trips to a tiny `main/ping.js` module.

## Done when

- `p100_registry.mjs` passes, and these old scenarios pass: `s1_lasso`,
  `s2_textedit`, `s10_tabs`, `s11_shortcuts`, `s20_save_inplace`,
  `s29_quit_save`, `s5_sign` (then start the full `npm test` in the background
  and report its result too).
- Committed on `main`. Report as described in `docs/PRO-PLAN.md`.

Files you own: all of the above. Budget: about 45 minutes; don't polish.
