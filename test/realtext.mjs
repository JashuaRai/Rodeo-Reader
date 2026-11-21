// Checks for text saved as real PDF text (scenarios p131+).
import { readFileSync, writeFileSync } from 'node:fs';
import { py } from './pdfcheck.mjs';

// The saved page `i` rendered by pdf.js against the app's on-screen composite
// of the same page, over unit rect `r` at `scale` px/unit. Both are blurred by
// a 3x3 box first, and compared at the best shift of up to one pixel, so only
// antialiasing and pixel snapping are forgiven. Returns the share of pixels
// whose channels differ by more than `tol`, and the worst difference.
export const parity = async (t, pdfPath, i, r, scale = 4, tol = 60, dump = null) => {
  const res = await t.eval(async ([b64, i, r, scale, tol, dump]) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const { openPdf, renderRegion } = await import('./js/pdfengine.js');
    const { renderComposite } = await import('./js/render.js');
    const pdf = await openPdf(bytes);
    const pg0 = window.__ls.doc.pages[i];
    // only what is on the page (the composite stops at its edges)
    const x0 = Math.max(0, r.x), y0 = Math.max(0, r.y);
    r = { x: x0, y: y0, w: Math.min(pg0.width, r.x + r.w) - x0, h: Math.min(pg0.height, r.y + r.h) - y0 };
    const saved = await renderRegion(await pdf.getPage(i + 1), { scale, rect: r });
    const full = await renderComposite(window.__ls.doc.pages[i], scale);
    const shown = document.createElement('canvas');
    shown.width = saved.width;
    shown.height = saved.height;
    const g = shown.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff';
    g.fillRect(0, 0, shown.width, shown.height);
    g.drawImage(full, -Math.round(r.x * scale), -Math.round(r.y * scale));
    const W = saved.width, H = saved.height;
    const blur = (d) => {
      const o = new Float32Array(W * H * 3);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
        let s = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const X = x + dx, Y = y + dy;
          if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
          s += d[(Y * W + X) * 4 + c]; n++;
        }
        o[(y * W + x) * 3 + c] = s / n;
      }
      return o;
    };
    const a = blur(saved.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data);
    const b = blur(g.getImageData(0, 0, W, H).data);
    // at the best whole-pixel shift of at most 1 px (the canvas snaps
    // baselines to device pixels; pdf.js doesn't)
    let best = null;
    for (const [sx, sy] of [[0, 0], [0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      let bad = 0, worst = 0, ink = 0;
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const p = y * W + x, q = (y + sy) * W + x + sx;
        let d = 0;
        for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(a[p * 3 + c] - b[q * 3 + c]));
        if (d > tol) bad++;
        worst = Math.max(worst, d);
        if (b[q * 3] < 200) ink++;
      }
      if (!best || bad < best.bad) best = { bad, worst, ink, shift: [sx, sy] };
    }
    const { bad, worst, ink, shift } = best;
    await pdf.loadingTask?.destroy?.();
    return { share: bad / (W * H), bad, ink, worst: Math.round(worst), shift, w: W, h: H, ...(dump ? { saved: saved.toDataURL(), shown: shown.toDataURL() } : {}) };
  }, [readFileSync(pdfPath).toString('base64'), i, r, scale, tol, !!dump]);
  if (dump) {
    for (const k of ['saved', 'shown']) writeFileSync(`${dump}_${k}.png`, Buffer.from(res[k].split(',')[1], 'base64'));
    delete res.saved, delete res.shown;
  }
  return res;
};

// Bounds (units) of the text objects on page i.
export const textBounds = (t, i) =>
  t.eval(async (i) => {
    const { paintBounds } = await import('./js/render.js');
    return window.__ls.doc.pages[i].objects.filter((o) => o.kind === 'text').map((o) => paintBounds(o));
  }, i);

// Fonts, images and text of a saved PDF page (1-based), through pikepdf/pdfplumber.
export const pageInfo = (pdf, page) => py(`import sys,json,pikepdf,pdfplumber
p=pikepdf.open(sys.argv[1]);pg=p.pages[int(sys.argv[2])-1]
res=pg.obj.get('/Resources',{})
fonts={}
for k,f in (res.get('/Font') or {}).items():
  d=f.get('/DescendantFonts')
  df=d[0] if d is not None else f
  fd=df.get('/FontDescriptor')
  ff=None
  if fd is not None:
    for key in ('/FontFile','/FontFile2','/FontFile3'):
      if key in fd: ff=key+(':'+str(fd[key].get('/Subtype')) if fd[key].get('/Subtype') else '')
  fonts[k]={'subtype':str(f.get('/Subtype')),'base':str(f.get('/BaseFont')),'file':ff,'tounicode':'/ToUnicode' in f}
xo=res.get('/XObject') or {}
imgs=[k for k,v in xo.items() if v.get('/Subtype')=='/Image']
with pdfplumber.open(sys.argv[1]) as q:
  t=q.pages[int(sys.argv[2])-1].extract_text() or ''
print(json.dumps({'fonts':fonts,'images':len(imgs),'text':t}))`, pdf, String(page));

// Text pdfplumber extracts inside each unit rect [{x, y, w, h}] (top-left
// origin, 1 unit = 1 pt) of saved page `page` (1-based).
export const textIn = (pdf, page, rects) => py(`import sys,json,pdfplumber
with pdfplumber.open(sys.argv[1]) as q:
  p=q.pages[int(sys.argv[2])-1]
  out=[]
  for r in json.loads(sys.argv[3]):
    b=(max(0,r['x']),max(0,r['y']),min(p.width,r['x']+r['w']),min(p.height,r['y']+r['h']))
    out.append(p.within_bbox(b).extract_text() or '')
print(json.dumps(out))`, pdf, String(page), JSON.stringify(rects));
