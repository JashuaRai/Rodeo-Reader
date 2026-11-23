// Find takes only replies for the page as it is now (post/kept-layer review r5).
// Each fails on d97680b.
// 1. Major 2: Recognize Text finishes on a page while Find's first read of that page's
//    file text is still pending. The reply, read before recognition, is dropped and the
//    page read again: the recognized word is found in the session (and after reopening).
// 2. Minor 4: a word erased while its page is being indexed again leaves the count and the
//    results list at once (its highlight already goes), before the new reading is in.
import { findCount } from './lib_find.mjs';

export default async ({ launch, OUT }) => {
  const fails = [];
  const check = (what, ok, got) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${got}`); if (!ok) fails.push(`${what}: ${got}`); };
  const wait = (t, f, a) => t.win.waitForFunction(f, a, { timeout: 60000, polling: 50 });

  // 1. recognition finishes while the page's first text read is pending
  let t = await launch('test/fixtures/post_fresh_clean.pdf');
  await t.eval(() => {
    const a = window.__ls, pp = a.doc.pages[0].pdfPage, orig = pp.getTextContent.bind(pp);
    let release;
    const gate = new Promise((r) => (release = r));
    window.__held = { entered: false, release };
    pp.getTextContent = async (...args) => {
      pp.getTextContent = orig;
      window.__held.entered = true;
      const c = await orig(...args);
      await gate;
      return c;
    };
    a.run('search.find');
  });
  await t.win.fill('#find-q', 'schedule');
  await wait(t, () => window.__held.entered);
  const mid = await t.eval(async () => {
    const a = window.__ls, p = a.doc.pages[0], j = window.__lsOcr.start([p]);
    await j.promise;
    const { settleFindLines, findLines } = await import('./js/ocrpage.js');
    await settleFindLines(p);
    a.search.sweep();
    return { ocred: j.ocred, found: !!findLines(p)?.some((l) => l.text.includes('schedule')), entry: !!a.search.entry(0) };
  });
  check('recognized while the first read is held', mid.ocred === 1 && mid.found && !mid.entry, JSON.stringify(mid));
  await t.eval(() => window.__held.release());
  await wait(t, () => window.__ls.search.state().done);
  await t.eval(() => window.__ls.search.sweep());
  await t.idle(500);
  const live = await t.eval(() => window.__ls.search.state().pages);
  check('the recognized word found in the session', live.some(([i]) => i === 0), JSON.stringify(live));
  const out = `${OUT}p341_1.pdf`;
  await t.save(out);
  await t.eval((f) => window.__ls.openPath(f), out);
  await wait(t, (f) => window.__ls.doc?.path === f, out);
  await t.idle(300);
  const n = await findCount(t, 'schedule');
  check('and after Save and reopen', n >= 1, `${n} hits`);
  await t.close();

  // 2. an erase while the page is indexed again: the hit leaves the count and the list at once
  t = await launch('test/fixtures/post_fresh_clean.pdf');
  await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]]); await j.promise; });
  check('found before the erase', (await findCount(t, 'schedule')) === 1, 'schedule');
  const rect = await t.eval(async () => {
    const a = window.__ls, p = a.doc.pages[0], doc = a.doc;
    const { registerPageExportHook } = await import('./js/exporter.js');
    let release;
    const gate = new Promise((r) => (release = r));
    window.__held = { entered: false, release };
    window.__held.unhook = registerPageExportHook(async ({ doc: d, page }) => {
      if (Object.getPrototypeOf(d) !== doc || Object.getPrototypeOf(page) !== p) return;
      window.__held.entered = true;
      await gate;
    });
    const w = p.ocr.lines.flatMap((l) => l.words).find((w) => w.text === 'schedule');
    return [[w.x - 2, w.y - 2], [w.x + w.w + 2, w.y + w.h + 2]];
  });
  await t.eval(() => window.__ls.search.showList());
  await t.tool('marquee');
  await t.drag(0, rect);
  await t.eval(() => window.__ls.eraseSelection());
  await wait(t, () => window.__held.entered);
  await t.win.waitForTimeout(400);
  const pending = await t.eval(() => {
    const a = window.__ls;
    return { total: a.search.state().total, count: document.querySelector('#find-count').textContent, list: document.querySelector('.sr-head')?.textContent || '', quads: a.search.quads(0).length, indexed: !!a.search.entry(0) };
  });
  check('while the page is indexed again: no hit counted, listed or drawn', !pending.indexed && pending.total === 0 && !/1 of 1/.test(pending.count) && !/1 match/.test(pending.list) && pending.quads === 0, JSON.stringify(pending));
  await t.eval(() => { window.__held.unhook(); window.__held.release(); });
  await wait(t, () => window.__ls.search.state().done && document.querySelector('#find-count').textContent === 'No results');
  check('after: No results', true, 'No results');
  await t.close();

  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p341 ok');
};
