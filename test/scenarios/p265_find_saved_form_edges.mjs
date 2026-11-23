// Find from a recognized page's saved form (post/kept-layer review r4). Each fails on 103ef91.
// 1. A word erased while Find is saving that page is gone from Find: the result made
//    for the layers before the erase is dropped and the page read again.
// 2. Highlights sit on the recognized word on a page rotated in the app and on an image
//    opened as a document (the saved form's geometry in the page's own units).
import { findCount } from './lib_find.mjs';

export default async ({ launch }) => {
  const fails = [];
  const check = (what, ok, got) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${got}`); if (!ok) fails.push(`${what}: ${got}`); };

  // 1. erase during the saved form's export
  let t = await launch('test/fixtures/post_fresh_clean.pdf');
  await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]]); await j.promise; });
  const rect = await t.eval(async () => {
    const a = window.__ls, page = a.doc.pages[0];
    const { registerPageExportHook } = await import('./js/exporter.js');
    let open;
    window.__race = { started: false, release: () => open() };
    const gate = new Promise((r) => (open = r));
    registerPageExportHook(async ({ page: p, doc }) => {
      if (!window.__race.started && doc.pages.length === 1 && Object.getPrototypeOf(p) === page) {
        window.__race.started = true;
        await gate;
      }
    });
    const w = page.ocr.lines.flatMap((l) => l.words).find((w) => w.text === 'schedule');
    return [[w.x - 2, w.y - 2], [w.x + w.w + 2, w.y + w.h + 2]];
  });
  await t.eval(() => window.__ls.run('search.find'));
  await t.win.locator('#find-q').waitFor({ state: 'visible' });
  await t.win.fill('#find-q', 'schedule');
  await t.win.waitForFunction(() => window.__race.started, null, { timeout: 60000 });
  await t.tool('marquee');
  await t.drag(0, rect);
  await t.eval(() => window.__ls.eraseSelection());
  await t.win.waitForFunction(() => !window.__ls.doc.pages[0].ocr.lines.flatMap((l) => l.words).some((w) => w.text === 'schedule'), null, { timeout: 60000 });
  await t.eval(() => window.__race.release());
  await t.idle(1500);
  const n = await findCount(t, 'schedule');
  check('a word erased while its page was being saved for Find', n === 0, `${n} hits`);
  await t.close();

  // 2. highlights on a page rotated in the app, and on an image
  for (const [file, rotate] of [['post_fresh_clean.pdf', true], ['post_fresh_image.png', false]]) {
    t = await launch(`test/fixtures/${file}`);
    if (rotate) await t.eval(() => window.__ls.commands.rotatePage());
    await t.idle(500);
    await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]]); await j.promise; });
    const word = await t.eval(() => window.__ls.doc.pages[0].ocr.lines.flatMap((l) => l.words).find((w) => w.text.length >= 5)?.text);
    await findCount(t, word);
    await t.idle(500);
    const r = await t.eval((word) => {
      const w = window.__ls.doc.pages[0].ocr.lines.flatMap((l) => l.words).find((w) => w.text === word);
      const q = window.__ls.search.quads(0)[0]?.[0];
      if (!q) return { none: true };
      const cx = (q[0] + q[4]) / 2, cy = (q[1] + q[5]) / 2;
      return { inside: cx >= w.x - 1 && cx <= w.x + w.w + 1 && cy >= w.y - 1 && cy <= w.y + w.h + 1, c: [Math.round(cx), Math.round(cy)], box: [w.x, w.y, w.w, w.h].map(Math.round) };
    }, word);
    check(`highlight on the word (${file}${rotate ? ', rotated in the app' : ''})`, !!r.inside, JSON.stringify(r));
    await t.close();
  }
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p265 ok');
};
