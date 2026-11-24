// The rail's Pages and Results are toggles: a press on the one whose panel is open closes it, on the
// other one switches; lit (and its filled icon) only while its panel is open; the panel's chevron
// closes it too. The page stays where the sideways lock's rule puts it, as with View ▸ Page Sidebar.
import { rmSync } from 'node:fs';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const FILE = TMP + 'p455.pdf';
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch }) => {
  const userData = TMP + 'profile-p455';
  rmSync(userData, { recursive: true, force: true });
  const t = await launch((await makeBig(FILE, 20), FILE), { userData });
  const see = () => t.eval(() => {
    const lit = (id) => { const b = document.querySelector(`.side-tab[data-side=${id}]`), f = b.querySelector('.fill'); return getComputedStyle(b).backgroundColor !== 'rgba(0, 0, 0, 0)' || !!(f && getComputedStyle(f).display !== 'none'); };
    const open = document.getElementById('sidebar').getClientRects().length > 0;
    const r = window.__ls.pageRectModel(window.__ls.doc.pages.indexOf(window.__ls.current)), v = document.getElementById('viewport').getBoundingClientRect();
    return { open: !open ? '' : document.getElementById('thumbs').hidden ? 'search' : 'thumbs', lit: ['thumbs', 'search'].filter(lit).join(), place: [Math.round(r.left - v.left), Math.round(r.top - v.top)].join() };
  });
  const press = async (sel) => {
    const c = await t.eval((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
    await t.win.mouse.click(c.x, c.y);
    await t.win.mouse.move(700, 450); // (off the button: its hover is not its state)
    await t.idle(350);
    return see();
  };
  const tab = (id) => press(`.side-tab[data-side=${id}]`);
  const is = (s, id, m) => assert(s.open === id && s.lit === id, `${m}: ${JSON.stringify(s)}`);
  for (const lock of [false, true]) for (const z of [1, 3]) {
    const m = `lock ${lock ? 'on' : 'off'}, zoom ${z}`;
    await t.eval(([l, z]) => { window.__lsNav.setLock(l, false); window.__ls.setZoom(z); }, [lock, z]);
    await t.idle(300);
    const s0 = await see();
    is(s0, 'thumbs', m + ', to start');
    await t.eval(() => window.__ls.run('sidebar.toggle'));
    await t.idle(350);
    const closed = await see();
    await t.eval(() => window.__ls.run('sidebar.toggle'));
    await t.idle(350);
    const opened = await see();
    let s = await tab('thumbs');
    is(s, '', m + ', Pages pressed with the pages open');
    assert(s.place === closed.place, `${m}: closed: the page where View ▸ Page Sidebar puts it: ` + [s.place, closed.place]);
    s = await tab('thumbs');
    is(s, 'thumbs', m + ', Pages again');
    assert(s.place === opened.place, `${m}: open again: the page's place: ` + [s.place, opened.place]);
    is(await tab('search'), 'search', m + ', Results with the pages open');
    is(await tab('search'), '', m + ', Results again');
    is(await tab('search'), 'search', m + ', Results of a closed panel');
    is(await tab('thumbs'), 'thumbs', m + ', Pages with the results open');
    is(await press('#side-head .side-hide'), '', m + ', the chevron');
    is(await tab('search'), 'search', m + ', Results after the chevron');
    is(await press('#side-head .side-hide'), '', m + ', the chevron, over the results');
    is(await tab('thumbs'), 'thumbs', m + ', Pages after it');
    assert(await t.eval(() => window.__lsSidebar.shown()), m + ': remembered as shown');
  }
  // Find's results shown for a list the user hid: Results closes them, and they come back the same way
  await t.eval(() => window.__ls.run('sidebar.toggle'));
  await t.eval(() => window.__ls.run('search.results'));
  await t.idle(300);
  is(await see(), 'search', 'Find shows its results');
  is(await tab('search'), '', 'Results closes them');
  await t.eval(() => window.__ls.run('search.results'));
  await t.idle(300);
  is(await see(), 'search', 'Find shows them again');
  // by the keyboard
  await t.eval(() => document.querySelector('.side-tab[data-side=search]').focus());
  await t.win.keyboard.press('Enter');
  await t.idle(300);
  assert((await see()).open === '', 'Enter on the focused button closes it');
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
