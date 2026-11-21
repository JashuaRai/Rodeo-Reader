// Phrases follow the page's layout, whatever order the PDF draws it in:
// two columns drawn row by row wrap within their column (and never into the
// other), a first-line indent and justified gaps don't break a phrase, a
// header or footer next to the body is its own block, a phrase inside a table
// cell matches (also across the cell's own wrap) and one spanning two cells
// doesn't; a rotated page behaves the same.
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
    // never from one column into the other
    ['keeps Right', 0], ['next line wraps', 0], ['here. column', 0], ['further going', 0],
    // a first-line indent; justified gaps
    ['wraps into the second line', 1], ['wide justified gap', 1], ['reaches the margin', 1],
    // header and footer next to the body; paragraphs apart
    ['facility report', 1], ['report Left', 0], ['the footer Footer', 0], ['here. Indented', 0],
  ];
  if (on(1)) await check(0, columns);
  if (on(2)) await check(1, [
    ['Sodium chloride', 1], ['Potassium tablets', 1], ['Take with food daily', 1],
    ['Dosage Sodium', 0], ['chloride Take', 0], ['chloride Potassium', 0], ['tablets Oral', 0], ['Oral By', 0], ['Amount Route', 0], ['Dosage Amount', 0],
  ]);
  if (on(3)) await check(2, columns); // the same on a /Rotate 90 page
  console.log(bad.length ? 'mismatches:\n  ' + bad.join('\n  ') : 'all phrases as expected');
  assert(!bad.length, bad.length + ' phrase(s) wrong');
  const errs = t.errors();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('p177 ok');
};
