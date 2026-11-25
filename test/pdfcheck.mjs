import { fileURLToPath } from 'node:url';
// Checks on saved PDFs: qpdf, Ghostscript renders, pdftotext and pikepdf (test venv).
import { execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync } from 'node:fs';
const root = fileURLToPath(new URL('..', import.meta.url));
const PY = root + 'test/.venv/bin/python';

export function qpdfCheck(pdf) {
  try {
    execFileSync('qpdf', ['--check', pdf], { stdio: 'pipe' });
  } catch (e) {
    throw new Error(`qpdf --check ${pdf}:\n${e.stdout}${e.stderr}`);
  }
}
export const pdftext = (pdf) => execFileSync('pdftotext', ['-layout', pdf, '-']).toString();
// Run Python with pikepdf/PIL/numpy; the script prints JSON.
export const py = (code, ...args) => JSON.parse(execFileSync(PY, ['-c', code, ...args]).toString());

// Page `page` (1-based) rendered by Ghostscript to a PNG.
export function gsRender(pdf, page, dpi, png) {
  execFileSync('gs', ['-q', '-sDEVICE=png16m', `-r${dpi}`, `-dFirstPage=${page}`, `-dLastPage=${page}`, '-o', png, pdf]);
  return png;
}
// RGB of pixels [[x, y], ...] in a PNG.
export const pixels = (png, pts) =>
  py('import sys,json;from PIL import Image;im=Image.open(sys.argv[1]).convert("RGB");print(json.dumps([im.getpixel(tuple(p)) for p in json.loads(sys.argv[2])]))', png, JSON.stringify(pts));
// Share of pixels whose channels differ by more than `tol`, ignoring rectangles
// [x, y, w, h] in pixels. Both are blurred a little first, so antialiasing
// differences between pdf.js and Ghostscript don't count, only what is shown.
export const diffShare = (a, b, tol = 64, ignore = []) =>
  py(`import sys,json,numpy as np;from PIL import Image,ImageFilter
ld=lambda f:np.asarray(Image.open(f).convert("RGB").filter(ImageFilter.BoxBlur(1))).astype(int)
a=ld(sys.argv[1]);b=ld(sys.argv[2])
h=min(a.shape[0],b.shape[0]);w=min(a.shape[1],b.shape[1]);d=(np.abs(a[:h,:w]-b[:h,:w]).max(axis=2)>int(sys.argv[3]))
for x,y,rw,rh in json.loads(sys.argv[4]): d[max(0,y):y+rh,max(0,x):x+rw]=False
print(json.dumps([float(d.mean()), abs(a.shape[0]-b.shape[0])+abs(a.shape[1]-b.shape[1])]))`, a, b, String(tol), JSON.stringify(ignore));

// The app's composite of page `i` at `scale` px/unit, saved as a PNG.
export async function appRender(t, i, scale, png) {
  const b64 = await t.eval(async ([i, s]) => {
    const { renderComposite } = await import('./js/render.js');
    const c = await renderComposite(window.__ls.doc.pages[i], s);
    const blob = await (c.convertToBlob ? c.convertToBlob() : new Promise((r) => c.toBlob(r)));
    const u = new Uint8Array(await blob.arrayBuffer());
    let s2 = '';
    for (const x of u) s2 += String.fromCharCode(x);
    return btoa(s2);
  }, [i, scale]);
  writeFileSync(png, Buffer.from(b64, 'base64'));
  return png;
}

// Paint opaque `color` patches ({x, y, w, h} in units) on page `i`, the way an erase does.
export const addPatches = (t, i, rects, color = '#fff') =>
  t.eval(async ([i, rects, color]) => {
    const p = window.__ls.doc.pages[i];
    const ls = rects.map((r) => {
      const c = document.createElement('canvas');
      c.width = Math.round(r.w * 4);
      c.height = Math.round(r.h * 4);
      const g = c.getContext('2d');
      g.fillStyle = color;
      g.fillRect(0, 0, c.width, c.height);
      return { kind: 'patch', id: Math.random(), ...r, canvas: c };
    });
    p.layers = [...p.layers, ...ls];
  }, [i, rects, color]);

// Page content must use valid names ("//Name" is two names, the first empty).
export function cleanNames(pdf) {
  const bad = py(`import sys,json,re,pikepdf
p=pikepdf.open(sys.argv[1]);bad=[]
for i,pg in enumerate(p.pages):
  c=pg.obj.get('/Contents')
  cs=[] if c is None else c if isinstance(c,pikepdf.Array) else [c]
  if any(re.search(rb'(^|[\\s\\]])//', c.read_bytes()) for c in cs): bad.append(i+1)
print(json.dumps(bad))`, pdf);
  if (bad.length) throw new Error(`invalid "//" names in page content of ${pdf}, page(s) ${bad}`);
}

// Append pages `indexes` of the PDF at `path` as a new source, the way
// Insert Pages from File does (a new source key even for a file already open).
export const addSource = (t, path, indexes = [0]) =>
  t.eval(async ([b64, indexes]) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const { openPdf } = await import('./js/pdfengine.js');
    const { Page } = await import('./js/model.js');
    const pdf = await openPdf(bytes);
    const d = window.__ls.doc;
    const key = 'added' + d.sources.length;
    d.sources.push({ key, bytes, pdf });
    for (const i of indexes) {
      const pp = await pdf.getPage(i + 1);
      const vp = pp.getViewport({ scale: 1 });
      const page = new Page({ source: { type: 'pdf', pdf, key, bytes }, index: i, width: vp.width, height: vp.height });
      page.pdfPage = pp;
      d.pages = [...d.pages, page];
    }
  }, [readFileSync(path).toString('base64'), indexes]);

// Show page `i` of the open document a second time, at the end (same source page).
export const repeatPage = (t, i) =>
  t.eval((i) => {
    const d = window.__ls.doc, p = d.pages[i];
    d.pages = [...d.pages, Object.assign(Object.create(Object.getPrototypeOf(p)), p, { layers: [], objects: [], _pristine: null })];
  }, i);
