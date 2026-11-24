// One digit, then one word, changed on a poor scan (the user's report on e8d040f: a fax's two lines came
// back as blurred grey type, the recognizer's misreadings in them). post_scan_fax.pdf: a two-line block
// as 1-bit, as 8-bit gray and as a JPEG of the same 1-bit picture, on a soft gray scan, and on a
// standard-resolution fax (204 x 98 dpi, whose blur was made by drawing it smoothly).
//  - the open editor: no blur, black on 1-bit print, as dark as the scan's ink on the soft one
//  - Done: every pixel outside the changed digit's cell is the scan's, in the session, in the saved file
//    (Poppler, at the scan's own resolution) and in that file reopened
//  - the new digit is of its scan: stroke width within 25% of the range its line's other digits have,
//    darkness within 12 levels (1-bit) or 20 (soft), the share of grey in its edges within 0.15 of
//    theirs, as tall and as low as they are to 1.3 px, as ragged (steps per ink) to 35%
//  - a word of another width: what comes after it on the line is its own ink, moved by whole pixels
//    (1-bit: the same pixels), whatever it was read as; what was in front stays; Undo: the original
import { execFileSync } from 'node:child_process';
import { py } from '../pdfcheck.mjs';
const FILE = 'test/fixtures/post_scan_fax.pdf';
const GRID = [[200, 200], [200, 200], [200, 200], [200, 200], [204, 98]];
const BITS = [1, 1, 1, 0, 1];
const png = (pdf, page, out) => (execFileSync('pdftoppm', ['-rx', String(GRID[page][0]), '-ry', String(GRID[page][1]), '-f', String(page + 1), '-l', String(page + 1), '-singlefile', '-png', '-aa', 'no', '-aaVector', 'no', pdf, out]), out + '.png');
// a, b: pictures; box (pt, and a ring round it): [bounding box of what differs (pt), differing pixels
// outside box and ring, pixels that went from ink to paper or back outside box]. (Poppler draws the
// patch's own ring of the scan again, half a pixel off: the same ink, other greys at its edge.)
const PY = `import sys,json,numpy as np
from PIL import Image
rx,ry=float(sys.argv[3]),float(sys.argv[4])
load=lambda f:np.asarray(Image.open(f).convert('L')).astype(int)
a,b=load(sys.argv[1]),load(sys.argv[2])
arg=json.loads(sys.argv[5])
`;
const differ = (a, b, page, box) => py(PY + `d=np.abs(a-b)>0;ys,xs=np.nonzero(d)
bb=[float(xs.min()*72/rx),float(ys.min()*72/ry),float((xs.max()+1)*72/rx),float((ys.max()+1)*72/ry)] if len(xs) else None
cut=lambda m,p:m.__setitem__((slice(max(0,int((arg[1]-p)*ry/72)),int((arg[3]+p)*ry/72)+1),slice(max(0,int((arg[0]-p)*rx/72)),int((arg[2]+p)*rx/72)+1)),False)
far=np.abs(a-b)>110;cut(far,0);cut(d,arg[4] if len(arg)>4 else 0)
print(json.dumps([bb,int(d.sum()),int(far.sum())]))`, a, b, String(GRID[page][0]), String(GRID[page][1]), JSON.stringify(box));
// each digit's cell (pt): { stroke, dark, grey, top, bottom, steps }, a: the picture before, b: after (the last cell's)
const digits = (a, b, page, cells) => py(PY + `out=[]
for k,(x0,y0,x1,y1) in enumerate(arg):
  im=b if k==len(arg)-1 else a
  c=im[int(y0*ry/72):int(np.ceil(y1*ry/72)),int(round(x0*rx/72)):int(round(x1*rx/72))]
  p=np.median(im);dk=np.sort(c.ravel())[:max(3,int(.12*c.size))].mean();mid=(p+dk)/2;ink=c<=mid
  if ink.sum()<4: out.append(None);continue
  st=int((ink[1:]!=ink[:-1]).sum()+(ink[:,1:]!=ink[:,:-1]).sum());n=int(ink.sum())
  grey=((c>dk+.3*(p-dk))&(c<p-.3*(p-dk))).sum()
  ys=np.nonzero(ink.any(axis=1))[0]
  v=np.sort(c[ink])
  out.append(dict(stroke=2*n/st,dark=float(v[:max(1,int(.4*len(v)))].mean()),grey=float(grey/max(1,st)),top=int(ys.min()),bottom=int(ys.max()),steps=st/n))
print(json.dumps(out))`, a, b, String(GRID[page][0]), String(GRID[page][1]), JSON.stringify(cells));
// is the ink of the page as opened, in a box, on the page now, moved along by whole pixels? [shift,
// pixels that differ there, ink pixels] (the best; both at the scan's resolution)
const shifted = (t, box, scale) => t.eval(([b, s]) => {
  const A = window.__pics.base, B = window.__pic, on = (P, x, y) => ((P.d[y * P.w + x] & 255) < 128 ? 1 : 0);
  const [x0, y0, x1, y1] = b.map((v) => Math.round(v * s));
  let best = null, ink = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) ink += on(A, x, y);
  for (let k = -60; k <= 60; k++) {
    let n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) n += on(A, x, y) !== on(B, x + k, y);
    if (!best || n < best[1]) best = [k, n];
  }
  return [...best, ink];
}, [box, scale]);

