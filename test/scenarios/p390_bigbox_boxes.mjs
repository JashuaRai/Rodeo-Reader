// Big edit boxes: the lines that stack in one column are one box (textmodel.js stackBlocks).
// Each page of the made-up fixture (test/gen/make_bigbox_fixtures.mjs) has the boxes it
// names: their number, their lines and their extent; a click on any line opens its box with
// the caret at that line and character, and Escape leaves the page as it was; ⌥-click opens
// the line alone. (BB_PAGES=note,form: those pages only.)
import { assert, partition, showPage, hoverEqualsClick } from './lib_editboxes.mjs';
import { printed } from './lib_printed.mjs';
import { makeBigBox } from '../gen/make_bigbox_fixtures.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const file = TMP + 'bigbox.pdf', pages = await makeBigBox(file);
  const t = await launch(file);
  await t.tool('text');
  for (const [i, pg] of pages.entries()) {
    if (process.env.BB_PAGES && !process.env.BB_PAGES.split(',').includes(pg.name)) continue;
    const boxes = (await showPage(t, i)).filter((b) => b.ids);
    await partition(t, i, pg.name);
    const L = await t.eval((i) => window.__ls.doc.pages[i]._textModel.lines.map((l) => ({ id: l.id, text: l.text, x: l.x, w: l.w, top: l.top, bottom: l.bottom, base: l.baseline })), i);
    assert(L.length === pg.lines.length, `${pg.name}: ${L.length} lines read, ${pg.lines.length} drawn: ${JSON.stringify(L.map((l) => l.text))}`);
    const at = (l) => L.find((m) => Math.abs(m.x - l.x) < 1 && Math.abs(m.base - l.base) < 0.5);
    const want = new Map();
    for (const l of pg.lines) {
      assert(at(l), `${pg.name}: line not read: ${l.text}`);
      want.set(l.box, [...(want.get(l.box) || []), { ...l, id: at(l).id }]);
    }
    const show = (ids) => ids.map((id) => L.find((l) => l.id === id)?.text.slice(0, 24));
    for (const [name, lines] of want) {
      const b = boxes.find((b) => b.ids.includes(lines[0].id));
      assert(b && b.ids.length === lines.length && lines.every((l) => b.ids.includes(l.id)), `${pg.name}/${name}: ${lines.length} lines in one box, got ${JSON.stringify(b && show(b.ids))}`);
      const m = lines.map(at), x0 = Math.min(...m.map((l) => l.x)), x1 = Math.max(...m.map((l) => l.x + l.w)), y0 = Math.min(...m.map((l) => l.top)), y1 = Math.max(...m.map((l) => l.bottom));
      assert([b.x - x0, b.y - y0, b.x + b.w - x1, b.y + b.h - y1].every((v) => Math.abs(v) < 0.05), `${pg.name}/${name}: extent`);
    }
    assert(boxes.length === want.size, `${pg.name}: ${boxes.length} boxes, want ${want.size}`);
    // clicks: the first, a middle and the last line of each box
    let clicks = 0;
    for (const [name, lines] of want) {
      for (const k of new Set([0, lines.length >> 1, lines.length - 1])) {
        const l = at(lines[k]), n = Math.min(4, l.text.length - 1);
        if (pg.name === 'dense' && k) continue;
        // (just right of the line's 1st character's middle: the caret comes after a few characters)
        const x = l.x + Math.max(l.w * (n / l.text.length), Math.min(2, l.w / 2)); // (not on the box's edge: that is the outline's)
        await t.click(i, x, l.base - 3);
        const got = await t.eval((i) => {
          const a = window.__ls, p = a.doc.pages[i], s = getSelection();
          if (!a.editor.isOpen) return null;
          const r = document.createRange();
          r.setStart(s.anchorNode, Math.max(0, s.anchorOffset - 1));
          r.setEnd(s.anchorNode, s.anchorOffset);
          const b = r.getBoundingClientRect(), v = a.views.get(p), u = v.toUnits((b.left + b.right) / 2, (b.top + b.bottom) / 2);
          return { ids: p.layers.flatMap((y) => y.srcLines || []), u };
        }, i);
        assert(got, `${pg.name}/${name}: the click opens`);
        assert(got.ids.length === lines.length && lines.every((q) => got.ids.includes(q.id)), `${pg.name}/${name}: the click opens its box's lines`);
        assert(Math.abs(got.u.x - x) < 8 && Math.abs(got.u.y - (l.top + l.bottom) / 2) < 4, `${pg.name}/${name} line ${k}: the caret is at the click: ${JSON.stringify(got.u)} vs ${x},${(l.top + l.bottom) / 2}`);
        await t.key('Escape');
        clicks++;
        const left = await t.eval((i) => [window.__ls.doc.pages[i].layers.length, window.__ls.doc.pages[i].objects.length], i);
        assert(String(left) === '0,0', `${pg.name}/${name}: Escape leaves the page as it was: ${left}`);
      }
      // ⌥: that line alone
      const l = at(lines[lines.length >> 1]);
      await t.click(i, l.x + l.w / 2, l.base - 3, ['Alt']);
      const one = await t.eval((i) => window.__ls.doc.pages[i].layers.flatMap((y) => y.srcLines || []), i);
      assert(one.length === 1 && one[0] === l.id, `${pg.name}/${name}: ⌥-click opens one line: ${one.length}`);
      await t.key('Escape');
    }
    // opened as printed (lib_printed.mjs), every box at 100%, the bigger ones zoomed
    const pr = await printed(t, i, pg.name), zoomed = await printed(t, i, pg.name, { zooms: pg.name === 'acrobat' ? [1, 1.36, 1.49, 2.16] : [1.49, 3], min: 3 });
    console.log(`${pg.name}: ${pg.lines.length} lines, ${boxes.length} boxes, ${clicks} clicks; opened as printed to ${Math.max(pr.worst, zoomed.worst)} pt (${pr.opened + zoomed.opened})`);
    if (['note', 'form'].includes(pg.name)) await hoverEqualsClick(t, i, pg.name);
  }
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
