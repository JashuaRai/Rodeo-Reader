// W5-I review round 3: generated drags across pages (dragmove.js). Pages of mixed sizes in all
// four rotations; a placed object, a typed box, a text block and a lasso piece, each dragged from
// one page to the next and back, the view scrolled by the wheel while the pointer holds still
// (through the gutter between the pages, across the page group boundary of the ninth page),
// Control pressed and let go. At every step:
// - the moving box's four lines lie on its edges, across the view, stronger exactly where it sits on
//   a candidate of the page under the pointer (lib_guides.mjs; in the gutter: light);
// - the preview shows, and the pointer sits at the grab point of it (as calibrated with Control
//   held, turned with the page under the pointer), exactly on an axis with no snap, within the
//   snap on one with a snap;
// after the release, the thing's screen rectangle is the last preview's (within half a pixel;
// a text block, whose preview is the page's own picture of it: the same ink in the same place),
// and nothing of the drag is left on screen.
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
import { assert, grabPoint, pixels } from './lib_blocks.mjs';
import { boxesOf, showPage } from './lib_editboxes.mjs';
import { checkEdges } from './lib_guides.mjs';

const SIZES = [[612, 792], [595, 842], [612, 1008], [420, 595], [792, 612]];
export async function makeMixed(n = 10) {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < n; i++) {
    const [w, h] = SIZES[i % SIZES.length], p = d.addPage([w, h]);
    ['Record of the weekly unit review', 'with the notes of each visit', `and the totals of page ${i + 1}`].forEach((s, k) => p.drawText(s, { x: 0.15 * w, y: h - (0.18 * h + k * 14), size: 11, font: f }));
    p.drawText(`A printed line on page ${i + 1}`, { x: 0.5 * w, y: h - 0.62 * h, size: 11, font: f });
  }
  const file = TMP + `p313_mixed_${n}.pdf`;
  writeFileSync(file, await d.save());
  return file;
}
// the screen fraction (fx, fy) of a point in a box, after the box turns by d degrees clockwise
const turn = ([fx, fy], d) => ({ 0: [fx, fy], 90: [1 - fy, fx], 180: [1 - fx, 1 - fy], 270: [fy, 1 - fx] })[((d % 360) + 360) % 360];

async function state(t, x, y) {
  return t.eval(([x, y]) => {
    const a = window.__ls, hit = a.pageUnder(x, y), pi = hit ? a.doc.pages.indexOf(hit.page) : -1;
    // (the last frame's box, on screen through its page's transform)
    const last = window.__lsDragMove.last();
    let box = null;
    if (last && last.page >= 0) {
      const q = [a.toClient(last.page, last.rect.x, last.rect.y), a.toClient(last.page, last.rect.x + last.rect.w, last.rect.y + last.rect.h)];
      box = { left: Math.min(q[0].x, q[1].x), top: Math.min(q[0].y, q[1].y), width: Math.abs(q[1].x - q[0].x), height: Math.abs(q[1].y - q[0].y) };
    }
    const W = a.doc.pages[last?.page]?.width, H = a.doc.pages[last?.page]?.height, R = last?.rect;
    // (the box stopped at its page's edge: off the pointer on that axis, p387)
    const edge = last && last.page >= 0 ? { x: R.x <= 0.11 || R.x + R.w >= W - 0.11, y: R.y <= 0.11 || R.y + R.h >= H - 0.11 } : {};
    return { edge, pi, rot: hit ? hit.page.userRotation || 0 : null, pv: window.__lsDragMove.preview(), last, box };
  }, [x, y]);
}

