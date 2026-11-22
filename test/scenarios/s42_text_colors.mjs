// A red word inside a black line keeps its color when the line is edited.
const assert = (c, m) => { if (!c) throw new Error(m); };
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export default async ({ launch }) => {
  const t = await launch('test/fixtures/text_columns.pdf');
  await t.eval(() => (window.__ls.textCaretAtEnd = true)); // (written for the caret at the end of the text; w4-h puts it at the click, p296)
  await t.tool('text');
  await t.click(0, 85, 86);
  await t.type('!');
  await t.key('Escape');
  const runs = await t.eval(() => window.__ls.doc.pages[0].objects[0].lines[0].runs.map((r) => ({ text: r.text, color: r.style.color })));
  console.log(JSON.stringify(runs));
  const red = runs.find((r) => r.text.includes('RED')), black = runs.find((r) => r.text.includes('BLACK'));
  assert(red && black && red !== black, 'BLACK and RED are separate runs');
  const [r, g, b] = rgb(red.color);
  assert(r > 200 && g < 60 && b < 60, 'RED stays red: ' + red.color);
  assert(rgb(black.color).every((v) => v < 60), 'BLACK stays black: ' + black.color);
  assert(red.text.endsWith('RED!'), 'typed text follows the red run');
  // and on the page
  const redPx = await t.eval(async () => {
    const { renderComposite } = await import('./js/render.js');
    const c = await renderComposite(window.__ls.doc.pages[0], 2);
    const d = c.getContext('2d').getImageData(260, 150, 90, 40).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 180 && d[i + 1] < 90 && d[i + 2] < 90) n++;
    return n;
  });
  assert(redPx > 200, 'red pixels on the page: ' + redPx);
  console.log(t.errors().join('\n'));
  await t.close();
};
