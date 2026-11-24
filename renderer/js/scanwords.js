// A scan's untouched words. Edit Text on a scan takes whole lines (textmodel.js rasterEdit):
// each line's patch is the scan with the line's ink taken out, and the text object draws the
// line again in a matched face. What the edit didn't change must not be redrawn (batch review
// A): a word of the edited text that is as it was opened, in its place, keeps the scan's own
// pixels. The patch leaves that word's ink (shownCanvas) and the object doesn't draw it
// (drawObject). The patch itself is whole and unchanged (layer.canvas, its identity too), and
// so is everything that goes by it: what an edit takes out of a page's text, recognition,
// Find. Only what is painted changes.
//   obj.scan   the lines as opened: { props, lines: [[word]] }, or a null line (its words
//              couldn't be told apart in the scan). A word: { t, st, p (where the layout put
//              its baseline start, page units), dx (from there to where the scan has it,
//              along the baseline), cols: [x0, x1] (its ink's columns, along the line) }
//   obj.kept   what a commit kept (keepWords), valid while the object is as it was then
//   layer.scan { of: the object's id, line, angle, mask, w, h: the pixels its ink took }
import { layoutText, runWidth } from './render.js';
import { makeCanvas, ctxOf } from './raster.js';
import { cssFont } from './fonts.js';