// one drag: press at client point P (on the thing), calibrate, carry it down (dir 1) or up (dir
// -1) by wheel steps until the pointer is over page `to`, checking each step; release there
export async function carry(t, what, P, to, dir, { srcRot, step = 300 } = {}) {
  let heldFrom = false;
  const at = async (x, y, label) => {
    const s = await state(t, x, y);
    assert(s.pv && s.pv.width > 0 && s.pv.height > 0, `${what} ${label}: no preview`);
    await checkEdges(t, `${what} ${label}`, to - dir);
    const rot = s.pi < 0 ? srcRot : s.rot, [fx, fy] = turn(frac, rot - srcRot);
    const ex = s.pv.left + fx * s.pv.width, ey = s.pv.top + fy * s.pv.height;
    const sw = s.pi >= 0 && s.rot % 180 !== 0, sn = s.last.snap || {}, gv = !!(sw ? sn.dy : sn.dx), gh = !!(sw ? sn.dx : sn.dy);
    const ev = sw ? s.edge.y : s.edge.x, eh = sw ? s.edge.x : s.edge.y;
    assert((ev || Math.abs(ex - x) <= (gv ? 5.6 : 0.6)) && (eh || Math.abs(ey - y) <= (gh ? 5.6 : 0.6)), `${what} ${label}: the preview isn't at the pointer: grab point at ${ex.toFixed(2)},${ey.toFixed(2)}, pointer ${x},${y} (snapped v ${gv} h ${gh})`);
    return s;
  };
  await t.win.mouse.move(P.x, P.y);
  await t.win.mouse.down();
  // calibrate with Control held (no snap): where the pointer is in the preview
  await t.win.keyboard.down('Control');
  // (toward the page's middle: the box is stopped at no edge there)
  const mid = await t.eval(([x, y]) => { const a = window.__ls, r = a.pageRect(Math.max(0, a.pageAtPoint(x, y))); return [(r.left + r.right) / 2, (r.top + r.bottom) / 2]; }, [P.x, P.y]);
  let x = P.x + (P.x < mid[0] ? 4 : -4), y = P.y + (P.y < mid[1] ? 4 : -4);
  await t.win.mouse.move(x, y, { steps: 2 });
  await t.win.waitForFunction(() => !!window.__lsDragMove.preview(), null, { timeout: 8000, polling: 50 });
  const c = await state(t, x, y);
  heldFrom = !!c.last?.kept;
  const frac = [(x - c.pv.left) / c.pv.width, (y - c.pv.top) / c.pv.height];
  await checkEdges(t, `${what}, Control held`, to - dir, { ctrl: true });
  await t.win.keyboard.up('Control');
  await t.idle(30);
  await at(x, y, 'Control let go');
  // carried: wheel steps with the pointer still, through the gutter, onto page `to`
  const vp = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; });
  y = dir > 0 ? vp.top + (vp.bottom - vp.top) * 0.75 : vp.top + (vp.bottom - vp.top) * 0.25;
  await t.win.mouse.move(x, y, { steps: 4 });
  let s = await at(x, y, 'moved'), gutter = s.pi < 0;
  const top = () => t.eval(() => document.getElementById('viewport').scrollTop);
  for (let k = 0; k < 80 && s.pi !== to; k++) {
    const st0 = await top();
    await t.win.mouse.wheel(0, dir * step);
    await t.idle(40);
    s = await at(x, y, `wheel ${k + 1}`);
    if (s.pi < 0) gutter = true;
    if (s.pi === to || (await top()) === st0) break; // (the end of the scroll: the pointer goes on by itself)
  }
  // (at the end of the scroll, or past the page: the pointer moves toward it)
  for (let k = 0; k < 80 && s.pi !== to; k++) {
    const g = await t.eval(([i]) => {
      const r = window.__ls.pageRect(i), v = document.getElementById('viewport').getBoundingClientRect();
      const top = Math.max(r.top, v.top + 10), bottom = Math.min(r.bottom, v.bottom - 10);
      const left = Math.max(r.left, v.left + 10), right = Math.min(r.right, v.right - 30);
      return { off: r.bottom < v.top + 20 ? -1 : r.top > v.bottom - 20 ? 1 : 0, offX: r.right < v.left + 20 ? -1 : r.left > v.right - 40 ? 1 : 0, x: (left + right) / 2, y: (top + bottom) / 2 };
    }, [to]);
    if (g.off || g.offX) {
      await t.win.mouse.wheel(g.offX * step, g.off * step);
      await t.idle(40);
      s = await at(x, y, `wheel toward page ${to + 1}`);
    } else {
      y += Math.sign(g.y - y) * Math.min(15, Math.abs(g.y - y));
      x += Math.sign(g.x - x) * Math.min(15, Math.abs(g.x - x));
      await t.win.mouse.move(x, y);
      s = await at(x, y, `toward page ${to + 1}`);
    }
    if (s.pi < 0) gutter = true;
  }
  // (held by its outline the block may still hang wholly off the page's edge: such a drop cancels,
  // r4, p315; the pointer goes on until it lies on the page)
  for (let k = 0; k < 10 && s.pi === to; k++) {
    const g = await t.eval(() => { const L = window.__lsDragMove.last(), P = window.__ls.doc.pages[L.page], r = L.rect; return { on: r.x > 0 && r.y > 0 && r.x + r.w < P.width && r.y + r.h < P.height || (r.x + r.w / 2 > 0 && r.x + r.w / 2 < P.width && r.y + r.h / 2 > 0 && r.y + r.h / 2 < P.height), y: (Math.max(window.__ls.pageRect(L.page).top, 100) + window.__ls.pageRect(L.page).bottom) / 2 }; });
    if (g.on) break;
    y += Math.sign(g.y - y) * 20;
    await t.win.mouse.move(x, y, { steps: 2 });
    s = await at(x, y, `onto page ${to + 1}`);
  }
  // a stop in the gutter beside the page (between it and the page the drag came from), then back
  {
    const gy = await t.eval(([i, d]) => {
      const a = window.__ls, r = a.pageRect(i), o = a.pageRect(i - d), v = document.getElementById('viewport').getBoundingClientRect();
      const y = d > 0 ? (o.bottom + r.top) / 2 : (r.bottom + o.top) / 2;
      return y > v.top + 5 && y < v.bottom - 5 ? y : null;
    }, [to, dir]);
    if (gy != null && s?.pi === to) {
      const y0 = y;
      await t.win.mouse.move(x, gy, { steps: 3 });
      const g = await at(x, gy, 'in the gutter');
      if (g.pi < 0) gutter = true;
      await t.win.mouse.move(x, y0, { steps: 3 });
      s = await at(x, y0, 'back on the page');
    }
  }
  assert(s?.pi === to, `${what}: never reached page ${to + 1} (last over page ${s?.pi + 1}, pointer ${x},${y}, page ${to + 1} at ${JSON.stringify(await t.eval((i) => window.__ls.pageRect(i), to))}, scrollTop ${await top()})`);
  // a still pointer that the wheel carried onto the page; a small move there; Control once more
  await t.win.mouse.move(x + 7, y + 5, { steps: 2 });
  (x += 7), (y += 5);
  await at(x, y, 'on the page');
  await t.win.keyboard.down('Control');
  await t.idle(30);
  await at(x, y, 'Control down');
  await t.win.keyboard.up('Control');
  await t.idle(30);
  let fin = await at(x, y, 'Control up');
  // The extra move can take the grab point off a page when it reached the
  // destination at its edge. Test the drop from the last point on the page.
  if (fin.last.page !== to) {
    x -= 7;
    y -= 5;
    await t.win.mouse.move(x, y, { steps: 2 });
    fin = await at(x, y, 'back on the destination');
  }
  assert(fin.last.page === to, `${what}: expected a drop on page ${to + 1}, got ${fin.last.page + 1}`);
  return { last: fin, gutter, x, y };
}

