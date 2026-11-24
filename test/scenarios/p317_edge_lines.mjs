// W5-I: the moving box's lines. While anything is dragged, four lines run across the whole view
// along its left, right, top and bottom edges, from the first frame to the end, over pages and
// between them, stronger exactly on the edges that sit on something (lib_guides.mjs checkEdges at
// every step of every drag). Kinds: an object, a turned object, a typed box, a page's own block,
// a marquee piece; on a page as it is and one turned 90 degrees; at 50, 100 and 237%. They are gone
// after a release, Escape, a tool key (which cancels it), and a drop in the gutter. A resize by a
// corner, a turned box's resize and a side handle draw the box as it lands. Off with the setting.
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
import { assert, grabPoint } from './lib_blocks.mjs';
import { boxesOf, showPage } from './lib_editboxes.mjs';
import { checkEdges, linesNow, noLines } from './lib_guides.mjs';

const image = (t, x, y, s = 40) => t.eval(async ([x, y, s]) => {
  const c = document.createElement('canvas');
  c.width = c.height = 80;
  c.getContext('2d').fillRect(0, 0, 80, 80);
  await window.__ls.features.addImageObject(c, s, s, { page: window.__ls.doc.pages[0], x, y });
  return window.__ls.doc.pages[0].objects.at(-1).id;
}, [x, y, s]);
const obj = (t, id) => t.eval((id) => { const o = window.__ls.doc.pages[0].objects.find((o) => o.id === id); return o && { x: o.x, y: o.y, w: o.w, h: o.h, rot: o.rot || 0 }; }, id);