export default async ({ launch, OUT }) => {
  const fails = [];
  let n = 0;
  const check = (what, ok, got) => { n++; console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${JSON.stringify(got)}`); if (!ok) fails.push(`${what}: ${JSON.stringify(got)}`); };
  const hash = (t, page, scale) => t.eval(async ([i, s]) => {
    const { renderComposite } = await import('./js/render.js');
    const c = await renderComposite(window.__ls.doc.pages[i], s), d = new Uint32Array(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.buffer);
    let h = 0;
    for (let k = 0; k < d.length; k++) h = (Math.imul(h, 31) + d[k]) | 0;
    window.__pic = { w: c.width, h: c.height, d };
    return h;
  }, [page, scale]);
  const keep = (t, name) => t.eval((name) => { (window.__pics ||= {})[name] = window.__pic; }, name);
  // pixels of the picture last taken that differ from a kept one outside box (pt)
  const off = (t, name, box, scale) => t.eval(([name, b, s]) => {
    const A = window.__pics[name], B = window.__pic;
    let n = 0;
    for (let y = 0; y < A.h; y++) for (let x = 0; x < A.w; x++) if (A.d[y * A.w + x] !== B.d[y * A.w + x] && !(x >= b[0] * s - 1 && x <= b[2] * s && y >= b[1] * s - 1 && y <= b[3] * s)) n++;
    return n;
  }, [name, box, scale]);
  const pages = process.env.LP_PAGE ? [+process.env.LP_PAGE] : [0, 1, 2, 3, 4];
  for (const page of pages) {
    const W = `page ${page + 1}`, scale = GRID[page][0] / 72;
    const base = png(FILE, page, `${OUT}p456_base_${page}`);
    const t = await launch(FILE);
    await t.eval((i) => window.__ls.scrollToPage(window.__ls.doc.pages[i], false), page);
    await t.tool('text');
    await t.eval(async (i) => { const j = window.__lsOcr.start([window.__ls.doc.pages[i]]); await j.promise; }, page);
    await hash(t, page, scale);
    await keep(t, 'base');
    const open = async (re) => {
      const at = await t.eval(([i, re]) => { const p = window.__ls.doc.pages[i], o = p.objects.find((o) => o.kind === 'text' && o.lines.some((l) => new RegExp(re).test(l.runs.map((r) => r.text).join('')))), L = o || p.ocr.lines.find((l) => new RegExp(re).test(l.text)); return [L.x + 14, o ? L.y + L.h * 0.75 : L.y + L.h / 2]; }, [page, re]);
      await t.click(page, ...at);
      await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 15000, polling: 50 });
    };
    const done = async () => { await t.key('Escape'); await t.win.waitForFunction(() => !window.__ls.pending, null, { polling: 20 }); };

    // 1. the digit
    await open('review at');
    const ed = await t.eval(() => {
      const o = window.__ls.editor.active.obj, e = document.querySelector('.text-editor');
      const lum = (s) => { const c = s.match(/\d+/g).map(Number); return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]; };
      return { filter: getComputedStyle(e).filter, lum: [...e.querySelectorAll('span')].map((s) => Math.round(lum(getComputedStyle(s).color))), soft: o.softness, bilevel: o.bilevel, texture: o.texture, text: e.textContent };
    });
    check(`${W}: the open editor is sharp and as dark as the ink`, ed.filter === 'none' && ed.lum.every((v) => v <= (BITS[page] ? 10 : 75)), ed);
    check(`${W}: the blur is the scan's`, BITS[page] ? ed.soft === 0 && ed.bilevel > 0 && !ed.texture : ed.soft > 0.2 && ed.soft < 0.7 && !ed.bilevel, ed);
    if (!(await t.selectText('10:45'))) throw new Error(`${W}: no 10:45 in ` + ed.text);
    await t.type('10:48');
    await done();
    // the digits' cells, from the line's ink as the app has it (the changed one last)
    const cells = await t.eval((i) => {
      const o = window.__ls.doc.pages[i].objects.find((o) => o.kind === 'text'), L = o.scan?.lines.find((l) => l?.some((w) => w.t === '10:45')), y = o.lines.length > 1 ? o.y + o.h / 2 : o.y, h = o.lines.length > 1 ? o.h / 2 : o.h;
      if (!L?.[0].ch) return null;
      const out = [];
      for (const w of L) [...w.t].forEach((c, k) => /\d/.test(c) && out.push([Math.max(w.ch[k], k ? -1e9 : w.p[0] - 1), y - 0.5, Math.min(w.ch[k + 1], w.p[0] + 100), y + h + 0.5]));
      return out;
    }, page);
    if (!cells) { check(`${W}: its letters are told apart`, false, await t.eval((i) => window.__ls.doc.pages[i].objects.map((o) => o.scan?.lines.map((l) => !!l)), page)); await t.close(); continue; }
    const cell = cells.at(-1);
    cell[2] = Math.min(cell[2], cell[0] + 5.5);
    const m = BITS[page] ? 0.4 : 1.2, box = [cell[0] - m, cell[1] - 1, cell[2] + m, cell[3] + 1]; // (a soft digit's edge)
    await hash(t, page, scale);
    check(`${W}: in the session nothing outside the digit changed`, (await off(t, 'base', box, scale)) === 0, await off(t, 'base', box, scale));
    await keep(t, 'edited');
    const f = `${OUT}p456_${page}.pdf`;
    await t.eval((f) => window.__ls.writeDoc(f), f);
    const now = png(f, page, `${OUT}p456_now_${page}`);
    const [bb, n1, n0] = differ(base, now, page, [...box, 3.5]);
    check(`${W}: saved, nothing outside the digit changed`, n1 === 0 && n0 === 0 && !!bb, { n1, n0, bb, box });
    const D = digits(base, now, page, cells).filter(Boolean), x = D.pop(), R = (k) => [Math.min(...D.map((d) => d[k])), Math.max(...D.map((d) => d[k]))], like = (k, lo, hi) => x[k] >= lo && x[k] <= hi;
    const S = R('stroke'), G = R('grey'), K = R('dark'), P = R('steps'), mean = (k) => D.reduce((v, d) => v + d[k], 0) / D.length;
    check(`${W}: its stroke width`, like('stroke', S[0] * 0.75, S[1] * 1.25), { got: x.stroke, theirs: S });
    check(`${W}: its darkness`, like('dark', K[0] - (BITS[page] ? 12 : 20), K[1] + (BITS[page] ? 12 : 20)), { got: x.dark, theirs: K });
    check(`${W}: its edges`, like('grey', G[0] - 0.15, G[1] + 0.15), { got: x.grey, theirs: G });
    check(`${W}: its raggedness`, like('steps', P[0] * 0.65, P[1] * 1.35), { got: x.steps, theirs: P });
    check(`${W}: its height and place`, Math.abs(x.top - mean('top')) <= 1.3 + 1 && Math.abs(x.bottom - mean('bottom')) <= 1.3 + 1 && Math.abs(x.bottom - x.top - mean('bottom') + mean('top')) <= 1.3, { got: [x.top, x.bottom], theirs: [mean('top'), mean('bottom')] });

    // 2. a word of another width, in the other line
    await t.eval(() => window.__ls.commands.undo());
    await hash(t, page, scale);
    check(`${W}: undone, the original`, (await off(t, 'base', [0, 0, 0, 0], scale)) === 0, 0);
    const line = await t.eval((i) => { const l = window.__ls.doc.pages[i].ocr.lines.find((l) => /trainee/.test(l.text)), w = (re) => l.words.find((w) => re.test(w.text)); return { y: l.y, h: l.h, a: w(/^morning/).x, b: w(/^session/).x, e: l.x + l.w }; }, page);
    await open('trainee');
    if (!(await t.selectText('morning'))) throw new Error(`${W}: no "morning"`);
    await t.type('early');
    await done();
    const g = `${OUT}p456_word_${page}.pdf`;
    await t.eval((f) => window.__ls.writeDoc(f), g);
    const word = png(g, page, `${OUT}p456_word_${page}`);
    const [, n2, n20] = differ(base, word, page, [line.a - 0.6, line.y - 2, line.e + 6, line.y + line.h + 4, 3.5]);
    check(`${W}: a word changed: nothing in front of it, nor any other line`, n2 === 0 && n20 === 0, [n2, n20]);
    await hash(t, page, scale);
    const [s, bad, ink] = await shifted(t, [line.b + 0.4, line.y, line.e - 0.5, line.y + line.h], scale);
    check(`${W}: the words after it are their own ink, moved`, s < -5 && bad <= [0, 0, 0, 0.06, 0.012][page] * ink, { s, bad, ink });
    await t.eval(() => window.__ls.commands.undo());
    await hash(t, page, scale);
    check(`${W}: undone again`, (await off(t, 'base', [0, 0, 0, 0], scale)) === 0, 0);
    let logs = t.logs.filter((l) => /pageerror/.test(l));
    check(`${W}: nothing thrown`, !logs.length, logs.slice(0, 2));
    await t.close();

    // 3. the saved file, reopened
    const u = await launch(f);
    await u.eval((i) => window.__ls.scrollToPage(window.__ls.doc.pages[i], false), page);
    await u.idle(400);
    await hash(u, page, scale);
    const px = await u.eval(() => [window.__pic.w, window.__pic.h]);
    await u.eval((s) => { const d = window.__pic.d, c = new OffscreenCanvas(window.__pic.w, window.__pic.h); c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(d.buffer), c.width, c.height), 0, 0); return c.convertToBlob().then((b) => b.arrayBuffer()).then((b) => { window.__png = [...new Uint8Array(b)]; }); });
    const { writeFileSync } = await import('node:fs');
    writeFileSync(`${OUT}p456_re_${page}.png`, Buffer.from(await u.eval(() => window.__png)));
    await u.close();
    const v = await launch(FILE);
    await v.eval((i) => window.__ls.scrollToPage(window.__ls.doc.pages[i], false), page);
    await v.idle(400);
    await hash(v, page, scale);
    await v.eval(() => { const c = new OffscreenCanvas(window.__pic.w, window.__pic.h); c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(window.__pic.d.buffer), c.width, c.height), 0, 0); return c.convertToBlob().then((b) => b.arrayBuffer()).then((b) => { window.__png = [...new Uint8Array(b)]; }); });
    writeFileSync(`${OUT}p456_re0_${page}.png`, Buffer.from(await v.eval(() => window.__png)));
    await v.close();
    const keepGrid = GRID[page];
    GRID[page] = [keepGrid[0], keepGrid[0]]; // (the app's own picture: one resolution)
    const [, n3] = differ(`${OUT}p456_re0_${page}.png`, `${OUT}p456_re_${page}.png`, page, box);
    const D2 = digits(`${OUT}p456_re0_${page}.png`, `${OUT}p456_re_${page}.png`, page, cells).filter(Boolean), y = D2.pop();
    GRID[page] = keepGrid;
    check(`${W}: reopened, nothing outside the digit changed`, n3 === 0, { n3, px });
    const r2 = (k) => [Math.min(...D2.map((d) => d[k])), Math.max(...D2.map((d) => d[k]))];
    check(`${W}: reopened, the digit like its neighbours`, y.stroke > r2('stroke')[0] * 0.75 && y.stroke < r2('stroke')[1] * 1.25 && Math.abs(y.dark - mean('dark')) < 25 && y.grey < r2('grey')[1] + 0.15, { y, stroke: r2('stroke'), grey: r2('grey') });
  }
  console.log(`${n} checks, ${fails.length} failed`);
  if (fails.length) throw new Error(fails.join('\n'));
};
