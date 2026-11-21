// Page geometry comes from the layout model, never from page boxes that may be
// spacers or not laid out yet (app.js pageRect, viewFromPoint, pageNearY):
// 1. the model matches the boxes in the DOM (mixed sizes, rotation, zooms);
// 2. a drag released on page 25 right after a jump lands there; released in a gap it moves nothing;
// 3. a keyboard paste after End goes to the page under the pointer now, not the one hovered before;
// 4. Go to Page in a mixed-size rotated file keeps the requested page current;
// 5. a pointer-anchored zoom keeps the point under the pointer.
import { PDFDocument, degrees } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  // 43 pages cycling four sizes, every third page (from page 1) rotated 90°
  const mixed = TMP + 'mixed43.pdf';
  const d = await PDFDocument.create();
  const sizes = [[612, 792], [300, 450], [720, 500], [460, 1100]];
  for (let i = 0; i < 43; i++) {
    const pg = d.addPage(sizes[i % 4]);
    if (i % 3 === 0) pg.setRotation(degrees(90));
    pg.drawText(`page ${i + 1}`, { x: 40, y: 40, size: 24 });
  }
  writeFileSync(mixed, await d.save());
  const big = await makeBig(TMP + 'big40.pdf', 40);
  const t = await launch(mixed);
  await t.idle();

  // 1. model vs DOM, for every page box in the DOM, at three zooms
  for (const z of [1, 0.37, 1.6]) {
    await t.eval((z) => window.__ls.setZoom(z), z);
    await t.eval(() => window.__ls.goToPage(20));
    await t.idle(300);
    const worst = await t.eval(() => {
      const a = window.__ls;
      let w = 0, n = 0;
      a.doc.pages.forEach((p, i) => {
        const v = a.views.get(p);
        if (!v.el.isConnected || !v.visible) return;
        const m = a.pageRectModel(i), b = v.el.getBoundingClientRect();
        w = Math.max(w, Math.abs(m.left - b.left), Math.abs(m.top - b.top), Math.abs(m.width - b.width), Math.abs(m.height - b.height));
        n++;
      });
      return { w, n };
    });
    assert(worst.n >= 1 && worst.w < 1.01, `layout model off the DOM at zoom ${z}: ${JSON.stringify(worst)}`);
  }

  // 4. at 37%, page 9 then 16 typed in the page box: page 16 is current, announced once
  await t.eval(() => window.__ls.setZoom(0.37));
  await t.eval(() => window.__ls.goToPage(9));
  await t.idle(300);
  await t.eval(() => { window.__pc = []; window.__off = window.__ls.features.on('page-current', (p) => window.__pc.push(window.__ls.doc.pages.indexOf(p) + 1)); });
  await t.win.click('#page-box');
  await t.win.keyboard.type('16');
  await t.win.keyboard.press('Enter');
  await t.win.waitForTimeout(800);
  const jump = await t.eval(() => ({ pc: window.__pc, cur: window.__ls.doc.pages.indexOf(window.__ls.current) + 1, box: document.getElementById('page-box').value }));
  assert(jump.pc.join() === '16' && jump.cur === 16 && jump.box === '16', 'go to page 16 in the mixed file: ' + JSON.stringify(jump));
  await t.close();

  // the 40-page synthetic file at 100%
  const t2 = await launch(big);
  await t2.idle();
  await t2.eval(() => window.__ls.setZoom(1));
  await t2.idle(300);
  // 2. drag an object on page 1, jump to 25 and release there in the same task
  await t2.eval(async () => {
    const a = window.__ls, c = document.createElement('canvas');
    c.width = c.height = 50;
    c.getContext('2d').fillRect(0, 0, 50, 50);
    a.features.addImageObject(c, 60, 60, { page: a.doc.pages[0], x: 200, y: 200 });
    await a.mutate(() => {});
    a.setTool('move');
  });
  const drop = async (where) => {
    const p0 = await t2.pt(0, 230, 230);
    await t2.win.mouse.move(p0.x, p0.y);
    await t2.win.mouse.down();
    await t2.win.mouse.move(p0.x + 45, p0.y, { steps: 3 });
    const r = await t2.eval(([x, y, where]) => {
      const a = window.__ls;
      a.goToPage(25);
      // the release lands before the observer has shown page 25
      let cx = x + 45, cy = y;
      if (where === 'gap') { const b = a.pageRect(24); cy = b.top - 14; cx = b.left + 100; }
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: cx, clientY: cy, button: 0, bubbles: true, pointerId: 1 }));
      return { visible25: a.views.get(a.doc.pages[24]).visible };
    }, [p0.x, p0.y, where]);
    await t2.win.mouse.up();
    await t2.idle(300);
    return { ...r, ...(await t2.eval(() => { const a = window.__ls, o = a.doc.pages[0].objects[0] || a.doc.pages[24].objects[0]; return { on1: a.doc.pages[0].objects.length, on25: a.doc.pages[24].objects.length, x: Math.round(o.x), y: Math.round(o.y) }; })) };
  };
  let r = await drop('gap');
  assert(r.on1 === 1 && r.on25 === 0 && r.x === 200 && r.y === 200, 'released in the gap above page 25: ' + JSON.stringify(r));
  await t2.eval(() => window.__ls.goToPage(1));
  await t2.idle(300);
  r = await drop('page');
  assert(r.on1 === 0 && r.on25 === 1 && r.y > 0 && r.y < 792, 'released on page 25 before it was shown: ' + JSON.stringify(r));

  // 3. hover page 1, End, paste: the text goes where the pointer is now (page 40)
  await t2.eval(() => window.__ls.goToPage(1));
  await t2.idle(300);
  const h = await t2.pt(0, 300, 400);
  await t2.win.mouse.move(h.x, h.y);
  await t2.eval(() => document.getElementById('viewport').focus());
  await t2.key('End');
  await t2.idle(300);
  await t2.eval(() => { window.__ls.testClip = { text: 'PASTED HERE' }; document.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true })); });
  await t2.idle(500);
  const pasted = await t2.eval(() => { const a = window.__ls; const where = a.doc.pages.map((p, i) => [i + 1, p.objects.filter((o) => o.kind === 'text').length]).filter(([, n]) => n); return { where, cur: a.doc.pages.indexOf(a.current) + 1 }; });
  assert(pasted.where.length === 1 && pasted.where[0][0] === pasted.cur && pasted.cur >= 39, 'paste after End: ' + JSON.stringify(pasted));

  // 5. Ctrl-wheel zoom over page 25 keeps that point under the pointer
  await t2.eval(() => window.__ls.setZoom(1));
  await t2.eval(() => window.__ls.goToPage(25));
  await t2.idle(300);
  await t2.eval(() => { document.getElementById('viewport').scrollTop -= 420; });
  await t2.idle(300);
  const anchor = await t2.eval(() => { const b = window.__ls.pageRect(24); return { x: b.left + 200, y: b.top + 156 }; });
  await t2.win.mouse.move(anchor.x, anchor.y);
  const u0 = await t2.eval(([x, y]) => window.__ls.views.get(window.__ls.doc.pages[24]).toUnits(x, y), [anchor.x, anchor.y]);
  await t2.win.keyboard.down('Control');
  await t2.win.mouse.wheel(0, -65);
  await t2.win.keyboard.up('Control');
  await t2.idle(500);
  const z = await t2.eval(([x, y]) => { const a = window.__ls; const v = a.views.get(a.doc.pages[24]); const b = a.pageRect(24); return { zoom: a.zoom, u: v.toUnits(x, y), inside: y >= b.top && y < b.bottom, cur: a.doc.pages.indexOf(a.current) + 1 }; }, [anchor.x, anchor.y]);
  assert(z.zoom > 1 && z.inside && Math.abs(z.u.x - u0.x) < 2 && Math.abs(z.u.y - u0.y) < 2 && z.cur >= 24 && z.cur <= 25, 'pointer-anchored zoom: ' + JSON.stringify({ u0, z }));
  const errs = [...t2.errors()].filter((e) => !/Warning: /.test(e));
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
