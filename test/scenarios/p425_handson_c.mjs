// The hands-on review's findings on tabs, closing and Organize:
// 1 a document opened while another tab is on page 62 starts at its own first page's top (by Open, by an
//   external open, by Extract); each tab keeps its own place
// 2 the close prompt names the documents with unsaved changes (one, several, from a clean tab in front)
// 3 Organize after deleting 100 pages: the title bar's Undo and Redo, over the grid, follow the history
// 4 the grid's current page and its cursor have different outlines; the left panel says the size of
//   the page you are on
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { install, open as openGrid, assert } from './lib_organize.mjs';

export default async ({ launch, OUT }) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 300; i++) d.addPage([60, 61, 62].includes(i) ? [792, 612] : [612, 792]).drawText('Packet page ' + i, { x: 60, y: 500, size: 20, font: f });
  const files = ['p425-one.pdf', 'p425-two.pdf', 'p425-three.pdf', 'p425-four.pdf'].map((n) => TMP + n);
  writeFileSync(files[0], await d.save());
  for (const x of files.slice(1)) copyFileSync(files[0], x);
  const userData = TMP + 'profile-p425';
  rmSync(userData, { recursive: true, force: true });
  const t = await launch(files[0], { userData });
  const st = () => t.eval(() => { const a = window.__ls, v = document.getElementById('viewport'); return { cur: a.doc.pages.indexOf(a.current) + 1, t: v.scrollTop, name: a.doc.name, box: document.getElementById('nav-page-box').value }; });
  const pick = async (n) => { await t.eval((n) => void window.__ls.showTab(n), n); await t.idle(400); };
  // 1
  await t.eval(() => { window.__ls.goToPage(62); });
  await t.idle(600);
  const size62 = await t.eval(() => ['title', 'pages', 'size'].map((k) => document.querySelector(`#panel [data-d=${k}]`).textContent).join());
  assert(size62 === 'Page 62,300,11 × 8.5 in', 'the left panel says this page\'s size: ' + size62);
  const p62 = await st();
  for (const how of ['openPath', 'openExternal']) {
    const file = files[how === 'openPath' ? 1 : 2];
    await t.eval(([how, file]) => void window.__ls[how](file), [how, file]);
    await t.win.waitForFunction((n) => window.__ls.doc?.name === n, file.split('/').pop(), { timeout: 15000 });
    await t.idle(900);
    const s = await st();
    assert(s.cur === 1 && s.t === 0 && s.box === '1', `${how}: opened at its first page: ` + JSON.stringify(s));
    await t.eval(() => window.__ls.goToPage(120));
    await t.idle(400);
  }
  const p120 = await st();
  await pick(0);
  let s = await st();
  assert(s.cur === 62 && Math.abs(s.t - p62.t) < 2, 'the first tab is where it was: ' + JSON.stringify([p62, s]));
  await pick(1);
  s = await st();
  assert(s.cur === 120 && Math.abs(s.t - p120.t) < 2, 'the second too: ' + JSON.stringify([p120, s]));
  await t.eval((x) => void window.__ls.openPath(x), files[3]);
  await t.win.waitForFunction(() => window.__ls.doc?.name === 'p425-four.pdf', null, { timeout: 15000 });
  await t.idle(600);
  // 2
  await t.app.evaluate(({ dialog }) => { globalThis.asked = []; dialog.showMessageBoxSync = (w, o) => (globalThis.asked.push(o), 2); });
  const ask = async () => { await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); await t.win.waitForTimeout(700); return t.app.evaluate(() => globalThis.asked.pop()); };
  await pick(0);
  await t.eval(() => window.__ls.run('rotatePage'));
  await t.idle(300);
  await pick(3);
  let q = await ask();
  assert(q?.message === 'Save changes to "p425-one.pdf" before closing?', 'one modified tab, behind a clean one: named: ' + JSON.stringify(q));
  await pick(1);
  await t.eval(() => window.__ls.run('rotatePage'));
  await t.idle(300);
  await pick(3);
  q = await ask();
  assert(/2 documents/.test(q.message) && q.detail.startsWith('p425-one.pdf\np425-two.pdf\n\n'), 'two: listed: ' + JSON.stringify(q));
  await pick(0);
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);
  q = await ask();
  assert(q.message === 'Save changes to "p425-two.pdf" before closing?', 'undone in one: the other only: ' + JSON.stringify(q));
  // 3
  await pick(3);
  await install(t);
  await openGrid(t);
  const buttons = () => t.eval(() => Object.fromEntries(['undo', 'redo'].map((c) => { const b = document.querySelector(`[data-cmd="${c}"]`), r = b.getBoundingClientRect(); return [c, !b.disabled && !b.classList.contains('off') && b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))]; })));
  const n = () => t.eval(() => window.__ls.doc.pages.length);
  assert(JSON.stringify(await buttons()) === '{"undo":false,"redo":false}', 'nothing to undo yet: ' + JSON.stringify(await buttons()));
  await t.eval(() => window.__o.setSel([...Array(100).keys()]));
  await t.win.getByRole('button', { name: 'Delete', exact: true }).first().click();
  await t.idle(600);
  assert((await n()) === 200 && (await t.eval(() => window.__o.isOpen())) && JSON.stringify(await buttons()) === '{"undo":true,"redo":false}', '100 pages deleted: Undo is there, in reach: ' + JSON.stringify([await n(), await buttons()]));
  await t.win.click('[data-cmd="undo"]');
  await t.idle(600);
  assert((await n()) === 300 && JSON.stringify(await buttons()) === '{"undo":false,"redo":true}', 'a click on it: 300 again, Redo: ' + JSON.stringify([await n(), await buttons()]));
  await t.win.click('[data-cmd="redo"]');
  await t.idle(600);
  assert((await n()) === 200 && (await t.eval(() => window.__o.isOpen())) && (await buttons()).undo, 'Redo: 200, Undo again');
  // 4
  await t.eval(() => window.__o.setSel([3]));
  await t.eval(() => window.__orgQuiet());
  await t.eval(() => { const c = [...document.querySelectorAll('.org-cell')].find((e) => e._page === window.__ls.doc.pages[3]); c.classList.remove('selected'); }); // (as ⌘-click leaves it: the cursor, not selected)
  const rings = await t.eval(() => [getComputedStyle(document.querySelector('.org-cell.current u')).boxShadow, getComputedStyle(document.querySelector('.org-cell.focus')).boxShadow].map((x) => x.match(/rgba?\([^)]*\)/)?.[0]));
  assert(rings[0] && rings[1] && rings[0] !== rings[1], 'the current page\'s mark (round its number) is not the cursor\'s: ' + rings);
  await t.eval(() => window.__o.setSel([3]));
  await t.win.screenshot({ path: OUT + 'p425_organize.png' });
  await t.eval(() => window.__ls.run('view.light'));
  await t.idle(300);
  await t.win.screenshot({ path: OUT + 'p425_organize_light.png' });
  // Extract: a new tab on its first page
  await t.eval(() => { window.__o.scroller().scrollTop = 4000; window.__o.setSel([80, 81, 82, 83, 84, 85]); });
  await t.win.getByRole('button', { name: 'Extract', exact: true }).first().click();
  await t.win.waitForFunction(() => window.__ls.doc.pages.length === 6, null, { timeout: 15000 });
  await t.eval(() => window.__o.isOpen() && window.__o.close());
  await t.idle(600);
  s = await st();
  assert(s.cur === 1 && s.t === 0, 'Extract: its first page: ' + JSON.stringify(s));
  const e = t.errors();
  await t.close();
  assert(!e.length, e.join('\n'));
};
