// Columns are a whitespace channel over consecutive lines: gutters of exactly
// 1 em and of 8 pt (12 pt text, also on just two lines, also Courier) split,
// as do ragged starts/edges and right-aligned numbers, and replacing the left
// column leaves the right one alone; prose whose wide word gap sits under a
// form field's x, and a lone label/value line, stay one line.
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/text_layout.pdf');
  const lines = await t.eval(async () => {
    const a = window.__ls;
    const m = await (await import('./js/textmodel.js')).getTextModel(a, a.doc.pages[0]);
    return m.lines.map((l) => l.text);
  });
  console.log(JSON.stringify(lines));
  assert(!lines.some((s) => s.includes('Left column') && s.includes('Right column')), 'columns merged: ' + JSON.stringify(lines));
  for (const s of ['This sentence has ordinary words continuing here.', 'A sentence goes here and continues normally.']) assert(lines.includes(s), 'prose split: ' + s);
  const ink = (r) => t.eval(async (r) => {
    const { renderComposite } = await import('./js/render.js');
    const s = 2, c = await renderComposite(window.__ls.doc.pages[0], s);
    const d = c.getContext('2d').getImageData(r[0] * s, r[1] * s, r[2] * s, r[3] * s).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 384) n++;
    return n;
  }, r);
  await t.tool('text');
  // gutters: 1 em (lines at y 500..464) and 8 pt (400..364); right column from x 186
  for (const y of [500, 400]) {
    const right = [186, 792 - y - 13, 130, 54];
    const before = await ink(right);
    await t.click(0, 80, 792 - y - 4);
    assert(JSON.stringify(await t.editorText()) === JSON.stringify(Array(3).fill('Left column long line')), 'edits the left column: ' + JSON.stringify(await t.editorText()));
    await t.eval(() => document.execCommand('selectAll'));
    await t.type('REPLACED');
    await t.key('Escape');
    const after = await ink(right);
    console.log(`gutter at y ${y}: right column ink ${before} -> ${after}`);
    assert(before > 1000 && after > 0.97 * before, `right column erased at y ${y}: ${before} -> ${after}`);
  }
  // page 2: two-line columns, ragged starts and edges, right-aligned numbers
  const lines2 = await t.eval(async () => {
    const a = window.__ls;
    const m = await (await import('./js/textmodel.js')).getTextModel(a, a.doc.pages[1]);
    return m.lines.map((l) => l.text);
  });
  console.log(JSON.stringify(lines2));
  assert(!lines2.some((s) => (s.includes('Left') && s.includes('Right')) || /Item \d|Label (one|two) \d/.test(s)), 'page 2 columns merged: ' + JSON.stringify(lines2));
  assert(lines2.includes('Label: Value'), 'a lone label/value line stays whole');
  const ink2 = (r) => t.eval(async (r) => {
    const { renderComposite } = await import('./js/render.js');
    const s = 2, c = await renderComposite(window.__ls.doc.pages[1], s);
    const d = c.getContext('2d').getImageData(r[0] * s, r[1] * s, r[2] * s, r[3] * s).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 384) n++;
    return n;
  }, r);
  // two-line columns with an 8 pt gutter: Helvetica, then Courier
  for (const [y, rx, want] of [[720, 186, 'Left column long line'], [660, 141, 'Left cell']]) {
    const right = [rx, 792 - y - 13, 130, 36];
    const before = await ink2(right);
    await t.eval(([y]) => { const c = window.__ls.toClient(1, 0, y); document.getElementById('viewport').scrollBy(0, c.y - 400); }, [792 - y]);
    await t.idle(150);
    await t.click(1, 80, 792 - y - 4);
    assert(JSON.stringify(await t.editorText()) === JSON.stringify([want, want]), 'edits the left column: ' + JSON.stringify(await t.editorText()));
    await t.eval(() => document.execCommand('selectAll'));
    await t.type('REPLACED');
    await t.key('Escape');
    const after = await ink2(right);
    console.log(`two-line gutter at y ${y}: right column ink ${before} -> ${after}`);
    assert(before > 400 && after > 0.97 * before, `right column erased at y ${y}: ${before} -> ${after}`);
  }
  console.log(t.errors().join('\n'));
  await t.close();
};
