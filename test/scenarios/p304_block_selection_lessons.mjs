// W5-I Part 2: the block selection's safety rules (the earlier outline pick deleted things by
// accident). Each rule is its own check: the block is selected by a click on its outline,
// the thing happens, the selection must be gone, and then Delete and Backspace must change
// nothing. Positive controls: Delete and Backspace remove a visibly selected block.
import { assert, grabPoint, pageState } from './lib_blocks.mjs';
import { showPage, boxesOf } from './lib_editboxes.mjs';

export default async ({ launch }) => {
  const t = await launch('test/fixtures/clean_mixed.pdf');
  await t.tool('text');
  await t.eval(() => window.__lsGuides.set(false));
  const P = 1;
  let boxes = await showPage(t, P);
  const b = boxes.filter((x) => x.kind === 'text' && x.ids?.length >= 2).sort((a, c) => c.w * c.h - a.w * a.h)[0];
  const grab = await grabPoint(t, P, b);
  assert(grab, 'an outline point');
  const selected = () => t.eval(() => window.__lsBlocks.selected());
  const vp = async () => {
    const r = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
    return r;
  };
  async function selectIt(what) {
    await t.idle(100);
    if (!(await t.eval(() => window.__ls.isTextTool()))) await t.tool('text');
    await showPage(t, P);
    await t.click(P, grab[0], grab[1]);
    const s = await selected();
    assert(s?.shown && String(s.ids) === String(b.ids), `${what}: selected by a click on its outline: ${JSON.stringify(s)}`);
    return pageState(t, P);
  }
  async function noKeysLeft(what, s0) {
    assert(!(await selected()), `${what}: the selection is gone`);
    // (the page area takes the keyboard again, so Delete would reach a selection if one were left)
    await t.eval(() => window.__ls.isTextTool() && document.getElementById('viewport').focus({ preventScroll: true }));
    for (const k of ['Delete', 'Backspace']) await t.key(k);
    await t.idle();
    const s1 = await pageState(t, P);
    assert(JSON.stringify(s1) === JSON.stringify(s0), `${what}: Delete / Backspace afterwards changed nothing`);
    console.log(`ok: ${what}`);
  }
  let s0;
  // 1. a press the caret test takes (inside the text) never selects; it opens the editor
  await t.click(P, b.x + b.w / 2, b.y + b.h / 2);
  assert(!(await selected()) && (await t.eval(() => !!window.__ls.editor.active)), 'a click inside the text opens it and selects nothing');
  await t.key('Escape');
  await boxesOf(t, P);
  // 2. Escape
  s0 = await selectIt('Escape');
  await t.key('Escape');
  await noKeysLeft('Escape', s0);
  // 3. a press on blank paper
  s0 = await selectIt('paper');
  await t.click(P, 20, 20);
  await noKeysLeft('a press on blank paper', s0);
  // 4. a press in the gutter beside the page
  s0 = await selectIt('gutter');
  const c = await t.pt(P, 0, b.y);
  await t.win.mouse.click(c.x - 14, c.y);
  await t.idle();
  await noKeysLeft('a press in the gutter', s0);
  // 5. a press on the sidebar
  s0 = await selectIt('sidebar');
  const th = await t.eval(() => { const r = document.getElementById('thumbs').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.bottom - 6 }; });
  await t.win.mouse.click(th.x, th.y);
  await t.idle();
  await noKeysLeft('a press on the sidebar', s0);
  // 6. a press on the toolbar (the tool column's empty part)
  s0 = await selectIt('toolbar');
  const tb = await t.eval(() => { const r = document.getElementById('tools').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.bottom - 4 }; });
  await t.win.mouse.click(tb.x, tb.y);
  await t.idle();
  await noKeysLeft('a press on the toolbar', s0);
  // 7. focus moving to another control (no press)
  s0 = await selectIt('focus');
  await t.eval(() => document.querySelector('#tools .tool[data-tool="text"]').focus());
  await t.idle(100);
  assert(!(await selected()), 'focus to a toolbar button: the selection is gone');
  await t.eval(() => document.querySelector('#tools .tool[data-tool="text"]').focus());
  for (const k of ['Delete', 'Backspace']) await t.key(k);
  assert(JSON.stringify(await pageState(t, P)) === JSON.stringify(s0), 'focus on a button: Delete / Backspace changed nothing');
  await noKeysLeft('focus moving to another control', s0);
  // 8. focus leaving the page area for nothing (blur)
  s0 = await selectIt('blur');
  await t.eval(() => document.activeElement.blur());
  await noKeysLeft('focus leaving the page area', s0);
  // 9. a dialog opening
  s0 = await selectIt('dialog');
  await t.eval(() => { window.__ls.features.askText('A question'); });
  await t.idle(200);
  assert(!(await selected()), 'a dialog: the selection is gone');
  for (const k of ['Delete', 'Backspace']) await t.win.keyboard.press(k);
  await t.key('Escape');
  await noKeysLeft('a dialog opening', s0);
  // 10. a tool change
  s0 = await selectIt('tool');
  await t.tool('addtext');
  await t.tool('text');
  await noKeysLeft('a tool change', s0);
  // 11. a page rotation
  s0 = await selectIt('rotate');
  await t.eval(() => window.__ls.run('rotatePage'));
  await t.idle();
  assert(!(await selected()), 'rotate: the selection is gone');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  await noKeysLeft('a page rotation', s0);
  // 12. a page reorder
  s0 = await selectIt('reorder');
  await t.eval(() => window.__ls.movePagesTo([window.__ls.doc.pages[1]], window.__ls.doc.pages[0]));
  await t.idle();
  assert(!(await selected()), 'reorder: the selection is gone');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  await noKeysLeft('a page reorder', s0);
  // 13. any edit of that page (a feature's edit adding a box)
  s0 = await selectIt('edit');
  await t.eval(async () => {
    const f = window.__ls.features, page = window.__ls.doc.pages[1];
    await f.mutate(() => { f.history().push(); page.objects = [...page.objects, f.newTextObject(30, 30, { family: 'Helvetica', size: 10, color: '#000000' })]; f.refresh(page); });
  });
  await t.idle();
  assert(!(await selected()), 'an edit of the page: the selection is gone');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  await noKeysLeft('an edit of that page', s0);
  // 14. Undo (a checkpoint restored; an edit on another page first, so there is one)
  await t.eval(async () => {
    const f = window.__ls.features, page = window.__ls.doc.pages[0];
    await f.mutate(() => { f.history().push(); page.objects = [...page.objects, f.newTextObject(30, 30, { family: 'Helvetica', size: 10, color: '#000000' })]; f.refresh(page); });
  });
  s0 = await selectIt('undo');
  await t.key('Meta+z');
  await t.idle();
  assert(!(await selected()), 'Undo: the selection is gone');
  s0 = await pageState(t, P);
  await noKeysLeft('Undo', s0);
  // 15. a tab switch
  s0 = await selectIt('tab');
  await t.eval(() => window.__ls.run('newTab'));
  await t.idle();
  await t.eval(() => window.__ls.run('prevTab'));
  await t.idle();
  await noKeysLeft('a tab switch', s0);
  // 16. a press elsewhere while a nudge is still being applied: nothing is selected after it,
  //     and further keys change nothing
  s0 = await selectIt('press during a move');
  await t.eval(() => (window.__ls.textMatchDelay = 700));
  await t.win.keyboard.press('ArrowRight');
  await t.win.waitForTimeout(100);
  await t.click(P, 20, 20);
  await t.eval(() => (window.__ls.textMatchDelay = 0));
  await t.idle(300);
  const sMoved = await pageState(t, P);
  assert(sMoved.objs.length === s0.objs.length + 1, 'the nudge itself went through');
  await noKeysLeft('a press while a nudge is applied', sMoved);
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  // 17. the same with focus leaving for a control
  s0 = await selectIt('focus during a move');
  await t.eval(() => (window.__ls.textMatchDelay = 700));
  await t.win.keyboard.press('ArrowRight');
  await t.win.waitForTimeout(100);
  await t.eval(() => document.querySelector('#tools .tool[data-tool="text"]').focus());
  await t.eval(() => (window.__ls.textMatchDelay = 0));
  await t.idle(300);
  await noKeysLeft('focus leaving while a nudge is applied', await pageState(t, P));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  // positive controls: Delete and Backspace remove a visibly selected block (one Undo step each)
  for (const k of ['Delete', 'Backspace']) {
    s0 = await selectIt(k);
    await t.key(k);
    await t.idle();
    const s1 = await pageState(t, P);
    assert(s1.layers.length > s0.layers.length && s1.objs.length === s0.objs.length && !(await selected()), `${k} on a selected block takes it out (plain paper, no object): ${JSON.stringify(s1)}`);
    await t.eval(() => window.__ls.run('undo'));
    await t.idle();
    assert(JSON.stringify(await pageState(t, P)) === JSON.stringify(s0), `${k}: one Undo puts it back`);
  }
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
