// A press that also activates the window (acceptFirstMouse): the renderer's rule. The press comes
// while the page is not focused; its focus comes either in the middle of the drag or before the
// press is handed over, with the time the button went down (macOS does both). Each press of the
// first list starts what it always starts; each of the second changes nothing at all then, and does
// what it always does once the window is focused.
// The focus is the page's real one (blur and focus events, document.hasFocus), switched through CDP
// in a hidden window: no window is shown and the user's focus is never taken. macOS's own
// activation is not exercised.
import { mouse } from './lib_marquee.mjs';
import { readFileSync, rmSync } from 'node:fs';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const main = readFileSync(new URL('../../main.js', import.meta.url), 'utf8');
  assert(/acceptFirstMouse: true/.test(main), 'main.js: the window takes the first press');
  // (its own profile: the sidebar's width is changed and remembered)
  rmSync(TMP + 'p386-profile', { recursive: true, force: true });
  const t = await launch(await makeBig(TMP + 'big12.pdf', 12), { userData: TMP + 'p386-profile' });
  const m = await mouse(t);
  await t.eval((f) => window.__ls.openPath(f), new URL('../fixtures/invoice.pdf', import.meta.url).pathname);
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2);
  await t.idle();
  // (an injected key or press focuses the page's own widget: taken back in the hidden window)
  const emu = async (on) => {
    await m.cdp.send('Emulation.setFocusEmulationEnabled', { enabled: on });
    if (!on) await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].blurWebView());
  };
  const focused = () => t.eval(() => document.hasFocus());
  const focus = async (on) => { await emu(on); await t.win.waitForFunction((on) => document.hasFocus() === on, on, { polling: 5 }); };
  const raw = (type, [x, y], buttons, o = {}) => m.cdp.send('Input.dispatchMouseEvent', { type, x, y, buttons, button: 'left', clickCount: 1, ...o });
  // a press handed to the page as it is, with no focus (CDP's own focuses the page first)
  const away = ([x, y], mods) => t.app.evaluate(({ BrowserWindow }, [x, y, mods]) => BrowserWindow.getAllWindows()[0].webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1, modifiers: ['leftButtonDown', ...(mods === 1 ? ['alt'] : mods === 2 ? ['control'] : [])] }), [x, y, mods || 0]).then(() => t.win.waitForTimeout(40));
  // the whole gesture: press at path[0], moves, release at its end
  const modes = {
    'the focus mid-press': async (path, mods) => {
      await focus(false);
      await away(path[0], mods);
      await focus(true);
      for (const p of path.slice(1)) (await raw('mouseMoved', p, 1, { modifiers: mods }), await t.win.waitForTimeout(40));
      await raw('mouseReleased', path.at(-1), 0, { modifiers: mods });
    },
    'the focus first': async (path, mods) => {
      await focus(false);
      const timestamp = Date.now() / 1000; // (the button went down here)
      await t.win.waitForTimeout(90);
      await focus(true);
      await raw('mousePressed', path[0], 1, { modifiers: mods, timestamp });
      for (const p of path.slice(1)) (await raw('mouseMoved', p, 1, { modifiers: mods }), await t.win.waitForTimeout(40));
      await raw('mouseReleased', path.at(-1), 0, { modifiers: mods });
    },
    focused: async (path, mods) => {
      await focus(true);
      await t.win.waitForTimeout(120);
      await raw('mousePressed', path[0], 1, { modifiers: mods });
      for (const p of path.slice(1)) (await raw('mouseMoved', p, 1, { modifiers: mods }), await t.win.waitForTimeout(40));
      await raw('mouseReleased', path.at(-1), 0, { modifiers: mods });
    },
  };
  // everything a press could change
  const snap = () => t.eval(() => {
    const a = window.__ls, vp = document.getElementById('viewport');
    if (!a.doc) return { tabs: a.tabs.length };
    return {
      pages: a.tabs.map((t) => t.doc?.pages.length + ':' + (t.doc?.pages.map((p) => p.id).join() || '').length), order: a.doc.pages.map((p) => p.source.index ?? p.id).join(),
      edits: JSON.stringify(a.doc.pages.map((p) => [p.layers.length, p.objects.map((o) => [o.kind, Math.round(o.x ?? o.ax), Math.round(o.y), Math.round(o.w || 0), Math.round(o.h || 0), o.rot || 0])])),
      undo: a.history.undoStack.length, redo: a.history.redoStack.length, tool: a.tool, zoom: +a.zoom.toFixed(3), tab: a.tabs.findIndex((t) => t.doc === a.doc), tabs: a.tabs.length,
      sel: a.sel && [a.sel.mask.x, a.sel.mask.y, a.sel.mask.w, a.sel.mask.h].join(), selObj: a.selObj?.id || null, editor: a.editor.isOpen, text: a.editor.isOpen ? document.querySelector('.text-editor').textContent : null,
      width: a.editor.isOpen ? Math.round(document.querySelector('.text-box').getBoundingClientRect().width) : null,
      panel: document.getElementById('panel').hidden, block: !!document.querySelector('.bm-sel'), organize: window.__lsOrganize.isOpen(), orgSel: window.__lsOrganize.isOpen() ? window.__lsOrganize.sel().join() : '', menu: !!document.querySelector('.ctx-menu, .org-menu'), dialog: !!document.querySelector('.modal-bg'),
      side: Math.round(document.getElementById('thumbs').getBoundingClientRect().width), sideSel: a.pageSelection?.() ? 1 : 0, lock: !!a.lockX, scroll: [Math.round(vp.scrollLeft), Math.round(vp.scrollTop)].join(), current: a.doc.pages.indexOf(a.current),
      active: document.activeElement?.id + '/' + document.activeElement?.className, drag: !!a.drag,
    };
  });
  const changed = (a, b) => Object.keys(a).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => `${k}: ${JSON.stringify(a[k])} -> ${JSON.stringify(b[k])}`);
  // a clean state: page 1 at 100%, tool chosen, a square image object at (200, 200) when asked
  const reset = async (tool, { obj = false } = {}) => {
    await focus(true);
    await t.win.waitForTimeout(80);
    if (await t.eval(() => window.__ls.editor.isOpen)) { await t.win.keyboard.press('Escape'); await t.idle(50); }
    await t.eval(async () => {
      const a = window.__ls;
      window.__lsOrganize.close();
      if (a.doc !== a.tabs[0].doc) await a.showTab(0);
    });
    await t.win.keyboard.press('Escape');
    await t.eval(() => document.getElementById('side-grip').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))); // (the sidebar's own width)
    await t.idle(50);
    await t.eval((tool) => { const a = window.__ls; while (a.history.undoStack.length) a.history.undo(); a.run('deselect'); a.setZoom(1); a.setTool(tool); a.current = a.doc.pages[0]; a.scrollToPage(a.doc.pages[0], false); document.getElementById('viewport').focus(); }, tool);
    if (obj) {
      await t.eval(async () => {
        const a = window.__ls, c = document.createElement('canvas');
        c.width = c.height = 100;
        c.getContext('2d').fillRect(0, 0, 100, 100);
        a.features.addImageObject(c, 80, 80, { page: a.doc.pages[0], x: 250, y: 250 });
        await a.mutate(() => {});
      });
      await t.idle(50);
      await t.eval((tool) => window.__ls.setTool(tool), tool);
    }
    await t.idle(120);
  };
  const at = (x, y) => m.client(0, x, y);
  const mid = (sel) => t.eval((s) => { const e = typeof s === 'string' ? document.querySelector(s) : null, r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, sel);
  const center = () => t.eval(() => { const o = window.__ls.doc.pages[0].objects[0]; return [o.x + o.w / 2, o.y + o.h / 2]; });
  const objCenter = async () => at(...(await center()));
  const go = (a, b) => [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b];

  // ---- presses that go on ----
  const passes = {
    'a marquee': { path: async () => { await reset('marquee'); return go(await at(60, 60), await at(300, 180)); }, check: (b, a) => a.sel && !b.sel },
    'a marquee from the gutter': { path: async () => { await reset('marquee'); return go(await at(-14, 60), await at(300, 180)); }, check: (b, a) => a.sel && !b.sel },
    'a lasso': { path: async () => { await reset('lasso'); return [await at(60, 60), await at(300, 60), await at(300, 180), await at(60, 180), await at(60, 64)]; }, check: (b, a) => a.sel },
    'the wand': { path: async () => { await reset('wand'); return [await at(20, 20)]; }, check: (b, a) => a.sel },
    'a move of the selection': { path: async () => { await reset('marquee'); await m.drag(await at(60, 60), await at(300, 180)); await m.done(); return go(await at(180, 120), await at(180, 400)); }, check: (b, a) => a.undo === b.undo + 1 && a.edits !== b.edits },
    'a click of the Select tool': { path: async () => { await reset('move', { obj: true }); await t.eval(() => window.__ls.selectObject(null)); return [await objCenter()]; }, check: (b, a) => a.selObj && a.undo === b.undo },
    'a drag of the Select tool': { path: async () => { await reset('move', { obj: true }); const c = await objCenter(); return go(c, [c[0] + 90, c[1] + 130]); }, check: (b, a) => a.undo === b.undo + 1 && a.edits !== b.edits },
    'a pan of the Hand tool': { path: async () => { await reset('hand'); return go(await at(300, 500), await at(300, 300)); }, check: (b, a) => a.scroll !== b.scroll },
    'the scrollbar': { path: async () => { await reset('text'); const r = await t.eval(() => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(); return [r.left + v.clientWidth + (v.offsetWidth - v.clientWidth) / 2, r.top + v.clientHeight * 0.7, v.offsetWidth - v.clientWidth]; }); assert(r[2] > 4, 'setup: a scrollbar of its own width'); return [[r[0], r[1]]]; }, check: (b, a) => a.scroll !== b.scroll },
    'a click on a thumbnail': { path: async () => { await reset('text'); return [await t.eval(() => { const r = window.__ls.thumbEl(2).getBoundingClientRect(); return [r.left + r.width / 2, r.top + 40]; })]; }, check: (b, a) => a.current === 2 && a.order === b.order },
    'a click on a tab': { path: async () => { await reset('text'); return [await mid('#tabs .tab:nth-child(2) .name')]; }, check: (b, a) => a.tab === 1 && a.tabs === 2 },
    'a caret in the open editor': {
      path: async () => {
        await reset('addtext');
        await m.drag(await at(60, 760), await at(60, 760), []);
        await t.win.waitForFunction(() => window.__ls.editor.isOpen);
        await t.win.waitForTimeout(150);
        await t.type('caret here');
        const r = await t.eval(() => { const r = document.querySelector('.text-editor').getBoundingClientRect(); return [r.left + 2, r.top + r.height / 2]; });
        return [r];
      },
      check: async (b, a) => a.editor && a.text === 'caret here' && (await t.eval(() => getSelection().anchorOffset)) === 0,
    },
  };
  // the two orders are what they say: at the press the page has its focus, or not yet
  await t.eval(() => window.addEventListener('pointerdown', (e) => (window.__atPress = [document.hasFocus(), Math.round(performance.now() - e.timeStamp)]), true));
  for (const [name, c] of Object.entries(passes))
    for (const mode of ['the focus mid-press', 'the focus first', 'focused']) {
      const path = await c.path(), before = await snap();
      await modes[mode](path, c.mods);
      await t.idle(150);
      assert(await focused(), 'focused after it');
      const [had, age] = await t.eval(() => window.__atPress);
      assert(had === (mode !== 'the focus mid-press') && age > 60 === (mode === 'the focus first'), `setup: ${mode}: ${had}, ${age} ms`);
      const after = await snap();
      assert((await c.check(before, after)) && !after.drag, `${name}, ${mode}: ${changed(before, after).join('; ') || 'nothing happened'}`);
    }
  console.log('go on:', Object.keys(passes).join(', '));

  // ---- presses that only activate the window ----
  const open = async (what) => { await t.eval((w) => window.__ls.run(w), what); await t.idle(400); };
  const line = async () => at(120, 792 - 704 - 3); // (the first line of page 1's text)
  const ignored = {
    'the remove brush': async () => { await reset('heal'); return go(await at(60, 85), await at(200, 85)); },
    'Add Text': async () => { await reset('addtext'); return [await at(300, 770)]; },
    'Add Text, a box drawn': async () => { await reset('addtext'); return go(await at(60, 740), await at(300, 780)); },
    'Edit Text on a line': async () => { await reset('text'); const c = await line(); await raw('mouseMoved', c, 0, { button: 'none' }); await t.win.waitForTimeout(700); return [c]; },
    'a signature': async () => { await reset('move'); await t.eval(() => { const a = window.__ls, c = document.createElement('canvas'); c.width = 200; c.height = 80; c.getContext('2d').fillRect(20, 20, 160, 40); const s = { id: 'sg', canvas: c, png: c.toDataURL() }; a.signatures.push(s); a.activeSig = s; a.setTool('sign'); }); await t.idle(100); return [await at(300, 400)]; },
    '⌥ with the Select tool': { mods: 1, path: async () => { await reset('move', { obj: true }); const c = await objCenter(); return go(c, [c[0] + 60, c[1] + 60]); } },
    'a handle': async () => { await reset('move', { obj: true }); await t.eval(() => { const p = window.__ls.doc.pages[0]; window.__ls.selectObject(p, p.objects[0]); }); await t.idle(80); const h = await mid('.sel-box [data-h="se"]'); return go(h, [h[0] + 60, h[1] + 60]); },
    'a toolbar button': async () => { await reset('move'); return [await mid('[data-cmd="zoomIn"]')]; },
    'a tool button': async () => { await reset('move'); return [await mid('.tool[data-tool="heal"]')]; },
    'a button of the inspector': async () => { await reset('move'); await reset('sign'); await t.idle(700); return [await mid('#panel [data-pcmd="panelClose"]')]; }, // (the Sign tool opens the inspector: its close button, w6)
    'Delete in the inspector': async () => { await reset('move', { obj: true }); await t.eval(() => document.getElementById('panel').hidden && window.__ls.run('view.inspector')); await t.idle(400); await t.eval(() => { const p = window.__ls.doc.pages[0]; window.__ls.selectObject(p, p.objects[0]); }); await t.idle(80); return [await mid('#panel [data-pcmd="objDelete"]')]; },
    'Erase in the selection bar': async () => { await reset('marquee'); await m.drag(await at(90, 140), await at(220, 230)); await m.done(); return [await mid('.sel-bar [data-pcmd="delete"]')]; },
    'the rail': async () => { await reset('move'); return [await mid('.nav-btn:not(.pg-step)')]; },
    'the rail, next page': async () => { await reset('move'); return [await t.eval(() => { const r = [...document.querySelectorAll('.nav-btn.pg-step')].at(-1).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })]; },
    'the page box': async () => { await reset('move'); return [await mid('#nav-page-box')]; },
    'a page dragged in the sidebar': { but: 'active', path: async () => { await reset('move'); const a = await t.eval(() => [1, 3].map((i) => { const r = window.__ls.thumbEl(i).querySelector('canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top, r.height]; })); const p = [a[0][0], a[0][1] + 40]; return [p, [p[0] + 3, p[1] + 14], [p[0], a[1][1] + 2], [p[0], a[1][1] + a[1][2] * 0.2]]; } }, // (the press itself is a thumbnail's: the keyboard goes there)
    "the sidebar's edge": async () => { await reset('move'); const r = await mid('#side-grip'); return go(r, [r[0] + 80, r[1]]); },
    "a tab's close button": async () => { await reset('move'); return [await mid('#tabs .tab:nth-child(2) .x')]; },
    'the new tab button': async () => { await reset('move'); return [await mid('.tab-add')]; },
    'a cell of the Organize grid': async () => { await reset('move'); await open('organize.toggle'); return [await t.eval(() => { const p = window.__lsOrganize.cellPoint(3); return [p.x, p.y]; })]; },
    'a button of the Organize grid': async () => { await reset('move'); await open('organize.toggle'); await t.eval(() => window.__lsOrganize.setSel([2])); await t.idle(150); return [await t.eval(() => { const b = [...document.querySelectorAll('.org-bar button:not(:disabled)')].find((b) => /rotate|right/i.test(b.title + b.textContent)), r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })]; },
    'a context click': { mods: 2, path: async () => { await reset('move'); return [await t.eval(() => { const r = window.__ls.thumbEl(1).getBoundingClientRect(); return [r.left + r.width / 2, r.top + 40]; })]; }, quiet: true },
    "a dialog's button": async () => { await reset('move'); await t.eval(() => void window.__ls.features.askText('A name', 'x').catch(() => {})); await t.idle(200); return [await t.eval(() => { const b = [...document.querySelectorAll('.modal-bg button')].find((b) => /cancel/i.test(b.textContent)), r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })]; },
    'the side handle of an open text box': async () => {
      await reset('addtext');
      await m.drag(await at(60, 700), await at(260, 760), [0.5, 1]);
      await t.win.waitForFunction(() => window.__ls.editor.isOpen);
      await t.win.waitForTimeout(200);
      await t.type('some words');
      const h = await t.eval(() => { const r = [...document.querySelectorAll('.text-box .ed-h')].at(-1).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
      return go(h, [h[0] + 70, h[1]]);
    },
    'off the open editor with a Text tool': async () => {
      await reset('addtext');
      await m.drag(await at(60, 760), await at(60, 760), []);
      await t.win.waitForFunction(() => window.__ls.editor.isOpen);
      await t.win.waitForTimeout(150);
      await t.type('kept open');
      return [await at(400, 770)];
    },
  };
  for (const [name, c] of Object.entries(ignored)) {
    const make = c.path || c;
    for (const mode of ['the focus mid-press', 'the focus first', 'focused']) {
      const path = await make(), before = await snap();
      await t.eval(() => (window.__atPress = null));
      await modes[mode](path, c.mods);
      await t.idle(250);
      assert(c.but || (await t.eval(() => !!window.__atPress)) === (mode === 'focused'), `${name}, ${mode}: the press reached the app or not`);
      const after = await snap(), diff = changed(before, after).filter((d) => !d.startsWith(c.but + ':'));
      if (mode === 'focused') assert(diff.length || c.quiet, `${name}: does nothing when the window is focused (the check is empty)`);
      else assert(!diff.length, `${name}, ${mode}: ${diff.join('; ')}`);
      if (after.tabs !== 2) { // (the tab it opened or closed)
        await t.eval(([n, f]) => (n > 2 ? window.__ls.run('closeTab') : window.__ls.openPath(f)), [after.tabs, new URL('../fixtures/invoice.pdf', import.meta.url).pathname]);
        await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc);
        await t.idle();
      }
    }
  }
  console.log('only activate:', Object.keys(ignored).join(', '));

  // ---- the press after it is an ordinary one, at once; a quick one after ⌘Tab too ----
  await reset('addtext');
  await modes['the focus mid-press']([await at(300, 770)]);
  await t.win.waitForTimeout(60); // (a press is taken for the activating one until 50 ms after the focus)
  await raw('mousePressed', await at(300, 770), 1);
  await raw('mouseReleased', await at(300, 770), 0);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 5000 });
  await reset('addtext');
  await focus(false);
  await focus(true);
  await t.win.waitForTimeout(70); // (the button goes down after the focus: not an activating press)
  await raw('mousePressed', await at(300, 770), 1);
  await raw('mouseReleased', await at(300, 770), 0);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 5000 });
  // the release past the last move, the pointer gone out of the window, a blur and focus mid-drag
  await reset('marquee');
  const A = await at(60, 60), e = await m.rect(0, A, [1500, 1000]);
  await focus(false);
  await away(A);
  await focus(true);
  await raw('mouseMoved', [A[0] + 50, A[1] + 50], 1);
  assert(await t.eval(() => !!window.__ls.drag && document.getElementById('viewport').hasPointerCapture(window.__ls.drag.pointerId)), 'the drag holds the pointer');
  await focus(false);
  await focus(true);
  await raw('mouseReleased', [1500, 1000], 0);
  await m.done();
  const s = await m.sel();
  assert(s && m.off(s, e) < 2, 'released outside the window, focus lost and back meanwhile: ' + JSON.stringify({ s, e }));
  const bad = t.errors().filter((l) => !/willReadFrequently/.test(l));
  assert(!bad.length, bad.join('\n'));
  await t.close();
};