export default async ({ launch }) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  for (let k = 0; k < 3; k++) {
    const p = d.addPage([612, 792]);
    ['Printed block of words', 'with a second line to it'].forEach((s, i) => p.drawText(s, { x: 90, y: 692 - i * 15, size: 12, font: f }));
    p.drawText('Another line', { x: 330, y: 560, size: 12, font: f });
  }
  const file = TMP + 'p317.pdf';
  writeFileSync(file, await d.save());
  let steps = 0, drags = 0, snaps = 0;
  for (const turned of [0, 90]) for (const zoom of [0.5, 1, 2.37]) {
    const t = await launch(file);
    if (turned) await t.eval(async (r) => { const a = window.__ls; await a.features.pageOps.rotatePages([a.doc.pages[0]], r); }, turned);
    await t.eval((z) => { window.__ls.setZoom(z); window.__lsGuides.set(true); }, zoom);
    await t.idle(400);
    const tag = `${turned} deg ${zoom * 100}%`;
    const square = await image(t, 250, 250), tilted = await image(t, 380, 300);
    await t.eval((id) => { const p = window.__ls.doc.pages[0]; p.objects = p.objects.map((o) => (o.id === id ? { ...o, rot: 30 } : o)); window.__ls.blockOps.refresh(p); }, tilted);
    await t.tool('addtext');
    await t.click(0, 150, 400);
    await t.type('Typed');
    await t.key('Escape');
    await t.key('Escape');
    await t.idle();
    const boxes = await showPage(t, 0), note = boxes.find((b) => b.obj && b.w < 80) || boxes.find((b) => b.obj), block = boxes.filter((b) => b.ids).sort((a, b) => b.ids.length - a.ids.length)[0];
    const mid = async (id) => { const o = await obj(t, id); return [o.x + o.w / 2, o.y + o.h / 2]; };
    const kinds = [
      ['object', 'move', () => mid(square)],
      ['turned object', 'move', () => mid(tilted)],
      ['typed box', 'text', () => grabPoint(t, 0, note)],
      ['page block', 'text', () => grabPoint(t, 0, block)],
      ['marquee piece', 'marquee', async () => { await t.drag(0, [[block.x - 4, block.y - 4], [block.x + 70, block.y + 24]]); return [block.x + 30, block.y + 10]; }],
    ];
    for (const [name, tool, grab] of kinds) for (const end of ['release', 'Escape', 'tool key', 'gutter']) {
      if (end !== 'Escape' && zoom !== 1 && !(end === 'gutter' && zoom === 0.5)) continue; // (the ends once each at 100%, the gutter at 50% too)
      const what = `${tag} ${name} ${end}`;
      await t.tool(tool);
      await t.idle(100);
      const G = await grab();
      assert(G, `${what}: a grab point`);
      const A = await t.pt(0, ...G);
      await noLines(t, `${what} before`);
      await t.win.mouse.move(A.x, A.y);
      await t.win.mouse.down();
      let x = A.x, y = A.y;
      for (let k = 0; k < 14; k++) {
        (x += 4.5), (y += k % 5 === 4 ? -7 : 5);
        await t.win.mouse.move(x, y);
        await t.win.waitForTimeout(25);
        if (!(await t.eval(() => window.__lsDragMove.last()))) continue; // (not moved far enough yet)
        const s = await checkEdges(t, `${what} step ${k}`, 0);
        if (s.lines.some((l) => l.snapped)) snaps++;
        steps++;
      }
      assert(await t.eval(() => !!window.__lsDragMove.last()), `${what}: it moved`);
      // Control pressed and let go, a scroll and a zoom with the pointer still
      await t.win.keyboard.down('Control');
      await t.idle(60);
      await checkEdges(t, `${what} Control`, 0, { ctrl: true });
      await t.win.keyboard.up('Control');
      await t.idle(60);
      await checkEdges(t, `${what} Control let go`, 0);
      await t.win.mouse.wheel(0, 60);
      await t.idle(120);
      await checkEdges(t, `${what} scrolled`, 0);
      if (end === 'gutter') {
        const g = await t.eval(() => { const a = window.__ls, v = document.getElementById('viewport').getBoundingClientRect(), r = a.pageRect(0); for (const q of [{ x: r.left - 30, y: 300 }, { x: r.left + 40, y: r.bottom + 8 }, { x: r.left + 40, y: r.top - 5 }]) if (q.x > v.left + 2 && q.y > v.top + 2 && q.y < v.bottom - 4 && !a.pageUnder(q.x, q.y)) return q; return null; });
        assert(g, `${what}: a gutter in the view`);
        await t.win.mouse.move(g.x, g.y, { steps: 4 });
        await t.idle(80);
        const s = await checkEdges(t, `${what} in the gutter`, 0);
        assert(s.page === -1 && !s.lines.some((l) => l.snapped), `${what}: over no page, no snap`);
      }
      if (end === 'tool key') {
        await t.win.keyboard.press('h');
        await t.idle(60);
        await noLines(t, `${what} after the key`);
        assert(await t.eval(() => window.__ls.tool) === 'hand', `${what}: the Hand tool`);
      }
      if (end === 'Escape') {
        await t.win.keyboard.press('Escape');
        await t.idle(60);
        await noLines(t, `${what} cancelled`);
      }
      await t.win.mouse.up();
      await t.idle();
      await noLines(t, `${what} after`);
      if (end === 'release') await t.eval(() => window.__ls.run('undo'));
      await t.idle(80);
      await t.eval(() => window.__ls.run('deselect'));
      await t.eval(() => { window.__ls.selectObject(null); document.getElementById('viewport').scrollTop = 0; });
      if (tool === 'text') { await t.tool('text'); await boxesOf(t, 0); } // (a tool key chose another)
      drags++;
    }
    // resizes: the lines are the box as it lands
    if (zoom === 1) for (const [name, id] of [['corner', square], ['turned corner', tilted]]) {
      await t.tool('move');
      await t.click(0, ...(await mid(id)));
      const h = await t.eval(() => { const r = document.querySelector('.sel-box .h.se').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      await t.win.mouse.move(h.x, h.y);
      await t.win.mouse.down();
      await t.win.mouse.move(h.x + 14, h.y + 9, { steps: 4 });
      await t.win.mouse.move(h.x + 33, h.y + 21, { steps: 4 });
      await t.idle(80);
      const shown = await linesNow(t);
      await t.win.mouse.up();
      await t.idle();
      const o = await obj(t, id), a = (o.rot * Math.PI) / 180, W = o.w * Math.abs(Math.cos(a)) + o.h * Math.abs(Math.sin(a)), H = o.w * Math.abs(Math.sin(a)) + o.h * Math.abs(Math.cos(a));
      const q = await t.eval(([x0, y0, x1, y1]) => [window.__ls.toClient(0, x0, y0), window.__ls.toClient(0, x1, y1)], [o.x + o.w / 2 - W / 2, o.y + o.h / 2 - H / 2, o.x + o.w / 2 + W / 2, o.y + o.h / 2 + H / 2]);
      const want = turned ? { l: q[0].y, r: q[1].y, t: q[0].x, b: q[1].x } : { l: q[0].x, r: q[1].x, t: q[0].y, b: q[1].y };
      const edges = shown.filter((l) => want[l.side] != null);
      assert(edges.length === 4, `${tag} ${name}: ${edges.length} lines`);
      for (const l of edges) assert(Math.abs(l.at - want[l.side]) <= 0.6, `${tag} ${name}: line ${l.side} at ${l.at}, landed ${want[l.side]}`);
      if (o.rot) assert(!shown.some((l) => l.snapped), `${tag} ${name}: a turned box doesn't snap`);
      await noLines(t, `${tag} ${name} after`);
      await t.eval(() => window.__ls.run('undo'));
      await t.idle(80);
      // cancelled
      await t.click(0, ...(await mid(id)));
      await t.win.mouse.move(h.x, h.y);
      await t.win.mouse.down();
      await t.win.mouse.move(h.x + 20, h.y + 10, { steps: 4 });
      await t.idle(60);
      assert((await linesNow(t)).length >= 4, `${tag} ${name}: lines while resizing`);
      await t.win.keyboard.press('Escape');
      await t.win.mouse.up();
      await t.idle();
      await noLines(t, `${tag} ${name} cancelled`);
      drags += 2;
    }
    // the setting off, then on mid-drag
    if (zoom === 1 && !turned) {
      await t.tool('move');
      await t.eval(() => window.__lsGuides.set(false));
      const A = await t.pt(0, ...(await mid(square)));
      await t.win.mouse.move(A.x, A.y);
      await t.win.mouse.down();
      await t.win.mouse.move(A.x + 30, A.y + 22, { steps: 5 });
      await t.idle(60);
      await noLines(t, 'the setting off');
      await t.win.keyboard.press('Escape');
      await t.win.mouse.up();
      await t.idle();
    }
    const errs = t.errors();
    await t.close();
    assert(!errs.length, `${tag}: console errors: ${errs.join('\n')}`);
  }
  console.log(`ok (${drags} drags, ${steps} steps, ${snaps} of them snapped)`);
  assert(snaps > 5, 'some steps snapped');
};
