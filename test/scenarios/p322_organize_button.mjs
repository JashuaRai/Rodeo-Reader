// Organize Pages can be found: a title-bar button with the grid icon and the word "Organize"
// opens and closes the grid; ⇧⌘O and View ▸ Organize Pages stay. The zoom, Fit Width and the lock
// are in the rail only, the bars have none of them.
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch }) => {
  const file = await makeBig(TMP + 'big600.pdf', 600);
  const t = await launch(file);
  await t.idle();
  const b = await t.eval(() => {
    const e = document.getElementById('organize-btn'), r = e.getBoundingClientRect();
    return { text: e.textContent.trim(), svg: !!e.querySelector('svg'), w: r.width, inTitle: !!e.closest('#titlebar'), region: getComputedStyle(e).webkitAppRegion || getComputedStyle(e).appRegion };
  });
  assert(b.text === 'Organize' && b.svg && b.inTitle && b.w > 60 && b.region === 'no-drag', 'the title-bar button: grid icon and "Organize": ' + JSON.stringify(b));
  await t.eval(() => document.getElementById('organize-btn').click());
  await t.idle(300);
  assert(await t.eval(() => window.__lsOrganize.isOpen()), 'a click opens the grid');
  await t.eval(() => document.getElementById('organize-btn').click());
  await t.idle(300);
  assert(!(await t.eval(() => window.__lsOrganize.isOpen())), 'a second click closes it');
  const acc = await t.app.evaluate(({ Menu }) => {
    const find = (items) => { for (const i of items) { if (i.label === 'Organize Pages') return i.accelerator; const s = i.submenu && find(i.submenu.items); if (s) return s; } };
    return find(Menu.getApplicationMenu().items);
  });
  assert(/Shift\+O$/.test(acc || ''), 'View ▸ Organize Pages, ⇧⌘O: ' + acc);
  const zoom = await t.eval(() => ['#page-nav', '#titlebar', '#status'].map((q) => [...document.querySelectorAll(`${q} [data-cmd]`)].map((e) => e.dataset.cmd).filter((c) => /^zoom|lock/.test(c)).join()));
  assert(zoom[0] === 'zoomFitWidth,zoomIn,zoomFit,zoomOut,view.lockSideways' && !zoom[1] && !zoom[2], 'the rail: Fit Width, +, %, −, lock; the bars none: ' + JSON.stringify(zoom));
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