// release and compare the result with the last preview
export async function release(t, what, fin, find) {
  const pv = fin.pv;
  const before = null;
  const pageLeft = () => t.eval((i) => window.__ls.pageRectModel(i).left, fin.last.page), x0 = await pageLeft();
  await t.win.mouse.up();
  await t.idle(200);
  if (find.ink) {
    await t.key('Escape'); // (no selection outline over it)
    await t.idle(100);
  }
  const left = await t.eval(() => ({ layer: window.__lsDragMove.layerCount(), guides: document.querySelectorAll('.guides-layer').length, covers: document.querySelectorAll('.bm-cover').length }));
  assert(!left.layer && !left.guides && !left.covers, `${what}: left on screen after the release: ${JSON.stringify(left)}`);
  if (find.ink) {
    // (a text block: its first line where the last frame's box put it; its preview is the page's
    // own opaque picture of it, the drop the app's text over whatever is there: not compared by pixels)
    void before;
    await blockLanded(t, what, find.src, fin.last, find.page);
    return null;
  }
  // (the dropped thing's box on screen against the last frame's box: the same transform, so this
  // is where it landed against where the preview put it; its bitmap is snapped to whole pixels)
  const r = await t.eval(find.rect);
  assert(r && fin.box, `${what}: the moved thing isn't on the page`);
  r.left -= (await pageLeft()) - x0; // (the inspector opening for a dropped piece it would cover moves the page: p420)
  for (const k of ['left', 'top', 'width', 'height']) assert(Math.abs(r[k] - fin.box[k]) <= 0.5, `${what}: dropped ${k} ${r[k].toFixed(2)} vs the preview's ${fin.box[k].toFixed(2)}`);
  return r;
}

