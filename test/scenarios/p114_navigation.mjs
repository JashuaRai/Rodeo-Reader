// Page navigation and the sidebar: the rail's page box ("12 of 40", type a number
// + Enter), Home / End / PageUp / PageDown / ⌘↑ / ⌘↓, page.goto through the same
// code; the sidebar width (drag the edge, remembered across launches, a tab's
// minWidth); the registry refuses the single-letter tool keys.
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const file = await makeBig(TMP + 'big40.pdf', 40);
  const profile = TMP + 'profile-p114-' + process.pid; // fresh: a failed run can't leave its width behind
  const t = await launch(file, { userData: profile });
  await t.idle();
  const cur = () => t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current) + 1);
  const box = () => t.eval(() => `${document.getElementById('nav-page-box').value} ${document.getElementById('nav-page-count').textContent}`);
  assert((await box()) === '1 of 40', 'page box at start: ' + (await box()));

  // type a page number + Enter
  await t.win.click('#nav-page-box');
  await t.win.keyboard.type('25');
  await t.win.keyboard.press('Enter');
  await t.idle(300);
  assert((await cur()) === 25 && (await box()) === '25 of 40', 'page box jump: ' + (await cur()) + ' ' + (await box()));
  assert(await t.eval(() => window.__ls.views.get(window.__ls.current).visible), 'page 25 not shown');
  // a bad number toasts and keeps the page
  await t.win.click('#nav-page-box');
  await t.win.keyboard.type('99');
  await t.win.keyboard.press('Enter');
  await t.idle(200);
  assert((await cur()) === 25 && /No page 99/.test(await t.eval(() => document.getElementById('toast').textContent)), 'bad page number');
  assert((await box()) === '25 of 40', 'box after a bad number: ' + (await box()));

  // keys (focus back on the document)
  await t.eval(() => document.getElementById('viewport').focus());
  const key = async (k, want) => {
    await t.key(k);
    await t.idle(150);
    assert((await cur()) === want, `${k}: page ${await cur()}, want ${want}`);
  };
  await key('PageDown', 26);
  await key('PageUp', 25);
  await key('End', 40);
  await key('Home', 1);
  await key('Meta+ArrowDown', 40);
  await key('Meta+ArrowUp', 1);
  await key('PageUp', 1);
  // page.goto (the Go to Page… command) uses the same code
  await t.eval(() => window.__ls.commands['page.goto'](12));
  await t.idle(200);
  assert((await cur()) === 12 && (await box()) === '12 of 40', 'page.goto 12');
  // scrolling updates the box
  // (a user scroll: the page a jump asked for stays current until the user scrolls)
  const vpc = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await t.win.mouse.move(vpc.x, vpc.y);
  for (let i = 0; i < 40; i++) await t.win.mouse.wheel(0, 2000);
  await t.idle(400);
  assert((await box()) === '40 of 40', 'box after scrolling to the end: ' + (await box()));

  // sidebar width: drag the edge from 132 to ~250
  const sideW = () => t.eval(() => Math.round(document.getElementById('side-grip').previousElementSibling.getBoundingClientRect().width));
  const w0 = await sideW();
  assert(w0 === 132, 'default sidebar width ' + w0);
  const g = await t.eval(() => { const r = document.getElementById('side-grip').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 200 }; });
  await t.win.mouse.move(g.x, g.y);
  await t.win.mouse.down();
  await t.win.mouse.move(g.x + 60, g.y, { steps: 3 });
  await t.win.mouse.move(g.x + 118, g.y, { steps: 3 });
  await t.win.mouse.up();
  await t.idle(200);
  const w1 = await sideW();
  assert(Math.abs(w1 - 250) <= 3, 'dragged sidebar width ' + w1);
  // thumbnails still line up with pages after the resize
  // (groups far from view are out of the DOM: the ones in it are numbered in order; the sidebar
  // follows the current page, page 40 here, so they need not start at 1: W5-J)
  assert(await t.eval(() => { const l = [...document.querySelectorAll('#thumbs .thumb span')].map((x) => +x.textContent); return l.length >= 8 && l.every((n, i) => n === l[0] + i); }), 'thumbnails after resize');

  // a sidebar tab with minWidth widens the sidebar while shown, then the user's width is back
  await t.eval(() => window.__ls.features.addSidebarTab({ id: 'wide', title: 'Wide', minWidth: 320, render: (el) => (el.textContent = 'wide tab') }));
  await t.eval(() => window.__ls.features.showSidebarTab('wide'));
  await t.idle(100);
  assert((await sideW()) === 320, 'minWidth tab: ' + (await sideW()));
  await t.eval(() => window.__ls.features.showSidebarTab('thumbs'));
  await t.idle(100);
  assert(Math.abs((await sideW()) - w1) <= 1, 'back to the user width: ' + (await sideW()));

  // the registry refuses the tool letters, in keys and as single-key menu accelerators
  const refused = await t.eval(() => {
    const out = [];
    for (const def of [{ id: 'bad1', keys: { t: () => {} } }, { id: 'bad2', keys: { L: () => {} } }, { id: 'bad3', menu: [{ menu: 'Tools', label: 'X', accelerator: 'S', cmd: 'zoomFit' }] }]) {
      try {
        window.__ls.features.registerFeature(def);
        out.push(def.id + ' accepted');
      } catch (e) {
        out.push(/tool key/.test(e.message) ? 'refused' : e.message);
      }
    }
    // a modified letter is fine
    window.__ls.features.registerFeature({ id: 'ok1', keys: { 'Mod+Alt+t': () => {} } });
    return out;
  });
  assert(refused.every((r) => r === 'refused'), 'tool keys: ' + refused);
  await t.close();

  // the width is remembered by the next launch (same profile)
  const t2 = await launch(file, { userData: profile });
  await t2.idle();
  const w2 = await t2.eval(() => Math.round(document.getElementById('side-grip').previousElementSibling.getBoundingClientRect().width));
  assert(Math.abs(w2 - w1) <= 1, 'sidebar width not remembered: ' + w2 + ' vs ' + w1);
  await t2.eval(() => window.__ls.setSideWidth(132, true)); // leave the profile as found
  const errs = [...t.errors(), ...t2.errors()].filter((e) => !/Warning: /.test(e));
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
