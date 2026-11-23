// W6 seam: j-nav gives the keyboard to the page view after a jump a press outside it asked for
// (r5); k-ocr's Find steps by its bar's buttons and its results list; i-edit2's block selection
// lives only while the page view has the focus. post_hyphens.pdf, pages 2 and 3 recognized:
// - the bar's Next and Previous buttons: the selection steps by one, the hit's page is current,
//   the query unchanged; Enter in the field steps again and keeps the field;
// - the navigator's step buttons: Find's query and selection stay;
// - a results row: the selection is on the page it shows, that page current;
// - a block selected, then a thumbnail clicked: no block stays selected though the page view has
//   the focus, and an arrow then moves nothing.
import { recognize } from './lib_session_saved.mjs';
import { grabPoint } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';

export default async ({ launch }) => {
  const fails = [];
  const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${msg}`); if (!ok) fails.push(msg); };
  const t = await launch('test/fixtures/post_hyphens.pdf');
  check((await recognize(t, [1, 2])) === 2, 'pages 2 and 3 recognized');
  await t.eval(() => window.__ls.run('search.find'));
  await t.win.fill('#find-q', 'the');
  await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.query === 'the' && s.done && s.last.done; }, null, { timeout: 30000, polling: 50 });
  await t.idle(300);
  const st = () => t.eval(() => {
    const s = window.__ls.search.state(), a = document.activeElement;
    return { k: s.cur?.k, page: s.cur?.page, total: s.total, q: document.getElementById('find-q').value, open: s.open, current: window.__ls.doc.pages.indexOf(window.__ls.current), focus: a?.id || a?.className || a?.tagName };
  });
  let s0 = await st(), s;
  for (const [f, d] of [['next', 1], ['next', 1], ['next', 1], ['next', 1], ['prev', -1], ['prev', -1]]) {
    await t.win.click(`#find-bar [data-f="${f}"]`);
    await t.idle(250);
    s = await st();
    check(s.k === ((s0.k - 1 + d + s.total) % s.total) + 1 && s.current === s.page && s.open && s.q === 'the', `the ${f} button steps the selection: ${JSON.stringify([s0, s])}`);
    s0 = s;
  }
  await t.win.click('#find-q');
  await t.win.keyboard.press('Enter');
  await t.idle(250);
  s = await st();
  check(s.k === (s0.k % s.total) + 1 && s.focus === 'find-q', 'Enter in the field steps and keeps the field: ' + JSON.stringify(s));
  s0 = s;
  // the navigator's steps with Find open
  for (const step of ['1', '-1']) {
    await t.win.click(`#page-nav [data-step="${step}"]`);
    await t.idle(250);
    s = await st();
    check(s.k === s0.k && s.page === s0.page && s.q === 'the' && s.open, `the navigator's step ${step} keeps Find's query and selection: ${JSON.stringify(s)}`);
  }
  // the results list
  await t.eval(() => window.__ls.search.showList());
  await t.idle(400);
  const n = (await t.win.$$('.sr-row[data-p]')).length;
  check(n > 3, `the results list shows its rows: ${n}`);
  for (const i of [1, n - 1]) {
    const want = await t.eval((i) => +document.querySelectorAll('.sr-row[data-p]')[i].dataset.p, i);
    await (await t.win.$$('.sr-row[data-p]'))[i].click();
    await t.idle(300);
    s = await st();
    check(s.page === s.current && s.open, `results row ${i} (data-p ${want}): its hit's page is current: ${JSON.stringify(s)}`);
    check(await t.eval(() => document.querySelectorAll('.sr-row.cur').length === 1), `results row ${i}: one row marked current`);
  }
  await t.eval(() => window.__ls.run('search.close'));
  await t.idle(200);

  // a block selected, then a thumbnail clicked
  await t.eval(() => { const a = window.__ls; a.features.showSidebarTab?.('thumbs'); document.querySelector('[data-tab="thumbs"]')?.click(); });
  await t.tool('text');
  const b = (await showPage(t, 0)).find((x) => x.ids?.length), g = b && (await grabPoint(t, 0, b));
  await t.click(0, g[0], g[1]);
  check(!!(await t.eval(() => window.__lsBlocks.selected())), 'a block is selected');
  const all = () => t.eval(() => JSON.stringify(window.__ls.doc.pages.map((p) => [p.layers.length, p.objects.length])));
  const n0 = await all();
  const th = await t.eval(() => { const r = window.__ls.thumbEl(0).querySelector('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await t.win.mouse.click(th.x, th.y);
  await t.idle(300);
  check(!(await t.eval(() => window.__lsBlocks.selected())), 'a thumbnail click: no block stays selected; focus ' + (await st()).focus);
  await t.win.keyboard.press('ArrowRight');
  await t.idle(200);
  check((await all()) === n0, 'an arrow then moves no block');
  const errs = t.errors();
  check(!errs.length, 'no errors: ' + errs.join('\n'));
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p368 ok');
};
