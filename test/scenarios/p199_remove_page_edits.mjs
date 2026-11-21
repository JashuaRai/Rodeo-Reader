// Remove Page Numbers while the document changes: finds are bound to their
// page objects. Menu commands can't reach the document behind a dialog (main
// guards runCommand), but edits still can (another feature, a background job),
// so they are made here through ctx.mutate. Pages removed while the review is open drop every find
// (page numbers and the range no longer mean the same) and nothing can be
// removed; editing a page drops that page's finds; a page edited between
// the search and Remove is left alone. Opening another dialog over the
// review (or the review over Header & Footer) leaves exactly one painter.
const assert = (c, m) => { if (!c) throw new Error(m); };
// tick every series listed under "Looks like page numbering"
const tickLikely = async (t) => {
  await t.eval(() => {
    let on = false;
    for (const e of document.querySelectorAll('#modal-root .pn-group, #modal-root [data-serie]')) {
      if (e.matches('.pn-group')) on = e.textContent === 'Looks like page numbering';
      else if (on) {
        const cb = e.querySelector('[data-series]');
        cb.checked = true;
        cb.dispatchEvent(new Event('change'));
      }
    }
  });
  await t.eval(() => window.__ls.pnReview.done());
};
const openReview = async (t) => {
  await t.eval(() => window.__ls.run('hf.removeNumbers'));
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 60000 });
  await t.eval(() => window.__ls.pnReview.done());
};
const painters = (t) => t.eval(async () => (await import('./js/features.js')).overlayPainters.length);
const count = (t) => t.eval(() => document.querySelector('#modal-root .pn-count').textContent);

export default async ({ launch }) => {
  const t = await launch('test/fixtures/pn_vector.pdf');
  // the reviewer's case: range = page 1, Delete Page, Remove
  await openReview(t);
  await tickLikely(t);
  await t.eval(() => window.__ls.pnReview.setRange(1, 1));
  assert(/Will remove 1 number on 1 page/.test(await count(t)), await count(t));
  assert(!(await t.eval(() => window.__ls.run('deletePage'))) && (await t.eval(() => window.__ls.doc.pages.length)) === 14, 'Delete Page ran behind a dialog');
  await t.eval(async () => {
    const f = window.__ls.features, doc = window.__ls.doc;
    await f.mutate(() => {
      f.history().push();
      doc.pages = doc.pages.slice(1);
      f.refreshAll();
    });
  });
  await t.win.waitForTimeout(500);
  const after = { count: await count(t), disabled: await t.eval(() => document.querySelector('#modal-root .modal-actions .btn.primary').disabled), n: await t.eval(() => window.__ls.pnReview.selected().length) };
  console.log('after Delete Page', after);
  assert(after.n === 0 && after.disabled && /Will remove 0 numbers/.test(after.count) && /dropped: the page changed/.test(after.count), 'finds survived a page deletion: ' + JSON.stringify(after));
  await t.eval(() => document.querySelector('#modal-root .modal-actions .btn.primary').click()); // disabled: nothing happens
  await t.win.waitForTimeout(200);
  await t.eval(() => document.querySelector('#modal-root .modal-actions .btn').click()); // Cancel
  await t.idle();
  assert(await t.eval(() => window.__ls.doc.pages.every((p) => !p.layers.length)), 'something was erased');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert((await t.eval(() => window.__ls.doc.pages.length)) === 14, 'undo delete');

  // an edit on page 3 while the review is open drops page 3's finds
  await openReview(t);
  await tickLikely(t);
  const n0 = await t.eval(() => window.__ls.pnReview.selected().length);
  await t.eval(async () => {
    const f = window.__ls.features, p = window.__ls.doc.pages[2];
    await f.mutate(() => {
      f.history().push();
      p.objects = [...p.objects, f.newTextObject(100, 300, { family: 'Helvetica', weight: 400, size: 12, color: '#000000' })];
      f.refresh(p);
    });
  });
  await t.win.waitForTimeout(300);
  const n1 = await t.eval(() => window.__ls.pnReview.selected().length);
  assert(n0 === 25 && n1 === 24 && /3 finds dropped/.test(await count(t)), `page-edited: ${n0} -> ${n1}; ${await count(t)}`);
  await t.eval(() => document.querySelector('#modal-root .modal-actions .btn').click());
  await t.idle();

  // edited between the search and Remove: that page is left alone
  const r = await t.eval(async () => {
    const f = window.__ls.features, pn = f.pagenumbers;
    const { series } = await pn.scan();
    const all = series.filter((s) => s.sure).flatMap((s) => s.items).filter((c) => c.exact && c.plan);
    const p = window.__ls.doc.pages[3];
    await f.mutate(() => {
      f.history().push();
      p.objects = [...p.objects, f.newTextObject(100, 300, { family: 'Helvetica', weight: 400, size: 12, color: '#000000' })];
    });
    const res = await pn.remove(all);
    return { ...res, onPage4: all.filter((c) => c.pg === p).length, layers4: p.layers.length };
  });
  console.log('edited before Remove', r);
  assert(r.changed === r.onPage4 && r.onPage4 === 2 && r.layers4 === 0, 'page 4 was touched: ' + JSON.stringify(r));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();

  // dialogs replacing each other: one painter at a time, none after
  assert((await painters(t)) === 0, 'painters left before: ' + (await painters(t)));
  await t.eval(() => window.__ls.run('hf.dialog'));
  await t.win.waitForSelector('#modal-root .pn-dialog');
  assert((await painters(t)) === 1, 'Header & Footer painter');
  // (runCommand refuses behind a dialog: straight from the command table, like a feature would)
  await t.eval(() => void window.__ls.features._tables.commands['hf.removeNumbers']()); // (it resolves when the dialog closes)
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 60000 });
  await t.eval(() => window.__ls.pnReview.done());
  await tickLikely(t);
  await t.win.waitForTimeout(300);
  assert((await painters(t)) === 1, 'after replacing: ' + (await painters(t)));
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[1], false));
  await t.win.waitForTimeout(400);
  const hl = await t.eval(() => {
    const a = window.__ls, p = a.doc.pages[1], v = a.views.get(p), s = v.overlay.width / p.width;
    return [...v.overlay.getContext('2d').getImageData(Math.round(165 * s), Math.round(46 * s), 1, 1).data]; // the sure "Page: 2 of 14" in the top-left header
  });
  assert(hl[3] > 50, 'review highlight gone after replacing a dialog: ' + hl);
  await t.eval(() => document.querySelector('#modal-root .modal-actions .btn').click());
  await t.idle();
  assert((await painters(t)) === 0, 'painter left after closing: ' + (await painters(t)));
  // closed while checking: nothing of that job calls back (no scroll to its first find)
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[8], false));
  await t.idle();
  await t.eval(() => window.__ls.run('hf.removeNumbers'));
  await t.win.waitForFunction(() => window.__ls.pnReview, null, { timeout: 60000 });
  await t.eval(() => window.__ls.pnReview.job.searchDone);
  await t.eval(() => {
    const cb = document.querySelector('#modal-root [data-series]');
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    document.querySelector('#modal-root .modal-bg, #modal-root > *').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await t.win.waitForTimeout(1500);
  const after2 = await t.eval(() => ({ open: !!document.querySelector('#modal-root .pn-dialog'), page: window.__ls.doc.pages.indexOf(window.__ls.current) }));
  assert(!after2.open && after2.page === 8, 'a closed job called back: ' + JSON.stringify(after2));
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  console.log('p199 ok');
};
