// Header & Footer input: bad values (a range that selects no page among them)
// show a message and disable Apply; the
// {total} note says what it will print (last number of the range, or the
// document's page count, or the number typed in); a stamp that wouldn't fit
// on a page is reported and that page gets none, instead of a stamp drawn
// off the page.
const assert = (c, m) => { if (!c) throw new Error(m); };
const set = (t, k, v) => t.eval(([k, v]) => {
  const el = document.querySelector(`#modal-root [data-k="${k}"]`);
  if (el.type === 'radio') {
    const r = document.querySelector(`#modal-root [data-k="${k}"][value="${v}"]`);
    r.checked = true;
    r.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  el.value = v;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, [k, v]);
const state = async (t) => {
  await t.win.waitForTimeout(250); // the form is checked 120 ms after typing
  return t.eval(() => ({ errors: document.querySelector('#modal-root [data-errors]').textContent, total: document.querySelector('#modal-root [data-totalnote]').textContent, disabled: document.querySelector('#modal-root .modal-actions .btn.primary').disabled }));
};

export default async ({ launch }) => {
  const t = await launch('test/fixtures/pn_vector.pdf');
  await t.eval(() => window.__ls.run('hf.dialog'));
  await t.win.waitForSelector('#modal-root .pn-dialog');
  let s = await state(t);
  assert(!s.disabled && /prints 14: the last number in the range/.test(s.total), 'defaults: ' + JSON.stringify(s));
  await set(t, 'pad', '99');
  s = await state(t);
  assert(s.disabled && /Digits: 0 to 12/.test(s.errors), 'digits: ' + JSON.stringify(s));
  await set(t, 'pad', '3');
  await set(t, 'start', '-5');
  s = await state(t);
  assert(s.disabled && /Start at: a whole number from 0/.test(s.errors), 'negative start: ' + JSON.stringify(s));
  await set(t, 'start', '101');
  s = await state(t);
  assert(!s.disabled && /prints 114: the last number in the range/.test(s.total), 'start 101: ' + JSON.stringify(s));
  await set(t, 'countFrom', 'page');
  s = await state(t);
  assert(/prints 14: the pages in the document/.test(s.total), 'real page numbers: ' + JSON.stringify(s));
  await set(t, 'countFrom', 'range');
  await set(t, 'start', '1');
  await set(t, 'total', '500');
  s = await state(t);
  assert(/prints 500: typed in/.test(s.total), 'typed total: ' + JSON.stringify(s));
  // pages 2 to 2, odd pages only: no page at all
  await set(t, 'from', '2');
  await set(t, 'to', '2');
  await set(t, 'parity', 'odd');
  s = await state(t);
  assert(s.disabled && /select no pages/.test(s.errors), 'empty selection: ' + JSON.stringify(s));
  await set(t, 'from', '1');
  await set(t, 'to', '14');
  await set(t, 'parity', 'all');
  await set(t, 'm.left', '11');
  s = await state(t);
  assert(s.disabled && /Margins: 0 to 10 inches/.test(s.errors), 'margin limit: ' + JSON.stringify(s));
  // 9 in from the left fits only the landscape page (11 in wide); pages that get
  // no stamp keep their place in the count (3 digits: still padded from above)
  await set(t, 'm.left', '9');
  await set(t, 'slot.tl', 'Left {page}');
  s = await state(t);
  assert(!s.disabled && /Doesn't fit on 13 pages \(1, 2, 3, 4, 5, 6, 7, 8, …\)/.test(s.errors), 'misfit: ' + JSON.stringify(s));
  await t.win.click('#modal-root .modal-actions .btn.primary');
  await t.idle();
  const objs = await t.eval(() => window.__ls.doc.pages.map((p) => p.objects.filter((o) => o.tag?.kind === 'hf').map((o) => o.lines[0].runs[0].text)));
  assert(objs[0].length === 0 && objs[10].join('|') === 'Left 011|Page 011 of 500', 'misfit pages got stamps, or the fitting page none: ' + JSON.stringify([objs[0], objs[10]]));
  const toast = await t.eval(() => document.getElementById('toast').textContent);
  assert(/13 pages got no stamp: it wouldn't fit/.test(toast), 'toast: ' + toast);
  // and every stamp drawn is on its page
  const off = await t.eval(async () => {
    const { objectBounds } = await import('./js/render.js');
    return window.__ls.doc.pages.flatMap((p) => p.objects.filter((o) => o.tag).map((o) => objectBounds(o)).filter((b) => b.x < 0 || b.y < 0 || b.x + b.w > p.width || b.y + b.h > p.height));
  });
  assert(!off.length, 'stamps off the page: ' + JSON.stringify(off));
  // the test hook refuses bad settings too
  const bad = await t.eval(() => window.__ls.features.pagenumbers.applySet({ slots: { bc: '{page}' }, pad: 99 }).then(() => 'ok', (e) => e.message));
  assert(bad === 'bad settings', 'hook accepted pad 99: ' + bad);
  assert(!t.errors().length, 'console errors: ' + t.errors().join('\n'));
  console.log('p200 ok');
};
