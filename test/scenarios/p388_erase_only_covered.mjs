// An erase, lift, move, copy or brush stroke bakes only the objects whose painted pixels the
// selection's own mask covers: one merely inside the mask's bounding box, or whose box only overlaps
// a baked one's, stays exactly as it is and keeps its text in the saved file.
// (Before: a lasso whose bounding box reached over a typed note turned the note into a picture.)
import { TMP } from '../tmp.mjs';
import { makeMixed } from './lib_dragmatrix.mjs';
import { mouse } from './lib_marquee.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch(await makeMixed(2)), m = await mouse(t);
  await m.zoom(1);
  await t.tool('addtext');
  await t.click(0, 433, 245);
  await t.type('CANARY NOTE 47');
  await t.key('Escape');
  await t.key('Escape');
  await t.idle();
  const obj = () => t.eval(() => { const p = window.__ls.doc.pages[0]; return { objs: p.objects.map((o) => JSON.stringify([o.id, o.kind, o.ax ?? o.x, o.y, o.w, o.h, o.kind === 'text' ? o.lines : 0])), layers: p.layers.length }; });
  const note = await t.eval(() => { const o = window.__ls.doc.pages[0].objects[0]; return { x: o.x, y: o.y, w: o.w, h: o.h }; });
  const s0 = await obj();
  const lasso = async (pts) => {
    await m.fresh('lasso');
    await m.path(await Promise.all(pts.map((p) => m.client(0, ...p))));
    await m.done();
    return m.sel();
  };
  const TRI = [[310, 165], [490, 165], [310, 275], [310, 166]]; // (its bounding box reaches over the note, its area doesn't)
  const back = async () => { await t.eval(() => { const a = window.__ls; a.run('deselect'); while (a.history.undoStack.length > 1) a.history.undo(); a.setTool('lasso'); }); await t.idle(); };
  const texts = async (file) => {
    await t.save(file);
    await t.eval((f) => window.__ls.openPath(f), file);
    await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc === window.__ls.tabs[1].doc);
    const s = await t.eval(async () => (await window.__ls.doc.pages[0].pdfPage.getTextContent()).items.map((i) => i.str).join(' '));
    await t.eval(() => window.__ls.run('closeTab'));
    await t.win.waitForFunction(() => window.__ls.tabs.length === 1 && window.__ls.doc);
    await t.idle();
    return s;
  };
  for (const act of ['erase', 'float', 'move', 'copy drag', 'copy']) {
    const s = await lasso(TRI);
    assert(s && s.x + s.w > note.x + 20 && s.y + s.h > note.y, 'setup: its bounding box is over the note: ' + JSON.stringify({ s, note }));
    if (act === 'erase') await t.win.keyboard.press('Backspace');
    if (act === 'copy') await t.win.keyboard.press('Meta+c');
    if (act === 'float') await t.eval(async () => void (await window.__ls.liftSelection(false)));
    if (act === 'move' || act === 'copy drag') {
      const a = await m.client(0, 335, 190), b = [a[0] - 120, a[1] + 300];
      await m.drag(a, b, [0.3, 0.6, 1], act === 'move' ? 0 : 1);
    }
    await t.idle(300);
    const s1 = await obj();
    assert(s1.objs[0] === s0.objs[0], `${act}: the note changed: ${s1.objs[0]} was ${s0.objs[0]}`);
    assert(act === 'copy' || s1.layers + s1.objs.length > s0.layers + s0.objs.length, `${act}: did something`);
    if (act === 'erase' || act === 'move') {
      const s = await texts(`${TMP}p388_${act}.pdf`);
      assert(s.includes('CANARY NOTE 47'), `${act}: its text is gone from the saved file: ${s}`);
    }
    await back();
  }
  // a marquee between its lines of ink (the box, not a pixel of it): stays; over its ink: baked, and gone from there
  await m.fresh('marquee');
  await m.drag(await m.client(0, note.x + note.w + 2, note.y - 20), await m.client(0, note.x + note.w + 60, note.y + note.h + 20));
  await m.done();
  await t.win.keyboard.press('Backspace');
  await t.idle(200);
  assert((await obj()).objs[0] === s0.objs[0], 'beside it: unchanged');
  await back();
  await m.fresh('marquee');
  await m.drag(await m.client(0, note.x - 4, note.y - 4), await m.client(0, note.x + note.w / 2, note.y + note.h + 4));
  await m.done();
  await t.win.keyboard.press('Backspace');
  await t.idle(200);
  const s2 = await obj(), ink = await t.eval(async (n) => {
    const R = await import('./js/render.js'), c = await R.areaRegion(window.__ls.doc.pages[0], n, 2, { objects: true }), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const dark = [0, 0];
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (d[(y * c.width + x) * 4] < 128) dark[x < c.width / 2 - 2 ? 0 : 1]++;
    return dark;
  }, note);
  assert(!s2.objs.length && ink[0] === 0 && ink[1] > 20, 'over its ink: erased there, the rest left: ' + JSON.stringify({ s2, ink }));
  await back();
  // stacking: what lies under a baked object, its pixels overlapping, is baked with it; a box that only overlaps isn't
  const img = (x, y, w, h, hole) => t.eval(async ([x, y, w, h, hole]) => {
    const a = window.__ls, c = document.createElement('canvas');
    c.width = w * 2;
    c.height = h * 2;
    const g = c.getContext('2d');
    g.fillStyle = hole ? '#c00' : '#06c';
    g.fillRect(0, 0, w * 2, hole ? 20 : h * 2); // (hole: ink along its top only)
    await a.features.addImageObject(c, w, h, { page: a.doc.pages[0], x, y });
    // (exactly there: a new image may be put clear of the others)
    const p = a.doc.pages[0], id = p.objects.at(-1).id;
    p.objects = p.objects.map((o) => (o.id === id ? { ...o, x, y } : o));
    a.views.get(p).syncObjects();
    return id;
  }, [x, y, w, h, hole]);
  const under = await img(100, 504, 60, 60), clear = await img(250, 540, 60, 40), top = await img(80, 490, 250, 80, true); // (top's ink: y 490 to 500 and its box over all of them)
  const under2 = await img(90, 485, 20, 10); // above top, its ink over top's
  await t.eval(() => window.__ls.selectObject(null));
  await m.fresh('marquee');
  await m.drag(await m.client(0, 300, 478), await m.client(0, 328, 498));
  await m.done();
  await t.win.keyboard.press('Backspace');
  await t.idle(200);
  const ids = await t.eval(() => window.__ls.doc.pages[0].objects.map((o) => o.id));
  assert(!ids.includes(top) && ids.includes(clear) && ids.includes(under) && ids.includes(under2), 'stacking: only the covered one is baked: ' + JSON.stringify({ ids, under, clear, top, under2 }));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  await m.fresh('marquee');
  await m.drag(await m.client(0, 80, 476), await m.client(0, 98, 489)); // (the small one's ink only, top's under it)
  await m.done();
  await t.win.keyboard.press('Backspace');
  await t.idle(200);
  const ids2 = await t.eval(() => window.__ls.doc.pages[0].objects.map((o) => o.id));
  assert(!ids2.includes(under2) && !ids2.includes(top) && ids2.includes(clear) && ids2.includes(under), 'stacking: the covered one and the one under it: ' + JSON.stringify(ids2));
  const bad = t.errors().filter((l) => !/willReadFrequently/.test(l));
  assert(!bad.length, bad.join('\n'));
  await t.close();
};
