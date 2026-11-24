import { TMP } from '../tmp.mjs';
const ellipse = (cx, cy, rx, ry, n = 40) => Array.from({ length: n + 1 }, (_, i) => [cx + rx * Math.cos((i / n) * 2 * Math.PI), cy + ry * Math.sin((i / n) * 2 * Math.PI)]);
export default async ({ launch }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  await t.tool('lasso');
  // heading: x 72-329, top-left y 75-96
  await t.drag(0, ellipse(200, 85, 145, 20));
  await t.shot('s1a_selected');
  // drag selection to lower area (empty space near bottom right)
  await t.dragTo(0, [200, 85], 0, [330, 740]);
  await t.shot('s1b_moved');
  const st = await t.eval(() => ({ objs: window.__ls.doc.pages[0].objects.length, layers: window.__ls.doc.pages[0].layers.length, sel: !!window.__ls.selObj }));
  console.log('after move', st);
  // the spot the heading came from must now be clean paper
  const leftover = await t.eval(async () => {
    const { workRegion } = await import('./js/render.js');
    const p = window.__ls.doc.pages[0], s = p.workScale;
    const c = await workRegion(p, { x: Math.round(75 * s), y: Math.round(76 * s), w: Math.round(250 * s), h: Math.round(18 * s) });
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 200) n++;
    return n;
  });
  if (leftover > 0) throw new Error('lasso hole not clean: ' + leftover + ' dark px');
  // lasso the table and copy-paste to page 2
  await t.drag(0, [[60, 470], [600, 470], [600, 560], [60, 560], [60, 471]]);
  await t.win.keyboard.press('Meta+c');
  await t.idle(500);
  await t.eval(() => { const a = window.__ls; a.current = a.doc.pages[1]; a.run('zoomFit'); });
  await t.idle(800);
  await t.move(1, 300, 600);
  await t.win.keyboard.press('Meta+v');
  await t.idle(600);
  await t.shot('s1c_pasted');
  const st2 = await t.eval(() => ({ p2objs: window.__ls.doc.pages[1].objects.length }));
  console.log('after paste', st2);
  if (st2.p2objs < 1) throw /* (its rules a picture, its words text: p440) */ new Error('paste did not land on page 2');
  // undo twice, redo once
  await t.win.keyboard.press('Meta+z');
  await t.idle();
  console.log('undo1', await t.eval(() => window.__ls.doc.pages[1].objects.length));
  await t.win.keyboard.press('Meta+Shift+z');
  await t.idle();
  console.log('redo', await t.eval(() => window.__ls.doc.pages[1].objects.length));
  await t.save(`${TMP}ls_s1.pdf`);
  console.log(t.errors().join('\n'));
  await t.close();
};
