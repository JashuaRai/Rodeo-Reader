// Helpers for the W5-I scenarios (p300-p319). Not a scenario itself.
export { assert } from './lib_editboxes.mjs';

// a point on block b's outline: `side` above / below / left / right of its painted box, 4 CSS px out
export async function outlinePoint(t, b, side = 'top', px = 4) {
  const z = await t.eval(() => window.__ls.zoom);
  const o = (2 + px) / z;
  return {
    top: [b.x + b.w / 2, b.y - o], bottom: [b.x + b.w / 2, b.y + b.h + o],
    left: [b.x - o, b.y + b.h / 2], right: [b.x + b.w + o, b.y + b.h / 2],
  }[side];
}
// the first side of b whose outline point grabs b (and nothing else)
export async function grabPoint(t, i, b) {
  for (const side of ['top', 'bottom', 'left', 'right']) {
    const p = await outlinePoint(t, b, side);
    const hit = await t.eval(([i, x, y]) => window.__lsBlocks.outlineAt(i, x, y), [i, ...p]);
    if (hit && (b.obj ? hit.id === b.obj : String(hit.ids) === String(b.ids))) return p;
  }
  return null;
}
// press at a, move to b in steps, release (page units of page i); mods held after the press
export async function dragBy(t, i, a, d, { steps = 8, after = [] } = {}) {
  const A = await t.pt(i, a[0], a[1]);
  await t.win.mouse.move(A.x, A.y);
  await t.win.mouse.down();
  for (const m of after) await t.win.keyboard.down(m);
  const z = await t.eval(() => window.__ls.zoom);
  await t.win.mouse.move(A.x + d[0] * z, A.y + d[1] * z, { steps });
  await t.win.mouse.up();
  for (const m of after) await t.win.keyboard.up(m);
  await t.idle();
  return { dx: d[0], dy: d[1] };
}
export const pageState = (t, i) => t.eval((i) => {
  const p = window.__ls.doc.pages[i];
  return { layers: p.layers.map((l) => l.id), objs: p.objects.map((o) => ({ id: o.id, kind: o.kind, x: o.x, y: o.y, w: o.w, h: o.h, text: o.lines?.map((l) => l.runs.map((r) => r.text).join('')).join('\n') })) };
}, i);
// the pixels of a page rectangle on screen (page units), as a PNG buffer; nothing of the
// tools on it (Move tool, pointer away)
export async function pixels(t, i, r) {
  const a = await t.pt(i, r.x, r.y), b = await t.pt(i, r.x + r.w, r.y + r.h);
  return t.win.screenshot({ clip: { x: Math.round(a.x), y: Math.round(a.y), width: Math.round(b.x - a.x), height: Math.round(b.y - a.y) } });
}
// pixel difference of two same-size PNGs: { n (pixels off by more than tol), max, total }
export async function pixelDiff(t, A, B, tol = 24) {
  return t.eval(async ([a, b, tol]) => {
    const load = async (s) => {
      const im = new Image();
      im.src = 'data:image/png;base64,' + s;
      await im.decode();
      const c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d');
      g.drawImage(im, 0, 0);
      return { w: im.width, h: im.height, d: g.getImageData(0, 0, im.width, im.height).data };
    };
    const x = await load(a), y = await load(b);
    if (x.w !== y.w || x.h !== y.h) return { n: -1, max: 255, total: 0, size: [x.w, x.h, y.w, y.h] };
    let n = 0, max = 0;
    for (let i = 0; i < x.d.length; i += 4) {
      const d = Math.max(Math.abs(x.d[i] - y.d[i]), Math.abs(x.d[i + 1] - y.d[i + 1]), Math.abs(x.d[i + 2] - y.d[i + 2]));
      if (d > tol) n++;
      if (d > max) max = d;
    }
    // the ink (darkness-weighted): amount, centroid, and its rows (where the lines are)
    const ink = (im) => {
      let m = 0, cx = 0, cy = 0;
      const rows = new Float64Array(im.h);
      for (let yy = 0; yy < im.h; yy++) for (let xx = 0; xx < im.w; xx++) {
        const i = (yy * im.w + xx) * 4, k = 255 - (im.d[i] + im.d[i + 1] + im.d[i + 2]) / 3;
        m += k; cx += k * xx; cy += k * yy; rows[yy] += k;
      }
      return { m, cx: cx / m, cy: cy / m, rows };
    };
    const a1 = ink(x), b1 = ink(y);
    let rowDiff = 0;
    for (let r = 0; r < x.h; r++) rowDiff += Math.abs(a1.rows[r] - b1.rows[r]);
    return { n, max, total: x.d.length / 4, inkRatio: b1.m / a1.m, shift: [b1.cx - a1.cx, b1.cy - a1.cy], rowDiff: rowDiff / a1.m };
  }, [A.toString('base64'), B.toString('base64'), tol]);
}

// dark pixels (luminance under 128) in a PNG buffer
export function inkCount(t, png) {
  return t.eval(async (b64) => {
    const im = new Image();
    im.src = 'data:image/png;base64,' + b64;
    await im.decode();
    const c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d');
    g.drawImage(im, 0, 0);
    const d = g.getImageData(0, 0, im.width, im.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if ((d[i] + d[i + 1] + d[i + 2]) / 3 < 128) n++;
    return n;
  }, png.toString('base64'));
}
