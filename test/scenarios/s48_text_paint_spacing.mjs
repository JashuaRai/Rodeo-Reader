// A paint change inside a letter-spaced line (3 pt Tc: ten black i, six red W)
// is cut where the ops really change, not where scaled font widths guess it.
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/text_paint.pdf');
  await t.eval(() => (window.__ls.textCaretAtEnd = true)); // (written for the caret at the end of the text; w4-h puts it at the click, p296)
  await t.tool('text');
  await t.click(0, 80, 86);
  await t.type('!');
  await t.key('Escape');
  const runs = await t.eval(() => window.__ls.doc.pages[0].objects[0].lines[0].runs.map((r) => ({ text: r.text, color: r.style.color })));
  console.log(JSON.stringify(runs));
  const red = (c) => parseInt(c.slice(1, 3), 16) > 200 && parseInt(c.slice(3, 5), 16) < 60;
  const black = runs.filter((r) => !red(r.color)).map((r) => r.text).join(''), reds = runs.filter((r) => red(r.color)).map((r) => r.text).join('');
  assert(black.replace(/\s/g, '') === 'iiiiiiiiii', 'black run: ' + JSON.stringify(black));
  assert(reds.replace(/\s/g, '') === 'WWWWWW!', 'red run: ' + JSON.stringify(reds));
  console.log(t.errors().join('\n'));
  await t.close();
};