// dark ink (not the green guides) in two screenshots: amount ratio and centroid shift (px)
function inkShift(t, A, B) {
  return t.eval(async ([a, b]) => {
    const load = async (s) => {
      const im = new Image();
      im.src = 'data:image/png;base64,' + s;
      await im.decode();
      const c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d');
      g.drawImage(im, 0, 0);
      const d = g.getImageData(0, 0, im.width, im.height).data;
      let m = 0, cx = 0, cy = 0;
      for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) {
        const i = (y * im.width + x) * 4;
        if (d[i + 1] > d[i] + 60 || d[i + 2] > d[i] + 60) continue; // (a guide's green, a frame's or a selection's blue)
        const k = Math.max(0, 200 - (d[i] + d[i + 1] + d[i + 2]) / 3);
        (m += k), (cx += k * x), (cy += k * y);
      }
      return { m, cx: cx / m, cy: cy / m };
    };
    const x = await load(a), y = await load(b);
    return { ratio: y.m / x.m, shift: [y.cx - x.cx, y.cy - x.cy] };
  }, [A.toString('base64'), B.toString('base64')]);
}

// a text block's drop: its first line where the last preview's box put it (the block's own
// glyphs are drawn by the app's text renderer after the drop, the page's before: compared by
// position, not by pixels), within half a screen pixel
export async function blockLanded(t, what, src, last, page) {
  const got = await t.eval(async (i) => {
    const { layoutText } = await import('./js/render.js');
    const o = window.__ls.doc.pages[i].objects.filter((x) => x.kind === 'text').at(-1);
    if (!o) return null;
    const l = layoutText(o).lines[0];
    return { x: l.x, base: l.baseline, zoom: window.__ls.zoom };
  }, page);
  assert(got, `${what}: the block isn't on page ${page + 1}`);
  const k = last.rect.w / src.box.w, want = { x: last.rect.x + (src.x - src.box.x) * k, base: last.rect.y + (src.base - src.box.y) * k };
  // (held at an edge: the text built from the block, a hair wider than its box, is brought in: up to 0.2 pt)
  assert(Math.abs(got.x - want.x) * got.zoom <= 0.5 + (last.kept ? 0.2 * got.zoom : 0) && Math.abs(got.base - want.base) * got.zoom <= 0.5, `${what}: the block's first line at ${got.x.toFixed(2)},${got.base.toFixed(2)}, the preview put it at ${want.x.toFixed(2)},${want.base.toFixed(2)}`);
}

