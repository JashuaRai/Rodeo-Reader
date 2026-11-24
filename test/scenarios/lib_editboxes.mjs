// Helpers for the editable-box scenarios (p290-p299).
export function assert(c, msg) { if (!c) throw new Error(msg); }
// boxes as rectangles and kinds (recognized lines get new ids after an edit)
export const rects = (b) => JSON.stringify(b.map(({ x, y, w, h, kind }) => [kind, x, y, w, h]));
export const near = (a, b, e = 0.05) => a && b && ['x', 'y', 'w', 'h'].every((k) => Math.abs(a[k] - b[k]) <= e);

// wait until page i's boxes are drawn and nothing is waiting for a model
export async function boxesOf(t, i, ms = 15000) {
  await t.win.waitForFunction((i) => window.__lsEditBoxes.boxes(i) && !window.__lsEditBoxes.busy(), i, { timeout: ms, polling: 20 });
  return t.eval((i) => window.__lsEditBoxes.boxes(i), i);
}
// bring page i into view (painted) and wait for its boxes
export async function showPage(t, i) {
  await t.eval((i) => window.__ls.scrollToPage(window.__ls.doc.pages[i], false), i);
  await t.idle(200);
  return boxesOf(t, i);
}

// What a Text-tool click at (x, y) on page i opens, then the editor is closed without a
// change (Escape). { kind: 'run', box } (the PDF's lines it took), { kind: 'object', box }
// (a text object), { kind: 'new' } (a new box, Add Text), { kind: 'none' } (nothing opened: Edit Text outside the boxes).
export async function clickOpens(t, i, x, y, mods = []) {
  const before = await t.eval((i) => ({ layers: window.__ls.doc.pages[i].layers.length, objs: window.__ls.doc.pages[i].objects.map((o) => o.id) }), i);
  await t.click(i, x, y, mods);
  const r = await t.eval(([i, before]) => {
    const a = window.__ls, page = a.doc.pages[i], ed = a.editor.active;
    if (!ed) return { kind: 'none' };
    const ids = page.layers.slice(before.layers).flatMap((l) => l.srcLines || []);
    if (ids.length) return { kind: 'run', ids, box: window.__lsEditBoxes.runBox(i, ids) };
    if (before.objs.includes(ed.obj.id)) {
      const o = page.objects.find((x) => x.id === ed.obj.id);
      return { kind: 'object', id: o.id };
    }
    return { kind: 'new' };
  }, [i, before]);
  await t.key('Escape');
  // a new empty box left by the click goes away on its own; anything else is a failure
  const after = await t.eval((i) => window.__ls.doc.pages[i].objects.map((o) => o.id), i);
  assert(after.length === before.objs.length, `the click at ${x},${y} left the page changed: ${JSON.stringify(after)} vs ${JSON.stringify(before.objs)}`);
  return r;
}

// Every text box on page i is what a click inside it opens, and every line opens a run that
// has a box. Clicks go to each line's middle (the lines of the model).
// The boxes partition the lines: for every line L and every M in run(L), run(M) = run(L);
// every line that opens is in exactly one box.
export async function partition(t, i, what, single = false) {
  const runs = await t.eval(([i, s]) => window.__lsEditBoxes.runs(i, s), [i, single]);
  const by = new Map(runs.map((r) => [r.id, r.run]));
  for (const r of runs) if (r.run) for (const m of r.run) assert(String(by.get(m)) === String(r.run), `${what}: line ${r.id} opens ${r.run}, but ${m} in it opens ${by.get(m)}`);
  const boxes = (await t.eval((i) => window.__lsEditBoxes.boxes(i), i)).filter((b) => b.ids);
  for (const r of runs) if (r.run) assert(boxes.filter((b) => b.ids.includes(r.id)).length === 1, `${what}: line ${r.id} is in exactly one box`);
  // (boxes may overlap where blocks crowd each other: there the hover and the click both go
  // by the line under the point, hoverEqualsClick checks that they agree)
}

