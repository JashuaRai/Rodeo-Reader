// Save rules for OCR text: erased ink never survives (exporter's ink rule), a
// /Contents array shared by two pages isn't written through, flattened and
// raster-fallback pages keep the file's own text (carried over) and OCR's, the
// exporter's own coordinate transform is used (/UserUnit), characters past the BMP
// round-trip, and a damaged content stream can't move the layer.
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { py, qpdfCheck } from '../pdfcheck.mjs';
const root = new URL('../..', import.meta.url).pathname;
const words = (pdf, page) => [...execFileSync('pdftotext', ['-bbox', '-f', String(page), '-l', String(page), pdf, '-']).toString()
  .matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</g)].map((m) => ({ x: +m[1], y: +m[2], w: m[3] - m[1], h: m[4] - m[2], text: m[5] }));
const near = (a, b, d = 6) => Math.abs(a.x + a.w / 2 - (b.x + b.w / 2)) < d && Math.abs(a.y + a.h / 2 - (b.y + b.h / 2)) < d;
// synthetic fixtures from the suite (pikepdf)
const make = (name, code) => {
  const f = `${TMP}${name}.pdf`;
  py(`import sys,json,pikepdf
src=pikepdf.open(sys.argv[1]); out=pikepdf.new()
${code}
out.save(sys.argv[2]); print(json.dumps(1))`, root + 'test/fixtures/ocr_suite.pdf', f);
  return f;
};

