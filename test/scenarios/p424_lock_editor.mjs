// The sideways lock and the open text editor: at 166%, the sidebar and the inspector open, a page
// wider than the view. Nothing done in the editor moves the view sideways: a selection drag carried
// 300 px past the view's right edge and back, and the same at the left, held there; a drag past the
// bottom (the view still scrolls down); Shift-arrows and Command-Shift-Right to a line's hidden end; Shift-click;
// Select All; a double and a triple click at the edge. Typing with the caret out of view moves it by
// what shows the caret; with it in view, nothing. With the lock off the browser's own scrolling is as it was.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync, rmSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { assert } from './lib_editboxes.mjs';
import { layout } from './lib_editsel.mjs';

const WORDS = 'resident nursing assessment daily skilled therapy minutes oxygen wound care physician order medication review vital signs pain level diet transfer'.split(' ');
export default async ({ launch }) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  for (let q = 0; q < 3; q++) {
    const p = d.addPage([612, 792]);
    for (let i = 0; i < 46; i++) {
      let s = '';
      for (let k = i * 3; f.widthOfTextAtSize(s + WORDS[k % WORDS.length], 10) < 525; k++) s += WORDS[k % WORDS.length] + ' ';
      p.drawText(s.trim(), { x: 40, y: 730 - i * 13, size: 10, font: f });
    }
  }
  const file = TMP + 'p424.pdf';
  writeFileSync(file, await d.save());
  const userData = TMP + 'profile-p424';
  rmSync(userData, { recursive: true, force: true });
  const t = await launch(file, { userData });
  const m = t.win.mouse, kb = t.win.keyboard, wait = (ms) => t.win.waitForTimeout(ms);
  await t.eval(() => { window.__lsNav.setLock(true); if (!window.__lsSidebar.shown()) window.__ls.run('sidebar.toggle'); });
  await t.tool('text');
  await t.eval(() => { window.__ls.setZoom(1.66); window.__ls.goToPage(1); });
  await t.idle(600);
  await t.click(0, 200, 160);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 15000, polling: 50 });
  await t.idle(900);
  const st = () => t.eval(() => {
    const v = document.getElementById('viewport'), r = v.getBoundingClientRect(), s = getSelection(), c = s.rangeCount && s.getRangeAt(0).getClientRects()[0];
    return { l: v.scrollLeft, t: v.scrollTop, max: v.scrollWidth - v.clientWidth, left: r.left, right: r.left + v.clientWidth, top: r.top, bottom: r.top + v.clientHeight, panel: !document.getElementById('panel').hidden, open: window.__ls.editor.isOpen, text: s.toString(), caret: c && s.isCollapsed ? c.left : null };
  });
  const put = async (l) => { // (the lock off for a moment: the view where the test wants it)
    await t.eval((l) => { const b = document.getElementById('viewport'); window.__ls.lockX = false; b.scrollLeft = l; }, l);
    await wait(300);
    await t.eval(() => { window.__ls.lockX = true; });
  };
  await put(0);
  const s0 = await st();
  assert(s0.open && s0.panel && s0.max > 40, 'setup: the editor and the inspector open, the page wider than the view: ' + JSON.stringify(s0));
  const line = async () => { const l = (await layout(t)).lines[4]; return { y: l.y, x0: l.x0, x1: l.x1, text: l.g.map((c) => c.c).join('') }; };
  const L = await line();

  const still = async (what, l = s0.l) => { await wait(500); const s = await st(); assert(s.l === l, `${what}: the view moved sideways: ${l} to ${s.l}`); return s; };
  const drag = async (toX) => {
    await m.move(L.x0 + 120, L.y);
    await m.down();
    const a = L.x0 + 120;
    for (let i = 1; i <= 12; i++) { await m.move(a + ((toX - a) * i) / 12, L.y); await wait(60); const s = await st(); assert(s.l === s0.l, `drag to ${Math.round(toX)}: moved at ${i}: ${s0.l} to ${s.l}`); }
    await wait(900);
    const held = await st();
    for (let i = 11; i >= 4; i--) await m.move(a + ((toX - a) * i) / 12, L.y);
    await wait(200);
    await m.move(toX, L.y, { steps: 3 });
    await wait(500);
    await m.up();
    return held;
  };
  let s = await drag(s0.right + 300);
  assert(L.text.trim().endsWith(s.text.trim().split('\n').at(-1).slice(-20)) && s.text.trim().length > 40, 'the selection reaches the line\'s end: ' + JSON.stringify([s.text, L.text]));
  await still('a drag past the right edge');
  await wait(700);
  s = await drag(Math.max(2, s0.left - 300));
  assert(L.text.startsWith(s.text.trim().slice(0, 10)) && s.text.length > 5, 'the selection reaches the line\'s start: ' + JSON.stringify([s.text, L.text]));
  await still('a drag past the left edge');
  await wait(700);
  // the same with the view moved to the right end of its range
  await put(99999);
  const r0 = await st();
  assert(r0.l > s0.l, 'setup: at the right end');
  const L2 = await line();
  await m.move(L2.x1 - 100, L2.y);
  await m.down();
  await m.move(r0.left + 20, L2.y, { steps: 10 });
  await m.move(Math.max(2, r0.left - 250), L2.y, { steps: 10 });
  await wait(1200);
  await still('from the right end, a drag past the left edge', r0.l);
  await m.up();
  await put(s0.l);
  await wait(700);
  // keys and clicks
  await m.click(L.x0 + 150, L.y);
  await kb.press('Meta+Shift+ArrowRight');
  await still('Command-Shift-Right');
  for (let i = 0; i < 12; i++) await kb.press('Shift+ArrowRight');
  await still('Shift-arrows');
  await kb.press('Meta+ArrowRight');
  await still('Command-Right');
  await wait(600);
  await m.click(L.x0 + 150, L.y);
  await kb.down('Shift');
  await m.click(s0.right - 4, L.y);
  await kb.up('Shift');
  await still('Shift-click at the edge');
  await wait(600);
  await m.dblclick(s0.right - 6, L.y);
  await still('a double click at the edge');
  await m.click(s0.right - 6, L.y, { clickCount: 3 });
  await still('a triple click at the edge');
  await kb.press('Meta+a');
  await still('Select All');
  // down past the bottom: the view still scrolls down
  await wait(700);
  await m.click(L.x0 + 60, L.y); // (off the selected text: a press there would drag it)
  await wait(700);
  await m.move(L.x0 + 120, L.y);
  await m.down();
  await m.move(L.x0 + 200, s0.bottom - 5, { steps: 6 });
  await m.move(L.x0 + 260, s0.bottom + 20, { steps: 4 });
  await wait(1500);
  s = await still('a drag past the bottom');
  await m.up();
  assert(s.t > s0.t, 'a drag past the bottom scrolls down: ' + [s0.t, s.t]);
  await t.eval((x) => { document.getElementById('viewport').scrollTop = x; }, s0.t);
  await wait(800);
  // typing: at the line's hidden end the caret is brought into view, in view nothing moves
  await m.click(L.x0 + 150, L.y);
  await t.type('ab ');
  await still('typing with the caret in view');
  await kb.press('Meta+ArrowRight');
  const e = await still('Command-Right to the hidden end');
  await kb.press('ArrowLeft'); // (before the space the line wraps at)
  await still('Left');
  await kb.press('Backspace'); // (a letter typed here would wrap the line's last word)
  await wait(800);
  const e2 = await st();
  assert(e.caret > e.right && e2.l > s0.l && e2.caret >= e2.left && e2.caret <= e2.right && e2.right - e2.caret <= 40, 'typing with the caret hidden: shown by the least: ' + JSON.stringify([e, e2]));
  await kb.press('Backspace');
  await wait(600);
  const e3 = await st();
  assert(e3.l === e2.l && e3.caret <= e3.right, 'one more: the caret still shows, nothing moves: ' + JSON.stringify([e2, e3]));
  // the lock off: the browser's own scrolling, as it was
  await t.eval(() => window.__lsNav.setLock(false));
  await t.eval(() => { document.getElementById('viewport').scrollLeft = 0; });
  await wait(300);
  await m.move(L.x0 + 120, L.y + 40);
  await m.down();
  await m.move(s0.right + 200, L.y + 40, { steps: 10 });
  await wait(1200);
  const off = await st();
  await m.up();
  assert(off.l > 0, 'the lock off: a drag past the edge scrolls as before: ' + off.l);
  const errs = t.errors();
  await t.key('Escape');
  await t.close();
  assert(!errs.length, errs.join('\n'));
};
