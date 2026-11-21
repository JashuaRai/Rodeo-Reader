// Find doesn't move the view out from under the user: a search that comes in
// during a drag reveals its match only after the drag, one still pending when
// Find closes never does; with the text editor open, Find leaves it alone
// (stepping works, the typed text stays), and finds the text once committed.
const assert = (c, m) => { if (!c) throw new Error(m); };
const on = (n) => !process.env.SECTIONS || process.env.SECTIONS.split(',').includes(String(n));

export default async ({ launch }) => {
  const t = await launch('test/fixtures/search_text.pdf');
  const state = () => t.eval(() => window.__ls.search.state());
  const top = () => t.eval(() => document.getElementById('viewport').scrollTop);
  const toPage0 = async () => { await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[0], false)); await t.idle(200); };
  const current = () => t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current));
  await t.eval(() => window.__ls.run('search.find'));
  await t.win.waitForFunction(() => window.__ls.search.state().done);

  if (on(1)) {
    // 1. typed, then a marquee drag starts before the search runs: no jump while the drag is live
    await toPage0();
    const y0 = await top();
    await t.tool('marquee');
    const a = await t.pt(0, 300, 300), b = await t.pt(0, 420, 380);
    await t.win.fill('#find-q', 'Ocelot'); // page 3; the search waits for the debounce
    await t.win.mouse.move(a.x, a.y);
    await t.win.mouse.down();
    await t.win.mouse.move(b.x, b.y, { steps: 4 });
    await t.win.waitForTimeout(600);
    const during = { top: await top(), drag: await t.eval(() => !!window.__ls.drag), total: (await state()).total };
    await t.win.mouse.up();
    await t.idle(500);
    const after = await current();
    console.log('1.', JSON.stringify({ y0, during, pageAfter: after + 1 }));
    assert(during.drag && during.total === 1, 'setup: drag live, search done');
    assert(during.top === y0, 'the view jumped during the drag');
    assert(after === 2, 'the match was not revealed after the drag');
    await t.eval(() => window.__ls.run('deselect'));
    await t.tool('move');
  }

  if (on(2)) {
    // 2. typed and Escape at once: no jump after Find closed
    await t.win.fill('#find-q', '');
    await t.idle(200);
    await toPage0();
    const y0 = await top();
    await t.win.focus('#find-q');
    await t.win.fill('#find-q', 'Kestrel'); // page 4
    await t.win.keyboard.press('Escape');
    await t.win.waitForTimeout(600);
    const s = { hidden: await t.eval(() => document.getElementById('find-bar').hidden), top: await top() };
    console.log('2.', JSON.stringify({ y0, ...s }));
    assert(s.hidden && s.top === y0, 'the view jumped after Find closed');
    // opening Find again searches what was typed
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.waitForFunction(() => window.__ls.search.state().query === 'kestrel' || window.__ls.search.state().query === 'Kestrel');
    await t.idle(400);
    assert((await state()).total === 1 && (await current()) === 3, 'reopened Find did not find Kestrel');
  }

  if (on(3)) {
    // 3. the text editor open while finding
    await t.eval(() => window.__ls.run('search.close'));
    await toPage0();
    await t.tool('text');
    await t.click(0, 175, 117);
    assert(await t.selectText('Zebra'), 'Zebra not in the editor');
    await t.type('Okapi');
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.fill('#find-q', 'apples');
    await t.win.waitForFunction(() => window.__ls.search.state().total === 2);
    await t.idle(300);
    await t.win.keyboard.press('Enter'); // a step: works with the editor open
    await t.idle(300);
    const open = await t.eval(() => ({ open: window.__ls.editor.isOpen, text: document.querySelector('.text-editor')?.textContent || '' }));
    const count = (await state()).count;
    console.log('3.', JSON.stringify({ open: open.open, okapi: open.text.includes('Okapi'), count }));
    assert(open.open && open.text.includes('Okapi'), 'Find closed the editor or lost its text');
    assert(count === '2 of 2', 'stepping with the editor open: ' + count);
    await t.win.fill('#find-q', 'Okapi');
    await t.win.waitForFunction(() => window.__ls.search.state().query !== null && window.__ls.search.state().done);
    await t.idle(300);
    assert((await state()).total === 0, 'uncommitted text found (it is not in the page yet)');
    await t.eval(() => window.__ls.commitText());
    await t.tool('move');
    await t.idle(500);
    const s = await state();
    console.log('3. after commit', s.total, s.count);
    assert(s.total === 1, 'committed text not found');
  }

  if (on(4)) {
    // 4. a pointer-down waiting for the edit queue, a search arriving meanwhile:
    // no scroll, so the drag starts on the page the user pressed on
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.fill('#find-q', '');
    await t.idle(200);
    await t.tool('marquee');
    await toPage0();
    const y0 = await top();
    const a = await t.pt(0, 300, 300), b = await t.pt(0, 420, 380);
    await t.win.mouse.move(a.x, a.y);
    await t.eval(() => {
      window.__ls.features.mutate(() => new Promise((r) => (window.__unblock = r))); // an edit holds the queue
      const i = document.getElementById('find-q');
      i.focus();
      i.value = 'Ocelot';
      i.dispatchEvent(new Event('input'));
    });
    await t.win.mouse.down();
    await t.win.waitForTimeout(500); // the search runs and finds page 3
    const held = { top: await top(), total: (await state()).total };
    await t.eval(() => window.__unblock());
    await t.win.waitForTimeout(150);
    await t.win.mouse.move(b.x, b.y, { steps: 4 });
    const dragPage = await t.eval(() => (window.__ls.drag ? window.__ls.doc.pages.indexOf(window.__ls.drag.page || window.__ls.drag.start?.page || window.__ls.drag.view?.page) : null));
    await t.win.mouse.up();
    await t.idle(500);
    const selPage = await t.eval(() => (window.__ls.sel ? window.__ls.doc.pages.indexOf(window.__ls.sel.page) : null));
    console.log('4.', JSON.stringify({ y0, held, dragPage, selPage, pageAfter: (await current()) + 1 }));
    assert(held.total === 1, 'setup: the search ran');
    assert(held.top === y0, 'the view jumped while a gesture waited');
    assert(selPage === 0, 'the drag landed on another page: ' + selPage);
    assert((await current()) === 2, 'the match was not revealed after the drag');
    await t.eval(() => window.__ls.run('deselect'));
    await t.tool('move');
  }

  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p179 ok');
};
