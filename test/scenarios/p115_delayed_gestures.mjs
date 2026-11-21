// Gestures on a page whose raster analysis isn't in yet (docs/ARCHITECTURE.md
// "Drags and dialogs": one set of waiters, nothing recorded or replayed):
// - a provisional drag (object move, ⌥-copy) waits and starts from where the
//   pointer is when the analysis arrives, if the same pointer still holds the
//   button over the same thing on the same tab and tool; released, tab or tool
//   changed: dropped;
// - a click that needs it (the wand) runs when it arrives, for its own gesture:
//   a newer pointer-down (a Move drag), a dialog or a tool round trip drops it, also
//   while the wand waits for its render after the analysis;
// - a text click keeps what is typed while it waits.
// Also: handles that stick out of the page (the rotation handle of an object at
// the top edge) still work.
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const file = await makeBig(TMP + 'big40.pdf', 40);
  const small = new URL('../fixtures/invoice.pdf', import.meta.url).pathname;
  const t = await launch(file);
  await t.idle();
  await t.eval((p) => window.__ls.openPath(p), small);
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.views.get(window.__ls.current)?.paintedAt);
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(300);
  // an image object on page 1, the file marked saved, and page 1's analysis held
  const setup = () => t.eval(async () => {
    const a = window.__ls, r = await import('./js/render.js');
    const page = a.doc.pages[0];
    if (!page.objects.length) {
      const c = document.createElement('canvas');
      c.width = c.height = 100;
      c.getContext('2d').fillRect(0, 0, 100, 100);
      a.features.addImageObject(c, 80, 80, { page, x: 200, y: 200 });
      await a.mutate(() => {});
    }
    a.savedTop = a.history.stateId;
    a.savedSnap = null;
    a.setTool('move');
    let open;
    r.testGates.info = new Promise((res) => (open = res));
    window.__openGate = () => { r.testGates.info = null; open(); };
    page._raster = undefined;
    page._infoDone = false;
    return { objs: page.objects.length, undo: a.history.undoStack.length, other: a.tabs[1].history.undoStack.length };
  });
  const state = () => t.eval(() => {
    const a = window.__ls, page = a.tabs[0].doc.pages[0];
    const o = page.objects.at(-1);
    return { objs: page.objects.length, x: Math.round(o.x), undo: a.tabs[0] === a.tabs.find((x) => x.doc === a.doc) ? a.history.undoStack.length : a.tabs[0].history.undoStack.length, other: a.tabs[1] === a.tabs.find((x) => x.doc === a.doc) ? a.history.undoStack.length : a.tabs[1].history.undoStack.length, drag: !!a.drag, dirty: [...document.querySelectorAll('.tab')].map((x) => x.classList.contains('dirty')) };
  });
  const objPt = () => t.pt(0, 240, 240);

  // 1. ⌥-click, release, switch tabs, then the analysis arrives: nothing happens anywhere
  let s0 = await setup();
  let c = await objPt();
  await t.win.mouse.move(c.x, c.y);
  await t.win.keyboard.down('Alt');
  await t.win.mouse.down();
  await t.win.mouse.up();
  await t.win.keyboard.up('Alt');
  await t.eval(() => window.__ls.showTab(1));
  await t.win.waitForTimeout(150);
  await t.eval(() => window.__openGate());
  await t.idle(300);
  let s1 = await state();
  assert(s1.objs === s0.objs && s1.undo === s0.undo && s1.other === s0.other && !s1.drag && !s1.dirty.some(Boolean), 'gesture across a tab switch: ' + JSON.stringify({ s0, s1 }));
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(300);

  // 2. ⌥-click released while waiting, same tab: dropped (no copy, no drag, nothing replayed)
  s0 = await setup();
  c = await objPt();
  await t.win.mouse.move(c.x, c.y);
  await t.win.keyboard.down('Alt');
  await t.win.mouse.down();
  await t.win.mouse.up();
  await t.win.keyboard.up('Alt');
  await t.win.mouse.move(c.x + 120, c.y + 40, { steps: 4 }); // moves after the release are not a drag
  await t.eval(() => window.__openGate());
  await t.idle(300);
  s1 = await state();
  assert(s1.objs === s0.objs && s1.x === 200 && s1.undo === s0.undo && !s1.drag, 'released before the analysis: ' + JSON.stringify({ s0, s1 }));

  // 3. still held when the analysis arrives: the drag starts then
  s0 = await setup();
  c = await objPt();
  await t.win.mouse.move(c.x, c.y);
  await t.win.mouse.down();
  await t.win.waitForTimeout(100);
  await t.eval(() => window.__openGate());
  await t.idle(100);
  await t.win.mouse.move(c.x + 30, c.y, { steps: 3 });
  await t.win.mouse.move(c.x + 60, c.y, { steps: 3 });
  await t.win.mouse.up();
  await t.idle();
  s1 = await state();
  assert(s1.objs === s0.objs && s1.x > 200 && s1.undo === s0.undo + 1, 'held drag: ' + JSON.stringify({ s0, s1 }));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();

  // 4. the tool changes while it waits: dropped
  s0 = await setup();
  c = await objPt();
  await t.win.mouse.move(c.x, c.y);
  await t.win.mouse.down();
  await t.eval(() => window.__ls.setTool('lasso'));
  await t.eval(() => window.__openGate());
  await t.idle(100);
  await t.win.mouse.move(c.x + 60, c.y, { steps: 4 });
  await t.win.mouse.up();
  await t.idle();
  s1 = await state();
  assert(s1.objs === s0.objs && s1.x === 200 && s1.undo === s0.undo && !s1.drag && !(await t.eval(() => !!window.__ls.sel)), 'tool change while waiting: ' + JSON.stringify({ s0, s1 }));

  // 4b. ⌘A waiting for the analysis, then a tab switch: no selection anywhere
  await setup();
  await t.eval(() => { window.__ls.setTool('marquee'); window.__ls.run('selectAll'); });
  await t.eval(() => window.__ls.showTab(1));
  await t.eval(() => window.__openGate());
  await t.idle(300);
  const selAll = await t.eval(() => ({ sel: !!window.__ls.sel, other: !!window.__ls.tabs[0].sel }));
  assert(!selAll.sel && !selAll.other, 'select all across a tab switch: ' + JSON.stringify(selAll));
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(300);

  // 6. a wand click waiting for the analysis, then a Move drag on the object: the wand click
  //    never runs; the drag waits too, then starts with the object grabbed at the down
  //    point (main's waitForQueue), so it lands under the pointer
  await setup();
  await t.tool('wand');
  const w0 = await t.pt(0, 120, 130);
  await t.win.mouse.click(w0.x, w0.y);
  await t.tool('move');
  c = await objPt();
  await t.win.mouse.move(c.x, c.y);
  await t.win.mouse.down();
  await t.win.mouse.move(c.x + 30, c.y, { steps: 3 });
  const waiting = await t.eval(() => window.__ls._held().waiting);
  await t.eval(() => window.__openGate());
  await t.idle(100);
  await t.win.mouse.move(c.x + 50, c.y, { steps: 3 });
  await t.win.mouse.up();
  await t.idle();
  const r6 = await t.eval(() => { const a = window.__ls, o = a.doc.pages[0].objects.at(-1); return { sel: !!a.sel, x: o.x, zoom: a.zoom }; });
  assert(waiting && !r6.sel && Math.abs(r6.x - (200 + 50 / r6.zoom)) < 2, 'wand click then a waiting Move drag: ' + JSON.stringify({ waiting, r6 }));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();

  // 7. a cold text click: what is typed while it waits for the analysis goes into the text
  await setup();
  await t.tool('text');
  const tc = await t.pt(0, 120, 704 - 2 * 14.5 + 3);
  await t.win.mouse.click(tc.x, tc.y);
  await t.win.keyboard.type('QQZ', { delay: 20 });
  await t.eval(() => window.__openGate());
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 20000 });
  await t.idle(200);
  const typed = await t.eval(() => document.querySelector('.text-editor').innerText);
  assert(typed.includes('QQZ'), 'cold text click lost typing: ' + typed);
  await t.eval(() => window.__ls.features.commitText());
  await t.idle();
  await t.tool('move');

  // 8. a waiting wand click is dropped by a dialog opening, and by a tool round trip
  for (const how of ['dialog', 'tools']) {
    await setup();
    await t.tool('wand');
    await t.win.mouse.click(w0.x, w0.y);
    if (how === 'dialog') {
      await t.eval(() => window.__ls.run('page.prompt'));
      await t.win.waitForSelector('#modal-root [data-in]', { timeout: 5000 });
    } else {
      await t.key('l');
      await t.key('w');
    }
    await t.eval(() => window.__openGate());
    await t.win.waitForTimeout(400); // (no idle wait: the dialog's command is pending until it closes)
    const r8 = await t.eval(() => !!window.__ls.sel);
    if (how === 'dialog') await t.win.keyboard.press('Escape');
    await t.idle(300);
    const r8b = await t.eval(() => !!window.__ls.sel); // nor after it closed
    assert(!r8 && !r8b, `waiting wand click survived a ${how}`);
  }
  await t.tool('move');

  // 9. the analysis arrives, the wand click waits for its render, a Move drag starts on the
  //    object, then the render arrives: the wand result is dropped (no selection, during the
  //    drag or after), and the drag lands where it was released
  await setup();
  await t.tool('wand');
  await t.eval(async () => {
    const r = await import('./js/render.js');
    let open;
    const gate = new Promise((res) => (open = res));
    window.__workWaiting = false;
    r.testGates.work = () => ((window.__workWaiting = true), gate);
    window.__openWork = () => { r.testGates.work = null; open(); };
  });
  const w9 = await t.pt(0, 570, 770); // (clear of case 7's text object)
  await t.win.mouse.click(w9.x, w9.y);
  await t.eval(() => window.__openGate());
  await t.win.waitForFunction(() => window.__workWaiting, null, { timeout: 10000 });
  await t.tool('move');
  const xs0 = await t.eval(() => window.__ls.doc.pages[0].objects.map((o) => o.x));
  c = await objPt();
  await t.win.mouse.move(c.x, c.y);
  await t.win.mouse.down();
  await t.win.mouse.move(c.x + 30, c.y, { steps: 3 });
  await t.eval(() => window.__openWork());
  await t.win.waitForTimeout(300);
  const r9a = await t.eval(() => ({ sel: !!window.__ls.sel, drag: !!window.__ls.drag }));
  await t.win.mouse.move(c.x + 50, c.y, { steps: 3 });
  await t.win.mouse.up();
  await t.idle();
  // (the object on top under the pointer moved by the drag: case 7's text box covers the image)
  const r9 = await t.eval((xs0) => { const a = window.__ls; return { sel: !!a.sel, dx: a.doc.pages[0].objects.map((o, i) => o.x - xs0[i]), zoom: a.zoom }; }, xs0);
  assert(r9a.drag && !r9a.sel && !r9.sel && r9.dx.filter((d) => Math.abs(d - 50 / r9.zoom) < 2).length === 1 && r9.dx.filter((d) => d).length === 1, 'a late wand render during a newer Move drag: ' + JSON.stringify({ r9a, r9 }));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();

  // 5. the rotation handle of an object at the top edge (outside the page box) rotates it
  await t.eval(() => window.__ls.setTool('move'));
  await t.eval(async () => {
    const a = window.__ls, page = a.doc.pages[0], c = document.createElement('canvas');
    c.width = c.height = 50;
    c.getContext('2d').fillRect(0, 0, 50, 50);
    a.features.addImageObject(c, 60, 30, { page, x: 300, y: 1 });
    await a.mutate(() => {});
    a.selectObject(page, page.objects.at(-1));
    a.scrollToPage(page, false);
  });
  await t.idle(300);
  const h = await t.eval(() => {
    const el = document.querySelector('.sel-box .h.rot'), r = el.getBoundingClientRect(), pr = el.closest('.page').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, outside: r.top + r.height / 2 < pr.top };
  });
  assert(h.outside, 'test setup: the rotation handle should be above the page');
  await t.win.mouse.move(h.x, h.y);
  await t.win.mouse.down();
  await t.win.mouse.move(h.x + 40, h.y + 10, { steps: 4 });
  await t.win.mouse.move(h.x + 80, h.y + 30, { steps: 4 });
  await t.win.mouse.up();
  await t.idle();
  const rot = await t.eval(() => window.__ls.doc.pages[0].objects.at(-1).rot || 0);
  assert(rot > 5, 'rotation handle outside the page did nothing: rot ' + rot);
  const errs = t.errors().filter((e) => !/Warning: /.test(e));
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
