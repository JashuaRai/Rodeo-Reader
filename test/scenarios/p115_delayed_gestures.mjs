// A pointer gesture that has to wait (the page's raster analysis isn't in yet)
// acts on the tab, page and tool it started on, or not at all: a tab switch, a
// tool change or a newer click while it waits drops it; a button released
// meanwhile is replayed as a click, never as a drag. Also: handles that stick out
// of the page (the rotation handle of an object at the top edge) still work.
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

  // 2. ⌥-click released while waiting, same tab: replayed as a click (a duplicate in place, no drag)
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
  assert(s1.objs === s0.objs + 1 && s1.x === 200 && s1.undo === s0.undo + 1 && !s1.drag, 'released click replayed as a click: ' + JSON.stringify({ s0, s1 }));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();

  // 3. still held when the analysis arrives: the drag goes on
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
