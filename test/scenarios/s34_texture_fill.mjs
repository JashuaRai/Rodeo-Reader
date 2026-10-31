// A big content-aware fill keeps the surrounding texture's detail: the hole
// is synthesized at full resolution, not at a fraction of it and scaled up.
// On a paper background no fill brings in ink: not a neighbor's period, not a
// shaded band, whether it interpolates or copies patches.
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
  // a background (white, yellow or darker textured gray paper) with shading
  // above and below the line and ink specks all around (other lines' periods
  // and dots): the erased word is filled the way the app does it (texture
  // fill where the ring isn't one flat color) and takes in no ink
  const inks = await t.eval(async () => {
    const { fillHole, textureFill } = await import('./js/raster.js');
    const W = 300, H = 90, out = {};
    const papers = {
      white: { paper: [245, 245, 245], shade: [214, 214, 214], ink: [60, 60, 60], tex: 0 },
      yellow: { paper: [240, 225, 150], shade: [215, 198, 120], ink: [30, 40, 140], tex: 0 },
      textured: { paper: [178, 178, 178], shade: [150, 150, 150], ink: [40, 40, 40], tex: 7 },
    };
    for (const [name, P] of Object.entries(papers)) {
      let seed = 1;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 8;
      const make = () => {
        seed = 1;
        const d = new Uint8ClampedArray(W * H * 4);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          let c = y < 30 || y > 60 ? P.shade : P.paper;
          if (x % 11 < 3 && y % 9 < 3) c = P.ink;
          const n = rnd() + (P.tex ? P.tex * Math.sin(x * 0.9) * Math.cos(y * 1.3) : 0);
          d.set([c[0] + n, c[1] + n, c[2] + n, 255], (y * W + x) * 4);
        }
        return new ImageData(d, W, H);
      };
      const fill = new Uint8ClampedArray(W * H);
      for (let y = 32; y < 58; y++) for (let x = 60; x < 220; x++) fill[y * W + x] = 255; // the erased word
      const dark = (im) => {
        let n = 0;
        for (let i = 0; i < W * H; i++) if (fill[i] && Math.max(...[0, 1, 2].map((k) => Math.abs(im.data[i * 4 + k] - P.paper[k]))) > 45) n++;
        return n;
      };
      const hole = fillHole(make(), fill);
      const tex = hole.uniform ? hole.image : await textureFill(make(), fill, { avoid: hole.avoid });
      out[name] = { interpolated: dark(hole.image), texture: dark(tex), uniform: hole.uniform };
    }
    return out;
  });
  console.log('paper fills', JSON.stringify(inks));
  for (const [name, r] of Object.entries(inks)) {
    assert(!r.uniform, `${name}: test background should not be one flat color`);
    for (const k of ['interpolated', 'texture']) assert(r[k] === 0, `${name}: ${k} fill brought ${r[k]} ink pixels into the erased word`);
  }
  console.log('s34 ok');
};
