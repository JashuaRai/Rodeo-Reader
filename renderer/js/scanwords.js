// A scan's untouched words. Edit Text on a scan takes whole lines (textmodel.js rasterEdit):
// each line's patch is the scan with the line's ink taken out, and the text object draws the
// line again in a matched face. What the edit didn't change must not be redrawn (batch review
// A): a word of the edited text that is as it was opened, in its place, keeps the scan's own
// pixels. The patch leaves that word's ink (shownCanvas) and the object doesn't draw it
// (drawObject). The patch itself is whole and unchanged (layer.canvas, its identity too), and
// so is everything that goes by it: what an edit takes out of a page's text, recognition,
// Find. Only what is painted changes.
//   obj.scan   the lines as opened: { props, lines: [[word]] }, or a null line. A word: { t, st, p
//              (where the layout put its baseline start, page units), dx (from there to where the
//              scan has it, along the baseline), cols: [x0, x1] (its ink's columns, along the
//              line), ch (the columns between its letters), torn (a streak runs down through it:
//              moved, it is drawn), off, dy (each letter: from its place in
//              the layout to the scan's) }; a line's first word has the line's `ink`, its pixels
//   obj.kept   what a commit kept (keepWords), valid while the object is as it was then: `pieces`
//              (the characters, by line and run: [i, j, the scan's?, dx, dy]), `cols` (what stays
//              on the page), `moved` (what is drawn of the line's ink, how far from its place)
//   layer.scan { of: the object's id, line, angle, mask, w, h: the pixels its ink took }
import { layoutText, runWidth } from './render.js';
import { makeCanvas, ctxOf } from './raster.js';
import { cssFont, isScriptFace } from './fonts.js';

