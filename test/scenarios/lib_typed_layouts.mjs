// Generated layouts of typed boxes (post/kept-layer review r8, invariant b), for p359, p360
// and the typed sessions on them (lib_typed_sessions.mjs). Not a scenario itself.
export const VOCAB = ['fee', 'is', 'included', 'in', 'this', 'initial', 'invoice', 'filed', 'total', 'amount', 'due', 'per', 'unit'];
export const rng = (seed) => () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
// a layout: boxes { text, x, y (baseline), rot, wrap, styles: [[from, to, kind]] }
// word: a word each box holds one to three times (the typed sessions'), else none forced
export function layout(seed, word = null) {
  const R = rng(seed), pick = (a) => a[Math.floor(R() * a.length)], int = (a, b) => a + Math.floor(R() * (b - a + 1));
  const n = int(2, 5), mode = pick(['baseline', 'baseline', 'stacked', 'overlap', 'wrapped', 'turned']);
  const words = () => Array.from({ length: int(2, 5) }, () => pick(VOCAB)).join(' ');
  const same = R() < 0.4, base = words(), cont = Array.from({ length: n }, words);
  const boxes = [];
  for (let i = 0; i < n; i++) {
    let text = same ? base : cont[i];
    if (word) { const ws = text.split(' '); for (let k = int(1, 3); k > 0; k--) ws.splice(int(0, ws.length), 0, word); text = ws.join(' '); }
    const b = { text, x: 60, y: 330 + 26 * i, rot: 0, wrap: 0, gap: null, styles: [] };
    if (mode === 'baseline') (b.y = 360), (b.gap = pick([0, 0.01, 1, 4, 20]));
    if (mode === 'overlap') (b.x = 60 + int(0, 30)), (b.y = 360 + int(-3, 3));
    if (mode === 'wrapped' && i === 0) (b.text = Array.from({ length: 4 }, words).join(' ')), (b.wrap = int(90, 180));
    if (mode === 'turned') (b.rot = int(-40, 40)), (b.x = 60 + 90 * (i % 3)), (b.y = 340 + 60 * Math.floor(i / 3));
    for (let k = int(0, 3); k > 0; k--) {
      const a = int(0, b.text.length - 2), z = Math.min(b.text.length, a + int(1, 6));
      b.styles.push([a, z, pick(['bold', 'italic', 'size', 'colour'])]);
    }
    boxes.push(b);
  }
  return { mode, boxes, queries: [...new Set(boxes.flatMap((b) => b.text.split(' ')))] };
}


// the layout's boxes made in the tab in front, from the text tool's style: their ids
export const build = (t, spec, style) => t.eval(async ([spec, style]) => {
    const a = window.__ls, page = a.doc.pages[0];
    const { newTextObject } = await import('./js/textmodel.js');
    const { withBox, layoutText } = await import('./js/render.js');
    const { reflowLines } = await import('./js/texteditor.js');
    const var_ = (k) => (k === 'bold' ? { weight: 700 } : k === 'italic' ? { italic: true } : k === 'size' ? { size: style.size * 1.3 } : { color: '#c00000' });
    const objs = [];
    let x = null, row = 0;
    for (const b of spec.boxes) {
      // (runs: the text cut at every style edge, each piece with the styles over it)
      const edges = [...new Set([0, b.text.length, ...b.styles.flatMap(([f, z]) => [f, z])])].sort((u, v) => u - v);
      const runs = edges.slice(0, -1).map((f, i) => ({ text: b.text.slice(f, edges[i + 1]), style: Object.assign({ ...style }, ...b.styles.filter(([s, z]) => s <= f && z >= edges[i + 1]).map(([, , k]) => var_(k))) })).filter((r) => r.text);
      // (boxes on one baseline go on 40 pt lower past x 420: all on the page, whose text Save keeps)
      if (b.gap != null && x != null && x > 420) (x = null), (row += 40);
      let o = newTextObject(b.gap != null && x != null ? x + b.gap : b.x, b.y + row, style);
      o = { ...o, lines: [{ dx: 0, runs }], rot: b.rot };
      if (b.wrap) (o.wrap = b.wrap), (o.lines = reflowLines({ ...o, lines: [{ dx: 0, runs }] }));
      o = withBox(o);
      // (a box on the shared baseline that would pass the page's edge starts the next row: text
      // off the page is no text of the saved file)
      if (b.gap != null && x != null && o.x + o.w > 580) (row += 40), (o = withBox({ ...o, ax: b.x, y: o.y + 40 }));
      if (b.gap != null) { const l = layoutText(o); x = l.x + l.w; }
      objs.push(o);
    }
    await a.features.mutate(() => { a.features.history().push(); page.objects = [...page.objects, ...objs]; a.features.refresh?.(page); });
    return objs.map((o) => o.id);
  }, [spec, style]);
