// The page fields while navigation waits for a text edit (review r16 of b271084), on all three
// fields (title bar, status bar, navigator): (1) the step buttons are enabled by the page the
// queue will arrive at, so on page 1 a jump to 10 then Previous lands on 9, Next then Previous
// lands back on 1, and on the last page a jump to 10 then Next lands on 11; (2) a reorder that
// keeps the page count keeps a focused field's draft (its value and selection).
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const FIELDS = ['tb-page-box', 'page-box', 'nav-page-box'];
const STEP = { 'tb-page-box': '#tb-pages', 'page-box': '#tb-pages', 'nav-page-box': '#page-nav' };

export default async ({ launch }) => {
  const file = await makeBig(TMP + 'vec42.pdf', 42, { scanEvery: 0 });
  const t = await launch(file);
  const { mouse, keyboard } = t.win;
  const wait = (fn, arg) => t.win.waitForFunction(fn, arg, { polling: 20, timeout: 15000 });
  const cur = () => t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current) + 1);
  const center = (sel) => t.eval((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
  const clickSel = async (sel) => { const c = await center(sel); await mouse.click(c.x, c.y); };
  // a text edit on `page` held by font matching for `ms`
  const pending = async (page, ms) => {
    await t.eval(([page, ms]) => {
      const a = window.__ls;
      a.textMatchDelay = 0;
      a.setTool('move');
      a.setZoom(1);
      a.goToPage(page);
    }, [page, ms]);
    await t.idle(200);
    await t.eval((ms) => { const a = window.__ls; a.setTool('text'); a.textMatchDelay = ms; document.getElementById('viewport').focus(); }, ms);
    const p = await t.pt(page - 1, 80, 47);
    await mouse.click(p.x, p.y);
    await keyboard.type('ZQ');
    await wait(() => !document.querySelector('#busy').hidden && document.querySelector('#busy-text').textContent === 'Matching the font…');
  };
  const settle = async () => {
    await wait(() => !window.__ls.editor.isOpen || true);
    await t.idle(300);
    await t.eval(() => { const a = window.__ls; if (a.editor.isOpen) a.features.commitText(); a.textMatchDelay = 0; a.setTool('move'); });
    await t.idle(200);
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(200);
  };
  const enter = async (id, text) => {
    await clickSel('#' + id);
    await keyboard.type(text);
    await keyboard.press('Enter');
  };
  for (const id of FIELDS) {
    const box = STEP[id];
    // page 1: a jump to 10, then Previous
    await pending(1, 1900);
    await enter(id, '10');
    assert(!(await t.eval((s) => document.querySelector(s + ' .pg-step[data-step="-1"]').disabled, box)), `${id}: Previous enabled once a jump to 10 is queued`);
    await clickSel(box + ' .pg-step[data-step="-1"]');
    await wait(() => !window.__ls.editor.isOpen && document.querySelector('#busy').hidden);
    await t.idle(300);
    assert((await cur()) === 9, `${id}: page 1, jump to 10, Previous: page 9, not ${await cur()}`);
    await settle();
    // page 1: Next then Previous
    await pending(1, 1900);
    await clickSel(box + ' .pg-step[data-step="1"]');
    await clickSel(box + ' .pg-step[data-step="-1"]');
    await wait(() => !window.__ls.editor.isOpen && document.querySelector('#busy').hidden);
    await t.idle(300);
    assert((await cur()) === 1, `${id}: page 1, Next then Previous: page 1, not ${await cur()}`);
    await settle();
    // the last page: a jump to 10, then Next
    await pending(42, 1900);
    await enter(id, '10');
    await clickSel(box + ' .pg-step[data-step="1"]');
    await wait(() => !window.__ls.editor.isOpen && document.querySelector('#busy').hidden);
    await t.idle(300);
    assert((await cur()) === 11, `${id}: page 42, jump to 10, Next: page 11, not ${await cur()}`);
    await settle();

    // a reorder with the same page count keeps a draft
    await pending(1, 2800);
    const order0 = await t.eval(() => window.__ls.doc.pages.slice(0, 3).map((p) => p.id));
    await t.win.locator('#thumbs .thumb').filter({ hasText: /^2$/ }).click({ button: 'right', timeout: 1500 });
    await t.win.locator('.ctx-menu').getByText('Move down', { exact: true }).click({ timeout: 1500 });
    await clickSel('#' + id);
    await keyboard.type('13');
    await keyboard.press('Shift+ArrowLeft');
    const draft = await t.eval((id) => { const e = document.getElementById(id); return { v: e.value, s: [e.selectionStart, e.selectionEnd], st: window.__lsPageFields.find((f) => f.id === id).state() }; }, id);
    assert(draft.v === '13' && draft.st === 'draft', `${id}: the draft typed: ` + JSON.stringify(draft));
    await wait((second) => window.__ls.doc.pages[2].id === second, order0[1]);
    await t.idle(200);
    const kept = await t.eval((id) => { const e = document.getElementById(id); return { v: e.value, s: [e.selectionStart, e.selectionEnd], st: window.__lsPageFields.find((f) => f.id === id).state(), focus: document.activeElement.id }; }, id);
    assert(kept.v === '13' && kept.st === 'draft' && kept.focus === id && kept.s.join() === draft.s.join(), `${id}: the reorder kept the draft: ` + JSON.stringify({ draft, kept }));
    const others = await t.eval((id) => window.__lsPageFields.filter((f) => f.id !== id && f.id !== 'org-page-box').map((f) => document.getElementById(f.id).value), id);
    await keyboard.press('Enter');
    await t.idle(300);
    assert((await cur()) === 13, `${id}: Enter on the kept draft: page 13, not ${await cur()}`);
    assert(others.every((v) => v === '1'), `${id}: the other fields (SHOWING) still showed the page: ` + others);
    await settle();
    await t.eval(() => window.__ls.run('undo')); // (the move)
    await t.idle(200);
  }
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
