// A big content-aware fill keeps the surrounding texture's detail: the hole
// is synthesized at full resolution, not at a fraction of it and scaled up.
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  const r = await t.eval(async () => {
    const { textureFill } = await import('./js/raster.js');
    const W = 1000, H = 1000;
    const d = new Uint8ClampedArray(W * H * 4), fill = new Uint8ClampedArray(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, v = ((x * 31 + y * 17 + x * y * 13) % 100) + 100;
      d.set([v, v, v, 255], i * 4);
      if (x >= 100 && x < 900 && y >= 100 && y < 900) fill[i] = 255;
    }
    const t0 = performance.now();
    const out = await textureFill(new ImageData(d, W, H), fill);
    const ms = performance.now() - t0;
    // detail = mean |difference to the right/lower neighbor|, inside the hole vs. outside
    const o = out.data;
    const detail = (inHole) => {
      let s = 0, n = 0;
      for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
        const i = y * W + x;
        if (!!fill[i] !== inHole || (inHole && (x < 110 || x > 890 || y < 110 || y > 890))) continue;
        s += Math.abs(o[i * 4] - o[(i + 1) * 4]) + Math.abs(o[i * 4] - o[(i + W) * 4]);
        n++;
      }
      return s / n;
    };
    return { ms, inside: detail(true), outside: detail(false), size: [out.width, out.height] };
  });
  console.log(JSON.stringify(r));
  assert(r.size[0] === 1000 && r.size[1] === 1000, 'fill changed size');
  assert(r.inside / r.outside > 0.6, `fill lost detail: ${(r.inside / r.outside).toFixed(2)} of the surrounding texture`);
  assert(r.ms < 30000, 'fill took ' + Math.round(r.ms) + ' ms');
  console.log('s34 ok');
};
