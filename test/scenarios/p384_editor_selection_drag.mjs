// The text editor: a drag selection that leaves the text goes on (the user's report: dragged across
// a whole line, the first letters weren't highlighted). On 62f5df0 the selection stayed where the
// pointer last was over the text: the faster the drag, the more letters short.
// Every line of boxes of printed text (capitals, bold, one, two, three and ten lines, a font
// matched to a system one, kerned, justified), at three zooms, both ways, in 1, 3 and 20 moves,
// to points past every side of the box, the page's edge, the panel and the toolbar; presses on the
// first and last glyph, on the box's edge and its outline. The selection must be the characters
// between the two points by the glyphs' own drawn boxes (lib_editsel caretFor).
import { makeFile, openAt, zoomTo, layout, caretFor, selected, collapse, drag, assert } from './lib_editsel.mjs';

const mid = (l) => l.x0 + (l.x1 - l.x0) * 0.43;
const GEST = {
  'start to past the end': (l) => [[l.x0 + 1, l.y], [l.x1 + 40, l.y]],
  'start to the panel': (l, L) => [[l.x0 + 1, l.y], [L.view.r + 100, l.y]],
  'end to past the start': (l) => [[l.x1 - 1, l.y], [l.x0 - 12, l.y]],
  'end to the page edge and beyond': (l, L) => [[l.x1 - 1, l.y], [Math.max(3, Math.min(L.page.l - 30, L.view.l - 20)), l.y]],
  'start to end, inside': (l) => [[l.x0 + 1, l.y], [l.x1 - 2, l.y]],
  'end to start, inside': (l) => [[l.x1 - 1, l.y], [l.x0 + 2, l.y]],
  'outline left of the start, to past the end': (l) => [[l.x0 - 2, l.y], [l.x1 + 12, l.y]],
  'first pixel of the box': (l) => [[l.x0 - 0.5, l.y], [l.x1 + 12, l.y]],
  'middle to above the box': (l, L) => [[mid(l), l.y], [mid(l) + 10, L.el.t - 12]],
  'middle to below the box': (l, L) => [[mid(l), l.y], [mid(l) - 10, L.el.b + 12]],
  'middle to the toolbar': (l) => [[mid(l), l.y], [mid(l), 12]],
  'middle to beside the next line, left': (l, L, n) => n && [[mid(l), l.y], [L.el.l - 30, n.y]],
  'middle to beside the next line, right': (l, L, n) => n && [[mid(l), l.y], [L.el.r + 30, n.y]],
};