export async function matrix({ launch }, zooms) {
  const file = await makeMixed(10);
  let drags = 0, gutters = 0;
  for (const z of zooms) {
    const t = await launch(file);
    await t.eval(() => window.__lsGuides.set(true));
    // rotations 0, 90, 180, 270 by page
    await t.eval(async () => {
      const a = window.__ls, ops = a.features.pageOps;
      for (const [i, p] of a.doc.pages.entries()) if (i % 4) await ops.rotatePages([p], (i % 4) * 90);
    });
    await t.idle(300);
    await t.eval((z) => window.__ls.setZoom(z), z);
    await t.idle(500);
    const step = Math.round(220 * Math.max(1, z));
    const rotOf = (i) => t.eval((i) => window.__ls.doc.pages[i].userRotation || 0, i);
    const clientOf = (i, x, y) => t.pt(i, x, y);
    const size = (i) => t.eval((i) => ({ w: window.__ls.doc.pages[i].width, h: window.__ls.doc.pages[i].height }), i);
    // the pairs: across a rotation change for each kind, and over the page group boundary (8 -> 9)
    const kinds = ['object', 'typed', 'block', 'piece'];
    for (const [n, kind] of kinds.entries()) {
      const from = (n + (z === 7 ? 0 : z === 3 ? 1 : z === 1 ? 2 : 3)) % 8, to = from + 1;
      for (const [a, b, dir] of [[from, to, 1], [to, from, -1]]) {
        const what = `${z * 100}% ${kind} page ${a + 1} -> ${b + 1}`;
        const S = await size(a);
        let P, find;
        if (kind === 'object' || (dir < 0 && kind !== 'typed' && kind !== 'block')) {
          if (dir > 0) {
            await t.eval(async ([i, x, y]) => {
              const c = document.createElement('canvas');
              c.width = c.height = 64;
              const g = c.getContext('2d');
              g.fillStyle = '#2a5';
              g.fillRect(0, 0, 64, 64);
              g.fillStyle = '#fff';
              g.fillRect(8, 8, 20, 40);
              await window.__ls.features.addImageObject(c, 40, 30, { page: window.__ls.doc.pages[i], x, y });
            }, [a, S.w * 0.3, S.h * 0.45]);
          }
          await t.tool('move');
          const o = await t.eval((i) => { const o = window.__ls.doc.pages[i].objects.filter((x) => x.kind === 'image').at(-1); return { id: o.id, x: o.x + o.w / 2, y: o.y + o.h / 2 }; }, a);
          P = await clientOf(a, o.x, o.y);
          find = { rect: `(() => { const a = window.__ls, p = a.doc.pages[${b}], o = p.objects.find((x) => x.id === ${o.id}) || p.objects.filter((x) => x.kind === 'image').at(-1), q = o && [a.toClient(${b}, o.x, o.y), a.toClient(${b}, o.x + o.w, o.y + o.h)]; if (!q) return null; return { left: Math.min(q[0].x, q[1].x), top: Math.min(q[0].y, q[1].y), width: Math.abs(q[1].x - q[0].x), height: Math.abs(q[1].y - q[0].y) }; })()` };
        } else if (kind === 'typed' || kind === 'block') {
          await t.tool('text');
          if (kind === 'typed' && dir > 0) {
            await t.tool('addtext');
            await t.click(a, S.w * 0.3, S.h * 0.45);
            await t.type('Typed box');
            await t.key('Escape');
            await t.tool('text');
          }
          const boxes = await boxesOf(t, a).catch(async () => showPage(t, a));
          const bx = kind === 'typed' || dir < 0 ? boxes.find((x) => x.obj) : boxes.filter((x) => x.ids).sort((p, q) => q.ids.length - p.ids.length)[0];
          assert(bx, `${what}: setup: the block`);
          const g = await grabPoint(t, a, bx);
          assert(g, `${what}: setup: an outline to grab`);
          P = await clientOf(a, g[0], g[1]);
          const src = kind === 'block' && dir > 0 && (await t.eval(([i, id]) => { const l = window.__ls.doc.pages[i]._textModel.lines.find((x) => x.id === id); return { x: l.x, base: l.baseline }; }, [a, bx.ids[0]]));
          find = kind === 'block' && dir > 0 ? { ink: true, src: { ...src, box: bx }, page: b } : { rect: `(() => { const a = window.__ls, p = a.doc.pages[${b}], o = p.objects.filter((x) => x.kind === 'text').at(-1), q = o && [a.toClient(${b}, o.x, o.y), a.toClient(${b}, o.x + o.w, o.y + o.h)]; if (!q) return null; return { left: Math.min(q[0].x, q[1].x), top: Math.min(q[0].y, q[1].y), width: Math.abs(q[1].x - q[0].x), height: Math.abs(q[1].y - q[0].y) }; })()` };
        } else {
          // a lasso piece: a marquee that cuts the printed line (whole, its words would go as text: p440), then a drag from inside it
          await t.tool('marquee');
          await t.drag(a, [[S.w * 0.53, S.h * 0.6], [S.w * 0.8, S.h * 0.64]]);
          P = await clientOf(a, S.w * 0.6, S.h * 0.62);
          find = { rect: `(() => { const a = window.__ls, p = a.doc.pages[${b}], o = p.objects.filter((x) => x.kind === 'image').at(-1), q = o && [a.toClient(${b}, o.x, o.y), a.toClient(${b}, o.x + o.w, o.y + o.h)]; if (!q) return null; return { left: Math.min(q[0].x, q[1].x), top: Math.min(q[0].y, q[1].y), width: Math.abs(q[1].x - q[0].x), height: Math.abs(q[1].y - q[0].y) }; })()` };
        }
        const res = await carry(t, what, P, b, dir, { srcRot: await rotOf(a), step });
        await release(t, what, res.last, find);
        if (res.gutter) gutters++;
        drags++;
        if (kind === 'piece' && dir > 0) await t.tool('move');
      }
    }
    // the page group boundary: page 8 -> 9 with a text block
    {
      await t.tool('text');
      const boxes = await showPage(t, 7);
      const bx = boxes.filter((x) => x.ids).sort((p, q) => q.ids.length - p.ids.length)[0];
      const g = await grabPoint(t, 7, bx);
      const src = await t.eval((id) => { const l = window.__ls.doc.pages[7]._textModel.lines.find((x) => x.id === id); return { x: l.x, base: l.baseline }; }, bx.ids[0]);
      const res = await carry(t, `${z * 100}% block page 8 -> 9 (a page group boundary)`, await clientOf(7, g[0], g[1]), 8, 1, { srcRot: await rotOf(7), step });
      await release(t, `${z * 100}% block page 8 -> 9`, res.last, { ink: true, src: { ...src, box: bx }, page: 8 });
      drags++;
    }
    const errs = t.errors();
    await t.close();
    assert(!errs.length, 'console errors: ' + errs.join('\n'));
  }
  console.log(`drags across pages: ${drags} (${gutters} through the gutter)`);
}
