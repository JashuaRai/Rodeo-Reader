// The page sidebar: resized by its visible edge grip (and setSideWidth), thumbnails in 1, 2 or
// 4 columns as it widens (the layout model matches the boxes), on the right to start, moved left and back
// (View ▸ Page Sidebar ▸ Left / Right, dragging the head's grip), hidden and shown (the head's
// button, the rail's switch, ⌥⌘S), each keeping the document's place (the anchor rule,
// page-current at most once), all remembered across a relaunch.
import { rmSync } from 'node:fs';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

const place = (t) => t.eval(() => {
  const a = window.__ls, i = a.doc.pages.indexOf(a.current), v = document.getElementById('viewport'), r = v.getBoundingClientRect(), b = a.pageRectModel(i);
  return { cur: i + 1, top: Math.round((b.top - r.top) * 10) / 10, gapL: Math.round(b.left - r.left - v.clientLeft), gapR: Math.round(r.left + v.clientLeft + v.clientWidth - b.right), vw: v.clientWidth, vl: Math.round(r.left), events: (window.__pc || []).length };
});
const menuClick = (t, label, sub = 'Page Sidebar') => t.app.evaluate(({ Menu, BrowserWindow }, [label, sub]) => {
  const view = Menu.getApplicationMenu().items.find((i) => i.label === 'View');
  const s = view.submenu.items.find((i) => i.label === sub);
  s.submenu.items.find((i) => i.label === label).click(undefined, BrowserWindow.getAllWindows()[0]);
}, [label, sub]);
const menuState = (t) => t.app.evaluate(({ Menu }) => {
  const view = Menu.getApplicationMenu().items.find((i) => i.label === 'View');
  const s = view.submenu.items.find((i) => i.label === 'Page Sidebar');
  return s ? s.submenu.items.filter((i) => i.type !== 'separator').map((i) => [i.label, i.checked, i.accelerator || '']) : null;
});
// every thumbnail box in the DOM where the layout model puts it
const modelMatches = (t) => t.eval(() => {
  const a = window.__ls, L = a.thumbLayout(), th = document.getElementById('thumbs'), r = th.getBoundingClientRect();
  let bad = [], checked = 0;
  for (const e of th.querySelectorAll('.thumb-chunk .thumb')) {
    const i = a.doc.pages.indexOf(e._thumb.page), b = e.getBoundingClientRect();
    if (!b.height) continue;
    const y = b.top - r.top - th.clientTop + th.scrollTop, k = L.rowOf[i];
    checked++;
    if (Math.abs(y - L.tops[k]) > 1.5) bad.push([i, y, L.tops[k]]);
  }
  const cols = new Set([...th.querySelectorAll('.thumb-chunk .thumb')].slice(0, 8).map((e) => Math.round(e.getBoundingClientRect().left))).size;
  return { bad: bad.slice(0, 4), checked, cols, model: L.cols };
});

