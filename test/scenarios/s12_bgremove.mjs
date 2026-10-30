// Background removal on lifted/copied pieces, measured against ground truth on
// hard backgrounds: tints, gradients, dark boxes, scans, halftone, two-tone.
import { writeFileSync } from 'node:fs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const t = await launch();
  const res = await t.eval(async () => {
    const { removeBackground, makeCanvas, ctxOf } = await import('./js/raster.js');
    const W = 640, H = 220;
    const rnd = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
    const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
    const bgs = {
      white: (g) => { g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); },
      yellowBox: (g) => { g.fillStyle = 'rgb(255,244,170)'; g.fillRect(0, 0, W, H); },
      navy: (g) => { g.fillStyle = 'rgb(25,40,90)'; g.fillRect(0, 0, W, H); },
      beige: (g) => { g.fillStyle = 'rgb(240,230,210)'; g.fillRect(0, 0, W, H); },
      hgrad: (g) => { const l = g.createLinearGradient(0, 0, W, 0); l.addColorStop(0, 'rgb(40,90,200)'); l.addColorStop(1, 'rgb(250,160,60)'); g.fillStyle = l; g.fillRect(0, 0, W, H); },
      vgradLight: (g) => { const l = g.createLinearGradient(0, 0, 0, H); l.addColorStop(0, 'rgb(235,238,255)'); l.addColorStop(1, 'rgb(255,222,222)'); g.fillStyle = l; g.fillRect(0, 0, W, H); },
      radial: (g) => { const l = g.createRadialGradient(W / 2, H / 2, 10, W / 2, H / 2, W / 1.6); l.addColorStop(0, 'rgb(245,245,245)'); l.addColorStop(1, 'rgb(150,150,160)'); g.fillStyle = l; g.fillRect(0, 0, W, H); },
      twoTone: (g) => { g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.fillStyle = 'rgb(214,240,214)'; g.fillRect(W * 0.55, 0, W, H); },
      lightGreen: (g) => { g.fillStyle = 'rgb(180,220,180)'; g.fillRect(0, 0, W, H); },
      halftone: (g) => { g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.fillStyle = 'rgb(150,190,240)'; for (let y = 0; y < H; y += 5) for (let x = (y / 5) % 2 ? 2 : 0; x < W; x += 5) { g.beginPath(); g.arc(x, y, 1.3, 0, 7); g.fill(); } },
    };
    // scan: beige paper, grain, slight blur, JPEG
    const cases = [
      { name: 'black on white', bg: 'white', ink: 'rgb(10,10,10)' },
      { name: 'dark text in yellow box', bg: 'yellowBox', ink: 'rgb(40,30,20)' },
      { name: 'white text on navy', bg: 'navy', ink: 'rgb(255,255,255)' },
      { name: 'gray text on beige', bg: 'beige', ink: 'rgb(110,110,110)' },
      { name: 'black on blue-orange gradient', bg: 'hgrad', ink: 'rgb(0,0,0)' },
      { name: 'red text on light gradient', bg: 'vgradLight', ink: 'rgb(200,30,40)' },
      { name: 'blue text on vignette', bg: 'radial', ink: 'rgb(20,50,160)' },
      { name: 'text across white/green boxes', bg: 'twoTone', ink: 'rgb(30,30,30)' },
      { name: 'text on halftone dots', bg: 'halftone', ink: 'rgb(20,20,20)' },
      { name: 'scanned page (grain+blur+jpeg)', bg: 'beige', ink: 'rgb(25,25,35)', scan: true },
      { name: 'white text on light green', bg: 'lightGreen', ink: 'rgb(255,255,255)' },
      { name: 'scanned blue ink signature-ish', bg: 'white', ink: 'rgb(30,50,140)', scan: true, script: true },
    ];
    const drawInk = (g, c) => {
      g.fillStyle = c.ink;
      g.textBaseline = 'alphabetic';
      if (c.script) { g.font = 'italic 64px "Snell Roundhand", "Apple Chancery", cursive'; g.fillText('Jordan Smith', 60, 140); return; }
      g.font = 'bold 46px Helvetica';
      g.fillText('Invoice #4821', 40, 90);
      g.font = '28px Georgia';
      g.fillText('Total due: $1,250.00 — thanks!', 40, 150);
      g.font = '14px Helvetica';
      g.fillText('small print 10/20/2026 ref A-77', 40, 190);
    };
    const lasso = (g) => { g.beginPath(); g.ellipse(W / 2, H / 2, W / 2 - 4, H / 2 - 4, 0, 0, 7); g.fill(); };
    const out = [];
    const strip = makeCanvas(W * 3 + 40, (H + 20) * cases.length);
    const sg = strip.getContext('2d');
    sg.fillStyle = '#333'; sg.fillRect(0, 0, strip.width, strip.height);
    for (const [k, c] of cases.entries()) {
      // composite page pixels, ground-truth ink alpha
      const page = makeCanvas(W, H), pg = ctxOf(page);
      bgs[c.bg](pg);
      drawInk(pg, c);
      const inkOnly = makeCanvas(W, H), ig = ctxOf(inkOnly);
      drawInk(ig, { ...c, ink: '#000' });
      let src = page;
      if (c.scan) {
        const im = pg.getImageData(0, 0, W, H);
        for (let i = 0; i < im.data.length; i += 4) { const n = gauss() * 7; for (let ch = 0; ch < 3; ch++) im.data[i + ch] += n; }
        pg.putImageData(im, 0, 0);
        const b = makeCanvas(W, H), bg2 = ctxOf(b);
        bg2.filter = 'blur(0.8px)'; bg2.drawImage(page, 0, 0);
        const blob = await new Promise((r) => b.toBlob(r, 'image/jpeg', 0.7));
        const bmp = await createImageBitmap(blob);
        src = makeCanvas(W, H); ctxOf(src).drawImage(bmp, 0, 0);
      }
      // the lassoed piece (ellipse inside the background)
      const piece = makeCanvas(W, H), pc = ctxOf(piece);
      pc.drawImage(src, 0, 0);
      pc.globalCompositeOperation = 'destination-in';
      lasso(pc);
      const t0 = performance.now();
      const r = removeBackground(piece);
      const ms = performance.now() - t0;
      const R = ctxOf(r.canvas).getImageData(0, 0, W, H).data;
      const P = pc.getImageData(0, 0, W, H).data;
      const G = ig.getImageData(0, 0, W, H).data;
      const inkRGB = c.ink.match(/\d+/g).map(Number);
      let bgN = 0, bgA = 0, coreN = 0, coreA = 0, colErr = 0, colN = 0, compErr = 0, compN = 0;
      for (let i = 0; i < W * H; i++) {
        if (P[i * 4 + 3] < 250) continue;
        const ga = G[i * 4 + 3] / 255, a = R[i * 4 + 3] / 255;
        if (ga === 0) { bgN++; bgA += a; }
        if (ga === 1) { coreN++; coreA += a; if (a > 0.5) { colErr += Math.max(...[0, 1, 2].map((ch) => Math.abs(R[i * 4 + ch] - inkRGB[ch]))); colN++; } }
        // composite on magenta vs ground truth ink on magenta
        const M = [255, 0, 255];
        for (let ch = 0; ch < 3; ch++) {
          const got = R[i * 4 + ch] * a + M[ch] * (1 - a);
          const want = inkRGB[ch] * ga + M[ch] * (1 - ga);
          compErr += Math.abs(got - want); compN++;
        }
      }
      out.push({ name: c.name, ok: r.ok, bgFrac: +r.bgFrac.toFixed(2), bgLeft: +(bgA / bgN).toFixed(3), inkKept: +(coreA / coreN).toFixed(3), inkColorErr: Math.round(colErr / Math.max(1, colN)), onMagentaErr: +(compErr / compN).toFixed(1), ms: Math.round(ms) });
      // visual: original | result on magenta | result on dark green
      const y = k * (H + 20) + 10;
      sg.drawImage(piece, 10, y);
      sg.fillStyle = '#f0f'; sg.fillRect(W + 20, y, W, H); sg.drawImage(r.canvas, W + 20, y);
      sg.fillStyle = 'rgb(20,90,40)'; sg.fillRect(2 * W + 30, y, W, H); sg.drawImage(r.canvas, 2 * W + 30, y);
    }
    // content that must survive (review cases): each draws page pixels and, with gt=true,
    // the ground-truth ink shape in black on transparent
    const black = '#000';
    const hard = [
      { name: 'black shape crossing the lasso edge', draw: (g, gt) => { g.fillStyle = gt ? black : '#111'; g.fillRect(0, 70, 220, 90); g.font = 'bold 40px Helvetica'; g.fillText('Q3 results', 260, 125); } },
      { name: 'white lettering inside a blue logo', draw: (g, gt) => { g.fillStyle = gt ? black : 'rgb(30,80,200)'; g.beginPath(); g.roundRect(170, 50, 300, 120, 24); g.fill(); if (!gt) { g.fillStyle = '#fff'; g.font = 'bold 64px Helvetica'; g.fillText('ACME', 225, 135); } }, check: 'logoLetters' },
      { name: 'faint gray text next to black', draw: (g, gt) => { g.font = '30px Helvetica'; g.fillStyle = gt ? black : 'rgb(232,232,232)'; g.fillText('faint watermark line', 60, 90); if (!gt) { g.fillStyle = '#000'; g.fillText('normal black line', 60, 160); } }, minKept: 0.5 },
      { name: 'small white lettering in a logo', draw: (g, gt) => { g.fillStyle = gt ? black : 'rgb(30,80,200)'; g.fillRect(250, 85, 110, 40); if (!gt) { g.fillStyle = '#fff'; g.font = 'bold 14px Helvetica'; g.fillText('ACME', 285, 110); } }, check: 'logoLetters' },
      { name: 'huge letters with big holes', draw: (g, gt) => { g.fillStyle = black; g.font = '140px Impact, "Arial Black", sans-serif'; g.fillText('B8Oe0aP', 50, 170); } },
      { name: 'only faint ink', draw: (g, gt) => { g.fillStyle = gt ? black : 'rgb(232,232,232)'; g.font = 'bold 34px Helvetica'; g.fillText('light pencil note', 120, 125); }, minKept: 0.5 },
      { name: 'tiny 3x3 mark', draw: (g, gt) => { g.fillStyle = black; g.fillRect(318, 108, 3, 3); } },
      { name: 'selection almost all ink', full: true, draw: (g, gt) => { g.fillStyle = gt ? black : 'rgb(20,20,20)'; g.fillRect(8, 8, W - 16, H - 16); } },
      { name: 'rectangle cutting through letters', full: true, draw: (g, gt) => { g.fillStyle = black; g.font = 'bold 120px Helvetica'; g.fillText('Hello', 20, 150); } },
    ];
    const hardRows = [];
    for (const c of hard) {
      const page = makeCanvas(W, H), pg = ctxOf(page);
      pg.fillStyle = '#fff'; pg.fillRect(0, 0, W, H);
      c.draw(pg, false);
      const gt = makeCanvas(W, H), gg = ctxOf(gt);
      c.draw(gg, true);
      const piece = makeCanvas(W, H), pc = ctxOf(piece);
      pc.drawImage(page, 0, 0);
      if (!c.full) { pc.globalCompositeOperation = 'destination-in'; lasso(pc); }
      const r = removeBackground(piece);
      const R = ctxOf(r.canvas).getImageData(0, 0, W, H).data, P = pc.getImageData(0, 0, W, H).data, G = gg.getImageData(0, 0, W, H).data;
      const Pg = pg.getImageData(0, 0, W, H).data;
      let bgN = 0, bgA = 0, coreN = 0, coreA = 0, letN = 0, letA = 0;
      for (let i = 0; i < W * H; i++) {
        if (P[i * 4 + 3] < 250) continue;
        const ga = G[i * 4 + 3] / 255, a = R[i * 4 + 3] / 255;
        if (ga === 0) { bgN++; bgA += a; }
        if (ga === 1) { coreN++; coreA += a; if (Pg[i * 4] > 240 && Pg[i * 4 + 2] > 240) { letN++; letA += a; } }
      }
      hardRows.push({ name: c.name, ok: r.ok, bgLeft: +(bgA / Math.max(1, bgN)).toFixed(3), inkKept: +(coreA / coreN).toFixed(3), lettersKept: letN ? +(letA / letN).toFixed(3) : null, minKept: c.minKept || 0.97, check: c.check || null });
      const y = (cases.length + hardRows.length - 1) * (H + 20) + 10;
      void y;
    }
    // photo-like piece must be left alone
    const ph = makeCanvas(W, H), phg = ctxOf(ph);
    const im = phg.createImageData(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; const v = 128 + 60 * Math.sin(x / 7) * Math.cos(y / 5) + gauss() * 25; im.data[i] = v; im.data[i + 1] = v * 0.8 + 30; im.data[i + 2] = 255 - v; im.data[i + 3] = 255; }
    phg.putImageData(im, 0, 0);
    const photo = removeBackground(ph);
    return { rows: out, hardRows, photoOk: photo.ok, strip: strip.toDataURL('image/png') };
  });
  console.table(res.rows);
  console.log('photo-like piece left unchanged:', !res.photoOk);
  writeFileSync(OUT + 's12_bgremove.png', Buffer.from(res.strip.split(',')[1], 'base64'));
  for (const r of res.rows) {
    assert(r.ok, `${r.name}: background not detected`);
    assert(r.bgLeft < 0.04, `${r.name}: background left ${r.bgLeft}`);
    // scans blur thin strokes, so their edges are genuinely partly transparent
    assert(r.inkKept > (/scan/.test(r.name) ? 0.85 : 0.97), `${r.name}: ink lost ${r.inkKept}`);
    assert(r.onMagentaErr < 8, `${r.name}: visible difference on a new background ${r.onMagentaErr}`);
  }
  console.table(res.hardRows.map(({ minKept, check, ...r }) => r));
  for (const r of res.hardRows) {
    assert(r.ok, `${r.name}: background not detected`);
    assert(r.bgLeft < 0.04, `${r.name}: background left ${r.bgLeft}`);
    assert(r.inkKept > r.minKept, `${r.name}: ink lost ${r.inkKept}`);
    if (r.check === 'logoLetters') assert(r.lettersKept > 0.9, `${r.name}: white lettering became transparent ${r.lettersKept}`);
  }
  assert(!res.photoOk, 'photo-like piece should be left alone');
  console.log('s12 ok');
};
