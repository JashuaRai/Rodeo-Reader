// Find: menu items, normalization (hyphenation, line breaks, ligatures, quotes,
// accents, whitespace), options, counts, stepping, highlight geometry against
// the real glyph positions (rotated page, rotated text, form XObject), Esc.
import { readFileSync } from 'node:fs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const BOX = JSON.parse(readFileSync(new URL('../fixtures/search_text.json', import.meta.url)));

export default async ({ launch }) => {
  const t = await launch('test/fixtures/search_text.pdf');
  const state = () => t.eval(() => window.__ls.search.state());
  const menu = (label) => t.app.evaluate(({ Menu, BrowserWindow }, label) => {
    const edit = Menu.getApplicationMenu().items.find((m) => m.label === 'Edit');
    edit.submenu.items.find((i) => i.label === label).click(undefined, BrowserWindow.getAllWindows()[0]);
  }, label);
  const find = async (q) => {
    await t.win.fill('#find-q', q);
    await t.win.waitForFunction((q) => { const s = window.__ls.search.state(); return s.done && s.query !== null; }, q, { timeout: 10000 });
    await t.win.waitForTimeout(150);
    return state();
  };

  // 1. Edit menu items with their accelerators
  let items = null;
  for (let i = 0; i < 40 && !items?.length; i++) {
    items = await t.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((m) => m.label === 'Edit').submenu.items.filter((i) => /^Find/.test(i.label)).map((i) => [i.label, i.accelerator]));
    if (!items.length) await t.win.waitForTimeout(100);
  }
  console.log('menu', JSON.stringify(items));
  const acc = Object.fromEntries(items);
  assert(acc['Find…'] === 'CmdOrCtrl+F' && acc['Find Next'] === 'CmdOrCtrl+G' && acc['Find Previous'] === 'CmdOrCtrl+Shift+G', 'menu accelerators');
  // the rail's switch has Results from the start, the pages shown; the field is there, its buttons not
  assert(await t.eval(() => [...document.querySelectorAll('#page-rail #side-strip .side-tab')].map((b) => b.dataset.side + b.classList.contains('active')).join() === 'thumbstrue,searchfalse' && document.getElementById('find-bar').hidden && document.getElementById('find-q').getClientRects().length), 'Pages and Results in the rail, the Find field shown');

  // 2. Find… opens the bar with the field focused
  await menu('Find…');
  await t.idle();
  assert(await t.eval(() => !document.getElementById('find-bar').hidden && document.activeElement?.id === 'find-q'), 'find bar not open / focused');

  // 3. matching ignores what a reader can't see
  const cases = [
    ['international', 1, 0], // inter- / national at a line end
    ['inter-national', 1, 0],
    ['phrase across a line break', 1, 0],
    ["patient's \"quoted text\"", 1, 0], // curly quotes in the PDF
    ['cafe resume naive facade', 1, 0], // accents ignored when the query has none
    ['Café', 1, 0],
    ['Café', 1, 0], // decomposed accent in the query
    ['wide gap', 1, 0], // a run of spaces
    ['confirm the final file', 1, 2], // fi ligature glyphs
    ['Ocelot', 1, 2], // font with no ToUnicode map
    ['Kestrel', 1, 3], // form XObject
    ['Heron', 1, 3], // invisible text
    ['Walrus', 1, 1], // /Rotate 90 page
    ['Narwhal', 1, 1], // text at 30°
    ['apples', 2, 0], // right column
    ['zzzz', 0, -1],
  ];
  for (const [q, n, page] of cases) {
    const s = await find(q);
    console.log(JSON.stringify(q), s.total, s.count, JSON.stringify(s.pages));
    assert(s.total === n, `${q}: ${s.total} matches, want ${n}`);
    if (n) assert(s.pages[0][0] === page, `${q}: on page ${s.pages[0][0] + 1}, want ${page + 1}`);
  }
  assert((await state()).count === 'No results', 'no "No results" for zzzz');
  // accents count when the query has them
  assert((await find('résumé')).total === 1 && (await find('resumé')).total === 0, 'accented query must match accents');
  // whole word "Kestrel": the form text and the next block must not run together
  await t.eval(() => window.__ls.search.setOptions({ wholeWord: true }));
  assert((await find('Kestrel')).total === 1, 'whole word Kestrel');

  // 4. options and counts on page 5
  const counts = {};
  for (const [mc, ww] of [[false, false], [false, true], [true, false], [true, true]]) {
    await t.eval((o) => window.__ls.search.setOptions(o), { matchCase: mc, wholeWord: ww });
    counts[`${mc ? 'case' : 'nocase'}/${ww ? 'word' : 'sub'}`] = (await find('audit')).total;
  }
  console.log('audit counts', JSON.stringify(counts));
  assert(counts['nocase/sub'] === 14 && counts['nocase/word'] === 10 && counts['case/sub'] === 11 && counts['case/word'] === 8, 'audit counts ' + JSON.stringify(counts));
  await t.eval(() => window.__ls.search.setOptions({ matchCase: false, wholeWord: false }));

  // 5. stepping: Enter, Shift+Enter, Find Next / Previous from the menu, wrap
  let s = await find('apples');
  assert(s.count === '1 of 2', 'count ' + s.count);
  await t.win.focus('#find-q');
  await t.win.keyboard.press('Enter');
  assert((await state()).count === '2 of 2', 'Enter did not step');
  await t.win.keyboard.press('Enter');
  assert((await state()).count === '1 of 2', 'Enter did not wrap');
  await t.win.keyboard.press('Shift+Enter');
  assert((await state()).count === '2 of 2', 'Shift+Enter did not step back');
  await menu('Find Next');
  await t.idle(100);
  assert((await state()).count === '1 of 2', 'Find Next (menu) ' + (await state()).count);
  await menu('Find Previous');
  await t.idle(100);
  assert((await state()).count === '2 of 2', 'Find Previous (menu)');
  // stepping across pages scrolls there
  s = await find('audit');
  await t.win.keyboard.press('Enter');
  await t.idle(100);
  assert((await t.eval(() => window.__ls.doc.pages.indexOf(window.__ls.current))) === 4, 'did not scroll to page 5');

  // 6. highlight boxes from the glyph positions
  // each match's quads once the page's glyphs are placed
  const quads = (pi) => t.eval(async (pi) => (await window.__ls.search.geometry(pi)).map((g) => g.quads), pi);
  const bbox = (q) => { const xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]]; return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }; };
  await find('Zebra');
  const zq = (await quads(0))[0];
  assert(zq.length === 1, 'Zebra: one quad');
  const zb = bbox(zq[0]), want = BOX.zebra;
  console.log('Zebra quad', JSON.stringify(zb), 'want x', want.x, 'w', want.w);
  assert(Math.abs(zb.x0 - want.x) < 0.6 && Math.abs(zb.x1 - want.x - want.w) < 0.6, 'Zebra x off: ' + JSON.stringify(zb));
  assert(zb.y0 < want.base - 0.6 * want.size && zb.y1 > want.base && zb.y1 < want.base + 0.4 * want.size, 'Zebra y off');
  // single-op words: the quad sits on the op's painted glyph box
  const ops = async (pi) => t.eval(async (pi) => {
    const { textOpBoxes } = await import('./js/pdfengine.js');
    return (await textOpBoxes(window.__ls.doc.pages[pi])).map((b) => [b.x0, b.y0, b.x1, b.y1]);
  }, pi);
  for (const [q, pi] of [['Walrus', 1], ['Kestrel', 3], ['Narwhal', 1]]) {
    await find(q);
    const qq = (await quads(pi))[0][0];
    const c = [(qq[0] + qq[2] + qq[4] + qq[6]) / 4, (qq[1] + qq[3] + qq[5] + qq[7]) / 4];
    const hit = (await ops(pi)).filter((b) => c[0] > b[0] && c[0] < b[2] && c[1] > b[1] && c[1] < b[3]);
    console.log(q, 'quad center', c.map((v) => v.toFixed(1)).join(','), 'inside op boxes', hit.length);
    assert(hit.length, `${q}: highlight center not on its glyphs`);
    if (q === 'Walrus') {
      // the page is turned 90° clockwise: the line runs down the screen from the PDF's x
      const qb = bbox(qq), w = BOX.walrus;
      assert(Math.abs(qb.y0 - w.x) < 0.6 && Math.abs(qb.y1 - w.x - w.w) < 0.6, 'Walrus extent ' + JSON.stringify([qb, w]));
    }
    if (q === 'Narwhal') {
      const ang = (Math.atan2(qq[3] - qq[1], qq[2] - qq[0]) * 180) / Math.PI;
      // 30° counter-clockwise in PDF space, on a page turned 90° clockwise: 60° on screen (y down)
      assert(Math.abs(ang - 60) < 1, 'Narwhal quad angle ' + ang);
    }
  }

  // 7. the painter draws them: orange where the current match is
  await find('Zebra');
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[0], false));
  await t.idle(400);
  const px = await t.eval(([x, y]) => {
    const ls = window.__ls, v = ls.views.get(ls.doc.pages[0]);
    const k = v.overlay.width / ls.doc.pages[0].width;
    // read a copy: two readbacks of one canvas trip Chrome's willReadFrequently warning
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    c.getContext('2d').drawImage(v.overlay, -Math.round(x * k), -Math.round(y * k));
    return [...c.getContext('2d').getImageData(0, 0, 1, 1).data];
  }, [BOX.zebra.x + BOX.zebra.w / 2, BOX.zebra.base - 3]);
  console.log('overlay at Zebra', px);
  assert(px[3] > 60 && px[0] > 200 && px[2] < 80, 'no highlight drawn at Zebra: ' + px);

  // 8. Esc in the field closes the bar and the highlights go
  await t.win.focus('#find-q');
  await t.win.keyboard.press('Escape');
  await t.idle(200);
  const after = await t.eval(([x, y]) => {
    const ls = window.__ls, v = ls.views.get(ls.doc.pages[0]);
    const k = v.overlay.width / ls.doc.pages[0].width;
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    c.getContext('2d').drawImage(v.overlay, -Math.round(x * k), -Math.round(y * k));
    return { hidden: document.getElementById('find-bar').hidden, a: c.getContext('2d').getImageData(0, 0, 1, 1).data[3] };
  }, [BOX.zebra.x + BOX.zebra.w / 2, BOX.zebra.base - 3]);
  assert(after.hidden && after.a === 0, 'Esc: ' + JSON.stringify(after));
  // with the bar closed no painter stays registered (pages free their overlays)
  assert(await t.eval(async () => (await import('./js/features.js')).overlayPainters.length === 0), 'painter still registered after closing');
  // reopening keeps the query, selected
  await menu('Find…');
  await t.idle(200);
  assert(await t.eval(() => { const i = document.getElementById('find-q'); return i.value === 'Zebra' && i.selectionStart === 0 && i.selectionEnd === 5; }), 'query not kept / selected');
  assert((await state()).total === 1, 'results not back after reopening');

  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p170 ok');
};