const round = (v, k) => Math.round((v || 0) * k) / k;
const styleKey = (s) => [cssFont(s, round(s.size, 20)).replace(/["']/g, ''), String(s.color).toLowerCase(), !!s.underline, round(s.rise, 20), round(s.stroke, 50), round(s.spacing, 50)].join('|');
// what an object's words must have as it was opened for any to be kept (a journal of an older build has it in another form)
const propsOf = (o) => ({ at: o.rot ? [o.rot] : [o.ax, o.y], rest: JSON.stringify([o.align, o.opacity, o.rasterScale]) });
const sameProps = (a, b) => !!b.at && a.rest === b.rest && a.at.length === b.at.length && a.at.every((v, i) => Math.abs(v - b.at[i]) < 0.02);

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

// What a line's ink says about its words and letters: `cols` (ink per column of pixels, the line's
// from `left` to `right`), `boxes` (where the recognizer has the words, [x0, x1] in columns, or null:
// where the matched face puts them). A word ends in the widest empty stretch within reach of that, or
// where the ink is thinnest: there is always an answer, so a speck or a tight gap never gives a line
// up. Letters the same way, within the word. [{ x0, x1 (its columns), ch: [n + 1 columns], ink:
// [[first, past the last inked column] per letter] }] per word.
export function lineCells(cols, left, right, text, width, em, boxes) {
  const words = [...text.matchAll(/\S+/g)];
  if (!words.length) return null;
  const total = width(text) || 1, at = (i) => left + ((right + 1 - left) * width(text.slice(0, i))) / total;
  const want = words.map((w, k) => (boxes ? boxes[k] : [at(w.index), at(w.index + w[0].length)]));
  // the best place to cut between two letters or words: near `mid`, between lo and hi
  const cut = (mid, lo, hi, gap) => {
    lo = Math.max(Math.ceil(lo), left + 1), hi = Math.min(Math.floor(hi), right);
    if (hi < lo) return Math.max(left, Math.min(right + 1, mid));
    let best = null;
    for (let t = 0; t <= 3 && !best; t++) for (let x = lo; x <= hi; x++) {
      if (cols[x] > t) continue;
      let e = x;
      while (e <= hi && cols[e] <= t) e++;
      const score = Math.min(e - x, gap ? 1e6 : 2) - (gap ? 0.5 : 1) * Math.abs((x + e) / 2 - mid);
      if (e - x >= (gap ? 0.08 * em : 1) && (!best || score > best.score)) best = { score, x: gap ? (x + e) / 2 : Math.max(x, Math.min(e, (x + e) / 2)) };
      x = e;
    }
    if (best) return best.x;
    const peak = Math.max(1, ...cols.slice(lo, hi + 1));
    for (let x = lo; x <= hi; x++) {
      const score = -cols[x] / peak - (0.6 * Math.abs(x - mid)) / Math.max(1, hi - lo);
      if (!best || score > best.score) best = { score, x };
    }
    return best.x;
  };
  const cuts = [];
  for (let k = 1; k < words.length; k++) {
    const mid = (want[k - 1][1] + want[k][0]) / 2, reach = (boxes ? 0.4 : 0.6) * em;
    cuts.push(cut(mid, Math.max(mid - reach, (cuts.at(-1) ?? left) + 1), mid + reach, true));
  }
  return words.map((w, k) => {
    const x0 = k ? cuts[k - 1] : -1e6, x1 = k < cuts.length ? cuts[k] : 1e6, a0 = Math.max(left, Math.floor(x0)), b0 = Math.min(right + 1, Math.ceil(x1));
    let a = a0, b = b0;
    while (a < b - 1 && !cols[a]) a++;
    while (b > a + 1 && !cols[b - 1]) b--;
    const n = w[0].length, W = width(w[0]) || 1, ch = [x0];
    const b1 = (i) => a + ((b - a) * width(w[0].slice(0, i))) / W;
    for (let i = 1; i < n; i++) {
      const mid = b1(i), adv = Math.min(mid - b1(i - 1), b1(i + 1) - mid);
      ch.push(/[\ud800-\udbff]/.test(w[0][i - 1]) ? ch.at(-1) : cut(mid, Math.max(mid - 0.4 * adv, (i > 1 ? ch.at(-1) : a) + 0.5), mid + 0.4 * adv, false));
    }
    ch.push(x1);
    const ink = [];
    for (let i = 0; i < n; i++) {
      let p = Math.max(a, Math.round(ch[i])), q = Math.min(b, Math.round(ch[i + 1]));
      while (p < q - 1 && !cols[p]) p++;
      while (q > p + 1 && !cols[q - 1]) q--;
      ink.push([p, Math.max(p + 1, q)]);
    }
    return { x0, x1, ch, ink };
  });
}

// The object just built from a scan's lines, with its words as opened. lines: per line
// { words: lineCells' (line frame, page units), angle, base: x -> how far under the layout's
// baseline the scan has it, ink: its pixels } or null.
export function withScan(obj, lines) {
  const words = wordsOf(obj), ctx = makeCanvas(4, 4).getContext('2d');
  const out = lines.map((L, li) => {
    const ws = words.filter((w) => w.li === li);
    if (!L?.words || ws.length !== L.words.length || !ws.length) return null;
    const rec = ws.map((w, k) => {
      const q = L.words[k], x = w.p[0] * Math.cos(L.angle) + w.p[1] * Math.sin(L.angle), n = w.t.length;
      const box = (i, j) => { ctx.font = cssFont(w.style, w.style.size * 10); const m = ctx.measureText(w.t.slice(i, j)); return [-m.actualBoundingBoxLeft / 10, m.actualBoundingBoxRight / 10]; };
      // how far from its place in the layout each letter's ink is
      const off = [], dy = [];
      for (let i = 0; i < n; i++) {
        const b = box(i, i + 1), pen = x + advance(w, i);
        off.push((q.ink[i][0] + q.ink[i][1]) / 2 - (pen + (b[0] + b[1]) / 2));
        dy.push(L.base ? L.base((q.ink[i][0] + q.ink[i][1]) / 2) : 0);
      }
      return { t: w.t, st: w.st, p: w.p, dx: q.ink[0][0] - (x + box(0, n)[0]), cols: [q.x0, q.x1], ch: q.ch, off, dy, size: w.style.size, ...(q.torn && { torn: true }) };
    });
    rec[0] = { ...rec[0], ink: L.ink };
    return rec;
  });
  return out.some(Boolean) ? { ...obj, scan: { props: propsOf(obj), lines: out } } : obj;
}
// where letter i of a word is drawn, from its start
const advance = (w, i) => (i ? runWidth({ text: w.t.slice(0, i), style: w.style }) : 0);

const sigOf = (o) => JSON.stringify([o.id, o.x, o.y, o.ax, o.rot, o.opacity, o.softness, o.rasterScale, o.texture, o.bilevel, o.lineHeight, o.align, o.wrap, o.lines]);
// `o` as an edit leaves it: what of its text it still has as opened is the scan's own ink. Words (and
// the letters of a changed word before and after the change) in their place are kept, the page's own
// pixels; those the edit moved are their own ink, moved; only what is new is drawn in the matched face.
export function keepWords(o) {
  const { kept: _, ...rest } = o;
  if (!o.scan || !sameProps(propsOf(o), o.scan.props)) return o.kept ? rest : o;
  const cur = wordsOf(o), init = o.scan.lines.flatMap((L, line) => (L || []).map((w, k) => ({ ...w, line, k }))), n = cur.length, m = init.length;
  const near = (p, q, size, tol) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol * size;
  const inPlace = (w, u) => near(w.p, u.p, u.size, o.rot ? 0.02 : 0.12);
  // which words are which: the longest run of the same words in order, those in their place first
  const T = Array.from({ length: n + 1 }, () => new Float32Array(m + 1));
  const same = (w, u) => w.t === u.t && w.st === u.st;
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) T[i][j] = Math.max(T[i + 1][j], T[i][j + 1], same(cur[i], init[j]) ? T[i + 1][j + 1] + (inPlace(cur[i], init[j]) ? 3 : 1) : 0);
  const of = new Array(n).fill(null), changed = []; // (changed: [word, the opened word it replaces])
  for (let i = 0, j = 0, i0 = 0, j0 = 0; ; ) {
    const end = i >= n || j >= m, hit = !end && same(cur[i], init[j]) && T[i][j] === T[i + 1][j + 1] + (inPlace(cur[i], init[j]) ? 3 : 1);
    if (hit || end) {
      const a = end ? n : i, b = end ? m : j;
      for (let k = 0; i0 + k < a; k++) changed.push([i0 + k, j0 + k < b ? init[j0 + k] : null]);
      if (end) break;
      of[i++] = init[j++];
      i0 = i, j0 = j;
    } else if (T[i + 1][j] >= T[i][j + 1]) i++;
    else j++;
  }
  const was = new Map(changed);
  const pieces = {}, cols = {}, moved = [];
  let any = false, last = null; // (the stretch before, if drawn new: { li, dx, dy })
  const dir = [Math.cos(((o.rot || 0) * Math.PI) / 180), Math.sin(((o.rot || 0) * Math.PI) / 180)];
  cur.forEach((w, at) => {
    // its letters, in stretches: [i, j, the scan's?, dx, dy]
    const segs = [], u = of[at], keep = (i, j, u, a, b) => {
      // letters i to j of w are letters a to b of u
      const c = dir, A = advance(w, i), B = a ? runWidth({ text: u.t.slice(0, a), style: w.style }) : 0;
      const from = [u.p[0] + B * c[0], u.p[1] + B * c[1]], to = [w.p[0] + A * c[0], w.p[1] + A * c[1]], x = [a ? u.ch[a] : u.cols[0], b < u.t.length ? u.ch[b] : u.cols[1]];
      if (near(from, to, u.size, o.rot ? 0.02 : i || j < w.t.length ? 0.08 : 0.12)) (cols[u.line] ||= []).push(x);
      else if (u.torn) return draw(i, j, u.off[a], u.dy[a]);
      else moved.push({ line: u.line, x0: x[0], x1: x[1], dx: to[0] - from[0], dy: to[1] - from[1] });
      any = true;
      segs.push([i, j, true, i ? u.off[a] : u.dx, 0]);
    };
    const L = w.li, draw = (i, j, dx, dy) => segs.push([i, j, false, dx, dy]);
    if (u) keep(0, w.t.length, u, 0, u.t.length);
    else {
      const v = was.get(at);
      let p = 0, q = 0;
      // A script joins letters. Cut its edited word at the spaces so both
      // ends of a join come from the same rendering.
      if (v && v.st === w.st && w.pieces.length === 1 && v.line === L && !isScriptFace(w.style.family)) {
        while (p < Math.min(v.t.length, w.t.length) && v.t[p] === w.t[p]) p++;
        while (q < Math.min(v.t.length, w.t.length) - p && v.t[v.t.length - 1 - q] === w.t[w.t.length - 1 - q]) q++;
        if (/[\ud800-\udfff]/.test(v.t + w.t)) p = q = 0;
      }
      if (p) keep(0, p, v, 0, p);
      if (p < w.t.length - q) {
        const prev = cur[at - 1]?.li === L ? of[at - 1] : null, first = !last || last.li !== L;
        const k = v && v.line === L ? Math.min(p, v.t.length - 1) : -1;
        const by = k >= 0 ? [v.off[k], v.dy[k]] : !first ? [last.dx, last.dy] : prev ? [prev.off.at(-1), prev.dy.at(-1)] : [0, 0];
        draw(p, w.t.length - q, ...by);
      }
      if (q) keep(w.t.length - q, w.t.length, v, v.t.length - q, v.t.length);
    }
    // by run
    let n0 = 0;
    for (const p of w.pieces) {
      const P = (pieces[`${L}|${p.ri}`] ||= []), n1 = n0 + p.j - p.i;
      for (const [i, j, k, dx, dy] of segs) {
        const a = Math.max(i, n0), b = Math.min(j, n1);
        if (b <= a) continue;
        const z = P.at(-1), x = p.i + a - n0, y = p.i + b - n0;
        if (!k && z && !z[2] && last?.li === L && !a && Math.abs(z[3] - dx) < 0.01 && Math.abs((z[4] || 0) - dy) < 0.2) z[1] = y; // (with the spaces between)
        else P.push([x, y, k, dx, dy]);
      }
      n0 = n1;
    }
    const e = segs.at(-1);
    last = e && !e[2] ? { li: L, dx: e[3], dy: e[4] } : null;
  });
  if (!any) return o.kept ? rest : o;
  const out = { ...rest };
  out.kept = { sig: sigOf(out), pieces, cols, ...(moved.length ? { moved } : {}) };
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
