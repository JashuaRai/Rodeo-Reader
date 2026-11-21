// Work in progress keeps its page view when the page leaves the render window:
// typing while text loads, then jumping far away; an open editor scrolled away and
// back (typing while away goes into it); a lasso selection scrolled away and back;
// a drag whose source page scrolls out; undo/redo of an edit on a released page.
// And a text click whose page is deleted while it loads cancels visibly.
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const file = await makeBig(TMP + 'big40.pdf', 40);
  const t = await launch(file);
  await t.idle();
  const editorText = () => t.eval(() => document.querySelector('.text-editor')?.innerText ?? null);
  const go = async (n) => { await t.eval((n) => window.__ls.goToPage(n), n); await t.idle(400); };
  const view = (i) => t.eval((i) => { const v = window.__ls.views.get(window.__ls.doc.pages[i]); return { visible: v.visible, mounted: v.mounted, inner: !!v.inner.parentNode, painted: !!v.paintedAt }; }, i);

  // 1. type-ahead, then a jump to page 30 while the text loads: the typing lands in page 1's text
  await t.eval(() => { window.__ls.setTool('text'); window.__ls.textDelay = 900; });
  const p = await t.pt(0, 120, 704 - 2 * 14.5 + 3); // on the third text line
  await t.win.mouse.click(p.x, p.y);
  await t.win.keyboard.type('QQZ', { delay: 20 });
  await go(30);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 20000 });
  await t.idle(300);
  let v0 = await view(0);
  assert(v0.mounted && v0.inner, 'page 1 view released while its text was being edited: ' + JSON.stringify(v0));
  let txt = await editorText();
  assert(txt && txt.includes('QQZ'), 'type-ahead lost after a page jump: ' + txt);
  // typing while page 1 is far away goes into the editor
  await t.win.keyboard.type('WW', { delay: 20 });
  txt = await editorText();
  assert(txt.includes('WW'), 'typing while scrolled away: ' + txt);
  await go(1);
  await t.eval(() => window.__ls.commitText());
  await t.idle();
  const committed = await t.eval(() => window.__ls.doc.pages[0].objects.filter((o) => o.kind === 'text').map((o) => o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('\n')).join('|'));
  assert(committed.includes('QQZ') && committed.includes('WW'), 'commit after scrolling back: ' + committed);
  await t.eval(() => (window.__ls.textDelay = 0));

  // 2. an open editor scrolled far away and back: still there, commit works
  await go(2);
  await t.eval(() => window.__ls.setTool('text'));
  const p2 = await t.pt(1, 120, 704 - 5 * 14.5 + 3);
  await t.win.mouse.click(p2.x, p2.y);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 20000 });
  await t.idle(200);
  await t.win.keyboard.type('KK', { delay: 20 });
  await go(35);
  assert((await view(1)).mounted, 'page 2 released with its editor open');
  await go(2);
  txt = await editorText();
  assert(txt?.includes('KK'), 'editor text after scrolling back: ' + txt);
  await t.eval(() => window.__ls.commitText());
  await t.idle();
  await go(36);
  assert(!(await view(1)).visible, 'page 2 still pinned after the commit');

  // 3. a lasso selection scrolled away and back: kept, drawn, erasable
  await go(3);
  await t.tool('lasso');
  await t.lassoRect(2, 100, 100, 150, 100);
  assert(await t.eval(() => !!window.__ls.sel && window.__ls.sel.page === window.__ls.doc.pages[2]), 'no selection');
  await go(38);
  assert((await view(2)).mounted, 'page 3 released while it holds the selection');
  await go(3);
  const sel = await t.eval(() => ({ sel: !!window.__ls.sel, overlay: window.__ls.views.get(window.__ls.doc.pages[2]).overlay.width }));
  assert(sel.sel && sel.overlay > 1, 'selection after scrolling back: ' + JSON.stringify(sel));
  const layers0 = await t.eval(() => window.__ls.doc.pages[2].layers.length);
  await t.key('Backspace');
  await t.idle(500);
  assert((await t.eval(() => window.__ls.doc.pages[2].layers.length)) === layers0 + 1, 'erase after scrolling back');

  // 4. a drag whose source page scrolls out of the window: dropping it on page 25 moves it there
  await go(4);
  await t.tool('move');
  await t.eval(async () => {
    const a = window.__ls, c = document.createElement('canvas');
    c.width = c.height = 40;
    c.getContext('2d').fillRect(0, 0, 40, 40);
    a.features.addImageObject(c, 60, 60, { page: a.doc.pages[3], x: 250, y: 250 });
    await a.mutate(() => {});
  });
  await t.idle();
  const d0 = await t.pt(3, 280, 280);
  await t.win.mouse.move(d0.x, d0.y);
  await t.win.mouse.down();
  await t.win.mouse.move(d0.x + 10, d0.y + 10, { steps: 2 });
  await t.eval(() => { const vp = document.getElementById('viewport'); const v = window.__ls.views.get(window.__ls.doc.pages[24]); vp.scrollTop += v.el.getBoundingClientRect().top - vp.getBoundingClientRect().top - 24; });
  await t.win.waitForTimeout(400);
  assert((await view(3)).mounted, 'drag source page released while dragging');
  const d1 = await t.eval(() => { const v = window.__ls.views.get(window.__ls.doc.pages[24]); const r = v.el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 200 }; });
  await t.win.mouse.move(d1.x, d1.y, { steps: 5 });
  await t.win.mouse.up();
  await t.idle(300);
  const moved = await t.eval(() => ({ src: window.__ls.doc.pages[3].objects.length, dst: window.__ls.doc.pages[24].objects.length }));
  assert(moved.src === 0 && moved.dst === 1, 'drag to page 25: ' + JSON.stringify(moved));
  await t.idle(300);
  assert(!(await view(3)).visible, 'drag source still pinned after the drop');

  // 5. undo / redo of that move while page 4 is out of the window; it shows right when back
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert((await t.eval(() => [window.__ls.doc.pages[3].objects.length, window.__ls.doc.pages[24].objects.length].join())) === '1,0', 'undo on a released page');
  await go(4);
  assert(await t.eval(() => window.__ls.views.get(window.__ls.doc.pages[3]).objEls.size === 1), 'undone object not shown on page 4');
  await go(30);
  await t.eval(() => window.__ls.run('redo'));
  await t.idle();
  await go(4);
  assert(await t.eval(() => window.__ls.views.get(window.__ls.doc.pages[3]).objEls.size === 0 && window.__ls.doc.pages[24].objects.length === 1), 'redo on a released page');

  // 6. the page of a loading text click is deleted: nothing opens, a message says so
  await go(6);
  await t.eval(() => { window.__ls.setTool('text'); window.__ls.textDelay = 900; });
  const p6 = await t.pt(5, 120, 704 - 2 * 14.5 + 3);
  await t.win.mouse.click(p6.x, p6.y);
  await t.win.keyboard.type('LOST', { delay: 20 });
  await t.eval(() => { const a = window.__ls; a.features.mutate(() => { a.history.push(); a.doc.pages = a.doc.pages.filter((p, i) => i !== 5); a.features.refreshAll(); }); });
  await t.idle(1500);
  const r6 = await t.eval(() => ({ open: window.__ls.editor.isOpen, toast: document.getElementById('toast').textContent, lost: window.__ls.doc.pages.some((p) => p.objects.some((o) => JSON.stringify(o.lines || '').includes('LOST'))) }));
  assert(!r6.open && /removed while its text loaded/.test(r6.toast) && !r6.lost, 'text click on a deleted page: ' + JSON.stringify(r6));
  await t.eval(() => (window.__ls.textDelay = 0));
  const errs = t.errors().filter((e) => !/Warning: /.test(e));
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
