// Text drawn fill + outline (common in printed PDFs) keeps its weight when edited.
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/stroked_text.pdf');
  const findLine = (re) => t.eval(async (src) => {
    const { getTextModel } = await import('./js/textmodel.js');
    const a = window.__ls, m = await getTextModel(a, a.doc.pages[0], {});
    const ln = m.lines.find((l) => new RegExp(src).test(l.text.trim()));
    return ln && { x: ln.x, top: ln.top, bottom: ln.bottom, w: ln.w };
  }, re);
  const line = await findLine('^08/31/2026 1038$');
  assert(line, 'line found');
  const ink = (x0, x1) => t.eval(async ([x0, y0, x1, y1]) => {
    const { workRegion } = await import('./js/render.js');
    const p = window.__ls.doc.pages[0], s = p.workScale;
    const c = await workRegion(p, { x: Math.round(x0 * s), y: Math.round(y0 * s), w: Math.round((x1 - x0) * s), h: Math.round((y1 - y0) * s) }, { objects: true });
    const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 255 - (d[i] + d[i + 1] + d[i + 2]) / 3;
    return sum;
  }, [x0, line.top - 1, x1, line.bottom + 1]);
  // the unchanged tail "/2026 1038"
  const tail = [line.x + line.w * 0.36, line.x + line.w + 1];
  const before = await ink(...tail);
  await t.tool('text');
  await t.click(0, line.x + 4, (line.top + line.bottom) / 2, ['Alt']);
  await t.idle(600);
  await t.selectText('31');
  await t.type('17');
  await t.key('Escape');
  await t.idle(600);
  const style = await t.eval(() => window.__ls.doc.pages[0].objects.at(-1)?.lines[0].runs[0].style);
  console.log('style', JSON.stringify(style));
  assert(style.stroke > 0.2 && style.stroke < 0.3, 'outline width not carried over: ' + style.stroke);
  const after = await ink(...tail);
  console.log('ink ratio after/before', (after / before).toFixed(3));
  assert(Math.abs(after / before - 1) < 0.06, 'edited text weight differs: ' + (after / before).toFixed(3));
  // plain (fill-only) text gets no outline
  const plain = await findLine('^plain fill');
  await t.click(0, plain.x + 4, (plain.top + plain.bottom) / 2, ['Alt']);
  await t.idle(600);
  await t.key('End');
  await t.type('!');
  await t.key('Escape');
  await t.idle(600);
  const st2 = await t.eval(() => window.__ls.doc.pages[0].objects.at(-1)?.lines[0].runs[0].style);
  assert(st2 && !st2.stroke, 'fill-only text got an outline');
  console.log('s15 ok');
};