export default async ({ launch }) => {
  const file = await makeBig(TMP + 'big600.pdf', 600);
  const userData = TMP + 'profile-p324';
  rmSync(userData, { recursive: true, force: true });
  const t = await launch(file, { userData });
  await t.idle();
  await t.eval(() => { window.__pc = []; window.__ls.features.on('page-current', (p) => window.__pc.push(p)); });
  // the head: its title (the grip), hide; the rail's switch; the edge, a line along all of it
  const head = await t.eval(() => {
    const h = document.getElementById('side-head');
    return { first: h?.parentElement.firstElementChild === h, title: h.querySelector('.side-title').textContent, grip: !!h.querySelector('.side-move'), hide: !!h.querySelector('.side-hide'), toggle: !!document.querySelector('#page-rail .side-tab[data-side=thumbs]'), edge: parseFloat(getComputedStyle(document.getElementById('side-grip'), '::after').height) === document.getElementById('side-grip').offsetHeight, cursor: getComputedStyle(document.getElementById('side-grip')).cursor };
  });
  assert(head.first && head.title === 'Pages' && head.grip && head.hide && head.toggle && head.edge && head.cursor === 'col-resize', 'the head and the edge grip: ' + JSON.stringify(head));
  let ms = await menuState(t);
  assert(JSON.stringify(ms) === JSON.stringify([['Show Page Sidebar', true, 'CmdOrCtrl+Alt+S'], ['Left', false, ''], ['Right', true, '']]), 'View ▸ Page Sidebar: ' + JSON.stringify(ms));
  // on the right to start, between the view and the rail; moved left for what follows
  const first = await t.eval(() => { const b = (q) => document.querySelector(q).getBoundingClientRect(); return { s: [b('#sidebar').left, b('#sidebar').right], v: b('#viewport').right, rail: b('#page-rail').left, w: b('#sidebar').width }; });
  assert(first.w === 152 && first.s[0] >= first.v - 0.5 && Math.abs(first.s[1] - first.rail) <= 0.5, 'on the right to start, 152 px: ' + JSON.stringify(first));
  await menuClick(t, 'Left');
  await t.idle(300);
  await t.eval(() => window.__ls.goToPage(120));
  await t.idle(300);
  await t.eval(() => document.getElementById('viewport').scrollBy(0, 150));
  await t.idle(300);
  await t.eval(() => (window.__pc.length = 0));
  const p0 = await place(t);
  // (across: centred where it fits; where it doesn't, its left edge in view, p333)
  const placed = (x) => (x.gapL + x.gapR >= 0 ? Math.abs(x.gapL - x.gapR) <= 1 : x.gapL >= 0 && x.gapL <= 33);
  const same = (a, b, what) => assert(a.cur === b.cur && Math.abs(a.top - b.top) <= 1 && placed(a) && placed(b) && b.events <= 1, `${what}: the document kept its place: ` + JSON.stringify({ before: a, after: b }));

  // resize by dragging the edge grip; 2 columns, then 4, then back to 1
  const g = await t.eval(() => { const r = document.getElementById('side-grip').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await t.win.mouse.move(g.x, g.y);
  await t.win.mouse.down();
  await t.win.mouse.move(g.x + 60, g.y, { steps: 4 });
  await t.win.mouse.move(g.x + 140, g.y, { steps: 4 });
  await t.win.mouse.up();
  await t.idle(300);
  let w = await t.eval(() => document.getElementById('sidebar').getBoundingClientRect().width);
  let p1 = await place(t);
  assert(Math.abs(w - 292) <= 2, 'dragged 140 px wider: ' + w);
  same(p0, p1, 'wider by the grip');
  let mm = await modelMatches(t);
  assert(mm.model === 2 && mm.cols === 2 && !mm.bad.length && mm.checked > 8, 'two columns, the model matches the boxes: ' + JSON.stringify(mm));
  await t.eval(() => (window.__pc.length = 0));
  await t.eval(() => window.__ls.setSideWidth(540, true));
  await t.idle(300);
  mm = await modelMatches(t);
  same(p1, (p1 = await place(t)), '540 px');
  assert(mm.model === 4 && mm.cols === 4 && !mm.bad.length, 'four columns: ' + JSON.stringify(mm));
  // the current page's thumbnail stays in view as the columns change
  const curIn = () => t.eval(() => { const a = window.__ls, th = document.getElementById('thumbs'), L = a.thumbLayout(), k = L.rowOf[a.doc.pages.indexOf(a.current)]; return L.tops[k] >= th.scrollTop - 1 && L.tops[k] + L.hs[k] <= th.scrollTop + th.clientHeight + 1; });
  assert(await curIn(), 'the current thumbnail is in view with four columns');
  await t.eval(() => window.__ls.setSideWidth(160, true));
  await t.idle(300);
  same(p1, (p1 = await place(t)), '160 px');
  mm = await modelMatches(t);
  assert(mm.model === 1 && mm.cols === 1 && !mm.bad.length, 'one column again: ' + JSON.stringify(mm));
  assert(await curIn(), 'the current thumbnail is in view with one column');

  // right: the menu item; then back by dragging the head's grip across the middle
  await t.eval(() => (window.__pc.length = 0));
  await menuClick(t, 'Right');
  await t.idle(300);
  let lay = await t.eval(() => { const s = document.getElementById('sidebar').getBoundingClientRect(), v = document.getElementById('viewport').getBoundingClientRect(), pn = document.getElementById('page-rail').getBoundingClientRect(), gr = document.getElementById('side-grip').getBoundingClientRect(); return { s: [s.left, s.right], v: [v.left, v.right], rail: pn.left, grip: gr.left }; });
  assert(lay.s[0] >= lay.v[1] - 1 && lay.s[1] <= lay.rail + 1 && Math.abs(lay.grip + 6 - lay.s[0]) <= 0.5 && lay.grip >= lay.v[1] - 0.5, 'docked right: document, the grip in its own 6 px, the sidebar, the rail: ' + JSON.stringify(lay));
  same(p1, (p1 = await place(t)), 'moved right');
  ms = await menuState(t);
  assert(ms[1][1] === false && ms[2][1] === true, 'the menu marks Right: ' + JSON.stringify(ms));
  // the edge grip on the left edge now: dragging it left widens
  const g2 = await t.eval(() => { const r = document.getElementById('side-grip').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await t.win.mouse.move(g2.x, g2.y);
  await t.win.mouse.down();
  await t.win.mouse.move(g2.x - 100, g2.y, { steps: 5 });
  await t.win.mouse.up();
  await t.idle(300);
  w = await t.eval(() => document.getElementById('sidebar').getBoundingClientRect().width);
  assert(Math.abs(w - 260) <= 2, 'docked right, the grip dragged left widens: ' + w);
  same(p1, (p1 = await place(t)), 'right, wider');
  await t.eval(() => (window.__pc.length = 0));
  const hg = await t.eval(() => { const r = document.querySelector('#side-head .side-move').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await t.win.mouse.move(hg.x, hg.y);
  await t.win.mouse.down();
  await t.win.mouse.move(hg.x - 300, hg.y + 40, { steps: 5 });
  // the dock hint: where the sidebar would go, only while that is the other side and the pointer
  // is over the main area (docked right now: the right half and the title bar show none)
  const hintAt = async (x, y) => {
    await t.win.mouse.move(x, y, { steps: 4 });
    return t.eval(() => { const h = document.querySelector('.side-dock-hint'), m = document.getElementById('main').getBoundingClientRect(); if (!h || h.hidden) return null; const r = h.getBoundingClientRect(); return { l: Math.round(r.left - m.left), t: Math.round(r.top - m.top), h: Math.round(r.height - m.height) }; });
  };
  const mid = await t.eval(() => { const r = document.getElementById('main').getBoundingClientRect(); return r.left + r.width / 2; });
  const hints = { right: await hintAt(mid + 60, hg.y + 40), left: await hintAt(mid - 60, hg.y + 40), title: await hintAt(mid - 60, 15), leftAgain: await hintAt(mid - 60, hg.y + 60) };
  await t.win.mouse.move(200, hg.y + 60, { steps: 5 });
  await t.win.mouse.up();
  await t.idle(300);
  lay = await t.eval(() => { const s = document.getElementById('sidebar').getBoundingClientRect(), v = document.getElementById('viewport').getBoundingClientRect(); return { s: s.right, v: v.left, side: window.__lsSidebar.side() }; });
  assert(lay.side === 'left' && lay.s <= lay.v + 1, 'the head dragged to the left half: docked left: ' + JSON.stringify(lay));
  assert(!hints.right && !hints.title && hints.left && JSON.stringify(hints.left) === JSON.stringify({ l: 256, t: 0, h: 0 }) && hints.leftAgain, 'the dock hint: on the left side beside the tools, full height, only over the main area\'s left half: ' + JSON.stringify(hints));
  assert(!(await t.eval(() => document.querySelector('.side-dock-hint'))), 'the dock hint is gone after the release');
  same(p1, (p1 = await place(t)), 'dragged back left');

  // hide: the head's button; show: the title-bar toggle; hide and show by ⌥⌘S (the menu item)
  await t.eval(() => (window.__pc.length = 0));
  await t.eval(() => document.querySelector('#side-head .side-hide').click());
  await t.idle(300);
  let hid = await t.eval(() => ({ s: getComputedStyle(document.getElementById('sidebar')).display, g: getComputedStyle(document.getElementById('side-grip')).display, shown: window.__lsSidebar.shown(), on: getComputedStyle(document.querySelector('.side-tab[data-side=thumbs]')).backgroundColor !== 'rgba(0, 0, 0, 0)' }));
  const p2 = await place(t);
  assert(hid.s === 'none' && hid.g === 'none' && !hid.shown && !hid.on && p2.vw > p1.vw + 200, 'hidden: the document view takes the room: ' + JSON.stringify([hid, p1, p2]));
  same(p1, p2, 'hidden');
  await t.eval(() => document.querySelector('.side-tab[data-side=thumbs]').click());
  await t.idle(300);
  same(p2, (p1 = await place(t)), 'shown again (the switch in the rail)');
  await menuClick(t, 'Show Page Sidebar');
  await t.idle(300);
  assert(!(await t.eval(() => window.__lsSidebar.shown())) && (await menuState(t))[0][1] === false, 'the menu item hides it, unchecked');
  same(p1, (p1 = await place(t)), 'hidden from the menu');
  // remembered: right, hidden, 300 wide
  await menuClick(t, 'Right');
  await t.idle(200);
  await t.eval(() => window.__ls.setSideWidth(300, true));
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  const t2 = await launch(file, { userData });
  await t2.idle();
  const st = await t2.eval(() => ({ side: window.__lsSidebar.side(), shown: window.__lsSidebar.shown(), right: document.getElementById('main').classList.contains('side-right'), hidden: document.getElementById('main').classList.contains('side-hidden') }));
  assert(st.side === 'right' && st.right && !st.shown && st.hidden, 'remembered: right and hidden: ' + JSON.stringify(st));
  await t2.eval(() => window.__ls.run('sidebar.toggle'));
  await t2.idle(300);
  const w2 = await t2.eval(() => document.getElementById('sidebar').getBoundingClientRect().width);
  const mm2 = await modelMatches(t2);
  assert(Math.abs(w2 - 300) <= 2 && mm2.model === 2 && !mm2.bad.length, 'remembered: 300 px, two columns: ' + JSON.stringify([w2, mm2]));
  await t2.eval(() => { window.__ls.run('sidebar.left'); window.__ls.setSideWidth(152, true); });
  const e2 = t2.errors();
  await t2.close();
  assert(!e2.length, 'console errors: ' + e2.join('\n'));
};
