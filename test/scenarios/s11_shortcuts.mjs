// ⌘C / ⌘V / ⌘Z: through the Edit menu items (what the real keys trigger on
// macOS) and as keystrokes into the page. Copies between pages and tabs too.
const root = new URL('../..', import.meta.url).pathname;
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  const menu = async (label) => {
    const info = await t.app.evaluate(({ Menu, BrowserWindow }, label) => {
      const find = (items) => { for (const it of items) { if (it.label === label) return it; const f = it.submenu && find(it.submenu.items); if (f) return f; } };
      const it = find(Menu.getApplicationMenu().items);
      if (!it) return null;
      const w = BrowserWindow.getAllWindows()[0];
      // Copy/Paste/Cut are native roles: macOS sends copy:/paste: to the focused
      // web view, which runs webContents.copy() etc. A hidden window never has
      // focus, so call that directly; custom items (Undo/Redo) click as-is.
      if (it.role) w.webContents[it.role]();
      else it.click(undefined, w, w.webContents);
      return { role: it.role, accel: it.accelerator || null };
    }, label);
    await t.idle(300);
    return info;
  };
  const objs = (p) => t.eval((p) => window.__ls.doc.pages[p].objects.length, p);

  // the menu items carry the standard shortcuts
  const acc = await t.app.evaluate(({ Menu }) => {
    const edit = Menu.getApplicationMenu().items.find((m) => m.label === 'Edit').submenu.items;
    return edit.filter((i) => i.label).map((i) => [i.label, i.role || '', i.accelerator || '']);
  });
  console.log(JSON.stringify(acc));
  const has = (label, role, key) => acc.some(([l, r, a]) => l === label && (role ? r === role : a === key));
  assert(has('Undo', null, 'CmdOrCtrl+Z') && has('Redo', null, 'CmdOrCtrl+Shift+Z'), 'undo/redo shortcuts');
  assert(has('Copy', 'copy') && has('Paste', 'paste') && has('Cut', 'cut'), 'copy/paste roles (⌘C ⌘V ⌘X)');

  // menu path: select heading, Copy, point at page 1 lower area, Paste
  await t.tool('marquee');
  await t.drag(0, [[66, 70], [336, 102]]);
  await menu('Copy');
  const clip = await t.eval(() => window.__ls.testClip);
  assert(clip?.png?.length > 100, 'Copy put an image on the clipboard');
  await t.move(0, 300, 760);
  await menu('Paste');
  assert((await objs(0)) === 1, 'menu Paste added the piece');
  const o = await t.eval(() => { const o = window.__ls.doc.pages[0].objects[0]; return { x: o.x, y: o.y, w: o.w, h: o.h }; });
  assert(Math.abs(o.x + o.w / 2 - 300) < 40 && Math.abs(o.y + o.h / 2 - 760) < 40, 'pasted at the pointer ' + JSON.stringify(o));
  await menu('Undo');
  assert((await objs(0)) === 0, 'menu Undo');
  await menu('Redo');
  assert((await objs(0)) === 1, 'menu Redo');

  // keystroke path
  await t.tool('marquee');
  await t.drag(0, [[60, 455], [600, 480]]); // (no whole line of words in it: one picture, p440)
  await t.key('Meta+c');
  await t.move(0, 300, 300);
  await t.key('Meta+v');
  assert((await objs(0)) === 2, '⌘V pasted');
  await t.key('Meta+v');
  assert((await objs(0)) === 3, '⌘V again pastes another copy');
  await t.key('Meta+z');
  assert((await objs(0)) === 2, '⌘Z undoes exactly one step');
  await t.key('Meta+z');
  assert((await objs(0)) === 1, '⌘Z again');
  await t.key('Meta+Shift+z');
  assert((await objs(0)) === 2, '⇧⌘Z redoes');

  // ⌘X removes from the page and ⌘V puts it back elsewhere
  await t.tool('move');
  await t.click(0, 300, 300);
  await t.key('Meta+x');
  assert((await objs(0)) === 1, '⌘X cut the object');
  await t.move(0, 300, 640);
  await t.key('Meta+v');
  assert((await objs(0)) === 2, '⌘V after cut');

  // paste into another page, and into another tab
  await t.eval(() => { const a = window.__ls; a.current = a.doc.pages[1]; a.run('zoomFit'); });
  await t.idle(600);
  await t.move(1, 300, 400);
  await t.key('Meta+v');
  assert((await objs(1)) === 1, '⌘V on page 2');
  await t.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('open-path', p), root + 'test/fixtures/clean_mixed.pdf');
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc.name.startsWith('clean_mixed'), null, { timeout: 30000 });
  await t.idle(800);
  await t.move(0, 300, 700);
  await t.key('Meta+v');
  assert((await objs(0)) === 1, '⌘V into the other tab');
  await t.key('Meta+z');
  assert((await objs(0)) === 0, '⌘Z in the other tab');
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(400);
  assert((await t.eval(() => window.__ls.doc.pages[1].objects.length)) === 1, "other tab's undo left this file alone");

  // the Paste button in the top bar pastes into the middle of the view
  const total = () => t.eval(() => window.__ls.doc.pages.reduce((n, p) => n + p.objects.length, 0));
  const before = await total();
  await t.eval(() => document.querySelector('[data-cmd=paste]').click());
  await t.idle(500);
  assert((await total()) === before + 1, 'Paste button pasted');
  // the real system clipboard was never written by this run
  const errs = t.errors();
  if (errs.length) console.log(errs.join('\n'));
  assert(!errs.some((l) => /pageerror/.test(l)), 'no page errors');
  console.log('s11 ok');
};