export async function boxesEqualClicks(t, i, what, { mods = [], max = 60 } = {}) {
  const boxes = await showPage(t, i);
  await partition(t, i, what, mods.includes('Alt'));
  // (with ⌥ the clicks are compared with the boxes shown while ⌥ is held)
  let held = boxes;
  if (mods.includes('Alt')) {
    await t.win.keyboard.down('Alt');
    await t.idle(100);
    held = await boxesOf(t, i);
    await t.win.keyboard.up('Alt');
    await t.idle(100);
  }
  const lines = (await t.eval((i) => window.__lsEditBoxes.lines(i), i)).filter((l) => !l.consumed);
  const text = held.filter((b) => b.kind === 'text');
  assert(text.length > 0, `${what}: no editable boxes`);
  let n = 0;
  const step = Math.max(1, Math.ceil(lines.length / max));
  for (let k = 0; k < lines.length; k += step) {
    const l = lines[k];
    const cx = l.x + l.w / 2, cy = l.y + l.h / 2;
    const now = (await t.eval((i) => window.__lsEditBoxes.lines(i), i)).filter((x) => !x.consumed);
    const r = await clickOpens(t, i, cx, cy, mods);
    // (the run's box from the lines as they were before the click: an edit on recognized
    // text makes page.ocr, and with it the model's lines, new)
    if (r.kind === 'run') {
      const L = now.filter((x) => r.ids.includes(x.id));
      if (L.length) {
        const x0 = Math.min(...L.map((b) => b.x)), y0 = Math.min(...L.map((b) => b.y));
        r.box = { x: x0, y: y0, w: Math.max(...L.map((b) => b.x + b.w)) - x0, h: Math.max(...L.map((b) => b.y + b.h)) - y0 };
      }
    }
    if (r.kind === 'run') {
      const has = text.find((b) => near(b, r.box));
      assert(has, `${what}: the click on line ${k} opened ${JSON.stringify(r.box)}, which has no box (boxes ${JSON.stringify(text.slice(0, 40))})`);
      assert(has.x <= cx && cx <= has.x + has.w && has.y <= cy && cy <= has.y + has.h, `${what}: the click point is not inside the box it opened`);
      n++;
    } else if (r.kind !== 'object') throw new Error(`${what}: line ${k} at ${cx},${cy} opened ${JSON.stringify(r)}`);
    // boxes are the same after the editor closed
    const again = await boxesOf(t, i);
    assert(rects(again) === rects(boxes), `${what}: boxes changed after a click and Escape`);
  }
  // each box was hit by at least one of the clicked lines
  return { boxes: text.length, clicks: n, lines: lines.length };
}

// Each box element of page i sits where its page-unit box is on screen (zoom, rotation,
// scroll): its client rect against the corners through toClient, its line off the letters: a text
// box's 6 CSS px to the sides and 3 above and below, an object's 2 around.
export async function boxesOnScreen(t, i) {
  return t.eval((i) => {
    const a = window.__ls, page = a.doc.pages[i], v = a.views.get(page), layer = v.inner.querySelector('.eb-layer');
    const boxes = window.__lsEditBoxes.boxes(i), els = [...layer.children];
    let worst = 0;
    els.forEach((e, k) => {
      const b = boxes[k], r = e.getBoundingClientRect();
      const c = [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].map(([x, y]) => a.toClient(i, x, y));
      const [dx, dy] = b.kind !== 'text' ? [2, 2] : (page.userRotation || 0) % 180 ? [3, 6] : [6, 3];
      const x0 = Math.min(...c.map((p) => p.x)) - dx, x1 = Math.max(...c.map((p) => p.x)) + dx, y0 = Math.min(...c.map((p) => p.y)) - dy, y1 = Math.max(...c.map((p) => p.y)) + dy;
      worst = Math.max(worst, Math.abs(r.left - x0), Math.abs(r.right - x1), Math.abs(r.top - y0), Math.abs(r.bottom - y1));
    });
    return { n: els.length, boxes: boxes.length, worst };
  }, i);
}

