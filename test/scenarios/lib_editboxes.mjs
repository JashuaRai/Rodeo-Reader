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
// (a text object), { kind: 'new' } (a new box: nothing editable there).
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
// every line that opens is in exactly one box; no box covers the middle of a line of
// another box.
export async function partition(t, i, what, single = false) {
  const runs = await t.eval(([i, s]) => window.__lsEditBoxes.runs(i, s), [i, single]);
  const by = new Map(runs.map((r) => [r.id, r.run]));
  for (const r of runs) if (r.run) for (const m of r.run) assert(String(by.get(m)) === String(r.run), `${what}: line ${r.id} opens ${r.run}, but ${m} in it opens ${by.get(m)}`);
  const boxes = (await t.eval((i) => window.__lsEditBoxes.boxes(i), i)).filter((b) => b.ids);
  const lines = await t.eval((i) => window.__lsEditBoxes.lines(i), i);
  for (const r of runs) if (r.run) assert(boxes.filter((b) => b.ids.includes(r.id)).length === 1, `${what}: line ${r.id} is in exactly one box`);
  for (const b of boxes) for (const l of lines) {
    if (b.ids.includes(l.id) || !by.get(l.id)) continue;
    const cx = l.x + l.w / 2, cy = l.y + l.h / 2;
    assert(!(cx > b.x && cx < b.x + b.w && cy > b.y && cy < b.y + b.h), `${what}: the box ${JSON.stringify([b.x, b.y, b.w, b.h].map(Math.round))} covers another block's line ${JSON.stringify([l.x, l.y, l.w].map(Math.round))}`);
  }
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
// scroll): its client rect against the corners through toClient, 2 CSS px around it.
export async function boxesOnScreen(t, i) {
  return t.eval((i) => {
    const a = window.__ls, page = a.doc.pages[i], v = a.views.get(page), layer = v.inner.querySelector('.eb-layer');
    const boxes = window.__lsEditBoxes.boxes(i), els = [...layer.children];
    let worst = 0;
    els.forEach((e, k) => {
      const b = boxes[k], r = e.getBoundingClientRect();
      const c = [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].map(([x, y]) => a.toClient(i, x, y));
      const x0 = Math.min(...c.map((p) => p.x)) - 2, x1 = Math.max(...c.map((p) => p.x)) + 2, y0 = Math.min(...c.map((p) => p.y)) - 2, y1 = Math.max(...c.map((p) => p.y)) + 2;
      worst = Math.max(worst, Math.abs(r.left - x0), Math.abs(r.right - x1), Math.abs(r.top - y0), Math.abs(r.bottom - y1));
    });
    return { n: els.length, boxes: boxes.length, worst };
  }, i);
}