const round = (v, k) => Math.round((v || 0) * k) / k;
const styleKey = (s) => [cssFont(s, round(s.size, 20)).replace(/["']/g, ''), String(s.color).toLowerCase(), !!s.underline, round(s.rise, 20), round(s.stroke, 50), round(s.spacing, 50)].join('|');
const propsKey = (o) => JSON.stringify([o.rot ? [round(o.rot, 100)] : [round(o.ax, 100), round(o.y, 100)], o.align, o.opacity, o.softness, o.rasterScale, o.texture, o.bilevel]);

// The words of text object `o` as it is laid out: { li, t, st, p (page units), x (line frame),
// pieces: [{ ri, i, j }] (its characters, by run) }
function wordsOf(o) {
  const lay = layoutText(o), a = ((o.rot || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), cx = lay.x + lay.w / 2, cy = o.y + lay.h / 2;
  const out = [];
  lay.lines.forEach((ln, li) => {
    let cur = null;
    ln.runs.forEach((r, ri) => {
      for (const m of r.text.matchAll(/\s+|\S+/g)) {
        if (/\s/.test(m[0])) { cur = null; continue; }
        if (!cur) {
          const x = ln.x + r.x + (m.index ? runWidth({ ...r, text: r.text.slice(0, m.index) }) : 0), y = ln.baseline;
          out.push((cur = { li, t: '', st: '', style: r.style, x, p: [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c], pieces: [] }));
        }
        cur.t += m[0];
        cur.st += styleKey(r.style) + '/';
        cur.pieces.push({ ri, i: m.index, j: m.index + m[0].length });
      }
    });
  });
  return out;
}

// What a line's ink says about its words: `cols` (ink per column, w of them, the line's from
// `left` to `right`), one empty stretch per word break, the widest within reach of where the
// matched face has it. [[x0, x1, ink start]] in columns, or null when they can't be told apart.
export function wordColumns(cols, left, right, text, width, em) {
  const words = [...text.matchAll(/\S+/g)];
  const total = width(text) || 1, at = (i) => left + ((right + 1 - left) * width(text.slice(0, i))) / total;
  const gaps = [];
  for (let x = left; x <= right; x++) {
    if (cols[x] > 1) continue;
    let e = x;
    while (e <= right && cols[e] <= 1) e++;
    if (e - x >= 0.1 * em) gaps.push([x, e]);
    x = e;
  }
  const out = [];
  let from = -1e6, ink = left, k0 = 0;
  for (let k = 1; k < words.length; k++) {
    const want = (at(words[k - 1].index + words[k - 1][0].length) + at(words[k].index)) / 2;
    const near = gaps.map((g, n) => [g, n]).filter(([g, n]) => n >= k0 && Math.abs((g[0] + g[1]) / 2 - want) < 0.6 * em);
    if (!near.length) return null;
    const [g, n] = near.reduce((m, q) => (q[0][1] - q[0][0] > m[0][1] - m[0][0] ? q : m));
    // (a break much like its neighbours isn't one: letter-spaced text)
    if (near.some(([q, j]) => j !== n && q[1] - q[0] > 0.8 * (g[1] - g[0]))) return null;
    const mid = (g[0] + g[1]) / 2;
    out.push([from, mid, ink]);
    from = mid;
    ink = g[1];
    k0 = n + 1;
  }
  out.push([from, 1e6, ink]);
  return out;
}

// The object just built from a scan's lines, with its words as opened. lines: per line
// { cols: wordColumns' words (line frame, page units), angle } or null.
export function withScan(obj, lines) {
  const words = wordsOf(obj), ctx = makeCanvas(4, 4).getContext('2d');
  const out = lines.map((L, li) => {
    const ws = words.filter((w) => w.li === li);
    if (!L?.cols || ws.length !== L.cols.length) return null;
    const rec = ws.map((w, k) => {
      ctx.font = cssFont(w.style, w.style.size * 10);
      const ink = w.p[0] * Math.cos(L.angle) + w.p[1] * Math.sin(L.angle) - ctx.measureText(w.t).actualBoundingBoxLeft / 10;
      return { t: w.t, st: w.st, p: w.p, dx: L.cols[k][2] - ink, cols: [L.cols[k][0], L.cols[k][1]], size: w.style.size };
    });
    return rec.some((w) => Math.abs(w.dx) > 0.6 * w.size) ? null : rec;
  });
  return out.some(Boolean) ? { ...obj, scan: { props: propsKey(obj), lines: out } } : obj;
}

const sigOf = (o) => JSON.stringify([o.id, o.x, o.y, o.ax, o.rot, o.opacity, o.softness, o.rasterScale, o.texture, o.bilevel, o.lineHeight, o.align, o.wrap, o.lines]);
// `o` as an edit leaves it: the words it still has as opened, in their place, are kept.
export function keepWords(o) {
  const { kept: _, ...rest } = o;
  if (!o.scan || propsKey(o) !== o.scan.props) return o.kept ? rest : o;
  const cur = wordsOf(o), init = o.scan.lines.flatMap((L, line) => (L || []).map((w, k) => ({ ...w, line, k, n: L.length }))), used = new Set();
  const same = cur.map((w) => {
    const u = init.find((u) => !used.has(u) && u.t === w.t && u.st === w.st && Math.hypot(u.p[0] - w.p[0], u.p[1] - w.p[1]) <= (o.rot ? 0.02 : 0.12) * u.size);
    if (u) used.add(u);
    return u || null;
  });
  if (!used.size) return o.kept ? rest : o;
  // the characters, by line and run: [i, j, kept, shift along the baseline]. A changed stretch
  // starts where the scan's word it replaces did.
  const pieces = {}, cols = {};
  let last = null; // (the stretch before, if changed)
  cur.forEach((w, n) => {
    const u = same[n], prev = cur[n - 1]?.li === w.li ? same[n - 1] : null;
    let dx = u?.dx ?? 0;
    if (!u) {
      const first = !last || last.li !== w.li;
      const was = prev ? init.find((v) => v.line === prev.line && v.k === prev.k + 1) : init.find((v) => v.line === w.li && v.k === 0);
      dx = first ? (was ?? prev)?.dx ?? 0 : last.dx;
    }
    for (const p of w.pieces) {
      const L = (pieces[`${w.li}|${p.ri}`] ||= []), z = L.at(-1);
      if (!u && z && !z[2] && last?.li === w.li) z[1] = p.j; // (with the spaces between)
      else L.push([p.i, p.j, !!u, dx]);
    }
    last = u ? null : { li: w.li, dx };
  });
  for (const u of used) (cols[u.line] ||= []).push(u.cols);
  const out = { ...rest };
  out.kept = { sig: sigOf(out), pieces, cols };
  return out;
}

const valid = new WeakMap();
// what `o` keeps of the scan now (null: nothing, or it has changed since)
export function keptOf(o) {
  if (!o.kept) return null;
  if (!valid.has(o)) valid.set(o, o.kept.sig === sigOf(o) ? o.kept : null);
  return valid.get(o);
}
// how far along the baseline each character of a run is drawn from where the layout has it
// (null: not at all)
export function shiftsOf(o, li, ri, n) {
  const P = keptOf(o)?.pieces[`${li}|${ri}`];
  if (!P?.some((p) => p[3])) return null;
  const out = new Float32Array(n + 1);
  let at = 0;
  for (const [i, j, , dx] of P) {
    while (at < i) out[at++] = dx;
    while (at < j) out[at++] = dx;
  }
  while (at <= n) out[at] = out[at++ - 1] || 0;
  return out;
}

// The pixels of a scan edit's patch that are painted: its ink's, less the kept words'. `whole`:
// the line's id that nothing is kept of (open in the editor, being dragged).
const shown = new WeakMap(); // layer.scan -> key -> canvas
export function layerCanvas(page, l, whole = null) {
  const S = l.scan;
  if (!S || whole === true) return l.canvas;
  const kept = whole === S.of ? null : page.objects.map((o) => o.id === S.of && keptOf(o)).find(Boolean) || page.layers.find((b) => b.baked?.of === S.of)?.baked.kept;
  const cols = kept?.cols[S.line] || [], key = JSON.stringify([l.w, cols]);
  if (!shown.has(S)) shown.set(S, new Map());
  const known = shown.get(S);
  if (known.has(key)) return known.get(key);
  const c = makeCanvas(l.canvas.width, l.canvas.height), g = ctxOf(c);
  g.drawImage(l.canvas, 0, 0);
  const im = g.getImageData(0, 0, c.width, c.height), cos = Math.cos(S.angle), sin = Math.sin(S.angle);
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
    const x0 = Math.floor((x * S.w) / c.width), x1 = Math.max(x0 + 1, Math.ceil(((x + 1) * S.w) / c.width)), y0 = Math.floor((y * S.h) / c.height), y1 = Math.max(y0 + 1, Math.ceil(((y + 1) * S.h) / c.height));
    let on = false;
    for (let v = y0; v < y1 && !on; v++) for (let u = x0; u < x1 && !on; u++) on = S.mask[v * S.w + u] > 0;
    if (on && cols.length) {
      const f = (l.x + ((x + 0.5) * l.w) / c.width) * cos + (l.y + ((y + 0.5) * l.h) / c.height) * sin;
      on = !cols.some(([a, b]) => f >= a && f < b);
    }
    im.data[(y * c.width + x) * 4 + 3] = on ? 255 : 0;
  }
  g.putImageData(im, 0, 0);
  known.set(key, c);
  if (known.size > 4) known.delete(known.keys().next().value);
  return c;
}
