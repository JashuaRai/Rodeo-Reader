// W5-I review round 4, finding 3 over every kind: a drag cancelled or dropped where no page is
// leaves everything as it was. Four kinds (a typed note by Move, the same note by its outline in
// Edit Text, the page's own block by its outline, a marquee piece) on three pages (vector, a
// scanned PDF and an image, both recognized), each ended four ways: Escape; a tool key (ignored
// mid-drag) then Escape; a pointer cancel (what a lost window ends a drag with); a release in
// the gutter beside the page. After each: the page's state and pixels as before, the note's own
// element shown with its picture, nothing left in the drag layer, no console error.
// (C_ONLY=vector,scan,image runs some pages.)
import { writeFileSync } from 'node:fs';
import { assert, grabPoint, pageState, pixelDiff } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';

const pages = [
  { name: 'vector', file: 'test/fixtures/clean_mixed.pdf', ocr: false },
  { name: 'scan', file: 'test/fixtures/scanned.pdf', ocr: true, noteY: 0.95 },
  { name: 'image', file: 'test/fixtures/scanned_page.jpg', ocr: true, noteY: 0.95 },
].filter((p) => !process.env.C_ONLY || process.env.C_ONLY.split(',').includes(p.name));
const ends = ['escape', 'toolkey', 'pointercancel', 'gutter'];

