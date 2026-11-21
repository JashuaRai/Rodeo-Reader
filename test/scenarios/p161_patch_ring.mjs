// An ink-only erase (a patch opaque exactly where the word's ink was, clear
// elsewhere) beside a rule, a stamp's edge, another line of text and a
// photograph, on white, light gray and cream scans and on a vector page: in
// pdf.js, Ghostscript, Poppler and PDFKit at 72, 144 and 288 dpi, against
// the untouched page, where paper was around the word: in pdf.js,
// Ghostscript and PDFKit nothing of it, nor the patch's outline, shows (no
// pixel over 4 levels after a 1 px blur), in Poppler no pixel over 48 (it
// draws each picture up to half a pixel from the others); the neighbours
// match within under a pixel (each pixel within the clean page's 3x3 range,
// give or take 40 levels: a separate picture is resampled a little apart);
// on the vector
// page at 100% the line of text beside the erase changes at no more than a
// few edge pixels.
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { gsRender, py, qpdfCheck } from '../pdfcheck.mjs';
import { pdfkitRender } from '../realtext.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const W = 330, H = 270, N = PDFName.of, rows = [224, 165, 107, 47];
const stem = TMP + 'p161_';

export default async ({ launch, OUT }) => {
  const art = await PDFDocument.create(), d = await PDFDocument.create();
  const fonts = async (doc) => [await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold)];
  const [f, b] = await fonts(art), [df, db] = await fonts(d);
  const photoBytes = readFileSync(new URL('../fixtures/photo_sign.jpg', import.meta.url));
  const line = (s, x, y, z = 12, font = 'F', color = '0 g') => `${color} BT /${font} ${z} Tf ${x} ${y} Td (${s}) Tj ET\n`;
  const width = f.widthOfTextAtSize('VOID', 12);
  // a page: paper, a rule under the word, a stamp right of it, a line of
  // text just below, a photo beside it; the word VOID in each row or not
  const content = (paper, word) => {
    let c = `${paper} 0 0 ${W} ${H} re f\n`;
    c += `0 g 32 ${rows[0] - 0.5} 140 .75 re f\n`;
    c += `0.68 0.11 0.13 rg ${36 + width + 0.25} ${rows[1] - 5} 39 24 re f ${paper} ${37.25 + width} ${rows[1] - 4} 37 22 re f\n` + line('PAID', 40 + width, rows[1] + 1, 12, 'B', '.68 .11 .13 rg');
    c += line('Adjacent line', 36, rows[2] + 9.5, 12, 'B');
    c += `q 55 0 0 42 ${36 + width + 0.25} ${rows[3] - 10} cm /P Do Q\n`;
    if (word) for (const y of rows) c += line('VOID', 36, y);
    return c;
  };
  const page = (doc, F, B, photo, c) => {
    const p = doc.addPage([W, H]);
    p.node.set(N('Resources'), doc.context.obj({ Font: { F: F.ref, B: B.ref }, XObject: { P: photo.ref } }));
    p.node.set(N('Contents'), doc.context.register(doc.context.flateStream(c)));
  };
  const papers = ['1 g', '0.91 g', '0.99 0.94 0.83 rg'], names = ['white scan', 'gray scan', 'cream scan', 'vector page'];
  const cases = papers.flatMap((p) => [[p, false], [p, true]]);
  const aphoto = await art.embedJpg(photoBytes);
  for (const [gray, word] of cases) page(art, f, b, aphoto, content(gray, word));
  const raw = stem + 'art.pdf';
  writeFileSync(raw, await art.save());
  // pages 1-6: those as 288 dpi scans; 7, 8: the white pair as vectors
  for (let i = 0; i < 6; i++) d.addPage([W, H]).drawImage(await d.embedPng(readFileSync(gsRender(raw, i + 1, 288, stem + `art-${i}.png`))), { x: 0, y: 0, width: W, height: H });
  const dphoto = await d.embedJpg(photoBytes);
  for (const word of [false, true]) page(d, df, db, dphoto, content('1 g', word));
  const src = stem + 'source.pdf';
  writeFileSync(src, await d.save());
  const t = await launch(src);
  // each VOID of pages 2, 4, 6 and 8 erased: a 4 px/unit patch of the clean
  // page's pixels where the page differs from it, clear elsewhere
  await t.eval(async ({ W, H, rows }) => {
    const { renderRegion } = await import('./js/pdfengine.js');
    const pages = window.__ls.doc.pages;
    for (const i of [0, 2, 4, 6]) for (const y of rows) {
      const edit = pages[i + 1], ref = pages[i];
      const rect = { x: 32, y: H - y - 14, w: 44, h: 19 }, scale = 4;
      const a = await renderRegion(edit.pdfPage, { scale, rect }), c = await renderRegion(ref.pdfPage, { scale, rect });
      const g = a.getContext('2d'), dim = [0, 0, a.width, a.height];
      const old = g.getImageData(...dim), clean = c.getContext('2d').getImageData(...dim), patch = g.createImageData(a.width, a.height);
      for (let j = 0; j < old.data.length; j += 4) if (old.data[j] !== clean.data[j] || old.data[j + 1] !== clean.data[j + 1] || old.data[j + 2] !== clean.data[j + 2]) patch.data.set(clean.data.subarray(j, j + 4), j);
      g.putImageData(patch, 0, 0);
      edit.layers = [...edit.layers, { ...rect, kind: 'patch', id: Math.random(), canvas: a }];
    }
  }, { W, H, rows });
  const out = OUT + 'p161_save.pdf';
  await t.save(out);
  qpdfCheck(out);
  const bad = [];
  for (const dpi of [72, 144, 288]) {
    {
      const name = (v, i) => stem + `${v}-${dpi}-${i}.png`;
      const js = await t.eval(async ([b64, s]) => {
        const { openPdf, renderRegion } = await import('./js/pdfengine.js');
        const pdf = await openPdf(Uint8Array.from(atob(b64), (x) => x.charCodeAt(0)));
        const pics = [];
        for (let i = 1; i <= pdf.numPages; i++) {
          const c = await renderRegion(await pdf.getPage(i), { scale: s });
          const a = new Uint8Array(await (await new Promise((r) => c.toBlob(r))).arrayBuffer());
          let str = '';
          for (const x of a) str += String.fromCharCode(x);
          pics.push(btoa(str));
        }
        await pdf.loadingTask.destroy();
        return pics;
      }, [readFileSync(out).toString('base64'), dpi / 72]);
      for (let i = 1; i <= 8; i++) {
        writeFileSync(name('pdfjs', i), Buffer.from(js[i - 1], 'base64'));
        gsRender(out, i, dpi, name('gs', i));
        execFileSync('pdftoppm', ['-f', String(i), '-l', String(i), '-r', String(dpi), '-singlefile', '-png', out, name('pop', i).slice(0, -4)]);
        pdfkitRender(out, i, dpi, name('pdfkit', i));
      }
      // per renderer and pair (clean page, edited page): for the word's area
      // and the neighbours' area of each row, [max difference, pixels over
      // 48, max after a 1 px box blur, pixels over 48 and over 4 after it,
      // pixels outside the clean page's 3x3 range by more than 40, by how much]
      const report = py(`from PIL import Image,ImageFilter
import numpy as np,sys,json
stem,dpi,h,rows=sys.argv[1:];s=int(dpi)/72;h=int(h);out={}
def load(v,n,blur=False):
 im=Image.open(f"{stem}{v}-{dpi}-{n}.png").convert("RGB")
 return np.asarray(im.filter(ImageFilter.BoxBlur(1)) if blur else im).astype(int)
for v in ('pdfjs','gs','pop','pdfkit'):
 for i in (1,3,5,7):
  dd=[]
  for blur in (False,True):
   a,b=load(v,i,blur),load(v,i+1,blur);hh=min(a.shape[0],b.shape[0]);ww=min(a.shape[1],b.shape[1])
   a,b=a[:hh,:ww],b[:hh,:ww]
   dd.append(np.abs(a-b).max(axis=2))
  # (outside the clean page's 3x3 range by more than 40: not an edge moved
  # by under a pixel, nor a picture resampled a little apart, but something
  # new or gone)
  p=np.pad(a,((1,1),(1,1),(0,0)),mode='edge')
  sh=[p[1+dy:1+dy+hh,1+dx:1+dx+ww] for dy in (-1,0,1) for dx in (-1,0,1)]
  lo,hi=np.min(sh,axis=0),np.max(sh,axis=0)
  dd.append(np.maximum(lo-40-b,b-hi-40).max(axis=2))
  res=[]
  for y in json.loads(rows):
   for x0,x1 in ((30,63.5),(64.5,125)):
    r,rb,rr=(d[int((h-y-16)*s):int((h-y+8)*s),int(x0*s):int(x1*s)] for d in dd)
    res.append([int(r.max()),int((r>48).sum()),int(rb.max()),int((rb>48).sum()),int((rb>4).sum()),int((rr>0).sum()),int(rr.max())])
  out[f"{v}-{i}"]=res
print(json.dumps(out))`, stem, String(dpi), String(H), JSON.stringify(rows));
      console.log(dpi, JSON.stringify(report));
      for (const [key, res] of Object.entries(report)) {
        const [v, i] = key.split('-'), what = `${v} ${dpi} dpi, ${names[(i - 1) / 2]}`;
        // [word, neighbours] of each row: [max, over 48, blurred max,
        // blurred over 48, blurred over 4, outside the 3x3 range, by how much]
        const row = (r) => [res[2 * r], res[2 * r + 1]];
        if (i !== '7') {
          // nothing of the erased word, nor the patch's outline, where only
          // paper was around it (the stamp's and the photo's rows: their
          // word areas)
          for (const r of [1, 3]) {
            const [a] = row(r);
            if (v === 'pop' ? a[1] : a[4]) bad.push(`${what}: ${v === 'pop' ? a[1] + ' pixels over 48' : a[4] + ' pixels over 4 (blurred, max ' + a[2] + ')'} where the erased word was (row ${r})`);
          }
          // the rule, the stamp, the line of text, the photo: as on the
          // untouched page, every pixel within the range of the clean
          // page's pixels around it (an edge moved by under a pixel)
          for (const [r, name] of ['rule', 'stamp', 'text line', 'photo'].entries()) for (const a of row(r)) if (a[5]) bad.push(`${what}: the ${name} row has ${a[5]} pixels unlike the page around them (by up to ${a[6]})`);
        } else {
          // the vector page at 100%: the line of text beside the erase
          // neither thicker nor thinner (a few edge pixels: where the j of
          // "Adjacent" runs into the erased word, the erase redraws it)
          const [w, n] = row(2);
          if (dpi === 72 && w[1] + n[1] > 8) bad.push(`${what}: the text line beside the erase changed at ${w[1] + n[1]} pixels`);
        }
      }
    }
  }
  console.log(bad.join('\n') || 'nothing erased shows, the neighbours as they were, in four viewers at three sizes');
  assert(!bad.length, bad.length + ' check(s) failed');
  assert(!t.errors().length, t.errors().join('\n'));
};