// At a grid of points over page i (every `step` page units, the page fitted in the view),
// the block the hover outlines is the block a click opens (app.textHitAt, the click's own
// order), and a sample of those points clicked for real opens that block.
export async function hoverEqualsClick(t, i, what, { step = 9, clicks = 6 } = {}) {
  await t.eval((i) => { const a = window.__ls, vp = document.getElementById('viewport'), p = a.doc.pages[i]; a.setZoom(Math.min((vp.clientWidth - 64) / p.width, (vp.clientHeight - 64) / p.height)); a.scrollToPage(p, false); }, i);
  await t.idle(300);
  await boxesOf(t, i);
  const r = await t.eval(([i, step]) => {
    const a = window.__ls, page = a.doc.pages[i], v = a.views.get(page), z = a.zoom, vr = document.getElementById('viewport').getBoundingClientRect();
    const out = { n: 0, bad: [], inside: [], fresh: [], ring: 0 };
    // the boxes as painted (2 px around, border included): upright text boxes only
    const boxes = (window.__lsEditBoxes.boxes(i) || []).filter((b) => b.kind === 'text' && !b.turn);
    const pad = 2 / z, painted = (x, y) => boxes.some((b) => x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad);
    // grid points, then a ring just inside every box's painted border (0.5 px in, 5 a side)
    const pts = [];
    for (let gy = step / 2; gy < page.height; gy += step) for (let gx = step / 2; gx < page.width; gx += step) pts.push([gx, gy]);
    const e = pad - 0.5 / z;
    for (const b of boxes) for (let k = 0; k < 5; k++) {
      const fx = b.x - e + ((b.w + 2 * e) * (k + 0.5)) / 5, fy = b.y - e + ((b.h + 2 * e) * (k + 0.5)) / 5;
      pts.push([fx, b.y - e], [fx, b.y + b.h + e], [b.x - e, fy], [b.x + b.w + e, fy]);
    }
    for (const [gx, gy] of pts) {
      let x = gx, y = gy;
      // (a synthetic event's client point is whole pixels: the expected block is the one at
      // that same point, as the hover sees it)
      const c0 = a.toClient(i, gx, gy), c = { x: Math.round(c0.x), y: Math.round(c0.y) };
      if (c.x < vr.left + 2 || c.x > vr.right - 18 || c.y < vr.top + 2 || c.y > vr.bottom - 18) continue;
      ({ x, y } = v.toUnits(c.x, c.y));
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: c.x, clientY: c.y, pointerId: 1, bubbles: true }));
      const h = document.querySelector('.text-hover');
      let hov = null;
      if (h && !h.hidden && h.isConnected) {
        const rr = h.getBoundingClientRect(), p = v.toUnits(rr.left, rr.top), q = v.toUnits(rr.right, rr.bottom), pad = 2 / z;
        hov = { x: Math.min(p.x, q.x) + pad, y: Math.min(p.y, q.y) + pad, w: Math.abs(q.x - p.x) - 2 * pad, h: Math.abs(q.y - p.y) - 2 * pad };
      }
      // (on a box's edge, where a press grabs it: no hover of what a click opens, p319)
      if (window.__lsBlocks.grabAt(i, x, y)) continue;
      const want = window.__lsEditBoxes.clickBox(i, x, y);
      out.n++;
      if (!want && painted(x, y) && out.fresh.length < 5) out.fresh.push({ x, y });
      const same = !hov && !want ? true : hov && want && ['x', 'y', 'w', 'h'].every((k) => Math.abs(hov[k] - want[k]) < 1.5 / z + 0.05);
      if (!same && out.bad.length < 5) out.bad.push({ x, y, hov, want });
      if (want && out.inside.length < 400) out.inside.push({ x, y, want });
    }
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 1, clientY: 1, pointerId: 1, bubbles: true }));
    return out;
  }, [i, step]);
  assert(r.n > 100, `${what}: grid points on screen: ${r.n}`);
  assert(!r.bad.length, `${what}: the hover and the click disagree at ${JSON.stringify(r.bad)}`);
  assert(!r.fresh.length, `${what}: inside a painted box, a click would start a new text box at ${JSON.stringify(r.fresh)}`);
  // real clicks at a spread of points inside boxes
  const pts = r.inside.filter((_, k) => k % Math.max(1, Math.floor(r.inside.length / clicks)) === 0).slice(0, clicks);
  for (const p of pts) {
    const now = (await t.eval((i) => window.__lsEditBoxes.lines(i), i)).filter((x) => !x.consumed);
    const want = await t.eval(([i, x, y]) => window.__lsEditBoxes.clickBox(i, x, y), [i, p.x, p.y]);
    const o = await clickOpens(t, i, p.x, p.y);
    let got = null;
    if (o.kind === 'run') {
      const L = now.filter((x) => o.ids.includes(x.id));
      const x0 = Math.min(...L.map((b) => b.x)), y0 = Math.min(...L.map((b) => b.y));
      got = { x: x0, y: y0, w: Math.max(...L.map((b) => b.x + b.w)) - x0, h: Math.max(...L.map((b) => b.y + b.h)) - y0 };
    } else if (o.kind === 'object') got = await t.eval(([i, id]) => { const ob = window.__ls.doc.pages[i].objects.find((x) => x.id === id); return { x: ob.x, y: ob.y, w: ob.w, h: ob.h }; }, [i, o.id]);
    assert(got && near(got, want, 0.05), `${what}: a click at ${p.x},${p.y} opened ${JSON.stringify(got)} (${o.kind}), the hover showed ${JSON.stringify(want)}`);
  }
  return { points: r.n, clicks: pts.length };
}

