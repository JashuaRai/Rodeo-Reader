// Highlights on an image file opened as a document (post/kept-layer review r5, major 1):
// portrait and landscape, declaring 72, 150 and 300 dpi, upright and rotated in the app
// before and after Recognize Text. For every recognized word and every pair of neighbours, each hit's
// highlight has its centre inside the recognized word (the printed word's box), and the
// hit count is the same in the session and on the normal Save reopened.
// Fails on d97680b: the saved form's advances stayed in PDF points.
import { findCount, hitsOnWords } from './lib_find.mjs';

const FILES = ['post_fresh_image.png', 'post_image_portrait_72.png', 'post_image_portrait_300.png', 'post_image_landscape_72.png', 'post_image_landscape_300.png'];

export default async ({ launch, OUT }) => {
  const fails = [];
  let n = 0;
  for (const file of FILES) for (const turn of ['upright', 'before', 'after']) {
    const t = await launch(`test/fixtures/${file}`);
    if (turn === 'before') await t.eval(() => window.__ls.commands.rotatePage());
    await t.idle(300);
    await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]]); await j.promise; });
    if (turn === 'after') await t.eval(() => window.__ls.commands.rotatePage());
    await t.idle(300);
    // (every recognized word and every pair of neighbours on a line)
    const QUERIES = await t.eval(() => [...new Set(window.__ls.doc.pages[0].ocr.lines.flatMap((l) => l.words.flatMap((w, k) => [w.text, ...(k ? [l.words[k - 1].text + ' ' + w.text] : [])])))]);
    if (QUERIES.length < 6) fails.push(`${file} ${turn}: recognized ${QUERIES.length} words and pairs`);
    const live = {};
    for (const q of QUERIES) {
      live[q] = await findCount(t, q);
      const r = await hitsOnWords(t, 0, q);
      const what = `${file} ${turn} "${q}"`;
      if (!r.hits) fails.push(`${what}: no hit`);
      if (r.unchecked) fails.push(`${what}: ${r.unchecked} hits no recognized word spells`);
      if (r.bad.length) fails.push(`${what}: highlight off its word ${JSON.stringify(r.bad)}`);
    }
    const out = `${OUT}p340_${++n}.pdf`;
    await t.save(out);
    await t.eval((f) => window.__ls.openPath(f), out);
    await t.win.waitForFunction((f) => window.__ls.doc?.path === f && window.__ls.doc.pages.length, out, { timeout: 30000 });
    await t.idle(300);
    for (const q of QUERIES) {
      const c = await findCount(t, q);
      if (c !== live[q]) fails.push(`${file} ${turn} "${q}": ${live[q]} in the session, ${c} reopened`);
    }
    console.log(`${file} ${turn}: ${JSON.stringify(live)}`);
    await t.close();
  }
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p340 ok');
};