export default async ({ launch }) => {
  // 1. ink-only erasure: a patch over exactly the dark pixels of one word
  let t = await launch('test/fixtures/ocr_suite.pdf');
  await t.eval(async () => (await window.__lsOcr.start([window.__ls.doc.pages[0]])).promise);
  const target = await t.eval(async () => {
    const p = window.__ls.doc.pages[0], ln = p.ocr.lines[4], w = ln.words[2];
    const { renderComposite } = await import('./js/render.js');
    const { makeCanvas } = await import('./js/raster.js');
    const s = 3, c = await renderComposite(p, s, { objects: false });
    const x0 = Math.floor((w.x - 1) * s), y0 = Math.floor((w.y - 1) * s), W = Math.ceil((w.w + 2) * s), H = Math.ceil((w.h + 2) * s);
    const src = c.getContext('2d').getImageData(x0, y0, W, H);
    const patch = makeCanvas(W, H), g = patch.getContext('2d'), out = g.createImageData(W, H);
    let n = 0;
    for (let i = 0; i < src.data.length; i += 4) if (src.data[i] < 225) { out.data[i] = out.data[i + 1] = out.data[i + 2] = 238; out.data[i + 3] = 255; n++; }
    g.putImageData(out, 0, 0);
    const ctx = window.__ls.features;
    await ctx.mutate(() => {
      ctx.history().push();
      p.layers = [...p.layers, { kind: 'patch', id: 1e9, x: x0 / s, y: y0 / s, w: W / s, h: H / s, canvas: patch }];
      ctx.refresh(p);
    });
    return { text: w.text, x: w.x, y: w.y, w: w.w, h: w.h, inkPx: n, neighbours: [ln.words[1].text, ln.words[3].text] };
  });
  await t.idle(300);
  const v = await t.eval(() => window.__ls.doc.pages[0].ocr.lines[4].words.map((w) => w.text));
  console.log(`erased the ${target.inkPx} ink pixels of "${target.text}"; line now:`, v.join(' '));
  if (v.includes(target.text)) throw new Error('page.ocr kept the erased word');
  const out1 = `${TMP}p157_erased.pdf`;
  await t.save(out1);
  const w1 = words(out1, 1);
  if (w1.some((w) => w.text === target.text && near(w, target))) throw new Error('erased word saved');
  for (const n of target.neighbours) if (!w1.some((w) => w.text === n)) throw new Error(`neighbour "${n}" lost`);
  await t.close();

  // 4. two pages sharing one indirect /Contents array; 12. a stream that leaves a
  // translation and an unmatched q behind
  const shared = make('p157_shared', `
p=src.pages[0]
out.pages.append(p); out.pages.append(p)
arr=out.make_indirect(pikepdf.Array([out.make_stream(out.pages[0].Contents.read_bytes() if not isinstance(out.pages[0].Contents, pikepdf.Array) else b''.join(c.read_bytes() for c in out.pages[0].Contents))]))
out.pages[0].Contents=arr; out.pages[1].Contents=arr
q=src.pages[0]; out.pages.append(q)
c=b''.join(x.read_bytes() for x in q.Contents) if isinstance(q.Contents, pikepdf.Array) else q.Contents.read_bytes()
out.pages[2].Contents=out.make_stream(c+b'\\n1 0 0 1 100 100 cm q\\n')`);
  t = await launch(shared);
  const ocr = await t.eval(async () => {
    const ps = window.__ls.doc.pages;
    await window.__lsOcr.start([ps[0], ps[2]]).promise;
    return [ps[0].ocr.lines.flatMap((l) => l.words), ps[2].ocr.lines.flatMap((l) => l.words)];
  });
  const out2 = `${TMP}p157_shared.pdf`;
  await t.save(out2);
  qpdfCheck(out2);
  const [a, b, c] = [1, 2, 3].map((p) => words(out2, p));
  console.log(`shared contents: page 1 ${a.length} words (OCR ${ocr[0].length}), page 2 ${b.length} (none OCR'd)`);
  if (a.length !== ocr[0].length || b.length) throw new Error("OCR written through a shared /Contents onto the other page");
  let worst = 0;
  for (const w of ocr[1]) {
    const hit = c.find((x) => x.text === w.text && near(x, w, 8));
    if (!hit) throw new Error(`damaged stream page: "${w.text}" not where OCR read it`);
    worst = Math.max(worst, Math.abs(hit.x - w.x));
  }
  console.log(`damaged stream page: ${ocr[1].length} words in place, worst x error ${worst.toFixed(2)} pt`);
  await t.close();

  // 9. /UserUnit 2, and a character past the BMP
  const uu = make('p157_userunit', `out.pages.append(src.pages[0]); out.pages[0].obj.UserUnit=2`);
  t = await launch(uu);
  const want = await t.eval(async () => {
    const p = window.__ls.doc.pages[0];
    p.ocr = { lines: [{ text: '𠮷野家 Zoë', x: 40, y: 100, w: 120, h: 10, quad: [40, 100, 160, 100, 160, 110, 40, 110], words: [{ text: '𠮷野家', x: 40, y: 100, w: 40, h: 10 }, { text: 'Zoë', x: 100, y: 100, w: 30, h: 10 }] }], source: 'test' };
    const { baseViewport } = await import('./js/pdfengine.js');
    return { units: [p.width, p.height], pdf: baseViewport(p.pdfPage).convertToPdfPoint(40, 108) }; // baseline start
  });
  const out3 = `${TMP}p157_userunit.pdf`;
  await t.save(out3);
  const got = await t.eval(async (f) => {
    const { openPdf } = await import('./js/pdfengine.js');
    const pdf = await openPdf(new Uint8Array((await window.host.loadFile(f)).bytes));
    const it = (await (await pdf.getPage(1)).getTextContent()).items.filter((i) => i.str.trim());
    return it.map((i) => ({ s: i.str, e: i.transform[4], f: i.transform[5] }));
  }, out3);
  console.log('UserUnit page', want.units, 'want baseline at', want.pdf.map((v) => v.toFixed(1)), 'got', JSON.stringify(got));
  const first = got.find((g) => g.s.includes('𠮷'));
  if (!first || Math.abs(first.e - want.pdf[0]) > 0.5 || Math.abs(first.f - want.pdf[1]) > 0.5) throw new Error('UserUnit page: OCR not where the exporter maps it');
  if (!execFileSync('pdftotext', [out3, '-']).toString().includes('𠮷野家')) throw new Error('supplementary character lost');
  await t.close();

  // 8. flattened export, and the raster fallback for a source pdf-lib can't copy
  //    (encrypted): the page's own text comes over, minus what was erased; with
  //    Redo, the new OCR instead of the old layer, never nothing
  const enc = `${TMP}p157_encrypted.pdf`;
  py(`import sys,json,pikepdf
p=pikepdf.open(sys.argv[1]); p.save(sys.argv[2], encryption=pikepdf.Encryption(owner='owner', user='', R=4)); print(json.dumps(1))`, root + 'test/fixtures/scanned_ocr.pdf', enc);
  const orig = words(root + 'test/fixtures/scanned_ocr.pdf', 1);
  for (const [file, label] of [[root + 'test/fixtures/scanned_ocr.pdf', 'flattened'], [enc, 'encrypted source']]) {
    t = await launch(file);
    const out4 = `${TMP}p157_${label.replace(' ', '_')}.pdf`;
    await t.save(out4, label === 'flattened');
    const kept = words(out4, 1);
    // erase a word of the file's own layer, then save again
    const gone = orig[10];
    await t.eval(async (w) => {
      const p = window.__ls.doc.pages[0], ctx = window.__ls.features;
      const { makeCanvas } = await import('./js/raster.js');
      const c = makeCanvas(Math.ceil((w.w + 4) * 3), Math.ceil((w.h + 4) * 3)), g = c.getContext('2d');
      g.fillStyle = '#f4f0e4'; g.fillRect(0, 0, c.width, c.height);
      await ctx.mutate(() => { ctx.history().push(); p.layers = [...p.layers, { kind: 'patch', id: 1e9, x: w.x - 2, y: w.y - 2, w: w.w + 4, h: w.h + 4, canvas: c }]; ctx.refresh(p); });
    }, gone);
    await t.save(out4, label === 'flattened');
    const after = words(out4, 1);
    await t.eval(async () => { await window.__lsOcr.start(window.__ls.doc.pages, { redo: true }).promise; });
    const ocrN = await t.eval(() => window.__ls.doc.pages[0].ocr.lines.reduce((k, l) => k + l.words.length, 0));
    await t.save(out4, label === 'flattened');
    const redone = words(out4, 1);
    console.log(`${label}: file's layer ${orig.length} words -> saved ${kept.length}; "${gone.text}" erased -> ${after.length}; after Redo (OCR ${ocrN}) -> ${redone.length}`);
    if (Math.abs(kept.length - orig.length) > 2) throw new Error(`${label}: the page's own text didn't come over`);
    if (after.some((w) => w.text === gone.text && near(w, gone))) throw new Error(`${label}: erased word carried over`);
    if (Math.abs(redone.length - ocrN) > 0.05 * ocrN + 2) throw new Error(`${label}: after Redo the saved text isn't the new OCR`);
    if (t.errors().length) throw new Error(t.errors().join('\n'));
    await t.close();
  }
};