export default async ({ launch, OUT }) => {
  const { file, blocks } = await makeFile('p384');
  const t = await launch(file);
  await t.tool('text');
  let n = 0;
  const bad = [];
  for (const z of [1.89, 1, 3]) for (const [name, at] of Object.entries(blocks)) {
    if (z !== 1.89 && !['caps', 'matched', 'justified'].includes(name)) continue;
    await t.eval(() => window.__ls.editor.isOpen && window.__ls.commitText());
    await zoomTo(t, z);
    await openAt(t, at);
    // (the box in the middle of the view, across; put back before each drag: a drag past the view scrolls it)
    const scroll = await t.eval(() => { const v = document.getElementById('viewport'), e = document.querySelector('.text-editor').getBoundingClientRect(), q = v.getBoundingClientRect(); v.scrollLeft += (e.left + e.right) / 2 - (q.left + q.right) / 2; return [v.scrollLeft, v.scrollTop]; });
    let L = await layout(t);
    const text0 = L.text, N = L.lines.length;
    for (const i of z === 1.89 ? [...new Set([0, 1, 4, N - 1])].filter((i) => i < N) : [0]) for (const [what, f] of Object.entries(GEST)) for (const steps of z === 1.89 ? [1, 3, 20] : [3]) {
      await t.eval((s) => { const v = document.getElementById('viewport'); [v.scrollLeft, v.scrollTop] = s; }, scroll);
      if (!(await t.eval(() => window.__ls.editor.isOpen))) await openAt(t, at);
      await collapse(t);
      L = await layout(t);
      assert(L.text === text0, `${name} ${what}: the text changed: ${L.text}`);
      const g = f(L.lines[i], L, L.lines[i + 1]);
      if (!g) continue;
      const want = g.map(([x, y]) => caretFor(L, Math.floor(x), Math.floor(y))).sort((a, b) => a - b);
      await drag(t, ...g, steps);
      const S = await selected(t);
      n++;
      if (!S.open || String(S.off) !== String(want)) bad.push(`${name} at ${z}, line ${i + 1}, ${what}, ${steps} moves: ${S.open ? S.off : 'the editor closed'}, want ${want}`);
    }
  }
  console.log(`${n} drags, ${bad.length} wrong`);
  console.log(bad.slice(0, 12).join('\n'));
  assert(!bad.length, `${bad.length} of ${n} drags select the wrong characters`);

  // the highlight drawn is the selected glyphs' own extent, and typing replaces exactly them
  for (const name of ['caps', 'matched', 'kerned']) {
    await t.eval(() => window.__ls.editor.isOpen && window.__ls.commitText());
    await zoomTo(t, 1.89);
    await openAt(t, blocks[name]);
    await t.eval(() => { const v = document.getElementById('viewport'), e = document.querySelector('.text-editor').getBoundingClientRect(), q = v.getBoundingClientRect(); v.scrollLeft += (e.left + e.right) / 2 - (q.left + q.right) / 2; }); // (the drag below stays in the view: it doesn't scroll)
    const L = await layout(t), l = L.lines[0];
    const clip = { x: Math.floor(l.x0) - 8, y: Math.floor(l.g[0].t), width: Math.ceil(l.x1 - l.x0) + 16, height: Math.floor(l.g[0].b - l.g[0].t) };
    await collapse(t);
    await t.win.mouse.move(L.el.l - 60, L.el.b + 60);
    const A = await t.win.screenshot({ clip });
    await drag(t, [l.x1 - 1, l.y], [l.x0 - 30, l.y], 2);
    const B = await t.win.screenshot({ clip, path: OUT + `p384_${name}.png` });
    // (the longest run of columns that changed: the box's dashed outline beside it may be drawn anew)
    const cols = await t.eval(async ([a, b]) => {
      const px = async (s) => { const im = new Image(); im.src = 'data:image/png;base64,' + s; await im.decode(); const c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d'); g.drawImage(im, 0, 0); return g.getImageData(0, 0, im.width, im.height); };
      const P = await px(a), Q = await px(b), out = [];
      for (let x = 0; x < P.width; x++) for (let y = 0, k = 0; y < P.height && !k; y++) { const i = (y * P.width + x) * 4; if (Math.abs(P.data[i] - Q.data[i]) + Math.abs(P.data[i + 1] - Q.data[i + 1]) + Math.abs(P.data[i + 2] - Q.data[i + 2]) > 30 && ++k) out.push(x); }
      const runs = [];
      for (const x of out) runs.length && runs.at(-1)[1] === x ? runs.at(-1)[1]++ : runs.push([x, x + 1]);
      return runs.sort((p, q) => q[1] - q[0] - (p[1] - p[0]))[0];
    }, [A.toString('base64'), B.toString('base64')]);
    const x0 = clip.x + cols[0], x1 = clip.x + cols[1];
    console.log(name, 'highlight', x0, x1, 'glyphs', l.x0, l.x1);
    assert(Math.abs(x0 - l.x0) <= 1.5 && Math.abs(x1 - l.x1) <= 1.5, `${name}: the highlight runs ${x0} to ${x1}, the line's glyphs ${l.x0} to ${l.x1}`);
    await t.type('Q');
    const first = (await t.editorText())[0];
    assert(first === 'Q', `${name}: typing replaced the line: ${first}`);
    await t.eval(() => window.__ls.cancelText?.());
    await t.key('Escape');
    await t.eval(() => window.__ls.run('undo'));
    await t.idle();
  }
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
