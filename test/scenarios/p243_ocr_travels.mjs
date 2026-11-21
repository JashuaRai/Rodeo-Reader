// A page's unsaved recognized text travels with the page (integ review r1,
// item 1): Move (and its Undo and Redo) and Extract Pages to New Tab keep
// Find's hit on it and the saved file's text; each tab then goes on alone.
// (The app copies pages only through Extract; Insert Pages reads a file.)
import { execFileSync } from 'node:child_process';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/rev_mixed.pdf');
  const find = async (q) => {
    await t.eval(() => window.__ls.run('search.find'));
    await t.win.fill('#find-q', q);
    await t.win.waitForFunction((q) => { const s = window.__ls.search.state(); return s.query === q && s.done; }, q, { timeout: 30000, polling: 75 });
    await t.win.waitForTimeout(300);
    return t.eval(() => window.__ls.search.state().total);
  };
  const r = await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[1]]); await j.promise; return j.ocred; });
  assert(r === 1, 'page 2 recognized');
  const log = [['recognized', await find('Silver lantern')]];
  const pos = () => t.eval(() => window.__ls.doc.pages.indexOf(window.__p2) + 1);
  const order = [];
  const pg = await t.eval(() => (window.__p2 = window.__ls.doc.pages[1], 1));
  await t.eval(() => window.__ls.movePagesTo([window.__p2], window.__ls.doc.pages[4]));
  await t.idle();
  log.push(['moved', await find('Silver lantern')]);
  order.push(await pos());
  await t.eval(() => window.__ls.commands.undo());
  await t.idle();
  log.push(['undo move', await find('Silver lantern')]);
  order.push(await pos());
  await t.eval(() => window.__ls.commands.redo());
  await t.idle();
  log.push(['redo move', await find('Silver lantern')]);
  order.push(await pos());
  await t.eval(() => window.__ls.commands.undo());
  await t.idle();
  order.push(await pos());
  console.log('positions (moved, undo, redo, undo)', JSON.stringify(order));
  assert(order.join() === '4,2,4,2', 'Move and its Undo/Redo: ' + order);
  const at = await t.eval(() => window.__ls.doc.pages.indexOf(window.__p2) + 1);
  await t.eval((n) => window.__ls.goToPage(n), at);
  await t.idle();
  await t.eval(() => window.__ls.run('extractPages'));
  await t.win.waitForFunction(() => window.__ls.doc?.pages.length === 1, null, { timeout: 10000 });
  await t.idle();
  console.log('extracted', JSON.stringify(await t.eval(() => ({ at: window.__ls.tabs[0].doc.pages.indexOf(window.__p2) + 1, idx: window.__ls.doc.pages[0].index }))));
  log.push(['extracted tab', await find('Silver lantern')]);
  console.log(JSON.stringify(log));
  for (const [what, n] of log) assert(n === 1, `${what}: Find gives ${n}`);
  const out = OUT + 'p243_extract.pdf';
  await t.save(out);
  const tx = execFileSync('pdftotext', [out, '-'], { encoding: 'utf8' });
  assert(/Silver lantern/.test(tx), 'the extracted page saved without its recognized text');
  // independent: recognizing again in the new tab leaves the original's result as it was
  const same = await t.eval(async () => {
    const a = window.__ls, mine = a.doc.pages[0], orig = a.tabs[0].doc.pages[1];
    const before = orig._ocr;
    const j = window.__lsOcr.start([mine], { redo: true });
    await j.promise;
    return orig._ocr === before && mine._ocr !== before;
  });
  assert(same, 'recognizing the extracted page changed the original page');
  assert(!t.errors().filter((e) => !/Warning: /.test(e)).length, t.errors().join('\n'));
  await t.close();
};
