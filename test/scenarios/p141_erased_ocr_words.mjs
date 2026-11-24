// Text the user erased never survives Save: on a scan with an invisible OCR
// layer, one word's ink erased with the magic wand (⇧-adding every letter), one
// with a lasso (an ellipse, not a rectangle), and one by paper painted over
// just its ink with partial alpha (as a resampled wand mask is) are gone from
// the saved file's text, while the words next to them still extract.
import { execFileSync } from 'node:child_process';
import { qpdfCheck } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const ellipse = (cx, cy, rx, ry, n = 40) => Array.from({ length: n + 1 }, (_, i) => [cx + rx * Math.cos((i / n) * 2 * Math.PI), cy + ry * Math.sin((i / n) * 2 * Math.PI)]);

// dark pixels of the page composite in each word's box: Commerce, Procurement, Suite
const BOXES = [{ x: 95, y: 105.5, w: 48, h: 9 }, { x: 122, y: 193.4, w: 58, h: 10 }, { x: 189, y: 105.5, w: 22, h: 9 }];
const inkIn = (t) => t.eval(async (boxes) => {
  const { workRegion } = await import('./js/render.js');
  const { rasterInfo } = await import('./js/render.js');
  const p = window.__ls.doc.pages[0];
  await rasterInfo(p); // (the scan's work scale is set by then)
  const s = p.workScale;
  const out = [];
  for (const r of boxes) {
    const R = { x: Math.round(r.x * s), y: Math.round(r.y * s), w: Math.round(r.w * s), h: Math.round(r.h * s) };
    const d = (await workRegion(p, R)).getContext('2d').getImageData(0, 0, R.w, R.h).data;
    let k = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 3 * 200) k++;
    out.push(k);
  }
  return out;
}, BOXES);

export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/scanned_ocr.pdf');
  await t.eval(() => window.__ls.setZoom(1)); // (a wand click lands on its letter's pixel: one zoom, whatever the view's height)
  await t.idle(300);
  const before = await inkIn(t);
  // "Commerce": x 95-143, y 105.5-114.5 (points from the top)
  const blobs = await t.eval(async (r) => {
    const { workRegion } = await import('./js/render.js');
    const p = window.__ls.doc.pages[0], s = p.workScale;
    const R = { x: Math.round(r.x * s), y: Math.round(r.y * s), w: Math.round(r.w * s), h: Math.round(r.h * s) };
    const d = (await workRegion(p, R)).getContext('2d').getImageData(0, 0, R.w, R.h).data;
    const dark = (i) => d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2] < 300;
    const seen = new Uint8Array(R.w * R.h), out = [];
    for (let i = 0; i < R.w * R.h; i++) {
      if (seen[i] || !dark(i)) continue;
      const st = [i];
      seen[i] = 1;
      let n = 0, best = i;
      const lum = (j) => d[j * 4] + d[j * 4 + 1] + d[j * 4 + 2];
      while (st.length) {
        const j = st.pop();
        n++;
        if (lum(j) < lum(best)) best = j;
        const x = j % R.w, y = (j / R.w) | 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const X = x + dx, Y = y + dy, k = Y * R.w + X;
          if (X >= 0 && Y >= 0 && X < R.w && Y < R.h && !seen[k] && dark(k)) (seen[k] = 1), st.push(k);
        }
      }
      // (its darkest pixel: the wand grows from that color)
      if (n > 6) out.push([(R.x + (best % R.w) + 0.5) / s, (R.y + ((best / R.w) | 0) + 0.5) / s]);
    }
    return out;
  }, { x: 94, y: 104, w: 51, h: 12 });
  console.log('wand clicks', JSON.stringify(blobs.map(([x, y]) => [+x.toFixed(1), +y.toFixed(1)])));
  assert(blobs.length >= 5, 'found too few letters: ' + blobs.length);
  await t.tool('wand');
  await t.eval(() => (window.__ls.opts.wandTol = 100)); // the letters' soft edges too
  await t.idle(); // (the tool's panel opens and the page settles first)
  // (one selection of every letter, ⇧ adding, then one erase: it fills from
  // the paper around the word)
  for (const [k, [x, y]] of blobs.entries()) await t.click(0, x, y, k ? ['Shift'] : []);
  await t.eval(() => window.__ls.eraseSelection());
  await t.idle();
  // "Procurement": x 122-180, y 193.4-203.4: a lasso ellipse around it
  await t.tool('lasso');
  await t.idle();
  await t.drag(0, ellipse(151, 198.5, 33, 8));
  await t.eval(() => window.__ls.eraseSelection());
  await t.idle();
  // "Suite" (x 189-211, y 105.5-114.5): paper painted over exactly its ink,
  // with the alpha a resampled wand mask has: soft where the ink fades out,
  // and never quite 255
  await t.eval(async (r) => {
    const { workRegion } = await import('./js/render.js');
    const p = window.__ls.doc.pages[0], s = p.workScale;
    const R = { x: Math.round(r.x * s), y: Math.round(r.y * s), w: Math.round(r.w * s), h: Math.round(r.h * s) };
    const d = (await workRegion(p, R)).getContext('2d').getImageData(0, 0, R.w, R.h).data;
    const lum = (i) => (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
    const ls = [...Array(R.w * R.h).keys()].map(lum).sort((a, b) => a - b);
    const paper = ls[Math.floor(ls.length * 0.8)], ink = ls[Math.floor(ls.length * 0.02)];
    const c = document.createElement('canvas');
    c.width = R.w;
    c.height = R.h;
    const g = c.getContext('2d');
    const im = g.createImageData(R.w, R.h);
    for (let i = 0; i < R.w * R.h; i++) {
      const dark = Math.max(0, Math.min(1, (paper - lum(i)) / (paper - ink)));
      im.data.set([paper, paper, paper, Math.round(Math.min(250, 255 * dark * 8))], i * 4);
    }
    g.putImageData(im, 0, 0);
    p.layers = [...p.layers, { kind: 'patch', id: 'soft', x: R.x / s, y: R.y / s, w: R.w / s, h: R.h / s, canvas: c }];
    window.__ls.features.refresh(p);
  }, { x: 188, y: 104, w: 24.5, h: 12 });
  await t.idle();
  const layers = await t.eval(() => window.__ls.doc.pages[0].layers.length);
  assert(layers >= 3, 'expected the erase patches, got ' + layers);
  // on screen the three words' ink really is gone (under 10% of it left)
  const after = await inkIn(t);
  const left = after.map((v, k) => v / Math.max(1, before[k]));
  console.log('ink left on screen', JSON.stringify(left.map((v) => +v.toFixed(3))));
  assert(left.every((v) => v < 0.1), 'an erase left the word visible: ' + JSON.stringify(left));
  const out = OUT + 'p141_erased.pdf';
  await t.save(out);
  qpdfCheck(out);
  // (page 1 only: page 2 has some of the same words)
  const text = execFileSync('pdftotext', ['-f', '1', '-l', '1', '-layout', out, '-']).toString();
  for (const w of ['Commerce', 'Procurement', 'Suite']) assert(!text.includes(w), `erased "${w}" still in the saved text`);
  for (const w of ['1450', 'Parkway,', '300', 'Director', 'Harborview', 'Marston']) assert(text.includes(w), `"${w}" lost`);
  assert(!t.errors().length, t.errors().join('\n'));
};
