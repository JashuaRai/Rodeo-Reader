// Checks for text saved as real PDF text (scenarios p131+).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { TMP } from './tmp.mjs';
import { py } from './pdfcheck.mjs';

// The saved page `i` rendered by pdf.js against the app's on-screen composite
// of the same page, over unit rect `r` at `scale` px/unit. Both are blurred by
// a 3x3 box first, and compared at the best shift of up to one pixel, so only
// antialiasing and pixel snapping are forgiven. Returns the share of pixels
// whose channels differ by more than `tol`, and the worst difference. The
// object's ink (every pixel it changes on the page without objects, however
// faintly) is compared as well: the count within 15%, 90% overlap, edges
// within 3 px; when it disagrees the share is 1. An object with (almost) no
// ink on screen can't be told from blank output: share 1 and faint: true,
// unless allowFaint (check such objects another way).
export const parity = async (t, pdfPath, i, r, scale = 4, tol = 60, dump = null, allowFaint = false) => {
  const res = await t.eval(async ([b64, i, r, scale, tol, dump, allowFaint]) => {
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
    // the page without its objects: what counts as background
    const bare = await renderComposite(window.__ls.doc.pages[i], scale, { objects: false });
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
    const sd = saved.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    const shd = g.getImageData(0, 0, W, H).data;
    const bgc = document.createElement('canvas');
    bgc.width = W;
    bgc.height = H;
    const bgx = bgc.getContext('2d', { willReadFrequently: true });
    bgx.fillStyle = '#fff';
    bgx.fillRect(0, 0, W, H);
    bgx.drawImage(bare, -Math.round(r.x * scale), -Math.round(r.y * scale));
    const bg = bgx.getImageData(0, 0, W, H).data;
    // ink: where the object changes the background at all (faint text too),
    // i.e. leaves the range the background spans around that pixel (so the
    // background's own antialiasing at a slightly different offset isn't ink)
    const lo = new Uint8Array(W * H * 3), hi = new Uint8Array(W * H * 3);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
      let mn = 255, mx = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = Math.min(W - 1, Math.max(0, x + dx)), Y = Math.min(H - 1, Math.max(0, y + dy));
        const v = bg[(Y * W + X) * 4 + c];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      lo[(y * W + x) * 3 + c] = mn;
      hi[(y * W + x) * 3 + c] = mx;
    }
    const inkOf = (d) => {
      const m = new Uint8Array(W * H);
      for (let p = 0; p < W * H; p++) for (let c = 0; c < 3; c++) {
        const v = d[p * 4 + c];
        if (v < lo[p * 3 + c] - 6 || v > hi[p * 3 + c] + 6) { m[p] = 1; break; }
      }
      return m;
    };
    const ia = inkOf(sd), ib = inkOf(shd);
    const extent = (m) => {
      let x0 = W, x1 = -1, y0 = H, y1 = -1, n = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (m[y * W + x]) { n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      return { n, x0, x1, y0, y1 };
    };
    const ea = extent(ia), eb = extent(ib);
    // overlap of the two ink masks, each grown by a pixel
    const grow = (m) => {
      const o = new Uint8Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (m[y * W + x]) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < W && Y < H) o[Y * W + X] = 1; }
      return o;
    };
    const ga = grow(ia), gb = grow(ib);
    let covA = 0, covB = 0;
    for (let p = 0; p < W * H; p++) { if (ia[p] && gb[p]) covA++; if (ib[p] && ga[p]) covB++; }
    const inkCheck = { saved: ea.n, shown: eb.n, overlap: +Math.min(ea.n ? covA / ea.n : 1, eb.n ? covB / eb.n : 1).toFixed(3), edges: eb.n && ea.n ? Math.max(Math.abs(ea.x0 - eb.x0), Math.abs(ea.x1 - eb.x1), Math.abs(ea.y0 - eb.y0), Math.abs(ea.y1 - eb.y1)) : (ea.n || eb.n ? 1e9 : 0) };
    const a = blur(sd);
    const b = blur(shd);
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
    // the ink must agree too: about as much, in the same place, to the same edges
    const inkBad = inkCheck.shown > 30 && (inkCheck.saved < 0.85 * inkCheck.shown || inkCheck.saved > 1.15 * inkCheck.shown || inkCheck.overlap < 0.9 || inkCheck.edges > 3);
    // too faint to tell apart from blank: no verdict, unless the caller expects that
    const faint = inkCheck.shown <= 30 && !allowFaint;
    return { share: inkBad || faint ? 1 : bad / (W * H), faint, bad, ink, worst: Math.round(worst), shift, inkCheck, w: W, h: H, ...(dump ? { saved: saved.toDataURL(), shown: shown.toDataURL(), bare: bgc.toDataURL() } : {}) };
  }, [readFileSync(pdfPath).toString('base64'), i, r, scale, tol, !!dump, allowFaint]);
  if (dump) {
    for (const k of ['saved', 'shown', 'bare']) writeFileSync(`${dump}_${k}.png`, Buffer.from(res[k].split(',')[1], 'base64'));
    delete res.saved, delete res.shown, delete res.bare;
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

// The file through PDFKit / CoreGraphics (Preview's engine): every page must
// render, the strings must be in the given pages' text, and the pages in
// minInk must show at least that many ink pixels (1-based pages).
// The checker is compiled once per checkout into the test TMP.
export function pdfkitCheck(pdf, expect = {}, minInk = {}) {
  const src = new URL('./pdfkit_check.swift', import.meta.url).pathname;
  const hash = createHash('sha1').update(readFileSync(src)).digest('hex').slice(0, 8);
  const bin = `${TMP}pdfkit_check_${hash}`;
  if (!existsSync(bin)) execFileSync('swiftc', ['-O', src, '-o', bin], { stdio: 'pipe' });
  const res = JSON.parse(execFileSync(bin, [pdf], { maxBuffer: 64 * 1024 * 1024 }).toString());
  if (res.error) throw new Error(`${pdf}: ${res.error}`);
  const bad = res.pages.map((p, i) => (p.ok ? null : i + 1)).filter(Boolean);
  if (bad.length) throw new Error(`${pdf}: PDFKit failed to render page(s) ${bad}`);
  if (/error|invalid|failed/i.test(res.log)) throw new Error(`${pdf}: CoreGraphics complained: ${res.log.slice(0, 400)}`);
  // pages that must show ink (non-white pixels at 600 px on the long side)
  for (const [page, n] of Object.entries(minInk)) if (!(res.pages[page - 1].ink >= n)) throw new Error(`${pdf}: PDFKit renders page ${page} with ${res.pages[page - 1].ink} ink pixels, want ${n}`);
  for (const [page, words] of Object.entries(expect)) {
    const text = res.pages[page - 1].text.replace(/\s+/g, '');
    for (const w of words) if (!text.includes(w.replace(/\s+/g, ''))) throw new Error(`${pdf}: PDFKit's text of page ${page} lacks "${w}"`);
  }
  return res;
}
// Page `page` (1-based) of the file rendered by PDFKit / CoreGraphics
// (Preview's engine) at `dpi` to a PNG; compiled once per checkout like
// pdfkitCheck.
export function pdfkitRender(pdf, page, dpi, png) {
  const src = new URL('./pdfkit_render.swift', import.meta.url).pathname;
  const hash = createHash('sha1').update(readFileSync(src)).digest('hex').slice(0, 8);
  const bin = `${TMP}pdfkit_render_${hash}`;
  if (!existsSync(bin)) execFileSync('swiftc', ['-O', src, '-o', bin], { stdio: 'pipe' });
  execFileSync(bin, [pdf, String(page), String(dpi), png]);
  return png;
}
