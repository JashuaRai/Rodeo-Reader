// A placed piece can be picked up again with the lasso / rectangle / move tools,
// even after clicking away; the see-through space around its ink still lassos.
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  const objs = () => t.eval(() => window.__ls.doc.pages[0].objects.map((o) => ({ id: o.id, x: o.x, y: o.y, w: o.w, h: o.h })));
  const sel = () => t.eval(() => window.__ls.selObj?.id || null);
  await t.eval(() => window.__lsGuides.set(false));
  await t.tool('lasso');
  await t.lassoRect(0, 66, 70, 240, 32); // the heading, cut short (whole, its words would go as text: p440)
  await t.dragTo(0, [200, 85], 0, [330, 740]);
  let [o] = await objs();
  assert(o, 'piece placed');
  // click away, on empty paper
  await t.click(0, 500, 300);
  assert((await sel()) === null, 'deselected');
  // lasso tool: drag the piece by its ink
  const ink = await t.eval(([x, y, w, h]) => {
    // find an opaque pixel of the piece
    const ob = window.__ls.doc.pages[0].objects[0], c = ob.canvas, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4 * 7) if (d[i] > 200) { const px = (i >> 2) % c.width, py = ((i >> 2) / c.width) | 0; return [x + (px / c.width) * w, y + (py / c.height) * h]; }
    return null;
  }, [o.x, o.y, o.w, o.h]);
  assert(ink, 'piece has ink');
  await t.dragTo(0, ink, 0, [ink[0] - 40, ink[1] - 300]);
  let [o2] = await objs();
  console.log('moved again with lasso tool:', Math.round(o2.x - o.x), Math.round(o2.y - o.y));
  assert(Math.abs(o2.y - o.y + 300) < 3 && Math.abs(o2.x - o.x + 40) < 3, 'lasso tool did not move the placed piece');
  assert((await sel()) === o2.id, 'piece is selected after moving');
  // click (no drag) selects it
  await t.click(0, 500, 300);
  await t.click(0, ink[0] - 40, ink[1] - 300);
  assert((await sel()) === o2.id, 'click selects the placed piece');
  // pressing in its see-through margin starts a lasso instead
  await t.click(0, 500, 300);
  const margin = [o2.x + 2, o2.y + 2];
  await t.drag(0, [margin, [margin[0] + 60, margin[1]], [margin[0] + 60, margin[1] + 40], [margin[0], margin[1] + 40], [margin[0], margin[1] + 1]]);
  const [o3] = await objs();
  assert(o3.x === o2.x && o3.y === o2.y, 'see-through margin grabbed the piece');
  assert(await t.eval(() => !!window.__ls.sel), 'lasso from the margin made a selection');
  // rectangle tool and move tool can also pick it up
  await t.tool('marquee');
  await t.click(0, 500, 300);
  await t.dragTo(0, [ink[0] - 40, ink[1] - 300], 0, [ink[0] - 40, ink[1] - 200]);
  const [o4] = await objs();
  assert(Math.abs(o4.y - o3.y - 100) < 3, 'rectangle tool did not move the piece');
  await t.tool('move');
  await t.click(0, 500, 300);
  await t.dragTo(0, [ink[0] - 40, ink[1] - 200], 0, [ink[0] - 40, ink[1] - 250]);
  const [o5] = await objs();
  assert(Math.abs(o5.y - o4.y + 50) < 3, 'move tool did not move the piece');
  const errs = t.errors();
  assert(!errs.some((l) => /pageerror/.test(l)), 'page errors');
  console.log('s14 ok');
};
