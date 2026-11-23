// W6 seam: j-nav's page drag (pagedrag.js, the sidebar) and i-edit2's block drag (dragmove.js)
// both listen to pointer and scroll events. Neither starts or ends the other's drag, and
// Escape ends only the live one:
// - a page drag carried over the page view, across a block's outline, with a wheel there: no
//   block drag, no drag preview, no move cursor; the document scrolls; Escape ends the page
//   drag and nothing else (the tool stays Add Text, Find stays open, no page moved);
// - a block drag carried over the sidebar, with a wheel there: no page drag, no marker; its
//   release over the sidebar lands nothing on a page and moves no page; Escape during another
//   block drag over the sidebar cancels it and leaves the sidebar alone;
// - afterwards each still works: a page drag moves page 2 in front of page 1, a block drag
//   moves the block.
import { assert, grabPoint } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';

export default async ({ launch }) => {
  const fails = [];
  const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${msg}`); if (!ok) fails.push(msg); };
  const t = await launch('test/fixtures/clean_mixed.pdf');
  if (!(await t.eval(() => window.__lsSidebar.visible()))) await t.eval(() => window.__ls.run('sidebar.toggle'));
  await t.tool('text');
  await t.eval(() => window.__lsGuides.set(false));
  const boxes = await showPage(t, 0);
  const b = boxes.filter((x) => x.kind === 'text' && x.ids?.length).sort((p, q) => q.w * q.h - p.w * p.h)[0];
  assert(b, 'a block of lines on page 1');
  const grab = await grabPoint(t, 0, b);
  assert(grab, 'its outline grabs it');
  const ids = () => t.eval(() => window.__ls.doc.pages.map((p) => p.id));
  const ids0 = await ids();
  const objs = () => t.eval(() => window.__ls.doc.pages.map((p) => p.objects.length).join());
  const objs0 = await objs();
  const th = (i) => t.eval((i) => { const r = window.__ls.thumbEl(i).querySelector('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top + 6 }; }, i);
  const state = () => t.eval(() => ({
    block: !!window.__ls.drag, preview: !!window.__lsDragMove.preview(), layer: window.__lsDragMove.layerCount(),
    page: window.__lsSidebar.dnd().dragging, marker: !!document.querySelector('#thumbs .pd-marker:not([hidden])'),
    cursor: document.getElementById('viewport').classList.contains('over-block'), tool: window.__ls.tool, find: !!window.__ls.search.state().open,
  }));

  // 1. a page drag over the page view
  await t.tool('addtext');
  await t.eval(() => window.__ls.run('search.find'));
  await t.win.fill('#find-q', 'the');
  await t.idle(300);
  await t.eval(() => document.getElementById('viewport').focus());
  const a = await th(1);
  await t.win.mouse.move(a.x, a.y);
  await t.win.mouse.down();
  await t.win.mouse.move(a.x + 4, a.y - 12, { steps: 3 });
  let s = await state();
  check(s.page && !s.block, 'a page drag is live, no block drag: ' + JSON.stringify(s));
  const G = await t.pt(0, grab[0], grab[1]);
  await t.win.mouse.move(G.x, G.y, { steps: 8 });
  await t.win.mouse.move(G.x + 1, G.y, { steps: 1 });
  s = await state();
  check(s.page && !s.block && !s.preview && !s.cursor && !s.marker, 'over the block\'s outline: the page drag goes on, no block drag, no preview, no move cursor, no marker: ' + JSON.stringify(s));
  const top0 = await t.eval(() => document.getElementById('viewport').scrollTop);
  await t.win.mouse.wheel(0, 150);
  await t.win.waitForTimeout(300);
  s = await state();
  const top1 = await t.eval(() => document.getElementById('viewport').scrollTop);
  check(top1 > top0 && s.page && !s.block && !s.preview, `a wheel over the view: the document scrolls (${top0} -> ${top1}), the page drag goes on: ` + JSON.stringify(s));
  await t.win.keyboard.press('Escape');
  await t.win.waitForTimeout(150);
  s = await state();
  check(!s.page && s.tool === 'addtext' && s.find, 'Escape ends the page drag only (Add Text stays, Find stays open): ' + JSON.stringify(s));
  await t.win.mouse.up();
  await t.idle(250);
  check((await ids()).join() === ids0.join() && (await objs()) === objs0, 'nothing moved, nothing placed');
  await t.eval(() => window.__ls.run('search.close'));
  await t.tool('text');
  await showPage(t, 0);

  // 2. a block drag over the sidebar, released there
  const S = await th(0);
  for (const how of ['release', 'escape']) {
    const A = await t.pt(0, grab[0], grab[1]);
    await t.win.mouse.move(A.x, A.y);
    await t.win.mouse.down();
    await t.win.mouse.move(A.x + 20, A.y + 15, { steps: 4 });
    s = await state();
    check(s.block && !s.page, `${how}: a block drag is live, no page drag: ` + JSON.stringify(s));
    await t.win.mouse.move(S.x, S.y, { steps: 8 });
    await t.win.mouse.wheel(0, 120);
    await t.win.waitForTimeout(300);
    s = await state();
    check(s.block && !s.page && !s.marker, `${how}: over the sidebar the block drag goes on, no page drag, no marker: ` + JSON.stringify(s));
    if (how === 'escape') {
      await t.win.keyboard.press('Escape');
      await t.win.waitForTimeout(150);
      s = await state();
      check(!s.block && !s.preview && s.layer === 0 && !s.page, 'Escape cancels the block drag, nothing left on screen: ' + JSON.stringify(s));
    }
    await t.win.mouse.up();
    await t.idle(300);
    s = await state();
    check(!s.block && !s.page && !s.preview, `${how}: no drag after the release: ` + JSON.stringify(s));
    check((await ids()).join() === ids0.join(), `${how}: no page moved`);
    if (how === 'escape') check((await objs()) === objs0, `escape: nothing placed: ${await objs()} vs ${objs0}`);
    else {
      const where = await t.eval(() => window.__ls.doc.pages.map((p) => p.objects.map((o) => ({ kind: o.kind, x: Math.round(o.x), y: Math.round(o.y) }))));
      console.log('  (released over the sidebar: ' + JSON.stringify(where) + ')');
      await t.eval(() => window.__ls.run('undo'));
      await t.idle(300);
      check((await objs()) === objs0, 'release: Undo puts it back');
      await showPage(t, 0);
    }
  }

  // 3. each still works
  const p2 = await th(1), p1 = await th(0);
  await t.win.mouse.move(p2.x, p2.y);
  await t.win.mouse.down();
  await t.win.mouse.move(p2.x + 4, p2.y - 12, { steps: 3 });
  await t.win.mouse.move(p1.x, p1.top, { steps: 6 });
  await t.win.mouse.up();
  await t.idle(300);
  check((await ids()).join() === [ids0[1], ids0[0]].join(), 'a page drag moves page 2 in front of page 1');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);
  await showPage(t, 0);
  const A = await t.pt(0, grab[0], grab[1]);
  await t.win.mouse.move(A.x, A.y);
  await t.win.mouse.down();
  await t.win.mouse.move(A.x + 30, A.y + 25, { steps: 6 });
  await t.win.mouse.up();
  await t.idle(300);
  check((await t.eval(() => window.__ls.doc.pages[0].objects.length)) === +objs0.split(',')[0] + 1, 'a block drag moves the block');
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p362 ok');
};
