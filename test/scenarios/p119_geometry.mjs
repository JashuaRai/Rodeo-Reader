// Page geometry comes from the layout model, never from page boxes that may be
// spacers or not laid out yet (app.js pageRect, viewFromPoint, pageNearY):
// 1. the model matches the boxes in the DOM (mixed sizes, rotation, zooms);
// 2. a drag released on page 25 right after a jump lands there; released in a gap it moves nothing;
// 3. a keyboard paste after End goes to the page under the pointer now, not the one hovered before;
// 4. Go to Page in a mixed-size rotated file keeps the requested page current;
// 5. a pointer-anchored zoom keeps the point under the pointer;
// 6. after zooms and jumps, at points across the viewport, the model's page under a point
//    is the page the browser shows there (elementFromPoint), and that page gets painted.
import { PDFDocument, degrees } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
// model page vs DOM page at a 5x5 grid of viewport points (a point over a gap: both none). A point
// within 2 px of a page's edge is moved 3 px into that page: right at an edge elementFromPoint
// answers for a 1 px square and for the edge as painted on whole pixels, so it calls up to 1.25 px
// beside the box the page's (measured, the same at 1x and 2x and before and after the rail's width
// changed; the model's and the DOM's boxes agree to 1/64 px). The edges have their own check: 2 px
// inside every edge in view both say the page, 2 px outside neither does.
let edgesTried = 0;
const agree = async (t, what) => {
  await t.idle(400);
  const { out: r, edges } = await t.eval(() => {
    const a = window.__ls, v = document.getElementById('viewport'), vr = v.getBoundingClientRect(), out = [];
    const shown = [...a.views.values()].filter((w) => w.visible && w.el.isConnected).map((w) => [a.doc.pages.indexOf(w.page), w.el.getBoundingClientRect()]), boxes = shown.map(([, b]) => b);
    const R = vr.left + v.clientWidth, B = vr.top + v.clientHeight, inV = (x, y) => x > vr.left + 1 && x < R - 1 && y > vr.top + 1 && y < B - 1;
    const who = (x, y) => { const el = document.elementFromPoint(x, y)?.closest('.page'); return [el?._view ? a.doc.pages.indexOf(el._view.page) : -1, a.pageAtPoint(x, y)]; };
    const edges = [];
    for (const [i, b] of shown) {
      const mx = (Math.max(b.left, vr.left) + Math.min(b.right, R)) / 2, my = (Math.max(b.top, vr.top) + Math.min(b.bottom, B)) / 2;
      for (const [name, x, y, dx, dy] of [['left', b.left, my, 1, 0], ['right', b.right, my, -1, 0], ['top', mx, b.top, 0, 1], ['bottom', mx, b.bottom, 0, -1]]) for (const k of [2, -2]) {
        const px = x + dx * k, py = y + dy * k;
        if (inV(px, py)) edges.push({ page: i, name, k, got: who(px, py), want: k > 0 ? i : -1 });
      }
    }
    for (const fx of [0.2, 0.4, 0.5, 0.6, 0.8]) for (let j = 1; j <= 5; j++) {
      let x = vr.left + vr.width * fx, y = vr.top + (vr.height * j) / 6;
      for (const b of boxes) {
        if (x < b.left - 2 || x > b.right + 2 || y < b.top - 2 || y > b.bottom + 2) continue;
        if (Math.abs(x - b.left) <= 2) x = b.left + 3;
        else if (Math.abs(x - b.right) <= 2) x = b.right - 3;
        if (Math.abs(y - b.top) <= 2) y = b.top + 3;
        else if (Math.abs(y - b.bottom) <= 2) y = b.bottom - 3;
      }
      const el = document.elementFromPoint(x, y)?.closest('.page');
      const dom = el?._view ? a.doc.pages.indexOf(el._view.page) : -1, model = a.pageAtPoint(x, y);
      out.push({ x: Math.round(x), y: Math.round(y), dom, model, painted: dom < 0 || !!el._view.paintedAt });
    }
    return { out, edges };
  });
  const badEdges = edges.filter((e) => e.got[0] !== e.want || e.got[1] !== e.want);
  edgesTried += edges.length; // (none when one page fills the view)
  assert(!badEdges.length, `${what}: 2 px inside or outside an edge (${edges.length} tried) the model or the DOM is wrong: ` + JSON.stringify(badEdges.slice(0, 4)));
  const bad = r.filter((p) => p.dom !== p.model || !p.painted);
  assert(!bad.length && r.some((p) => p.dom >= 0), `${what}: the model and the DOM disagree: ` + JSON.stringify(bad));
};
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
    await agree(t, `mixed file at ${z} after a jump to 20`);
  }
  // pointer zoom from 25% over page 21 (90 px below its top), then a jump to 40 and back to 3
  await t.eval(() => window.__ls.setZoom(0.25));
  await t.eval(() => window.__ls.goToPage(20));
  await t.idle(300);
  const m21 = await t.eval(() => { const b = window.__ls.pageRectModel(20); return { x: b.left + b.width / 2, y: b.top + 90 }; });
  await t.win.mouse.move(m21.x, m21.y);
  await t.win.keyboard.down('Control');
  for (let k = 0; k < 4; k++) await t.win.mouse.wheel(0, -45);
  await t.win.keyboard.up('Control');
  await agree(t, 'mixed file after a pointer zoom');
  for (const n of [40, 3]) {
    await t.eval((n) => window.__ls.goToPage(n), n);
    await agree(t, `mixed file after a jump to ${n}`);
  }

  // 4. at 37%, page 9 then 16 typed in the page box: page 16 is current, announced once
  await t.eval(() => window.__ls.setZoom(0.37));
  await t.eval(() => window.__ls.goToPage(9));
  await t.idle(300);
  await t.eval(() => { window.__pc = []; window.__off = window.__ls.features.on('page-current', (p) => window.__pc.push(window.__ls.doc.pages.indexOf(p) + 1)); });
  await t.win.click('#nav-page-box');
  await t.win.keyboard.type('16');
  await t.win.keyboard.press('Enter');
  await t.win.waitForTimeout(800);
  const jump = await t.eval(() => ({ pc: window.__pc, cur: window.__ls.doc.pages.indexOf(window.__ls.current) + 1, box: document.getElementById('nav-page-box').value }));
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
  const anchor = await t2.eval(() => { const b = window.__ls.pageRect(24); return { x: b.left + 300, y: b.top + 156 }; }); // (near the middle: the zoomed page has 73 px of sideways range with the inspector closed)
  await t2.win.mouse.move(anchor.x, anchor.y);
  const u0 = await t2.eval(([x, y]) => window.__ls.views.get(window.__ls.doc.pages[24]).toUnits(x, y), [anchor.x, anchor.y]);
  await t2.win.keyboard.down('Control');
  await t2.win.mouse.wheel(0, -65);
  await t2.win.keyboard.up('Control');
  await t2.idle(500);
  const z = await t2.eval(([x, y]) => { const a = window.__ls; const v = a.views.get(a.doc.pages[24]); const b = a.pageRect(24); return { zoom: a.zoom, u: v.toUnits(x, y), inside: y >= b.top && y < b.bottom, cur: a.doc.pages.indexOf(a.current) + 1 }; }, [anchor.x, anchor.y]);
  assert(z.zoom > 1 && z.inside && Math.abs(z.u.x - u0.x) < 2 && Math.abs(z.u.y - u0.y) < 2 && z.cur >= 24 && z.cur <= 25, 'pointer-anchored zoom: ' + JSON.stringify({ u0, z }));
  // 6. and the browser shows page 25 there too (it showed page 28: a skipped group kept its old height)
  await agree(t2, 'after the pointer zoom over page 25');
  const at = await t2.eval(([x, y]) => { const el = document.elementFromPoint(x, y)?.closest('.page'); return window.__ls.doc.pages.indexOf(el?._view?.page) + 1; }, [anchor.x, anchor.y]);
  assert(at === 25, 'the page under the pointer after the zoom: ' + at);
  for (const [zz, n] of [[0.5, 33], [2.2, 8], [1, 40], [0.3, 1]]) {
    await t2.eval(([zz, n]) => { window.__ls.setZoom(zz, null, true); window.__ls.goToPage(n); }, [zz, n]);
    await agree(t2, `at ${zz} after a jump to ${n}`);
  }
  console.log('page edges checked:', edgesTried);
  assert(edgesTried >= 40, 'too few page edges were in view to check: ' + edgesTried);
  const errs = [...t2.errors()].filter((e) => !/Warning: /.test(e));
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
