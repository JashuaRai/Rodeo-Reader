// Review round 1 of W4-H, one check per finding (each failed on 10c64ba): the outline pick
// never takes a click the Text tool would open (a note's 3 px margin), its keys do nothing
// under a dialog or once a press lands anywhere else (the gutter), and no hover is left
// over a deleted block or around an open editor; blank space inside a box opens that
// block; a click places the caret where it was and keys typed at once go there; lines a
// Text click recognized on an image file get boxes; models of pages that left the view
// are let go, also when their read finished after they left; the setting follows another
// window's change.
import { assert, near, boxesOf, showPage, clickOpens, rects } from './lib_editboxes.mjs';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';

const P = 1;
const state = (t) => t.eval((i) => ({ layers: window.__ls.doc.pages[i].layers.length, objs: window.__ls.doc.pages[i].objects.length, undo: window.__ls.history.undoStack.length }), P);
const hoverShown = (t) => t.eval(() => [...document.querySelectorAll('.text-hover')].some((e) => !e.hidden && e.isConnected));

export default async ({ launch }) => {
  let t = await launch('test/fixtures/clean_mixed.pdf');
  await t.tool('text');
  const orig = await showPage(t, P);
  const z = await t.eval(() => window.__ls.zoom);
  const para = orig.find((b) => b.kind === 'text' && b.h > 60);
  const edge = { x: para.x - 3 / z, y: para.y + para.h / 2 };
  const s0 = await state(t);

  // finding 2: Backspace with a dialog open does nothing to the picked block
  await t.click(P, edge.x, edge.y);
  assert(await t.eval(() => !!window.__lsEditBoxes.picked()), 'setup: the block is picked');
  await t.eval(() => window.__ls.run('combine.open'));
  await t.win.waitForSelector('.modal-bg', { timeout: 5000 });
  await t.win.keyboard.press('Backspace');
  await t.win.keyboard.press('Delete');
  await t.win.keyboard.press('Escape');
  await t.idle(300);
  assert(JSON.stringify(await state(t)) === JSON.stringify(s0) && !(await t.eval(() => window.__lsEditBoxes.picked())), 'a dialog: Backspace left the block alone, the pick is gone');

  // finding 4: a press in the gutter lets the pick go
  await t.click(P, edge.x, edge.y);
  const g = await t.eval((i) => { const c = window.__ls.toClient(i, 0, 100), r = document.getElementById('viewport').getBoundingClientRect(); return { x: Math.max(r.left + 4, c.x - 14), y: c.y }; }, P);
  await t.win.mouse.click(g.x, g.y);
  await t.idle(200);
  await t.win.keyboard.press('Backspace');
  await t.idle(300);
  assert(JSON.stringify(await state(t)) === JSON.stringify(s0), 'gutter press then Backspace: nothing removed');

  // finding 6: Delete on a picked block leaves no hover; an open editor has none around it
  await t.click(P, edge.x, edge.y);
  const lines = await t.eval((i) => window.__lsEditBoxes.lines(i), P);
  const l1 = lines.find((l) => l.y >= para.y - 0.1 && l.y + l.h <= para.y + para.h + 0.1);
  await t.move(P, l1.x + 40, l1.y + l1.h / 2);
  await t.win.waitForTimeout(300);
  assert(await hoverShown(t), 'setup: the hover shows over the paragraph');
  await t.win.keyboard.press('Delete');
  await t.idle(300);
  assert((await state(t)).undo === s0.undo + 1, 'setup: Delete removed the block');
  assert(!(await hoverShown(t)), 'after Delete: no hover outline on the blank paper');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);
  await t.move(P, l1.x + 40, l1.y + l1.h / 2);
  await t.win.waitForTimeout(300);
  await t.win.mouse.down();
  await t.win.mouse.up();
  await t.idle(300);
  assert(await t.eval(() => !!window.__ls.editor.active), 'setup: the editor is open');
  assert(!(await hoverShown(t)), 'an open editor: no hover outline around it');
  await t.key('Escape');

  // finding 9: blank space inside a box opens that block; finding 15: the caret is at the click
  const now = await boxesOf(t, P);
  const multi = now.filter((b) => b.kind === 'text' && b.ids?.length > 1);
  let tried = 0;
  for (const b of multi) {
    const L = (await t.eval((i) => window.__lsEditBoxes.lines(i), P)).filter((l) => b.ids.includes(l.id));
    const last = L.at(-1);
    if (last.w > b.w - 40) continue;
    const r = await clickOpens(t, P, b.x + b.w - 6, last.y + last.h / 2);
    assert(r.kind === 'run' && String(r.ids) === String(b.ids), 'blank space inside the box (right of its short last line) opens that block: ' + JSON.stringify(r));
    tried++;
  }
  assert(tried > 0, 'setup: a box with a short last line');
  // the caret where the click was, and keys typed at once go there
  const words = await t.eval((i) => window.__lsEditBoxes.lines(i), P);
  const mid = words.find((l) => l.w > 300 && l.y >= para.y && l.y < para.y + 20);
  const src = await t.eval(([i, id]) => window.__ls.doc.pages[i]._textModel.lines.find((l) => l.id === id).text, [P, mid.id]);
  const c = await t.pt(P, mid.x + mid.w / 2, mid.y + mid.h / 2);
  await t.win.mouse.click(c.x, c.y);
  await t.win.keyboard.type('QQ');
  await t.idle(300);
  const typed = await t.eval(() => window.__ls.editor.active?.el.innerText || '');
  await t.key('Escape');
  const k = typed.replace(/\n/g, ' ').indexOf('QQ');
  const before = typed.replace(/\n/g, ' ').slice(0, k).trim().split(' ').at(-1);
  assert(k > 0 && src.includes(before) && src.indexOf(before) > 5 && src.indexOf(before) < src.length - 10, `the keys went in at the click, mid-line ("${before}|QQ" in "${src}")`);
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);

  // finding 3: a click within a note's own margin opens it, never picks it
  await t.click(P, 100, 520);
  await t.type('New text object');
  await t.key('Escape');
  const note = await t.eval((i) => { const o = window.__ls.doc.pages[i].objects.at(-1); return { id: o.id, x: o.x, y: o.y, w: o.w, h: o.h }; }, P);
  const r3 = await clickOpens(t, P, note.x - 2.25 / z, note.y + note.h / 2);
  assert(r3.kind === 'object' && r3.id === note.id && !(await t.eval(() => window.__lsEditBoxes.picked())), 'a click 2.25 px left of the note opens it: ' + JSON.stringify(r3));

  // finding 12: another window turned the boxes off (the shared storage event)
  await t.eval(() => { localStorage.setItem('editBoxes', '0'); window.dispatchEvent(new StorageEvent('storage', { key: 'editBoxes', newValue: '0' })); });
  await t.idle(200);
  assert(!(await t.eval(() => window.__lsEditBoxes.on())) && (await t.eval(() => document.querySelectorAll('.eb-layer').length)) === 0, 'another window’s change: boxes off here too');
  const checked = await t.app.evaluate(({ Menu }) => { const f = (items) => { for (const i of items) { if (i.label === 'Show Editable Boxes') return i.checked; const s = i.submenu && f(i.submenu.items); if (s != null) return s; } }; return f(Menu.getApplicationMenu().items); });
  assert(checked === false, 'the menu follows');
  await t.eval(() => { localStorage.setItem('editBoxes', '1'); window.dispatchEvent(new StorageEvent('storage', { key: 'editBoxes', newValue: '1' })); });
  assert((await boxesOf(t, P)).length > 0, 'and on again');
  let errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));

  // finding 7: lines a Text click recognized on an image file get boxes
  t = await launch('test/fixtures/scanned_page.jpg');
  await t.tool('text');
  const pg = await t.eval(() => ({ w: window.__ls.doc.pages[0].width, h: window.__ls.doc.pages[0].height }));
  await t.click(0, 476 * 72 / 200, 220 * 72 / 200);
  await t.key('Escape');
  await t.idle(500);
  const n = await t.eval(() => window.__ls.doc.pages[0]._textModel?.lines.length || 0);
  const jb = await boxesOf(t, 0);
  console.log(`image file: ${n} recognized lines, ${jb.length} boxes (page ${pg.w}x${pg.h})`);
  assert(n > 10 && jb.filter((b) => b.kind === 'text').length > 5, 'recognized by a click: boxes for its lines');
  errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));

  // finding 10: models of pages that left the view are let go (fast jumps: reads finish late)
  const file = await makeBig(TMP + 'big40.pdf', 40, { scanEvery: 0 });
  t = await launch(file);
  await t.tool('text');
  await t.idle(500);
  await t.eval(async () => {
    const a = window.__ls;
    for (let i = 0; i < 30; i++) { a.scrollToPage(a.doc.pages[i], false); await new Promise((r) => setTimeout(r, i % 3 ? 15 : 120)); }
    a.scrollToPage(a.doc.pages[39], false);
  });
  await boxesOf(t, 39);
  await t.win.waitForTimeout(1500);
  const held = await t.eval(() => window.__ls.doc.pages.filter((p) => !window.__ls.views.get(p).visible && (p._textModel || p._tmChain)).map((p) => window.__ls.doc.pages.indexOf(p) + 1));
  console.log('hidden pages still holding a model or a read chain:', JSON.stringify(held));
  assert(held.length <= 6, 'hidden pages hold no model beyond the warm list (6): ' + held.join(' '));
  errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
