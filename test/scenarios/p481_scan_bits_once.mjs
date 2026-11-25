// 1-bit print redrawn (likeBits): the threshold and raggedness picked are the ones that trying every
// cut and every rag on every cell picks, with the noise of only the partly covered cells looked up.
// Fails on 4dcb480 (it tried them all).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = (file, re) => readFileSync(new URL('../../renderer/js/' + file, import.meta.url), 'utf8').match(re)[0].replace('export ', '');
const ink = source('render.js', /^export const inkCell = .*\n/m) + source('render.js', /^const hash = [\s\S]*?\n};\n/m) + 'return inkCell;';
const inkCell = new Function(ink)();
let asked = 0;
const fit = new Function('scanCoverage', 'inkCell', 'ctxOf', 'lumaOf', source('textmodel.js', /^function likeBits\([\s\S]*?\n}\n/m) + 'return likeBits;')(
  (K) => K, (...a) => (asked++, inkCell(...a)), (c) => ({ getImageData: () => c }), (d, i) => d[i]);

// what an image's inked cells add up to (its first row and column are only the others' neighbours)
const read = (w, h, on) => {
  let n = 0, wide = 0, steps = 0, turns = 0, first = w, last = 0;
  for (let i = 1; i < w; i++) {
    let any = 0;
    for (let j = 1; j < h; j++) {
      const v = on(i, j);
      any |= v;
      n += v;
      steps += (v !== on(i - 1, j)) + (v !== on(i, j - 1));
      turns += (v + on(i - 1, j) + on(i, j - 1) + on(i - 1, j - 1)) % 2;
    }
    wide += any;
    if (any) (first = Math.min(first, i)), (last = i);
  }
  return { n, wide, span: last - first + 1, weight: n / Math.max(1, wide), steps: steps / Math.max(1, n), turns: turns / Math.max(1, steps) };
};
const CUTS = [], RAGS = [];
for (let c = 0.04; c <= 0.95; c += 0.02) CUTS.push(c);
for (let r = 0; r <= 0.5; r += 0.05) RAGS.push(r);
// K's cells against a scan of one line (dark: the pixels that are; mask: those that are the line's;
// box: OCR's, null for a turned line)
const tried = (K, { w, h, dark, mask, box }) => {
  const drawn = (c, r) => read(K.w, K.h, (i, j) => +inkCell(K.cov[j * K.w + i], K.i0 + i, K.j0 + j, c, r));
  const W = w + 1, scan = (own) => read(W, h + 1, (i, j) => +(i < w && j < h && own(i, j) && dark[j * w + i]));
  let want = scan((i, j) => mask[j * w + i]);
  const fits = Math.abs(drawn(0.5, 0).span / Math.max(1, want.span) - 1) < 0.1;
  if (!fits && box) want = scan((i, j) => i + 0.5 >= box.x && i + 0.5 < box.x + box.w && j + 0.5 >= box.top && j + 0.5 < box.bottom);
  if (!want.n) return { way: fits ? 'fits' : box ? 'boxed' : 'turned', none: true, bilevel: 0.5, rag: 0 };
  const best = (list, of, or) => list.reduce(([b, e], v) => (of(v) < e ? [v, of(v)] : [b, e]), [or, Infinity])[0];
  const cut = best(CUTS, (c) => { const q = drawn(c, 0); return fits ? Math.abs(q.n - want.n) : Math.abs(q.weight - want.n / want.wide); }, 0.5);
  const rag = best(RAGS, (r) => {
    const q = drawn(cut, r);
    return Math.abs(q.steps - want.steps) + 0.6 * Math.abs(q.turns - want.turns);
  }, 0);
  return { way: fits ? 'fits' : box ? 'boxed' : 'turned', bilevel: cut, rag };
};

