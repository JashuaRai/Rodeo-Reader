// Review round 6 of W5-J (04553b6): from a pointer-down on a page of a list until that pointer is
// up, every key is the list's (its repeats and release too, until the key is up) and commands only
// cancel, in the Organize grid and the sidebar; a cancelled press makes no click (and Find stays
// open under Escape: the integrator's p362). Minors: a cancelled drag leaves the selection; a key
// or blur refuses a Finder drag; the marker is tested itself at every tick. Older: a context menu
// lies wholly inside the window.
import { TMP } from '../tmp.mjs';
import { install, open as openGrid, labeled } from './lib_organize.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const bad = [];
const check = (c, m) => { if (c) return; if (process.env.P334_SOFT) (bad.push(m), console.log('CHECK FAILED: ' + m.slice(0, 300))); else throw new Error(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default async ({ launch }) => {
  const two = await labeled(TMP + 'p334two.pdf', 'Twofile', 2);
  const t = await launch(await labeled(TMP + 'p334-40.pdf', 'Page', 40));
  await t.eval(() => window.__lsGuides?.set(false)); // (exact moves: w5-i's guides would snap them, w6)
  await t.idle();
  await install(t);
  const w = t.win, m = w.mouse, k = w.keyboard, cdp = await w.context().newCDPSession(w);
  const n = () => t.eval(() => window.__ls.doc.pages.length);
  const ids = () => t.eval(() => window.__ls.doc.pages.map((p) => p.id).join());
  const ids0 = await ids();
  const sel = () => t.eval(() => window.__ls.selectedPages().map((p) => window.__ls.doc.pages.indexOf(p) + 1).join());
  const restore = async () => { await t.eval(async (want) => { const a = window.__ls; for (let q = 0; q < 5 && a.doc.pages.map((p) => p.id).join() !== want; q++) await a.commands.undo(); }, ids0); await t.idle(150); };
  const at = (where, i) => t.eval(([where, i]) => { if (where === 'grid') return window.__o.cellPoint(i); const r = window.__ls.thumbEl(i).querySelector('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, [where, i]);
  const state = () => t.eval(() => ({ n: window.__ls.doc.pages.length, tool: window.__ls.tool, open: window.__o.isOpen(), cur: window.__ls.doc.pages.indexOf(window.__ls.current) + 1, find: !!document.querySelector('#find-bar:not([hidden])') }));
  const undoMenu = () => t.app.evaluate(({ Menu, BrowserWindow }) => Menu.getApplicationMenu().items.find((x) => x.label === 'Edit').submenu.items.find((i) => i.label === 'Undo').click(undefined, BrowserWindow.getAllWindows()[0]));

  for (const where of ['grid', 'sidebar']) {
    if (where === 'grid') {
      await openGrid(t);
      await t.eval(() => { window.__o.setAcross(6); window.__o.scroller().scrollTop = 0; window.__o.sync(); });
    } else await t.eval(() => { window.__o.close(); window.__ls.setTool('move'); });
    await t.idle(250);
    const pickFour = async () => { await t.eval((where) => { const a = window.__ls; if (where === 'grid') window.__o.setSel([3]); else { a.setPageSelection([a.doc.pages[3]]); a.goToPage(1); document.getElementById('thumbs').scrollTop = 0; } }, where); await t.idle(150); };
    // a held press: no key does anything, the first one cancels it, the release selects and jumps nowhere
    for (const key of ['Backspace', 'Delete', 'h', 'Escape', 'Meta+a', 'Meta+z', 'Meta+f']) {
      await pickFour();
      const s0 = await state(), p = await at(where, 1);
      await m.move(p.x, p.y);
      await m.down();
      await k.press(key);
      await t.idle(120);
      await m.up();
      await t.idle(200);
      const s1 = await state();
      check(JSON.stringify(s1) === JSON.stringify(s0) && (await sel()) === '4', `${where}: ${key} while page 2 is held: nothing happens, nothing is selected at the release: ` + JSON.stringify({ s0, s1, sel: await sel() }));
      await restore();
      if (where === 'grid' && !(await t.eval(() => window.__o.isOpen()))) await openGrid(t);
    }
    // commands from the menu while a press is held only cancel it
    await pickFour();
    await t.eval(() => window.__ls.run('blankPage'));
    await t.idle(300);
    const withBlank = await n();
    await pickFour();
    let p = await at(where, 3);
    await m.move(p.x, p.y);
    await m.down();
    await undoMenu();
    await t.idle(200);
    const during = await n();
    await m.up();
    await t.idle(200);
    check(withBlank === 41 && during === 41 && (await n()) === 41, `${where}: Edit ▸ Undo while a page is held only cancels: ` + [withBlank, during, await n()]);
    await restore();
    // Find invoked over a held press: the release makes no click, the command only cancelled
    await pickFour();
    const c0 = (await state()).cur; // (in the grid: where the Undo above left it)
    p = await at(where, 1);
    await m.move(p.x, p.y);
    await m.down();
    await t.eval(() => window.__ls.run('search.find'));
    await t.idle(150);
    await m.up();
    await t.idle(250);
    let s = await state();
    check(s.cur === c0 && c0 !== 2 && (await sel()) === '4' && !s.find, `${where}: Find invoked over a held press: no click at the release: ` + JSON.stringify({ s, sel: await sel() }));
    await t.eval(() => window.__ls.run('search.close'));
    // Backspace held through a drag: the first keydown cancels, its repeats do nothing, also once
    // the pointer is up, until the key is up; the next press of it is an ordinary one
    await pickFour();
    p = await at(where, 3);
    const q = await at(where, where === 'grid' ? 0 : 2);
    await m.move(p.x, p.y);
    await m.down();
    await m.move(p.x + 8, p.y - 8, { steps: 3 });
    await m.move(q.x + 14, q.y + 14, { steps: 4 });
    const live = await t.eval((where) => (where === 'grid' ? window.__o.dnd() : window.__lsSidebar.dnd()).dragging, where);
    await k.down('Backspace');
    for (let i = 0; i < 4; i++) await k.down('Backspace');
    await t.idle(150);
    const n1 = await n();
    await m.up();
    for (let i = 0; i < 4; i++) await k.down('Backspace');
    await t.idle(150);
    const n2 = await n();
    await k.up('Backspace');
    check(live && n1 === 40 && n2 === 40 && (await ids()) === ids0, `${where}: Backspace held through a drag deletes nothing, before or after the release: ` + JSON.stringify({ live, n1, n2 }));
    await restore();
    if (where === 'grid') {
      await t.eval(() => window.__o.setSel([3]));
      await k.press('Backspace');
      await t.idle(200);
      check((await n()) === 39, 'grid: a fresh Backspace afterwards deletes the selected page: ' + (await n()));
      await restore();
    }
    // a key that was down before the press keeps its release (Space: the pan key doesn't stick)
    if (where === 'sidebar') {
      await t.eval(() => document.getElementById('viewport').focus());
      await k.down('Space');
      const on = await t.eval(() => window.__ls.spaceDown);
      p = await at(where, 1);
      await m.move(p.x, p.y);
      await m.down();
      await k.down('Space'); // (its repeat)
      await k.up('Space');
      await m.up();
      await t.idle(150);
      check(on && !(await t.eval(() => window.__ls.spaceDown)), 'sidebar: Space held from before the press: its release still arrives');
    }
    // Escape during a drag: the page view's Find stays open (p362), the selection as it was
    await pickFour();
    if (where === 'sidebar') {
      await t.eval(() => { window.__ls.run('search.find'); });
      await t.idle(250);
      await t.eval(() => document.getElementById('viewport').focus());
    }
    p = await at(where, 1);
    await m.move(p.x, p.y);
    await m.down();
    await m.move(p.x + 8, p.y + 8, { steps: 3 });
    await m.move(p.x + 20, p.y + 30, { steps: 3 });
    const d = await t.eval((where) => { const x = where === 'grid' ? window.__o.dnd() : window.__lsSidebar.dnd(); return x.dragging; }, where), selDuring = await sel();
    await k.press('Escape');
    await t.idle(120);
    s = await state();
    await m.up();
    await t.idle(200);
    check(d && selDuring === '4' && (await sel()) === '4' && (where === 'grid' ? s.open : s.find), `${where}: Escape during a drag of an unselected page: the selection as it was, ${where === 'grid' ? 'the grid' : 'Find'} still open: ` + JSON.stringify({ d, selDuring, after: await sel(), s }));
    await t.eval(() => window.__ls.run('search.close'));
    // a drop does select what it moved
    await pickFour();
    p = await at(where, 1);
    const to = await t.eval((where) => { if (where === 'grid') return window.__o.gapPoint(5); const r = window.__ls.thumbEl(3).querySelector('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 8 }; }, where);
    await m.move(p.x, p.y);
    await m.down();
    await m.move(p.x + 8, p.y + 8, { steps: 3 });
    await m.move(to.x, to.y, { steps: 5 });
    await m.up();
    await t.idle(300);
    check((await ids()) !== ids0 && (await t.eval((id) => window.__ls.selectedPages().map((x) => String(x.id)).join() === id, ids0.split(',')[1])), `${where}: a drop of an unselected page moves and selects it: ` + (await sel()));
    await restore();
  }

  // the modifiers go through untouched (the integrator's p369): a thumbnail held, Shift or Control
  // pressed, the thumbnail let go, a placed object dragged, the modifier let go without a move, the
  // release: whoever listens hears both ends, the second while the drag is live, and the object
  // lands at the pointer.
  await t.eval(() => { const a = window.__ls; a.setTool('move'); a.setZoom(1); a.goToPage(1); a.setPageSelection([]); document.getElementById('thumbs').scrollTop = 0; const c = document.createElement('canvas'); c.width = c.height = 60; c.getContext('2d').fillRect(0, 0, 60, 60); a.features.addImageObject(c, 60, 60, { page: a.doc.pages[0], x: 120, y: 200 }); });
  await t.idle(400);
  for (const mod of ['Shift', 'Control']) {
    await t.eval((mod) => {
      const a = window.__ls;
      window.__mods = [];
      window.__off?.();
      const f = (e) => e.key === mod && window.__mods.push([e.type, !!a.drag, window.__lsSidebar.dnd().press != null]);
      for (const ty of ['keydown', 'keyup']) window.addEventListener(ty, f); // (bubbling: after every capture listener)
      window.__off = () => { for (const ty of ['keydown', 'keyup']) window.removeEventListener(ty, f); };
    }, mod);
    const obj = () => t.eval(() => { const o = window.__ls.doc.pages[0].objects[0]; return { x: o.x, y: o.y, w: o.w, h: o.h, n: window.__ls.doc.pages[0].objects.length }; });
    const o0 = await obj(), th = await at('sidebar', 0);
    await m.move(th.x, th.y);
    await m.down();
    await k.down(mod);
    await m.up();
    await t.idle(150);
    if (mod === 'Control') await k.up(mod); // (a press with Control down is a context click on macOS: the object is pressed first, then Control again)
    const c0 = await t.pt(0, o0.x + o0.w / 2, o0.y + o0.h / 2);
    await m.move(c0.x, c0.y);
    await m.down();
    if (mod === 'Control') await k.down(mod);
    await m.move(c0.x + 30, c0.y + 20, { steps: 3 });
    await m.move(c0.x + 80, c0.y + 45, { steps: 3 });
    await t.idle(60);
    await k.up(mod);
    await t.idle(60);
    await m.up();
    await t.idle(250);
    const o1 = await obj(), mods = await t.eval(() => window.__mods);
    const want = mod === 'Shift' ? [['keydown', false, true], ['keyup', true, false]] : [['keydown', false, true], ['keyup', false, false], ['keydown', true, false], ['keyup', true, false]];
    check(JSON.stringify(mods) === JSON.stringify(want), `${mod} pressed while a page is held reaches the others, and its release too (mid-drag): ` + JSON.stringify(mods));
    check(Math.abs(o1.x - o0.x - 80) <= 1.5 && Math.abs(o1.y - o0.y - 45) <= 1.5 && o1.n === o0.n, `${mod}: the dragged object lands at the pointer: ` + JSON.stringify({ o0, o1 }));
  }
  await t.eval(() => window.__off());
  await restore();

  // a Finder drag over the list: a key, or the window's blur, refuses it until it leaves and comes back
  await openGrid(t);
  await t.eval(() => { window.__o.scroller().scrollTop = 0; window.__o.sync(); });
  await t.idle(200);
  const file = (type, p) => cdp.send('Input.dispatchDragEvent', { type, x: p.x, y: p.y, data: { items: [], files: [two], dragOperationsMask: 1 } });
  const fp = await t.eval(() => window.__o.gapPoint(8));
  for (const how of ['a key', 'blur']) {
    await file('dragEnter', fp);
    await file('dragOver', fp);
    const s1 = await t.eval(() => window.__o.dnd().shown);
    if (how === 'a key') await k.press('F6');
    else await t.eval(() => window.dispatchEvent(new Event('blur')));
    await file('dragOver', fp);
    const s2 = await t.eval(() => window.__o.dnd().shown);
    await file('drop', fp);
    await t.idle(500);
    check(s1 === 8 && s2 == null && (await ids()) === ids0, `a Finder drag, ${how}: refused: ` + JSON.stringify({ s1, s2, n: await n() }));
    await restore();
  }
  // a cover over the marker's middle, the pointer still: the marker goes within a tick or two, and comes back
  const a = await at('grid', 1), b = await at('grid', 3);
  await m.move(a.x, a.y);
  await m.down();
  await m.move(a.x + 8, a.y + 8, { steps: 3 });
  await m.move(b.x, b.y, { steps: 4 });
  const vis = () => t.eval(() => !window.__o.dnd().marker.hidden);
  const v0 = await vis();
  await t.eval(() => { const r = window.__o.dnd().marker.getBoundingClientRect(), c = document.createElement('div'); c.id = '__cover'; c.style.cssText = `position:fixed;z-index:90;background:#333;left:${r.left - 5}px;top:${r.top + 5}px;width:14px;height:${r.height - 10}px`; document.body.appendChild(c); });
  await sleep(250);
  const v1 = await vis();
  await t.eval(() => document.getElementById('__cover').remove());
  await sleep(250);
  const v2 = await vis();
  await k.press('Escape');
  await m.up();
  check(v0 && !v1 && v2, 'a still drag: a cover over the marker\'s middle hides it, and it comes back: ' + [v0, v1, v2]);
  await t.idle(150);

  // older: context menus wholly inside a 900 x 600 window
  await w.setViewportSize({ width: 900, height: 600 });
  await t.idle(300);
  const inside = () => t.eval(() => { const x = document.querySelector('.ctx-menu, .org-menu'); if (!x) return null; const r = x.getBoundingClientRect(); return { in: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, items: [...x.children].every((c) => { const q = c.getBoundingClientRect(); return q.bottom <= innerHeight && q.top >= 0; }), r: [r.left, r.top, r.right, r.bottom] }; });
  for (const frac of [[0.2, 0.5], [0.9, 0.95], [0.02, 0.98]]) {
    const pt = await t.eval(([fx, fy]) => { const s = window.__o.scroller(); s.scrollTop = 300; window.__o.sync(); const r = s.getBoundingClientRect(); return { x: r.left + 10 + (r.width - 40) * fx, y: r.top + 5 + (r.height - 12) * fy }; }, frac);
    await m.click(pt.x, pt.y, { button: 'right' });
    await t.idle(100);
    const r = await inside();
    if (r) check(r.in && r.items, 'the grid\'s menu inside the window: ' + JSON.stringify({ pt, r }));
    await k.press('Escape');
    if (!(await t.eval(() => window.__o.isOpen()))) await openGrid(t);
  }
  await t.eval(() => window.__o.close());
  await t.idle(200);
  await t.eval(() => { document.getElementById('thumbs').scrollTop = 0; });
  await t.idle(150);
  const tp = await t.eval(() => { const es = [...document.querySelectorAll('#thumbs .thumb canvas')].map((c) => c.getBoundingClientRect()).filter((r) => r.top < 530 && r.bottom > 480); return { x: es[0].left + es[0].width / 2, y: Math.min(529, es[0].bottom - 6) }; });
  await m.click(tp.x, tp.y, { button: 'right' });
  await t.idle(100);
  const r = await inside();
  check(r && r.in && r.items, 'the sidebar\'s menu inside a 900 x 600 window, every item reachable: ' + JSON.stringify({ tp, r }));
  await m.click(500, 300);
  const e = t.errors();
  await t.close();
  assert(!e.length, 'console errors: ' + e.join('\n'));
  if (bad.length) throw new Error(bad.length + ' checks failed:\n' + bad.join('\n'));
};