export default async ({ launch }) => {
  let n = 0;
  for (const P of pages) {
    const t = await launch(P.file);
    await t.eval(() => { window.__ls.setZoom(0.5); window.__lsGuides.set(true); });
    await t.idle(300);
    if (P.ocr) await t.eval(async () => (await window.__lsOcr.start(window.__ls.doc.pages)).promise);
    const pw = await t.eval(() => [window.__ls.doc.pages[0].width, window.__ls.doc.pages[0].height]);
    // a typed note in the page's lower part
    await t.tool('addtext');
    await t.click(0, pw[0] * 0.3, pw[1] * (P.noteY || 0.8)); // (clear of the page's own text)
    await t.type('Cancelled notes stay');
    await t.key('Escape');
    await t.key('Escape');
    await t.idle();
    // (a raster page: at the zoom where the note's element shows its cached bitmap itself, what
    // a drag's picture would otherwise take)
    const rs = await t.eval(() => { const o = window.__ls.doc.pages[0].objects.find((o) => o.kind === 'text'); return o.rasterScale ? o.rasterScale / devicePixelRatio : null; });
    if (rs) {
      await t.eval((z) => window.__ls.setZoom(z), rs);
      await t.idle(450);
    }
    const boxes = await showPage(t, 0);
    const note = boxes.find((b) => b.obj), block = boxes.filter((b) => b.ids && b.w > 20).sort((a, c) => c.w * c.h - a.w * a.h)[0];
    assert(note && block, `${P.name}: setup: a note and a block`);
    const vp = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; });
    // a point where no page is, in the view: left of the page, else below or above it
    const gutterNow = () => t.eval((vp) => {
      const a = window.__ls, r = a.pageRect(0), y = Math.min(Math.max((r.top + r.bottom) / 2, vp.y + 20), vp.y + vp.height - 80);
      for (const g of [{ x: r.left - 40, y }, { x: (r.left + r.right) / 2, y: r.bottom + 10 }, { x: (r.left + r.right) / 2, y: r.top - 10 }, { x: (r.left + r.right) / 2, y: r.top - 4 }]) {
        if (g.x > vp.x + 5 && g.x < vp.x + vp.width - 20 && g.y > vp.y + 1 && g.y < vp.y + vp.height - 5 && !a.pageUnder(g.x, g.y)) return g;
      }
      return null;
    }, vp);
    const kinds = [
      { name: 'note by Move', at: note, tool: 'move', grab: async () => [note.x + note.w / 2, note.y + note.h / 2] },
      { name: 'note by its outline', at: note, tool: 'text', grab: () => grabPoint(t, 0, note) },
      { name: 'page block by its outline', at: block, tool: 'text', grab: () => grabPoint(t, 0, block) },
      { name: 'marquee piece', at: block, tool: 'marquee', grab: async () => {
        const r = { x: block.x - 4, y: block.y - 4, w: Math.min(block.w, 200) + 8, h: Math.min(block.h, 60) + 8 };
        await t.drag(0, [[r.x, r.y], [r.x + r.w, r.y + r.h]]);
        return [r.x + r.w / 2, r.y + r.h / 2];
      } },
    ];
    // (the second shot at the first one's scroll: a marquee's corners may scroll the view)
    const shot = async (at = null) => {
      if (at) await t.eval((at) => { const v = document.getElementById('viewport'); v.scrollTop = at[0]; v.scrollLeft = at[1]; }, at);
      await t.win.mouse.move(vp.x + 3, vp.y + 3);
      await t.idle(250);
      // (page 1's own box in the view: no toast or status over it)
      const r = await t.eval(() => window.__ls.pageRect(0));
      const x = Math.max(vp.x, Math.round(r.left)), y = Math.max(vp.y, Math.round(r.top));
      return t.win.screenshot({ clip: { x, y, width: Math.min(vp.x + vp.width, Math.round(r.right)) - x, height: Math.min(vp.y + vp.height - 60, Math.round(r.bottom)) - y } });
    };
    const noteShown = () => t.eval(() => {
      const a = window.__ls, p = a.doc.pages[0], o = p.objects.find((o) => o.kind === 'text'), r = o && a.views.get(p).objEls.get(o.id);
      return !!r && !!r.el.querySelector('canvas') && getComputedStyle(r.el).visibility === 'visible';
    });
    for (const K of kinds) for (const end of ends) {
      await t.tool(K.tool);
      await t.idle(150);
      await t.pt(0, K.at.x + K.at.w / 2, K.at.y + K.at.h / 2); // (scrolled to it first: the shots before and after at one scroll)
      const s0 = await pageState(t, 0), px0 = await shot(), at0 = await t.eval(() => [document.getElementById('viewport').scrollTop, document.getElementById('viewport').scrollLeft]);
      const g = await K.grab();
      assert(g, `${P.name} ${K.name}: setup: a grab point`);
      const A = await t.pt(0, g[0], g[1]);
      await t.win.mouse.move(A.x, A.y);
      await t.win.mouse.down();
      await t.win.mouse.move(A.x + 45, A.y + 30, { steps: 3 });
      await t.win.mouse.move(A.x + 90, A.y + 65, { steps: 3 });
      await t.idle(200);
      assert(await t.eval(() => !!window.__ls.drag), `${P.name} ${K.name}: setup: dragging`);
      if (end === 'escape') await t.win.keyboard.press('Escape');
      if (end === 'toolkey') {
        await t.win.keyboard.press('h');
        assert(await t.eval(() => !!window.__ls.drag), `${P.name} ${K.name}: a tool key ended the drag`);
        await t.win.keyboard.press('Escape');
      }
      if (end === 'pointercancel') await t.eval(() => window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: window.__ls.drag.pointerId ?? 1 })));
      if (end === 'gutter') {
        // (none in the view at this zoom: scrolled to the page's top, above which there is one)
        let g2 = await gutterNow();
        if (!g2) {
          await t.eval(() => (document.getElementById('viewport').scrollTop = 0));
          await t.idle(200);
          g2 = await gutterNow();
        }
        assert(g2, `${P.name} ${K.name}: setup: a gutter in the view`);
        await t.win.mouse.move(g2.x, g2.y, { steps: 6 });
      }
      await t.idle(100);
      await t.win.mouse.up();
      await t.idle();
      // (a marquee piece's selection is restored with it: dropped before the pixels)
      if (K.tool === 'marquee') await t.eval(() => window.__ls.run('deselect'));
      await t.tool(K.tool);
      const s1 = await pageState(t, 0), px1 = await shot(at0);
      const d = await pixelDiff(t, px0.toString('base64'), px1.toString('base64'));
      const layer = await t.eval(() => document.querySelectorAll('.drag-layer > *').length);
      const shown = await noteShown();
      console.log(`${P.name} | ${K.name} | ${end}: state ${JSON.stringify(s1) === JSON.stringify(s0) ? 'same' : 'CHANGED'}, pixels off ${d.n}, note shown ${shown}, layer ${layer}`);
      if (process.env.C_SHOTS && d.n >= 30) writeFileSync(`${process.env.C_SHOTS}/${P.name}-${n}-a.png`, px0), writeFileSync(`${process.env.C_SHOTS}/${P.name}-${n}-b.png`, px1);
      assert(JSON.stringify(s1) === JSON.stringify(s0), `${P.name} ${K.name} ${end}: the page changed: ${JSON.stringify([s0, s1])}`);
      assert(d.n >= 0 && d.n < 30, `${P.name} ${K.name} ${end}: the page's pixels changed (${d.n})`);
      assert(shown, `${P.name} ${K.name} ${end}: the note lost its picture`);
      assert(!layer, `${P.name} ${K.name} ${end}: something left in the drag layer`);
      n++;
    }
    const errs = t.errors();
    await t.close();
    assert(!errs.length, `${P.name}: console errors: ${errs.join('\n')}`);
  }
  console.log(`ok (${n} drags)`);
};
