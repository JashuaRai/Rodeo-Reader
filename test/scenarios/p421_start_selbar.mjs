// The start screen's recent files; the commands under a lasso, marquee or wand selection: where
// the bar lies (never on the selection or the 8 px round it, inside the view, above the selection
// where the view ends), that it scrolls and zooms with it, is gone during a drag and with the
// selection, never starts a selection itself, and its commands; a selected page in Organize Pages
// shows its plate round the paper.
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const inv = new URL('../fixtures/invoice.pdf', import.meta.url).pathname;

export default async ({ launch }) => {
  const t0 = await launch(null, { userData: TMP + 'profile-p421' });
  await t0.app.evaluate((_e, p) => { globalThis.__recent = [p, '/Users/nobody/Documents/Gone.pdf']; }, inv);
  await t0.eval(() => window.__ls.run('newTab'));
  await t0.win.waitForSelector('.recent-row');
  const rows = await t0.eval(() => [...document.querySelectorAll('.recent-row')].map((r) => r.querySelector('.name').textContent));
  assert(rows.join() === 'invoice.pdf,Gone.pdf', 'recent files: ' + rows);
  // nothing of what is in a file is kept or shown: an icon, its page count and when it was last open
  const look = () => t0.eval(() => ({ pics: document.querySelectorAll('#recent img, #recent canvas, #recent [style*="url("]').length, icons: document.querySelectorAll('.recent-row .recent-icon svg').length, kept: localStorage.getItem('recentInfo') || '' }));
  let k = await look();
  assert(!k.pics && k.icons === 2, 'a plain icon for each file: ' + JSON.stringify(k));
  await t0.eval((p) => localStorage.setItem('recentInfo', JSON.stringify({ [p]: { pages: 3, at: 1, pic: 'data:image/jpeg;base64,AAAA' } })), inv); // (as an earlier version left it)
  await t0.win.reload();
  await t0.win.waitForFunction(() => !!window.__ls?.features?.on && !!document.querySelector('.recent-row'), null, { timeout: 15000, polling: 50 });
  k = await look();
  assert(!/pic|data:/.test(k.kept) && JSON.stringify(JSON.parse(k.kept)[inv]) === '{"pages":3,"at":1}' && !k.pics, 'a picture stored before is removed at launch, the count and the time stay: ' + k.kept);
  assert(await t0.eval(() => getComputedStyle(document.getElementById('sidebar')).display === 'none' && getComputedStyle(document.getElementById('left')).display === 'none'), 'no page list, no left panel with no document');
  await t0.win.click('.recent-row');
  await t0.win.waitForFunction(() => window.__ls.doc?.name === 'invoice.pdf', null, { timeout: 20000, polling: 50 });
  await t0.idle(500);
  await t0.eval(() => window.__ls.run('newTab'));
  await t0.win.waitForSelector('.recent-row');
  await t0.idle(300);
  k = await look();
  assert(!/pic|data:|base64/.test(k.kept) && Object.keys(JSON.parse(k.kept)[inv]).sort().join() === 'at,pages' && !k.pics, 'opened: its page count and the time alone: ' + k.kept);
  assert(/^\d+ pages?Today, /.test(await t0.eval(() => { const r = document.querySelector('.recent-row'); return r.querySelector('.pages').textContent + r.querySelector('.when').textContent; })), 'and its row says them');
  const e0 = t0.errors();
  await t0.close();
  assert(!e0.length, 'console errors: ' + e0.join('\n'));

  const t = await launch('test/fixtures/clean_mixed.pdf');
  await t.eval(() => window.__ls.setZoom(1));
  await t.idle(300);
  const bar = () => t.eval(() => {
    const b = document.querySelector('.sel-bar'), a = window.__ls, s = a.sel;
    if (!b || !s) return null;
    const r = b.getBoundingClientRect(), i = a.doc.pages.indexOf(s.page), ws = s.page.workScale, m = s.mask;
    const p = a.toClient(i, m.x / ws, m.y / ws), q = a.toClient(i, (m.x + m.w) / ws, (m.y + m.h) / ws), v = document.getElementById('viewport'), vr = v.getBoundingClientRect();
    return { l: r.left, t: r.top, r: r.right, b: r.bottom, sl: p.x, st: p.y, sr: q.x, sb: q.y, vl: vr.left, vt: vr.top, vr: vr.left + v.clientWidth, vb: vr.top + v.clientHeight };
  });
  const clear = (x) => x.t >= x.sb + 8 || x.b <= x.st - 8;
  const inView = (x) => x.l >= x.vl && x.r <= x.vr && x.t >= x.vt && x.b <= x.vb;
  for (const tool of ['lasso', 'marquee']) {
    await t.tool(tool);
    if (tool === 'lasso') await t.lassoRect(0, 100, 120, 200, 60);
    else await t.drag(0, [[100, 120], [300, 180]]);
    await t.idle(300);
    const x = await bar();
    assert(x && clear(x) && inView(x) && x.t > x.sb && Math.abs(x.l - x.sl) <= 2, `${tool}: under the selection: ` + JSON.stringify(x));
    assert(await t.eval(() => document.querySelector('#panel h3').textContent === 'Selection' && !document.querySelector('.sel-bar .more').getClientRects().length), `${tool}: the rest of its commands in the left panel, no dots`);
    await t.key('Escape');
    assert(!(await bar()) && !(await t.eval(() => document.querySelector('.sel-bar'))), `${tool}: gone with the selection`);
  }
  // near the view's lower end: above it; scrolled up: below again, and it moved with the page meanwhile
  await t.tool('marquee');
  await t.eval(() => { window.__ls.setZoom(1.6); window.__ls.goToPage(1); });
  await t.idle(300);
  const low = await t.eval(() => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(), a = window.__ls, p0 = a.toClient(0, 0, 0); return (r.top + v.clientHeight - p0.y) / a.zoom; });
  await t.drag(0, [[120, low - 110], [300, low - 20]]);
  await t.idle(300);
  let x = await bar();
  assert(x && x.b <= x.st - 8 && inView(x), 'at the view\'s lower end: above the selection: ' + JSON.stringify(x));
  await t.eval(() => document.getElementById('viewport').scrollBy(0, 200));
  await t.idle(600);
  x = await bar();
  assert(x && clear(x) && inView(x) && x.t > x.sb, 'scrolled: under it: ' + JSON.stringify(x));
  await t.eval(() => window.__ls.setZoom(1.3));
  await t.idle(500);
  x = await bar();
  assert(x && clear(x), 'zoomed: off the selection still: ' + JSON.stringify(x));
  await t.eval(() => window.__ls.setZoom(1));
  await t.eval(() => window.__ls.goToPage(1));
  await t.key('Escape');
  // a press on it is its own; during a drag of the selection it is gone
  await t.drag(0, [[100, 120], [300, 180]]);
  await t.idle(300);
  x = await bar();
  await t.win.mouse.move(x.l + 20, x.t + 2);
  await t.win.mouse.down();
  await t.win.mouse.move(x.l + 60, x.t + 90, { steps: 4 });
  assert(await t.eval(() => !window.__ls.drag && !!window.__ls.sel), 'a press on the bar starts nothing');
  await t.win.mouse.up();
  const c = await t.pt(0, 200, 150);
  await t.win.mouse.move(c.x, c.y);
  await t.win.mouse.down();
  await t.win.mouse.move(c.x + 60, c.y + 30, { steps: 5 });
  assert(await t.eval(() => !document.querySelector('.sel-bar')), 'gone while the selection is dragged');
  await t.win.keyboard.press('Escape');
  await t.win.mouse.up();
  await t.idle(400);
  // its commands: the menu behind the dots (the left panel narrowed), Duplicate
  await t.eval(() => window.__ls.run('view.inspector'));
  await t.idle(300);
  await t.eval(() => window.__ls.run('deselect'));
  await t.drag(0, [[100, 120], [300, 180]]);
  await t.idle(300);
  await t.win.click('.sel-bar .more');
  assert((await t.eval(() => [...document.querySelectorAll('.sel-menu > div')].map((d) => d.textContent).join())) === 'Cut,Select whole page', 'the dots: Cut, Select whole page');
  await t.win.click('.sel-menu > div:last-child');
  await t.idle(300);
  assert(await t.eval(() => { const s = window.__ls.sel; return s.mask.w >= s.page.width * s.page.workScale - 2; }), 'Select whole page');
  await t.key('Escape');
  await t.drag(0, [[100, 120], [300, 180]]);
  await t.idle(300);
  const n0 = await t.eval(() => window.__ls.doc.pages[0].objects.length);
  await t.win.click('.sel-bar [data-pcmd=duplicate]');
  await t.idle(700);
  assert((await t.eval(() => window.__ls.doc.pages[0].objects.length)) === n0 + 1, 'Duplicate from the bar');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);

  // the bar's page not current: every command is for the bar's selection and its page
  await t.tool('marquee');
  const far = async () => {
    await t.eval(() => { const l = window.__ls; l.run('deselect'); l.setZoom(0.75); l.goToPage(1); });
    await t.idle(200);
    await t.drag(0, [[90, 600], [200, 660]]);
    await t.idle(200);
    await t.eval(() => { const v = document.getElementById('viewport'); v.focus(); v.scrollTop += 475; });
    await t.idle(500);
    const st = await t.eval(() => ({ cur: window.__ls.doc.pages.indexOf(window.__ls.current), page: window.__ls.doc.pages.indexOf(window.__ls.sel.page), bar: !!document.querySelector('.sel-bar')?.checkVisibility() }));
    assert(st.cur === 1 && st.page === 0 && st.bar, 'page 2 current, page 1\'s bar shown: ' + JSON.stringify(st));
  };
  const counts = () => t.eval(() => window.__ls.doc.pages.map((p) => [p.objects.length, p.layers.length].join('/')).join());
  const more = async (label) => { await t.win.click('.sel-bar .more'); await t.win.click(`.sel-menu > div:text-is("${label}")`); await t.idle(700); };
  await far();
  await more('Select whole page');
  let w = await t.eval(() => { const s = window.__ls.sel; return [window.__ls.doc.pages.indexOf(s.page), s.mask.w >= s.page.width * s.page.workScale - 2]; });
  assert(w[0] === 0 && w[1], 'Select whole page: the bar\'s page: ' + w);
  for (const [cmd, label] of [['liftMove'], ['duplicate'], ['delete'], ['copy'], ['cut', 'Cut']]) {
    await far();
    const c0 = await counts();
    if (label) await more(label);
    else (await t.win.click(`.sel-bar [data-pcmd=${cmd}]`), await t.idle(700));
    const c1 = await counts(), [a1, a2] = c0.split(','), [b1, b2] = c1.split(',');
    assert(a2 === b2 && (cmd === 'copy' ? a1 === b1 : a1 !== b1), `${cmd}: page 1 only: ${c0} -> ${c1}`);
    if (['liftMove', 'duplicate'].includes(cmd)) assert((await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.selObj?.page))) === 0, `${cmd}: selected on page 1`);
    if (['copy', 'cut'].includes(cmd)) assert((await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.clip?.page))) === 0, `${cmd}: the piece is page 1's`);
    if (cmd !== 'copy') (await t.eval(() => window.__ls.run('undo')), await t.idle(400));
    assert((await counts()) === c0, `${cmd}: undone`);
  }
  // two tabs, a selection in each: a menu left open in one goes with it, the bar is the front tab's
  await far();
  await t.win.click('.sel-bar .more');
  await t.eval((f) => window.__ls.openPath(f), inv);
  await t.win.waitForFunction(() => window.__ls.doc?.name === 'invoice.pdf', null, { timeout: 20000, polling: 50 });
  await t.idle(600);
  assert(!(await t.eval(() => document.querySelector('.sel-menu, .sel-bar'))), 'the other tab: no bar, no menu');
  await t.tool('marquee');
  await t.drag(0, [[90, 90], [220, 140]]);
  await t.idle(300);
  const A0 = await t.eval(() => window.__ls.tabs[0].doc.pages.map((p) => p.objects.length + '/' + p.layers.length).join());
  await t.win.click('.sel-bar [data-pcmd=duplicate]');
  await t.idle(700);
  assert((await t.eval(() => window.__ls.doc.pages[0].objects.length)) >= 1 && (await t.eval(() => window.__ls.tabs[0].doc.pages.map((p) => p.objects.length + '/' + p.layers.length).join())) === A0, 'Duplicate in the second tab: its own page, the first tab untouched');
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(500);
  assert((await t.eval(() => window.__ls.sel && window.__ls.doc.pages.indexOf(window.__ls.sel.page))) === 0 && (await t.eval(() => !!document.querySelector('.sel-bar'))), 'back in the first: its selection and its bar');
  await t.win.click('.sel-bar [data-pcmd=delete]');
  await t.idle(600);
  assert((await t.eval(() => window.__ls.doc.pages[0].layers.length)) > 0 && (await t.eval(() => window.__ls.tabs[1].doc.pages[0].objects.length)) >= 1, 'Erase there: its own page');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);

  await t.eval(() => window.__ls.run('view.inspector'));
  await t.idle(300);
  // Organize Pages: a selected page's plate is round the paper, not behind it
  await t.eval(() => window.__ls.run('organize.toggle'));
  await t.idle(800);
  await t.eval(() => window.__lsOrganize.setSel([0, 1]));
  await t.idle(200);
  const plate = await t.eval(() => [...document.querySelectorAll('.org-cell.selected')].map((e) => {
    const c = e.getBoundingClientRect(), p = e.querySelector('canvas').getBoundingClientRect();
    return { bg: getComputedStyle(e).backgroundColor, l: p.left - c.left, r: c.right - p.right, t: p.top - c.top, b: c.bottom - p.bottom };
  }));
  assert(plate.length === 2 && plate.every((p) => p.bg !== 'rgba(0, 0, 0, 0)' && p.l >= 12 && p.r >= 12 && p.t >= 10 && p.b >= 30), 'the plate shows on every side of the paper: ' + JSON.stringify(plate));
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
