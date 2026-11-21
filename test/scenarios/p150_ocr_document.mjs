// Recognize Text over a whole document: which pages are read, quality and box
// orientation against synthetic ground truth, the ocr-page event, the status
// bar and the Document menu.
import { readFileSync } from 'node:fs';
import { score } from '../ocrcheck.mjs';
import { TMP } from '../tmp.mjs';
import { py } from '../pdfcheck.mjs';
const truth = JSON.parse(readFileSync(new URL('../fixtures/ocr_suite_truth.json', import.meta.url)));

export default async ({ launch }) => {
  const t = await launch('test/fixtures/ocr_suite.pdf');
  const menu = await t.app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((m) => m.label === 'Document')?.submenu.items.map((i) => i.label));
  console.log('Document menu:', menu);
  if (!menu?.includes('Recognize Text…')) throw new Error('no Document > Recognize Text…');
  if (!(await t.eval(() => !!document.querySelector('[data-cmd="ocr.recognize"]')))) throw new Error('no toolbar button');

  await t.eval(() => {
    window.__ev = [];
    window.__ls.features.on('ocr-page', (p) => window.__ev.push(window.__ls.doc.pages.indexOf(p)));
  });
  const t0 = Date.now();
  const status = await t.eval(() => {
    window.__ls.commands['ocr.recognize']({ from: 1, to: 10 });
    return document.getElementById('ocr-status')?.textContent;
  });
  console.log('status bar right after start:', status);
  if (!/^OCR 0 \/ 10/.test(status || '')) throw new Error('no progress in the status bar: ' + status);
  const res = await t.eval(async () => {
    const j = window.__lsOcr.job;
    await j.promise;
    return { ocred: j.ocred, skipped: j.skipped, failed: j.failed, hidden: document.getElementById('ocr-status').hidden };
  });
  console.log('job', JSON.stringify(res), Date.now() - t0, 'ms');
  if (res.ocred !== 9 || res.skipped.vector !== 1 || res.failed.length) throw new Error('expected 9 pages read and the vector page skipped');
  if (!res.hidden) throw new Error('status stays after the job');

  const pages = await t.eval(() => window.__ls.doc.pages.map((p) => p.ocr && { lines: p.ocr.lines, source: p.ocr.source, scale: p.ocr.scale }));
  const ev = await t.eval(() => window.__ev.slice().sort((a, b) => a - b));
  if (ev.join() !== '0,1,2,3,4,5,6,7,8') throw new Error('ocr-page events: ' + ev);
  if (pages[9]) throw new Error('vector page got OCR');
  const floor = { plain: 0.98, rot90: 0.97, rot180: 0.97, skew2: 0.97, twocol: 0.97, small: 0.95, table: 0.95, mixed: 0.97, 'rotate-attr': 0.97 };
  for (let i = 0; i < 9; i++) {
    const s = score(truth[i].words, pages[i].lines);
    console.log(`page ${i + 1} ${truth[i].kind}: ${s.exact}/${s.words} words exact, chars ${(100 * s.ratio).toFixed(1)}%, box centre error median ${s.centerMedian?.toFixed(2)} pt, scale ${pages[i].scale.toFixed(2)}`);
    if (s.ratio < floor[truth[i].kind]) throw new Error(`page ${i + 1} (${truth[i].kind}) character agreement ${s.ratio}`);
    if (!(s.centerMedian < 3)) throw new Error(`page ${i + 1} boxes off by ${s.centerMedian} pt`);
  }
  // the reading direction of each page's lines, from their quads (degrees, y down)
  const angle = (p) => {
    const a = p.lines.map((l) => (Math.atan2(l.quad[3] - l.quad[1], l.quad[2] - l.quad[0]) * 180) / Math.PI);
    return a.sort((x, y) => x - y)[a.length >> 1];
  };
  const dirs = pages.slice(0, 9).map((p) => Math.round(angle(p)));
  console.log('line angles', dirs.join(' '));
  const want = [0, 90, 180, -2, 0, 0, 0, 0, 0];
  dirs.forEach((d, i) => {
    const diff = Math.abs((((d - want[i]) % 360) + 540) % 360 - 180);
    if (diff > 1.5) throw new Error(`page ${i + 1} lines at ${d} degrees, want ${want[i]}`);
  });
  // mixed page: the vector letterhead is not OCR'd again
  if (pages[7].lines.some((l) => /Letterhead|Springfield/.test(l.text))) throw new Error('mixed page: OCR over the vector letterhead');
  // the names with accents come through
  if (!pages[0].lines.some((l) => l.text.includes('Zoë Müller'))) throw new Error('accented name lost');
  if (t.errors().length) throw new Error(t.errors().join('\n'));
  await t.close();

  // invisible text that is only spaces is no text layer: the scan is still read
  const f = `${TMP}p150_spaces.pdf`;
  py(`import sys,json,pikepdf
src=pikepdf.open(sys.argv[1]); out=pikepdf.new(); out.pages.append(src.pages[0]); p=out.pages[0]
c=b''.join(x.read_bytes() for x in p.Contents) if isinstance(p.Contents, pikepdf.Array) else p.Contents.read_bytes()
sp=b'(' + b' '*120 + b')'
p.Contents=out.make_stream(c+b'\\nBT 3 Tr /F1 14 Tf '+b' '.join(b'1 0 0 1 60 %d Tm %s Tj' % (y, sp) for y in (700, 500, 300))+b' ET')
p.Resources.Font=pikepdf.Dictionary(F1=pikepdf.Dictionary(Type=pikepdf.Name.Font,Subtype=pikepdf.Name.Type1,BaseFont=pikepdf.Name.Helvetica))
out.save(sys.argv[2]); print(json.dumps(1))`, new URL('../fixtures/ocr_suite.pdf', import.meta.url).pathname, f);
  const t2 = await launch(f);
  const skip = await t2.eval(async () => (await window.__lsOcr.plan(window.__ls.doc.pages[0], false)).skip ?? 'read');
  console.log('scan with space-only invisible text:', skip);
  if (skip === 'text') throw new Error('space-only invisible text counted as a text layer');
};
