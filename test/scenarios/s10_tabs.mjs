// Tabs: open two files in one window, drag a lassoed piece from one file onto
// the other's tab and drop it there; lasso drags to another page copy.
const root = new URL('../..', import.meta.url).pathname;
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  const openTab = async (f) => {
    const n = await t.eval(() => window.__ls.tabs.length);
    await t.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('open-path', p), root + f);
    await t.win.waitForFunction((n) => window.__ls.tabs.length === n + 1 && document.querySelector('.page canvas.base')?.width > 10, n, { timeout: 30000 });
    await t.idle(600);
  };
  const state = () => t.eval(() => window.__ls.tabs.map((tb) => {
    const d = tb === window.__ls.tabs.find((x) => x.doc === window.__ls.doc) ? window.__ls.doc : tb.doc;
    return { name: d.name, pages: d.pages.map((p) => ({ objs: p.objects.length, layers: p.layers.length })) };
  }));
  const active = () => t.eval(() => window.__ls.tabs.findIndex((x) => x.doc === window.__ls.doc));
  const tabCenter = (i) => t.eval((i) => { const r = document.querySelectorAll('#tabs .tab')[i].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, i);

  await openTab('test/fixtures/clean_mixed.pdf');
  assert((await t.eval(() => document.querySelectorAll('#tabs .tab').length)) === 2, 'two tabs shown');
  assert((await active()) === 1, 'new file opens as the active tab');
  await t.shot('s10a_two_tabs');

  // back to the letter, lasso the heading, drag it onto tab 2 and drop on its page
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(500);
  await t.tool('lasso');
  await t.lassoRect(0, 66, 70, 270, 32);
  const a = await t.pt(0, 200, 85);
  await t.win.mouse.move(a.x, a.y);
  await t.win.mouse.down();
  await t.win.mouse.move(a.x + 30, a.y + 30, { steps: 5 });
  const tc = await tabCenter(1);
  await t.win.mouse.move(tc.x, tc.y, { steps: 8 });
  await t.win.waitForTimeout(400);
  await t.win.mouse.move(tc.x + 2, tc.y, { steps: 2 });
  await t.win.waitForFunction(() => window.__ls.doc.name.startsWith('clean_mixed'), null, { timeout: 5000 });
  await t.idle(300);
  const b = await t.pt(0, 300, 650);
  await t.win.mouse.move(b.x, b.y, { steps: 8 });
  await t.shot('s10b_carrying');
  await t.win.mouse.up();
  await t.idle(500);
  let s = await state();
  console.log('after cross-tab drag', JSON.stringify(s));
  assert(s[1].pages[0].objs === 1, 'piece landed in the other file');
  assert(s[0].pages[0].objs === 0 && s[0].pages[0].layers === 0, 'original left untouched');
  const landed = await t.eval(() => { const o = window.__ls.doc.pages[0].objects[0]; return { x: o.x, y: o.y, w: o.w }; });
  console.log('landed at', landed);
  assert(Math.abs(landed.x + 134 - 300) < 30 && Math.abs(landed.y + 15 - 650) < 30, 'dropped under the pointer');
  await t.shot('s10c_dropped');

  // undo in the target removes it; the source tab is unaffected
  await t.key('Meta+z');
  assert((await state())[1].pages[0].objs === 0, 'undo in target tab');
  await t.key('Meta+Shift+z');

  // ⌘C in one tab, ⌘V in the other
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(500);
  await t.tool('marquee');
  await t.drag(0, [[60, 470], [600, 560]]);
  await t.key('Meta+c');
  await t.eval(() => window.__ls.run('nextTab')); await t.idle(400);
  assert((await active()) === 1, 'next-tab shortcut');
  await t.move(0, 300, 300);
  await t.key('Meta+v');
  s = await state();
  assert(s[1].pages[0].objs >= 2, 'paste across tabs'); // (a picture, and its words as text: p440)

  // lasso drag to another page of the same file copies, same-page drag still moves
  await t.key('Control+Tab');
  assert((await active()) === 0, 'ctrl-tab switches');
  await t.tool('lasso');
  await t.eval(() => { const a = window.__ls; a.zoom = 0.45; a.run('zoomOut'); });
  await t.idle(600);
  await t.lassoRect(0, 66, 70, 270, 32);
  await t.dragTo(0, [200, 85], 1, [200, 200]);
  s = await state();
  console.log('after cross-page drag', JSON.stringify(s[0]));
  assert(s[0].pages[0].objs === 0 && s[0].pages[0].layers === 0 && s[0].pages[1].objs === 1, 'cross-page lasso drag copies');
  await t.lassoRect(0, 66, 70, 270, 32);
  await t.dragTo(0, [200, 85], 0, [330, 740]);
  s = await state();
  assert(s[0].pages[0].objs === 1 && s[0].pages[0].layers === 1, 'same-page drag moves and fills');

  // a moved object (move tool) dragged to another tab moves with it
  const n1 = s[1].pages[0].objs;
  await t.tool('move');
  const o = await t.eval(() => { const o = window.__ls.doc.pages[0].objects[0]; return { x: o.x + o.w / 2, y: o.y + o.h / 2 }; });
  const c0 = await t.pt(0, o.x, o.y);
  await t.win.mouse.move(c0.x, c0.y);
  await t.win.mouse.down();
  await t.win.mouse.move(c0.x + 20, c0.y - 20, { steps: 4 });
  const tc2 = await tabCenter(1);
  await t.win.mouse.move(tc2.x, tc2.y, { steps: 8 });
  await t.win.waitForTimeout(400);
  await t.win.mouse.move(tc2.x + 2, tc2.y, { steps: 2 });
  await t.win.waitForFunction(() => window.__ls.doc.name.startsWith('clean_mixed'), null, { timeout: 5000 });
  await t.idle(300);
  const d = await t.pt(0, 300, 200);
  await t.win.mouse.move(d.x, d.y, { steps: 6 });
  await t.win.mouse.up();
  await t.idle(500);
  s = await state();
  assert(s[1].pages[0].objs === n1 + 1 && s[0].pages[0].objs === 0, 'object moved across tabs');

  // releasing right on a tab (no hover wait) drops the copy centered in that file
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(500);
  await t.tool('lasso');
  await t.eval(() => { const a = window.__ls; a.zoom = 0.45; a.run('zoomOut'); });
  await t.idle(500);
  await t.lassoRect(0, 66, 180, 200, 40);
  const before0 = (await state())[0].pages[0];
  const r0 = await t.pt(0, 150, 200);
  await t.win.mouse.move(r0.x, r0.y);
  await t.win.mouse.down();
  await t.win.mouse.move(r0.x + 20, r0.y + 20, { steps: 4 });
  const tc3 = await tabCenter(1);
  await t.win.mouse.move(tc3.x, tc3.y, { steps: 3 });
  await t.win.mouse.up();
  await t.idle(600);
  s = await state();
  assert((await active()) === 1, 'release on a tab opens it');
  assert(s[1].pages[0].objs > n1 + 1, 'piece dropped into the tab');
  assert(JSON.stringify(s[0].pages[0]) === JSON.stringify(before0), 'source unchanged after release on tab');

  // closing a clean tab
  await openTab('test/fixtures/invoice.pdf');
  assert((await t.eval(() => window.__ls.tabs.length)) === 3, 'third tab');
  await t.eval(() => window.__ls.run('closeTab'));
  await t.idle(300);
  assert((await t.eval(() => window.__ls.tabs.length)) === 2, 'clean tab closed without prompting');
  // the × on an inactive clean tab closes it (not just selects it)
  await openTab('test/fixtures/invoice.pdf');
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(400);
  const x = await t.eval(() => { const r = document.querySelectorAll('#tabs .tab')[2].querySelector('.x').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await t.win.mouse.click(x.x, x.y);
  await t.idle(400);
  assert((await t.eval(() => window.__ls.tabs.length)) === 2 && (await active()) === 0, 'x closes inactive tab');
  assert((await t.eval(() => document.querySelectorAll('#tabs .tab.dirty').length)) === 2, 'edited tabs show the dot');
  await t.shot('s10d_final');
  // + opens an empty tab with the start screen; a file opened or dropped there fills it
  const n0 = await t.eval(() => window.__ls.tabs.length);
  await t.eval(() => document.querySelector('#tabs .tab-add').click());
  await t.idle(300);
  let nt = await t.eval(() => ({ n: window.__ls.tabs.length, empty: !document.getElementById('empty').hidden, label: document.querySelector('#tabs .tab.active .name').textContent, doc: !!window.__ls.doc }));
  console.log('after +', nt);
  assert(nt.n === n0 + 1 && nt.empty && nt.label === 'New Tab' && !nt.doc, '+ shows an empty start-screen tab');
  await t.eval(() => window.__ls.run('newTab'));
  await t.idle(200);
  assert((await t.eval(() => window.__ls.tabs.length)) === n0 + 1, 'a second + reuses the empty tab');
  await t.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('open-path', p), root + 'test/fixtures/invoice.pdf');
  await t.win.waitForFunction(() => window.__ls.doc?.name === 'invoice.pdf' && document.querySelector('.page canvas.base')?.width > 10, null, { timeout: 30000 });
  await t.idle(400);
  nt = await t.eval(() => ({ n: window.__ls.tabs.length, name: window.__ls.doc?.name, empty: !document.getElementById('empty').hidden }));
  console.log('after opening into it', nt);
  assert(nt.n === n0 + 1 && nt.name === 'invoice.pdf' && !nt.empty, 'file filled the empty tab');
  await t.eval(() => window.__ls.run('newTab'));
  await t.idle(200);
  await t.eval(() => window.__ls.run('closeTab'));
  await t.idle(300);
  assert((await t.eval(() => window.__ls.tabs.length)) === n0 + 1, 'empty tab closes');
  const errs = t.errors();
  if (errs.length) console.log(errs.join('\n'));
  assert(!errs.some((l) => /pageerror/.test(l)), 'no page errors');
  console.log('s10 ok');
};
