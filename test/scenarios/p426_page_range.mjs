// Organize Pages' Pages field: what is typed selects at once (3-9, 14; 12- to the end; all), shows what
// is selected while nobody types in it, and refuses what is no list of this document's pages in place: the
// selection stays, Return says why beside it, Escape puts the selection's own text back. The choice beside
// it selects all, the odd or the even pages. A page's check takes it in or out of the selection, the others
// as they are, and opens nothing. The commands say how many pages they act on. No page operation comes of
// any of it. The page box is exactly where the rail has it.
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch }) => {
  const file = await makeBig(TMP + 'vec42.pdf', 42, { scanEvery: 0 });
  const t = await launch(file, { userData: TMP + 'profile-p426' });
  const box = (id) => t.eval((id) => { const r = document.getElementById(id).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].join(); }, id);
  const rail = await box('nav-page-box');
  await t.eval(() => window.__ls.run('organize.toggle'));
  await t.idle(600);
  assert((await box('org-page-box')) === rail, 'the page box is where the rail has it: ' + [rail, await box('org-page-box')]);
  const st = () => t.eval(() => ({ sel: window.__lsOrganize.sel().map((i) => i + 1).join(), v: document.getElementById('org-range').value, bad: document.getElementById('org-range').classList.contains('bad'), err: document.querySelector('.org-error').hidden ? '' : document.querySelector('.org-error').textContent, count: document.querySelector('.org-count').hidden ? '' : document.querySelector('.org-count').textContent, kind: document.querySelector('.org-which select').value, del: document.querySelector('.org-bar [aria-label=Delete]').textContent.trim(), focus: document.activeElement.id, undo: window.__ls.history.undoStack.length, open: window.__lsOrganize.isOpen() }));
  const type = async (s, key = null) => { await t.win.click('#org-range', { clickCount: 3 }); await t.win.keyboard.press('Backspace'); await t.win.keyboard.type(s); if (key) await t.win.keyboard.press(key); await t.idle(80); };
  await t.eval(() => window.__lsOrganize.setSel([]));
  let s = await st();
  assert(s.v === '' && s.count === '42 pages' && s.del === 'Delete', 'nothing selected: ' + JSON.stringify(s));
  await type('3-9, 14');
  s = await st();
  assert(s.sel === '3,4,5,6,7,8,9,14' && s.v === '3-9, 14' && s.count === '8 of 42 selected' && s.del === 'Delete 8 pages' && s.focus === 'org-range', 'typed: selected at once: ' + JSON.stringify(s));
  for (const [x, want] of [['40-', '40,41,42'], ['-2', '1,2'], ['5,5,4', '4,5'], [' 7 - 8 ', '7,8'], ['', '']]) {
    await type(x);
    s = await st();
    assert(s.sel === want && !s.err, `"${x}": ${want}: ` + JSON.stringify(s));
  }
  // refused in place: nothing selected changes, Return says why, the field keeps the keyboard
  await type('10-12', 'Enter');
  s = await st();
  assert(s.sel === '10,11,12' && s.v === '10-12' && s.focus !== 'org-range', 'Return: done: ' + JSON.stringify(s));
  for (const [x, why] of [['43', /past the end/], ['0', /start at 1/], ['9-3', /comes after/], ['3 to 9', /not a page or a range/], ['2,x', /not a page or a range/], ['1e1', /not a page/]]) {
    await t.eval(() => window.__lsOrganize.setSel([9, 10, 11]));
    await type('8'); // (what was valid on the way is selected; from there the rest is refused)
    const was = (await st()).sel;
    await t.win.keyboard.press('Backspace');
    await t.eval(() => window.__lsOrganize.setSel([9, 10, 11]));
    await t.eval((x) => { const e = document.getElementById('org-range'); e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); }, x);
    await t.win.keyboard.press('Enter');
    await t.idle(60);
    s = await st();
    assert(was === '8' && s.sel === '10,11,12' && s.bad && why.test(s.err) && s.v === x && s.focus === 'org-range' && s.open, `"${x}" refused in place: ` + JSON.stringify(s));
    await t.win.keyboard.press('Escape');
    await t.idle(60);
    s = await st();
    assert(!s.bad && !s.err && s.v === '10-12' && s.sel === '10,11,12' && s.open, `"${x}": Escape: the selection's own text again: ` + JSON.stringify(s));
  }
  // all, odd, even; Clear
  for (const [k, n, first] of [['all', 42, '1'], ['odd', 21, '1'], ['even', 21, '2']]) {
    await t.win.selectOption('.org-which select', k);
    await t.idle(80);
    s = await st();
    assert(s.sel.split(',').length === n && s.sel.split(',')[0] === first && s.kind === k, `${k}: ` + JSON.stringify(s).slice(0, 160));
  }
  await t.win.click('.org-info .link');
  await t.idle(80);
  s = await st();
  assert(s.sel === '' && s.v === '' && s.kind === 'range', 'Clear: ' + JSON.stringify(s));
  // the checks
  const check = async (i) => { const c = await t.eval((i) => window.__lsOrganize.cellPoint(i), i); await t.win.mouse.move(c.x - 3, c.y); await t.win.mouse.move(c.x, c.y); await t.idle(60); const r = await t.eval((i) => { const e = [...document.querySelectorAll('.org-cell')].find((x) => x._page === window.__ls.doc.pages[i]).querySelector('.org-check').getBoundingClientRect(); return { x: e.left + e.width / 2, y: e.top + e.height / 2 }; }, i); await t.win.mouse.click(r.x, r.y); await t.idle(80); };
  for (const i of [1, 3, 4]) await check(i);
  s = await st();
  assert(s.sel === '2,4,5' && s.v === '2, 4-5', 'three checks: three pages, the field says so: ' + JSON.stringify(s));
  await check(3);
  await check(3);
  await check(3);
  s = await st();
  assert(s.sel === '2,5' && s.open, 'a check takes a page out, and a double press opens nothing: ' + JSON.stringify(s));
  assert(s.undo === 0, 'no page operation came of it');
  const e = t.errors();
  await t.close();
  assert(!e.length, 'console errors: ' + e.join('\n'));
};
