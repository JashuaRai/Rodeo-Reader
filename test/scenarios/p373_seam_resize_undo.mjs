// W6 seam: i-edit2's width handles on the open editor with fix/big-boxes' own Undo steps: a box of
// fixed lines (typed) narrowed by its side handle wraps; one ⌘Z in the editor gives the fixed box
// back (its width, its lines, no wrap), ⇧⌘Z the narrowed one; text typed before and after each is
// a step of its own; a drag that doesn't move and one cancelled by Escape leave no step.
import { assert } from './lib_editboxes.mjs';

export default async ({ launch }) => {
  const fails = [];
  const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${msg}`); if (!ok) fails.push(msg); };
  const t = await launch('test/fixtures/clean_mixed.pdf');
  await t.eval(() => window.__lsGuides.set(false));
  await t.tool('addtext');
  await t.click(0, 200, 650);
  await t.type('One two three four five six seven');
  const st = () => t.eval(() => { const a = window.__ls.editor.active, r = a.el.getBoundingClientRect(); return { wrap: !!a.obj.wrap, w: Math.round(r.width), h: Math.round(r.height), text: a.el.innerText.replace(/\s+/g, ' ').trim(), css: a.el.style.whiteSpace }; });
  const same = (a, b) => a.wrap === b.wrap && Math.abs(a.w - b.w) <= 1 && Math.abs(a.h - b.h) <= 1 && a.text === b.text && a.css === b.css;
  const handle = () => t.eval(() => { const r = document.querySelector('.text-box .ed-h.e').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const drag = async (dx, esc = false) => {
    const h = await handle();
    await t.win.mouse.move(h.x, h.y);
    await t.win.mouse.down();
    if (dx) await t.win.mouse.move(h.x + dx, h.y, { steps: 6 });
    if (esc) await t.win.keyboard.press('Escape');
    await t.win.mouse.up();
    await t.idle(250);
  };
  const s0 = await st();
  check(!s0.wrap, 'a typed box of fixed lines: ' + JSON.stringify(s0));
  await drag(0);
  check(same(await st(), s0), 'a press on the handle without a move changes nothing');
  await drag(-90, true);
  assert(await t.eval(() => window.__ls.editor.isOpen), 'the editor stays open through a cancelled width drag');
  check(same(await st(), s0), 'Escape in the drag: as before: ' + JSON.stringify(await st()));
  await drag(-90);
  const s1 = await st();
  check(s1.wrap && s1.w < s0.w - 60 && s1.h > s0.h + 5 && s1.text === s0.text, 'narrowed: it wraps: ' + JSON.stringify(s1));
  await t.key('Meta+z');
  check(same(await st(), s0), 'one Undo: the fixed box again: ' + JSON.stringify([s0, await st()]));
  await t.key('Meta+Shift+z');
  check(same(await st(), s1), 'Redo: narrowed again: ' + JSON.stringify([s1, await st()]));
  await t.key('Meta+ArrowDown');
  await t.type(' eight');
  const s2 = await st();
  check(/seven eight$/.test(s2.text), 'typing goes on: ' + s2.text);
  await t.key('Meta+z');
  check(same(await st(), s1), 'Undo takes the typing only: ' + JSON.stringify(await st()));
  await t.key('Meta+z');
  check(same(await st(), s0), 'Undo then takes the width: ' + JSON.stringify(await st()));
  await t.key('Escape');
  await t.idle(300);
  const o = await t.eval(() => window.__ls.doc.pages[0].objects.filter((o) => o.kind === 'text').map((o) => ({ wrap: !!o.wrap, n: o.lines.length })));
  check(o.length === 1 && !o[0].wrap && o[0].n === 1, 'committed as the fixed box: ' + JSON.stringify(o));
  const errs = t.errors();
  check(!errs.length, 'no errors: ' + errs.join(' ').slice(0, 200));
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p373 ok');
};