let seed = 481;
const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
const int = (n) => Math.floor(rnd() * n), pick = (list) => list[int(list.length)];
// a float at a threshold, or the next one on either side of it
const f = new Float32Array(1), bits = new Uint32Array(f.buffer);
const beside = (v) => ((f[0] = v), (bits[0] += int(3) - 1), Math.min(1, f[0]));
const COVER = {
  thresholds: () => pick([0, 1, beside(pick([...CUTS, 0.02, 0.98, 0.5, 1]))]),
  noise: rnd,
  letters: (i, j) => Math.max(0, Math.min(1, 0.5 + 0.7 * (Math.sin(i / 2.3) + 0.6 * Math.sin(j / 3.1)))),
};

export default async () => {
  const seen = {}, cuts = new Set(), rags = new Set();
  for (let round = 0; round < 900; round++) {
    const kind = Object.keys(COVER)[round % 3], K = { w: 1 + int(48), h: 1 + int(20), i0: int(900) - 100, j0: int(900) - 100 };
    K.cov = Float32Array.from({ length: K.w * K.h }, (_, k) => COVER[kind](k % K.w, Math.floor(k / K.w)));
    const w = rnd() < 0.6 ? K.w : 2 + int(70), h = K.h + 1, rough = rnd(), lean = rnd() * 1.6 - 0.8, darkInk = rnd() < 0.7;
    const dark = Uint8Array.from({ length: w * h }, (_, k) => +(rnd() < 0.03 + 0.2 * rough !== Math.sin((k % w) / 2.3) + 0.6 * Math.sin(Math.floor(k / w) / 3.1) > lean));
    const mask = Uint8Array.from(dark, () => +(rnd() < (round % 17 ? 0.95 : 0))), angle = rnd() < 0.15 ? 3 : 0;
    const box = { x: 0, w: Math.max(1, w - 1), top: 1, bottom: h - 1 };
    const data = new Uint8Array(w * h * 4);
    dark.forEach((v, k) => (data[k * 4] = !!v === darkInk ? 30 : 230));
    const got = fit(K, { grid: { ox: 0, oy: 0, sx: 1, sy: 1 }, canvas: { width: w, height: h, data }, box: { x: 0, y: 0 }, k: 1, thr: 128, darkInk }, [{ x: 0, y: 0, w, h, scan: { w, h, mask } }], [{ ...box, angle }]);
    const { way, none, ...want } = tried(K, { w, h, dark, mask, box: angle ? null : box });
    assert.deepEqual(got, want, JSON.stringify({ round, kind, way, w: K.w, h: K.h }));
    const name = way + (none ? ', no ink' : '');
    seen[name] = (seen[name] || 0) + 1;
    cuts.add(got.bilevel);
    rags.add(got.rag);
  }
  for (const name of ['fits', 'boxed', 'turned', 'boxed, no ink']) assert.ok(seen[name] > 9, 'tried: ' + JSON.stringify(seen));
  assert.ok(cuts.size > 30 && rags.size === RAGS.length, `${cuts.size} cuts, ${rags.size} rags picked`);
  console.log(JSON.stringify({ seen, cuts: cuts.size, rags: rags.size }));

  // a line of print: most of its cells are paper or whole ink
  const K = { w: 600, h: 60, i0: 0, j0: 0 }, level = [0, 0, 0, 0, 0, 0.4, 1, 1, 0.7, 0];
  K.cov = Float32Array.from({ length: K.w * K.h }, (_, k) => level[(k % K.w) % 10]);
  const data = new Uint8Array(K.w * K.h * 4).fill(230);
  for (let k = 0; k < K.cov.length; k++) if (K.cov[k] > 0.5) data[k * 4] = 30;
  asked = 0;
  fit(K, { grid: { ox: 0, oy: 0, sx: 1, sy: 1 }, canvas: { width: K.w, height: K.h, data }, box: { x: 0, y: 0 }, k: 1, thr: 128, darkInk: true }, [{ x: 0, y: 0, w: K.w, h: K.h, scan: { w: K.w, h: K.h, mask: new Uint8Array(K.cov.length).fill(1) } }], [{ angle: 0 }]);
  const grey = K.cov.filter((v) => v > 0 && v < 1).length;
  console.log(`${asked} looked up, ${grey} partly covered cells`);
  assert.ok(asked <= RAGS.length * grey, `${asked} cells looked up, ${grey} partly covered`);
};
