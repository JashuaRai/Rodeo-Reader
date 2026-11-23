import { TMP } from '../tmp.mjs';
const ellipse = (cx, cy, rx, ry, n = 48) => Array.from({ length: n + 1 }, (_, i) => [cx + rx * Math.cos((i / n) * 2 * Math.PI), cy + ry * Math.sin((i / n) * 2 * Math.PI)]);
export default async ({ launch }) => {
  const t = await launch('test/fixtures/scanned_page.jpg'); // 1700x2200 px units
  await t.shot('s9a_before');
  await t.tool('lasso');
  // 1) freehand lasso around the date line + shift-add the recipient block, subtract a word
  await t.drag(0, ellipse(320, 620, 200, 30));            // date "October 14, 2026" approx
  await t.drag(0, [[180, 680], [700, 680], [700, 900], [180, 900], [180, 681]], ['Shift']);
  await t.drag(0, ellipse(560, 515, 40, 20), ['Alt']);
  const sel = await t.eval(() => window.__ls.sel && { x: window.__ls.sel.mask.x, y: window.__ls.sel.mask.y, w: window.__ls.sel.mask.w, h: window.__ls.sel.mask.h });
  console.log('combined selection', JSON.stringify(sel));
  await t.shot('s9b_selection');
  // move it to the right side
  await t.dragTo(0, [400, 790], 0, [1150, 790]);
  // 2) option-drag duplicate the heading
  await t.drag(0, [[180, 190], [1000, 190], [1000, 260], [180, 260], [180, 191]]);
  await t.dragTo(0, [500, 225], 0, [500, 2080], ['Alt']);
  // 3) rotate + resize the duplicated heading via handles (move tool)
  await t.tool('move');
  const o = await t.eval(() => { const ob = window.__ls.getObj ? null : null; const a = window.__ls; const p = a.doc.pages[0]; const x = p.objects.at(-1); return { x: x.x, y: x.y, w: x.w, h: x.h }; });
  await t.click(0, o.x + o.w / 2, o.y + o.h / 2);
  const rot = await t.win.locator('.sel-box .h.rot').boundingBox();
  await t.win.mouse.move(rot.x + 5, rot.y + 5); await t.win.mouse.down();
  const c = await t.pt(0, o.x + o.w / 2, o.y + o.h / 2);
  await t.win.mouse.move(c.x + 200, c.y - 120, { steps: 8 }); await t.win.mouse.up();
  await t.idle();
  const se = await t.win.locator('.sel-box .h.se').boundingBox();
  await t.win.mouse.move(se.x + 5, se.y + 5); await t.win.mouse.down();
  await t.win.mouse.move(se.x - 60, se.y - 20, { steps: 6 }); await t.win.mouse.up();
  await t.idle();
  console.log('obj after rot/resize', JSON.stringify(await t.eval(() => { const x = window.__ls.doc.pages[0].objects.at(-1); return { rot: Math.round(x.rot), w: Math.round(x.w), h: Math.round(x.h) }; })));
  // 4) erase a whole paragraph region with marquee + delete
  await t.tool('marquee');
  await t.drag(0, [[170, 1000], [1550, 1000], [1550, 1180], [170, 1180]]);
  await t.key('Backspace');
  // 5) edit text on the image doc
  await t.tool('text');
  await t.click(0, 400, 1300);
  // (w5-i: Edit Text opens a line or nothing; the click recognized the page: open the line
  // nearest that point, as the release's click there did)
  if (!(await t.eval(() => window.__ls.editor.isOpen))) {
    const l = await t.eval(() => { const L = window.__ls.doc.pages[0]._textModel.lines.filter((l) => l.top > 1180); L.sort((a, b) => Math.abs((a.top + a.bottom) / 2 - 1300) - Math.abs((b.top + b.bottom) / 2 - 1300)); return L[0] && { x: L[0].x + L[0].w / 2, y: (L[0].top + L[0].bottom) / 2 }; });
    await t.click(0, l.x, l.y);
  }
  console.log('img text edit', JSON.stringify(await t.editorText()));
  await t.win.keyboard.press('End');
  await t.type(' Extra words.');
  await t.key('Escape');
  await t.shot('s9c_after');
  await t.save(`${TMP}ls_s9.jpg`);
  await t.save(`${TMP}ls_s9.pdf`);
  console.log(t.errors().join('\n'));
};
