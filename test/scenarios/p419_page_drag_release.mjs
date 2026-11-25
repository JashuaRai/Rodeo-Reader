// The end of a page drag, in the page list and in Organize, when the release comes behind a move with
// no button down or a lost capture (as p418):
// 1. the capture is lost and the button comes up over another control: the drag is over, its timer
//    gone; a later release over the list moves nothing. (Before: it stayed live and moved the page.)
// 4. a key between a move with no button down and its release cancels, as before it. (Before: the list no
//    longer held the keyboard: Escape in the page list cancelled nothing, Delete in Organize deleted.)
//    The list holds the keyboard until that release, or until it is known not to come.
// 5. the release is the drag's last point: the pages go where it lies, over a boundary its last move
//    with the button down had not crossed or back over one it had. (Before: into that move's gap.)
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { assert } from './lib_editboxes.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const doc = await PDFDocument.create(), f = await doc.embedFont(StandardFonts.Helvetica);
  for (let k = 0; k < 3; k++) doc.addPage([612, 792]).drawText(`Made up page ${k + 1}`, { x: 60, y: 600, size: 14, font: f });
  const src = TMP + 'p419.pdf';
  writeFileSync(src, await doc.save());
  const t = await launch(src, { userData: TMP + 'profile-p419' });
  const { mouse } = t.win, cdp = (t.cdp = await t.win.context().newCDPSession(t.win)), bad = [];
  const check = (ok, what) => { if (!ok) (bad.push(what), console.log('NOT: ' + what)); };
  const order = () => t.eval(() => window.__ls.doc.pages.map((p) => p.index).join(''));
  const state = (where) => t.eval((where) => { const d = where === 'list' ? window.__lsSidebar.dnd() : window.__lsOrganize.dnd(); return { live: d.dragging, badge: !!document.querySelector('.pd-badge'), held: window.__ls.pageHold() }; }, where);
  const stale = (x, y) => cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0, pointerType: 'mouse' });

  for (const where of ['list', 'grid']) {
    if (where === 'grid') (await t.eval(() => window.__ls.run('organize.toggle')), await t.win.waitForFunction(() => document.querySelectorAll('.org-cell').length === 3), await t.idle(600));
    const scroller = where === 'list' ? '#thumbs' : await t.eval(() => '.' + window.__lsOrganize.dnd().o.scroller.className.split(' ')[0]);
    const cells = await t.eval((s) => [...document.querySelectorAll(s)].map((e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; }).sort((a, b) => a.y - b.y || a.x - b.x), where === 'list' ? '#thumbs .thumb' : '.org-cell');
    assert(cells.length === 3, 'three pages in the ' + where);
    // a point of cell k, `f` of its length past its middle along the order
    const at = (k, f) => (where === 'list' ? { x: cells[k].x, y: cells[k].y + cells[k].h * f } : { x: cells[k].x + cells[k].w * f, y: cells[k].y });
    const reset = async () => { await mouse.up(); await t.idle(400); await t.eval(() => { while (window.__ls.history.undoStack.length) window.__ls.history.undo(); }); await t.idle(400); assert((await order()) === '012', 'the order is back'); };
    // page 1 held over page 2, at f
    const start = async (f) => {
      await mouse.move(cells[0].x, cells[0].y);
      await mouse.down();
      for (const g of [-0.3, f]) (await mouse.move(at(1, g).x, at(1, g).y, { steps: 4 }), await t.win.waitForTimeout(30));
      assert((await state(where)).live, where + ': a page drag');
    };
    const other = await t.eval(() => { const r = document.getElementById('status-pos').parentElement.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    const outside = await t.eval(([s, p]) => !document.elementFromPoint(p.x, p.y)?.closest(s), [scroller, other]);
    assert(outside, 'another control to release over');

    // 1
    await start(0.4);
    await t.eval((s) => document.querySelector(s).releasePointerCapture(1), scroller);
    await mouse.move(other.x, other.y);
    await mouse.up();
    await t.win.waitForTimeout(30);
    let s = await state(where);
    check(!s.live && !s.badge && !s.held, `1 ${where}: released over another control, the drag is over: ${JSON.stringify(s)}`);
    await mouse.down();
    await mouse.move(at(2, 0.4).x, at(2, 0.4).y);
    await mouse.up();
    await t.idle(400);
    check((await order()) === '012', `1 ${where}: a later release over the pages moves nothing: ${await order()}`);
    await reset();

    // 4
    for (const [key, code] of [['Escape', 27], ['Delete', 46]]) {
      await start(0.4);
      const p = at(1, 0.4), up = { x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse' };
      const k = { key, code: key, windowsVirtualKeyCode: code };
      await Promise.all([stale(p.x, p.y), cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k }), cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...up }), cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...k })]);
      await t.idle(400);
      s = await state(where);
      check((await order()) === '012', `4 ${where}: ${key} behind a stale move cancels: ${await order()}`);
      check(!s.live && !s.held, `4 ${where}: ${key}, over: ${JSON.stringify(s)}`);
      if (where === 'grid') check(await t.eval(() => window.__lsOrganize.dnd().o.scroller.isConnected && document.querySelectorAll('.org-cell').length === 3), `4 grid: ${key} only cancels`);
      await reset();
    }
    // no release behind the move, or behind a lost capture (then the pointer stays still): let go in time
    for (const how of ['move', 'capture']) {
      await start(0.4);
      const p = at(1, 0.4);
      if (how === 'move') await stale(p.x, p.y);
      else {
        // (the capture taken by another element: its loss is told before that pointer's next event, a move)
        await t.eval((q) => document.querySelector(q).releasePointerCapture(1), scroller);
        await mouse.move(p.x + 1, p.y);
      }
      s = await state(where);
      check(s.live && s.held, `4 ${where}: still held right behind a ${how}: ${JSON.stringify(s)}`);
      await t.win.waitForTimeout(400);
      s = await state(where);
      check(!s.live && !s.held, `4 ${where}: let go when no release follows the ${how}: ${JSON.stringify(s)}`);
      await reset();
    }

    // 5
    for (const [from, to, want] of [[-0.3, 0.4, '102'], [0.4, -0.3, '012']]) {
      await start(from);
      await t.upLate(at(1, to).x, at(1, to).y);
      await t.idle(400);
      check((await order()) === want, `5 ${where}: released at ${to} after a last move at ${from}: ${await order()}, wanted ${want}`);
      await reset();
    }
    // (off the pages: nothing moves)
    await start(0.4);
    await t.eval(([s, where]) => {
      const scroller = document.querySelector(s);
      const drag = where === 'list' ? window.__lsSidebar.dnd() : window.__lsOrganize.dnd();
      scroller.releasePointerCapture(1);
      window.addEventListener('pointerup', (e) => {
        window.outsideRelease = { x: e.clientX, y: e.clientY, outside: !scroller.contains(e.target), live: drag.dragging, held: window.__ls.pageHold() };
      }, { once: true, capture: true });
    }, [scroller, where]);
    await t.upLate(other.x, other.y);
    const release = await t.eval(() => window.outsideRelease);
    check(release?.outside && Math.hypot(release.x - other.x, release.y - other.y) < 1 && !release.live && !release.held,
      `5 ${where}: actual outside release ends the drag immediately: ${JSON.stringify(release)}`);
    await t.idle(400);
    check((await order()) === '012' && !(await state(where)).live, `5 ${where}: released off the pages: ${await order()}`);
    await reset();
  }
  await t.close();
  assert(!bad.length, bad.join('\n'));
};
