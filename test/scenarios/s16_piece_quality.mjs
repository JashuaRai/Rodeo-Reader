// Lassoed pieces keep the page's sharpness and have no pale rim or specks on dark backgrounds.
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  // compare the copied piece with the page rendered fresh at the piece's resolution
  const check = () => t.eval(async () => {
    const { areaRegion } = await import('./js/render.js');
    const a = window.__ls, c = a.clip, p = a.doc.pages[0];
    const k = c.canvas.width / c.w;
    const ref = await areaRegion(p, { x: c.x, y: c.y, w: c.w, h: c.h }, k);
    const over = (bg) => {
      const o = document.createElement('canvas');
      o.width = c.canvas.width; o.height = c.canvas.height;
      const x = o.getContext('2d');
      x.fillStyle = bg; x.fillRect(0, 0, o.width, o.height);
      x.drawImage(c.canvas, 0, 0);
      return x.getImageData(0, 0, o.width, o.height).data;
    };
    const w = over('#fff'), r = ref.getContext('2d').getImageData(0, 0, ref.width, ref.height).data;
    let diff = 0;
    for (let i = 0; i < w.length; i++) if (i % 4 !== 3) diff += Math.abs(w[i] - r[i]);
    const n = over('#1d3a7a');
    let rim = 0;
    for (let i = 0; i < n.length; i += 4) if (0.299 * n[i] + 0.587 * n[i + 1] + 0.114 * n[i + 2] > 75) rim++;
    return { k, knock: c.knock, sameSize: ref.width === c.canvas.width && ref.height === c.canvas.height, diff: diff / (w.length * 0.75), rim: rim / (n.length / 4) };
  });
  await t.tool('marquee');
  await t.drag(0, [[68, 72], [333, 100]]); // dark-blue heading
  await t.key('Meta+c');
  let q = await check();
  console.log('heading', q);
  assert(q.knock && q.sameSize, 'piece not knocked out or wrong size');
  assert(q.k >= 7.9, 'piece captured at low resolution: ' + q.k + ' px/pt');
  assert(q.diff < 1.5, 'piece over white differs from the page: ' + q.diff.toFixed(2));
  assert(q.rim < 0.0005, 'pale rim around dark letters on a dark background: ' + q.rim);
  // big selections stay within the pixel budget
  await t.drag(0, [[40, 40], [580, 760]]);
  await t.key('Meta+c');
  const big = await t.eval(() => ({ px: window.__ls.clip.canvas.width * window.__ls.clip.canvas.height, k: window.__ls.clip.canvas.width / window.__ls.clip.w }));
  console.log('full page piece', big);
  assert(big.px <= 7.8e6 && big.k >= 4, 'big piece over budget or below work resolution');
  // a scan: grain lighter than the paper doesn't come along as white specks
  const root = new URL('../..', import.meta.url).pathname;
  await t.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('open-path', p), root + 'test/fixtures/scanned_page.jpg');
  await t.win.waitForFunction(() => window.__ls.doc?.name?.startsWith('scanned_page') && document.querySelector('.page canvas.base')?.width > 10, null, { timeout: 30000 });
  await t.idle(500);
  await t.tool('marquee');
  await t.drag(0, [[150, 250], [1050, 450]]);
  await t.key('Meta+c');
  const s = await t.eval(() => {
    const c = window.__ls.clip.canvas, o = document.createElement('canvas');
    o.width = c.width; o.height = c.height;
    const x = o.getContext('2d');
    x.fillStyle = '#1d3a7a'; x.fillRect(0, 0, o.width, o.height);
    x.drawImage(c, 0, 0);
    const d = x.getImageData(0, 0, o.width, o.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] > 100) n++;
    return { knock: window.__ls.clip.knock, specks: n / (d.length / 4) };
  });
  console.log('scan', s);
  assert(s.knock && s.specks < 0.0008, 'white specks from scan grain: ' + s.specks);
  // review cases: a small white mark on light paper stays; a separate gray stroke
  // next to black keeps its own opaque color
  const rv = await t.eval(async () => {
    const { removeBackgroundData } = await import('./js/raster.js');
    const W = 80, H = 50;
    const img = (paper, marks) => {
      const d = new Uint8ClampedArray(W * H * 4);
      for (let i = 0; i < W * H; i++) d.set([...paper, 255], i * 4);
      for (const [x0, y0, w, h, c] of marks) for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) d.set([c, c, c, 255], (y * W + x) * 4);
      return d;
    };
    const a = removeBackgroundData(img([195, 220, 195], [[20, 20, 7, 7, 255], [50, 10, 6, 30, 20]]), W, H);
    const b = removeBackgroundData(img([255, 255, 255], [[30, 10, 2, 30, 30], [37, 10, 6, 30, 0]]), W, H);
    const px = (r, x, y) => [...r.data.slice((y * W + x) * 4, (y * W + x) * 4 + 4)];
    return { white: px(a, 23, 23), gray: px(b, 30, 25) };
  });
  console.log('review cases', rv);
  assert(rv.white[3] > 240 && rv.white[0] > 240, 'small white mark on light paper was removed');
  assert(rv.gray[3] > 240 && Math.abs(rv.gray[0] - 30) < 8, 'gray stroke took the black stroke\'s ink');
  console.log('s16 ok');
};
