// Feature registry: menu merge, feature command, overlay painter, sidebar tab, host.feat round trip.
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/text_rotated.pdf');
  // events seen from the start of this test
  await t.eval(() => {
    window.__ev = [];
    for (const e of ['page-current', 'zoom', 'history', 'pages-changed', 'view-visible']) window.__ls.features.on(e, () => window.__ev.push(e));
  });

  // 1. the sample feature's menu item is in the application menu (View), with its accelerator
  const findItem = () => t.app.evaluate(({ Menu }) => {
    const view = Menu.getApplicationMenu().items.find((m) => m.label === 'View');
    const it = view?.submenu.items.find((i) => i.label === 'Go to Page…');
    return it ? { accel: it.accelerator, idx: view.submenu.items.indexOf(it) } : null;
  });
  let item = null;
  for (let i = 0; i < 40 && !item; i++) item = await findItem() || (await t.win.waitForTimeout(100), null);
  assert(item, 'Go to Page… not in the View menu');
  assert(/Alt\+G/i.test(item.accel || ''), 'wrong accelerator ' + item.accel);
  console.log('menu item', item);

  // 2. clicking it runs page.goto: askText dialog, type 3, OK -> page 3 is current
  await t.app.evaluate(({ Menu, BrowserWindow }) => {
    const view = Menu.getApplicationMenu().items.find((m) => m.label === 'View');
    view.submenu.items.find((i) => i.label === 'Go to Page…').click(undefined, BrowserWindow.getAllWindows()[0]);
  });
  await t.win.waitForSelector('#modal-root [data-in]', { timeout: 5000 });
  await t.win.fill('#modal-root [data-in]', '3');
  await t.win.click('#modal-root [data-ok]');
  await t.idle();
  const cur = await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current));
  assert(cur === 2, 'page.goto did not go to page 3: ' + cur);
  // also through runCommand with a number, and a bad number toasts instead
  await t.eval(() => window.__ls.run('page.goto'));
  await t.win.waitForSelector('#modal-root [data-in]');
  await t.win.fill('#modal-root [data-in]', '99');
  await t.win.click('#modal-root [data-ok]');
  await t.idle();
  const toastText = await t.eval(() => document.getElementById('toast').textContent);
  assert(/No page 99/.test(toastText), 'no toast for a bad page: ' + toastText);
  await t.eval(() => window.__ls.features.runCommand('zoomIn'));
  await t.idle();

  // 3. an overlay painter draws in page units on every visible page
  const px = await t.eval(async () => {
    const ls = window.__ls;
    ls.features.addOverlayPainter((ctx, page) => {
      if (page !== ls.current) return;
      ctx.fillStyle = 'rgb(255,0,0)';
      ctx.fillRect(10, 10, 20, 20);
    });
    await new Promise((r) => setTimeout(r, 50));
    const v = ls.views.get(ls.current);
    const s = v.overlay.width / ls.current.width;
    // one readback (two trip Chrome's willReadFrequently warning)
    const x0 = Math.round(20 * s), x1 = Math.round(40 * s), w = x1 - x0 + 1;
    const d = v.overlay.getContext('2d').getImageData(x0, x0, w, w).data;
    const at = (i, j) => [...d.slice((j * w + i) * 4, (j * w + i) * 4 + 4)];
    return { inside: at(0, 0), outside: at(w - 1, w - 1), s };
  });
  console.log('overlay', px);
  assert(px.inside[0] === 255 && px.inside[1] === 0 && px.inside[3] === 255, 'painter did not draw at (20,20)');
  assert(px.outside[3] === 0, 'painter drew outside its rect');

  // 4. sidebar: no strip with only thumbnails; a second tab brings the strip and switches panes
  assert(await t.eval(() => !document.getElementById('side-strip')), 'strip shown with one tab');
  await t.eval(() => window.__ls.features.addSidebarTab({ id: 'test', title: 'Test', render: (el) => (el.textContent = 'hello ' + window.__ls.doc.pages.length) }));
  const strip = await t.eval(() => [...document.querySelectorAll('#side-strip .side-tab')].map((b) => b.dataset.side));
  assert(strip.join() === 'thumbs,test', 'strip: ' + strip);
  await t.win.click('#side-strip [data-side=test]');
  const panes = await t.eval(() => ({ thumbs: document.getElementById('thumbs').hidden, text: document.querySelector('.side-pane[data-side=test]').textContent, shown: !document.querySelector('.side-pane[data-side=test]').hidden }));
  assert(panes.thumbs && panes.shown && panes.text === 'hello 3', 'sidebar switch: ' + JSON.stringify(panes));
  await t.win.click('#side-strip [data-side=thumbs]');
  assert(await t.eval(() => !document.getElementById('thumbs').hidden && document.querySelectorAll('#thumbs .thumb').length === 3), 'thumbnails not back');

  // 5. host.feat round-trips to main/ping.js
  const pong = await t.eval(() => window.host.feat('ping', 1, 'a'));
  assert(JSON.stringify(pong.pong) === '[1,"a"]' && pong.hidden === true, 'ping: ' + JSON.stringify(pong));

  // 6. events arrived; an edit fires history and pages-changed
  await t.eval(() => window.__ls.run('blankPage'));
  await t.idle();
  const ev = await t.eval(() => [...new Set(window.__ev)]);
  console.log('events', ev);
  for (const e of ['page-current', 'zoom', 'history', 'pages-changed']) assert(ev.includes(e), 'event missing: ' + e);
  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p100 ok');
};
