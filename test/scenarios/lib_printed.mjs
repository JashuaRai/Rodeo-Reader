// The invariant of every box opened without typing (p390, p391, p394, p395, p312): each line as
// the editor shows it, and as a commit would write it, starts and ends within 1 pt of where its
// first and last glyph are printed; nothing reaches past the box's printed extent or the page;
// the editor warns of nothing. Not a scenario itself.
import { assert } from './lib_blocks.mjs';

export const modelOf = (t, i, ids) => t.eval(([i, ids]) => {
  const m = new Map(window.__ls.doc.pages[i]._textModel.lines.map((l) => [l.id, l]));
  return ids.map((id) => m.get(id)).map((l) => ({ id: l.id, text: l.text, x: l.x, r: l.x + l.w, top: l.top, bottom: l.bottom, base: l.baseline, size: l.size, angle: l.angle || 0 }));
}, [i, ids]);

// the open editor against `lines` (modelOf): { worst, bad }
export async function compareOpen(t, i, lines) {
  const got = await t.eval(async () => {
    const { layoutText } = await import('./js/render.js');
    const a = window.__ls.editor.active, v = a.view, rg = document.createRange(), G = [];
    const w = document.createTreeWalker(a.el, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const ls = parseFloat(getComputedStyle(n.parentElement).letterSpacing) || 0;
      for (let k = 0; k < n.data.length; k++) {
        if (!n.data[k].trim()) continue;
        rg.setStart(n, k);
        rg.setEnd(n, k + 1);
        const r = rg.getBoundingClientRect(), p = v.toUnits(r.left, (r.top + r.bottom) / 2), q = v.toUnits(r.right, (r.top + r.bottom) / 2);
        G.push({ x: Math.min(p.x, q.x), r: Math.max(p.x, q.x), y: p.y, ls, ch: n.data[k] });
      }
    }
    const lay = layoutText(a.obj);
    const box = [[0, 0], [1, 1]].map(([fx, fy]) => { const b = a.el.getBoundingClientRect(); return v.toUnits(b.left + fx * b.width, b.top + fy * b.height); });
    return { G, lay: lay.lines.map((l, k) => ({ x: l.x, r: l.x + l.width, base: l.baseline, text: a.obj.lines[k].runs.map((r) => r.text).join('') })), overlap: a.el.classList.contains('overlap'), off: !!a.offPage || a.el.classList.contains('offpage'), warn: !!document.querySelector('#panel .note.warn'), rot: a.obj.rot || 0, box, page: [a.page.width, a.page.height], spacing: a.obj.lines.map((l) => l.runs.map((r) => [r.text.slice(0, 10), r.style.spacing || 0, r.style.wordSpacing || 0])) };
  });
  const bad = [];
  let at = 0, worst = 0;
  const x0 = Math.min(...lines.map((l) => l.x)), x1 = Math.max(...lines.map((l) => l.r));
  lines.forEach((l, k) => {
    const n = [...l.text].filter((c) => c.trim()).join('').length, g = got.G.slice(at, at + n);
    at += n;
    if (!g.length) return bad.push([k, 'not shown']);
    const first = g[0], last = g.at(-1);
    const ds = first.x - l.x, de = Math.abs(last.r - l.r) < Math.abs(last.r - last.ls - l.r) ? last.r - l.r : last.r - last.ls - l.r;
    const ys = g.map((c) => c.y), dy = Math.max(...ys) - Math.min(...ys), py = first.y - (l.base - 0.3 * l.size);
    const c = got.lay[k], cs = c ? c.x - l.x : 99, ce = c ? c.r - l.r : 99, cb = c ? c.base - l.base : 99;
    const m = Math.max(...[ds, de, cs, ce, cb].map(Math.abs), Math.max(...g.map((q) => q.r - q.ls)) - x1, x0 - Math.min(...g.map((q) => q.x)));
    worst = Math.max(worst, m);
    if (m > 1 || dy > 0.8 * l.size || Math.abs(py) > 0.5 * l.size) bad.push([k, l.text.slice(0, 16), { start: +ds.toFixed(2), end: +de.toFixed(2), rows: +dy.toFixed(1), y: +py.toFixed(1), commit: [cs, ce, cb].map((v) => +v.toFixed(2)) }, got.spacing[k]]);
  });
  if (at !== got.G.length) bad.push([`${got.G.length} glyphs shown, ${at} printed`]);
  if (got.lay.length !== lines.length) bad.push([`${got.lay.length} lines, ${lines.length} printed`]);
  if (got.off || got.overlap || got.warn) bad.push([`warned: off the page ${got.off}, over others ${got.overlap}, panel ${got.warn}`]);
  return { worst, bad };
}

// Every upright box of page i (or those given) opened at its first line and closed, at each zoom.
export async function printed(t, i, what, { zooms = [1], boxes = null, min = 1 } = {}) {
  let worst = 0, n = 0;
  const z0 = await t.eval(() => window.__ls.zoom);
  const { showPage } = await import('./lib_editboxes.mjs');
  for (const z of zooms) {
    await t.eval((z) => window.__ls.setZoom(z), z);
    const B = boxes || (await showPage(t, i)).filter((b) => b.ids && !b.turn && b.ids.length >= min);
    await showPage(t, i);
    for (const b of B) {
      const lines = await modelOf(t, i, b.ids);
      if (lines.some((l) => l.angle)) continue;
      const l = lines[0];
      await t.click(i, l.x + Math.min(4, (l.r - l.x) / 2), l.base - 0.3 * l.size);
      assert(await t.eval(() => window.__ls.editor.isOpen), `${what} at ${z * 100}%: "${l.text.slice(0, 20)}" opens`);
      await t.idle(80);
      const c = await compareOpen(t, i, lines);
      await t.key('Escape');
      assert(!c.bad.length, `${what} at ${z * 100}%, a box of ${lines.length} lines, opened: ${JSON.stringify(c.bad.slice(0, 4))} (${c.bad.length} bad)`);
      const left = await t.eval((i) => [window.__ls.doc.pages[i].layers.length, window.__ls.doc.pages[i].objects.length], i);
      assert(String(left) === '0,0', `${what} at ${z * 100}%: open and close leaves ${left}`);
      worst = Math.max(worst, c.worst);
      n++;
    }
  }
  await t.eval((z) => window.__ls.setZoom(z), z0);
  return { worst: +worst.toFixed(2), opened: n };
}