// Just inside every upright box's painted border (0.5 px in, along all four sides), at each
// zoom, the click's own hit test (app.textHitAt) finds a block; at the largest zoom, a few of
// those points are clicked for real: each is on a glyph and opens, or grabs a box (p319).
export async function ringAtZooms(t, i, what, zooms = [0.5, 1, 3]) {
  for (const zz of zooms) {
    await t.eval((zz) => window.__ls.setZoom(zz), zz);
    await t.idle(200);
    await t.eval((i) => window.__ls.scrollToPage(window.__ls.doc.pages[i], false), i);
    await boxesOf(t, i);
    const r = await t.eval((i) => {
      const a = window.__ls, z = a.zoom, e = 2 / z - 0.5 / z, miss = [], pts = [];
      for (const b of window.__lsEditBoxes.boxes(i).filter((b) => b.kind === 'text' && !b.turn)) for (let k = 0; k < 8; k++) {
        const fx = b.x - e + ((b.w + 2 * e) * (k + 0.5)) / 8, fy = b.y - e + ((b.h + 2 * e) * (k + 0.5)) / 8;
        for (const [x, y] of [[fx, b.y - e], [fx, b.y + b.h + e], [b.x - e, fy], [b.x + b.w + e, fy]]) {
          pts.push([x, y]);
          if (!window.__lsEditBoxes.clickBox(i, x, y) && miss.length < 5) miss.push([x, y]);
        }
      }
      return { n: pts.length, miss, sample: pts.filter((_, k) => k % 37 === 5).slice(0, 4) };
    }, i);
    assert(!r.miss.length, `${what} at ${zz * 100}%: just inside a painted border, nothing opens at ${JSON.stringify(r.miss)}`);
    if (zz === Math.max(...zooms)) for (const [x, y] of r.sample) {
      const o = await clickOpens(t, i, x, y);
      const g = o.kind === 'none' && (await t.eval(([i, x, y]) => window.__lsBlocks.grabAt(i, x, y), [i, x, y]));
      assert(o.kind === 'run' || o.kind === 'object' || g, `${what} at ${zz * 100}%: a real click just inside the border at ${x},${y} opened ${JSON.stringify(o)}`);
    }
  }
  await t.eval(() => window.__ls.setZoom(1));
}

// Two upright blocks whose boxes overlap over blank space: A, a long line over a short one;
// B, a short line then a long one, to the right of A's short line, so B's box reaches into
// A's box over paper with no line under it. Made with pdf-lib.
export async function makeOverlap(path) {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const { writeFileSync, existsSync } = await import('node:fs');
  if (existsSync(path)) return path;
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), pg = doc.addPage([612, 792]);
  const at = (text, x, top) => pg.drawText(text, { x, y: 792 - top, size: 11, font });
  at('Alpha block first line runs a long way to the right of the page', 72, 100);
  at('short', 72, 114);
  at('Beta', 300, 114);
  at('Beta second line runs further right', 300, 128);
  writeFileSync(path, await doc.save());
  return path;
}

// A paragraph with wide leading and, between its lines and inside its box, a short line in
// small type (another block): the reviewer's angles.pdf case. Made with pdf-lib.
export async function makeNested(path) {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const { writeFileSync, existsSync } = await import('node:fs');
  if (existsSync(path)) return path;
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), pg = doc.addPage([612, 792]);
  const at = (text, x, base, size) => pg.drawText(text, { x, y: 792 - base, size, font });
  at('Long horizontal block crossing the page up here, first line', 72, 70, 11);
  at('and its second line further down with wide leading', 72, 94, 11);
  at('OTHER TOP ROW', 260, 82, 7);
  writeFileSync(path, await doc.save());
  return path;
}
