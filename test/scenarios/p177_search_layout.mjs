// Phrases are found whatever order the PDF draws the page in: two columns
// drawn row by row wrap within their column, a first-line indent and
// justified gaps don't break a phrase, a header or footer next to the body is
// found, a phrase inside a table cell matches (also across the cell's own
// wrap); a rotated page behaves the same. (Phrases joining two cells or
// columns may match too: finding comes first. They aren't checked.)
const assert = (c, m) => { if (!c) throw new Error(m); };
const on = (n) => !process.env.SECTIONS || process.env.SECTIONS.split(',').includes(String(n));

export default async ({ launch }) => {
  const t = await launch('test/fixtures/search_layout.pdf');
  const settle = () => t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 30000 }).then(() => t.idle(200));
  const onPage = async (q, pi) => {
    await t.win.fill('#find-q', q);
    await t.win.waitForFunction((q) => window.__ls.search.state().query !== null, q);
    await settle();
    return (await t.eval(() => window.__ls.search.state().pages)).find(([p]) => p === pi)?.[1] || 0;
  };
  await t.eval(() => window.__ls.run('search.find'));
  await settle();
  const bad = [];
  const check = async (pi, cases) => {
    for (const [q, n] of cases) {
      const got = await onPage(q, pi);
      if (got !== n) bad.push(`page ${pi + 1}: "${q}" ${got} (want ${n})`);
    }
  };
  const columns = [
    // within a column, across its wraps (the PDF draws left line, right line, left line, ...)
    ['keeps going until', 1], ['next line where the sentence', 1], ['across the wrap and ends here', 1],
    ['also wraps onto further', 1], ['like right side wrap test crosses', 1],
    // a first-line indent; justified gaps
    ['wraps into the second line', 1], ['wide justified gap', 1], ['reaches the margin', 1],
    // header and footer next to the body
    ['facility report', 1], ['Footer page one', 1], ['Closing body line', 1],
  ];
  if (on(1)) await check(0, columns);
  if (on(2)) await check(1, [
    ['Sodium chloride', 1], ['Potassium tablets', 1], ['Take with food daily', 1], ['Magnesium oxide', 1], ['By mouth', 1],
  ]);
  if (on(3)) await check(2, columns); // the same on a /Rotate 90 page
  console.log(bad.length ? 'mismatches:\n  ' + bad.join('\n  ') : 'all phrases as expected');
  assert(!bad.length, bad.length + ' phrase(s) wrong');
  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p177 ok');
};
