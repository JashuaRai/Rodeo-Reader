// Every phrase a reader sees is found, in the layouts the audit packets have
// (test/gen/make_search_layouts.py: the review's independent layouts and its
// round-2 page): a ruled medication table with a 7 pt gutter and wrapping
// cells, a two-column form, justified text with a hanging indent, numbered and
// bulleted lists, header and footer next to the body, a signature block,
// a rotated table, superscripts and subscripts, letter spacing and text drawn
// letter by letter, nested Form XObjects, a clipped line next to an unclipped
// one, two columns, an indent, a wide justified gap. Phrases that would join
// two cells or fields may match; they aren't checked either way.
import { readFileSync } from 'node:fs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const PAGES = JSON.parse(readFileSync(new URL('../fixtures/search_layouts.json', import.meta.url)));
// phrases inside each field of the header/footer and signature pages
const EXTRA = {
  'header and footer at body leading': [['NORTH WARD', 1], ['Daily care report', 1], ['Page 1 of 4', 1], ['Resident attended group activities', 1]],
  'signature block and scattered short lines': [['Nina Dawson', 1], ['Countersigned', 1], ['Room', 1], ['Unit', 1]],
};

export default async ({ launch }) => {
  const t = await launch('test/fixtures/search_layouts.pdf');
  await t.eval(() => window.__ls.run('search.find'));
  await t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 30000 });
  // straight from the index; through the find bar where that hook is missing (older code, fail-first checks)
  const count = async (q, pi) => {
    if (await t.eval(() => !!window.__ls.search.countPages)) return (await t.eval((q) => window.__ls.search.countPages(q), q)).find(([p]) => p === pi)?.[1] || 0;
    await t.win.fill('#find-q', q);
    await t.win.waitForFunction((q) => { const s = window.__ls.search.state(); return s.query !== null && s.done && s.last?.done !== false; }, q);
    await t.idle(150);
    return (await t.eval(() => window.__ls.search.state().pages)).find(([p]) => p === pi)?.[1] || 0;
  };
  const missed = [];
  let n = 0;
  for (const [pi, { name, find }] of PAGES.entries()) {
    for (const [q, want] of [...find, ...(EXTRA[name] || [])]) {
      const got = await count(q, pi);
      n++;
      // a count of 1 means "found"; larger counts (two copies of a form, two lines) are exact
      if (want === 1 ? got < 1 : got !== want) missed.push(`page ${pi + 1} (${name}): "${q}" ${got}, want ${want === 1 ? 'at least 1' : want}`);
    }
  }
  console.log(`${n - missed.length} of ${n} phrases found` + (missed.length ? ':\n  ' + missed.join('\n  ') : ''));
  assert(!missed.length, missed.length + ' phrase(s) missed');
  // the same through the find bar (one query end to end): a table cell's wrap
  await t.win.fill('#find-q', 'chloride extended release');
  await t.win.waitForFunction(() => window.__ls.search.state().last.done && window.__ls.search.state().query === 'chloride extended release');
  assert((await t.eval(() => window.__ls.search.state().pages)).some(([p]) => p === 0), 'find bar: the cell wrap');
  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p180 ok');
};
