// Real input: a move still queued when the button comes up reaches the page with no button down (and
// the capture lost), right before the release. Every kind of drag lands there as with a clean release:
// Rectangle, Lasso, moving the selection, a text box by its outline (with Shift too), its side handle,
// the open editor's side handle, drawing an Add Text box, a page in Organize and in the page list. A
// move with no button and no release behind it (another app took the release) still cancels.
// (Before: each was undone at the release.)
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { assert } from './lib_editboxes.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const doc = await PDFDocument.create(), f = await doc.embedFont(StandardFonts.Helvetica);
  for (let k = 0; k < 3; k++) {
    const p = doc.addPage([612, 792]);
    for (let i = 0; i < 6; i++) p.drawText(`Made up line number ${i} of a paragraph on page ${k + 1}`, { x: 60, y: 600 - i * 15, size: 11, font: f });
  }
  const src = TMP + 'p418.pdf';
  writeFileSync(src, await doc.save());
  const t = await launch(src, { userData: TMP + 'profile-p418' });
  const go = async (pts, shift, release = true) => {
    if (shift) (await t.win.keyboard.down('Shift'), (t.heldMods = 8));
    await t.win.mouse.move(pts[0].x, pts[0].y);
    await t.win.mouse.down();
    for (const q of pts.slice(1)) (await t.win.mouse.move(q.x, q.y, { steps: 4 }), await t.win.waitForTimeout(30));
    const e = pts.at(-1);
    if (release) await t.upLate(e.x, e.y);
    if (shift) (await t.win.keyboard.up('Shift'), (t.heldMods = 0));
    await t.idle(300);
  };
  const P = (x, y) => t.pt(0, x, y), units = async (...q) => Promise.all(q.map((p) => P(...p)));
  const objs = () => t.eval(() => window.__ls.doc.pages[0].objects.map((o) => ({ kind: o.kind, x: Math.round(o.x), y: Math.round(o.y), w: Math.round(o.w), wrap: o.wrap })));
  const sel = () => t.eval(() => !!window.__ls.sel);
  const reset = async (tool) => { await t.eval((tool) => { const a = window.__ls; a.run('deselect'); a.selectObject?.(null); while (a.history.undoStack.length) a.history.undo(); a.setTool(tool); a.features.refresh(a.doc.pages[0]); }, tool); await t.idle(400); };

  await t.tool('marquee');
  await go(await units([50, 165], [200, 180], [320, 210]));
  assert(await sel(), 'Rectangle: a selection');
  await go(await units([150, 185], [160, 300], [180, 400]));
  assert((await objs()).some((o) => o.kind === 'text' && o.y > 350), 'the selection moved: ' + JSON.stringify(await objs()));
  await reset('lasso');
  await go(await units([50, 165], [180, 160], [320, 170], [320, 205], [180, 212], [50, 205], [48, 170]));
  assert(await sel(), 'Lasso: a selection');

  // a text box by its outline, with Shift, by its side handle
  await reset('text');
  await t.win.waitForFunction(() => window.__ls.blockGrabs);
  await t.move(0, 120, 210);
  await t.idle(400);
  const top = () => t.eval(() => { const a = window.__ls, p = a.doc.pages[0], v = a.views.get(p), o = p.objects[0], b = o ? { x: o.x, y: o.y } : { x: 60, y: 180 }, out = []; for (let y = b.y - 9; y < b.y + 8; y += 0.5) if (a.blockGrabs(v, { x: b.x + 40, y })) out.push(y); return out.length ? [b.x + 40, out[out.length >> 1]] : null; });
  let o0 = null;
  for (const shift of [false, true]) {
    const at = await top();
    assert(at, 'an outline to press');
    await go(await units(at, [at[0] + 30, at[1] + 40], [at[0] + 60, at[1] + 90]), shift);
    const o = (await objs())[0];
    assert(o && (!o0 || o.y > o0.y + 40 || o.x > o0.x + 40), `the box moved${shift ? ' with Shift' : ''}: ` + JSON.stringify([o0, o]));
    o0 = o;
  }
  const handle = (s) => t.eval((s) => { const e = [...document.querySelectorAll(s)].find((x) => x.getBoundingClientRect().width); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, s);
  let h = await handle('.bm-h.e');
  assert(h, 'a side handle');
  await go([h, { x: h.x - 40, y: h.y }, { x: h.x - 90, y: h.y }]);
  const o1 = (await objs())[0];
  assert(o1.wrap && o1.w < o0.w - 40, 'the side handle: ' + JSON.stringify([o0, o1]));
  // the open editor's side handle
  await t.eval(() => { const a = window.__ls, p = a.doc.pages[0]; a.blockClear?.(); return a.features && a.editor; });
  await t.click(0, o1.x + 20, o1.y + 10);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 8000 });
  await t.idle(200);
  h = await handle('.ed-h.e');
  const w0 = await t.eval(() => window.__ls.editor.active.obj.wrap);
  await go([h, { x: h.x + 30, y: h.y }, { x: h.x + 70, y: h.y }]);
  assert((await t.eval(() => window.__ls.editor.active.obj.wrap)) > w0 + 30, "the open editor's side handle");
  await t.key('Escape');
  // an Add Text box drawn out
  await reset('addtext');
  await go(await units([100, 500], [200, 520], [300, 540]));
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 8000 });
  assert((await t.eval(() => window.__ls.editor.active.obj.wrap)) > 150, 'an Add Text box of the drawn width');
  await t.key('Escape');
  // released where the window never hears of it: cancelled
  await reset('marquee');
  await go(await units([50, 165], [200, 180], [320, 210]), false, false);
  t.cdp ||= await t.win.context().newCDPSession(t.win);
  const q = await P(320, 210);
  await t.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: q.x + 2, y: q.y, button: 'none', buttons: 0 });
  await t.win.waitForTimeout(500);
  assert(!(await t.eval(() => !!window.__ls.drag)) && !(await sel()), 'a release never seen still cancels');
  await t.win.mouse.up();
  // a page in the page list, in Organize
  const order = () => t.eval(() => window.__ls.doc.pages.map((p) => p.index).join(''));
  await reset('move');
  const list = await t.eval(() => [...document.querySelectorAll('#thumbs .thumb')].map((e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, h: r.height }; }));
  assert(list.length === 3 && list[0].h, 'the page list');
  await go([list[0], { x: list[0].x, y: list[1].y - 20 }, { x: list[0].x, y: list[1].y + list[1].h * 0.45 }]);
  assert((await order()) === '102', 'a page in the list: ' + (await order()));
  await t.eval(() => window.__ls.run('organize.toggle'));
  await t.idle(800);
  const cells = await t.eval(() => [...document.querySelectorAll('.org-cell')].map((e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width }; }).sort((a, b) => a.y - b.y || a.x - b.x));
  await go([cells[0], { x: cells[1].x, y: cells[0].y }, { x: cells[1].x + cells[1].w * 0.4, y: cells[0].y }]);
  assert((await order()) === '012', 'a page in Organize: ' + (await order()));
  await t.close();
};
