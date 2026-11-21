// Save cost when every page is changed: 600 scanned pages (each its own image,
// the scan stopping short of the bottom margin, like a packet scanned with a
// border) get a page-number stamp each, and Save writes all 600 as real text.
// Whether a stamp lies over an image is answered from the image placements
// (no image decoded); the scans are only decoded where a stamp may lie over
// one. Budgets: Save under 6 s (2.2 s on an M1 Max; the raster survey on
// every page took 11.3 s), tab memory peak under 1 GB (553 MB; 629 MB with
// the survey). The output: every stamp is real text, none became a picture.
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { PDFDocument } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
import { qpdfCheck } from '../pdfcheck.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const root = new URL('../..', import.meta.url).pathname;
const py = root + 'test/.venv/bin/python';

async function makeScans(out, pages) {
  if (existsSync(out) && statSync(out).size > 1000) return out;
  const jpg = TMP + 'p241_scan.jpg';
  execFileSync(py, ['-c', `from PIL import Image
im=Image.open('${root}test/fixtures/scanned_page.jpg').convert('L').resize((850,1000))
im.save('${jpg}', quality=60)`]);
  const bytes = readFileSync(jpg);
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([612, 792]);
    const im = await doc.embedJpg(bytes); // (its own image object per page)
    page.drawImage(im, { x: 0, y: 72, width: 612, height: 720 }); // (the bottom inch is blank paper)
  }
  writeFileSync(out, await doc.save({ useObjectStreams: false }));
  return out;
}

export default async ({ launch, OUT }) => {
  const file = await makeScans(TMP + 'p241_scans600.pdf', 600);
  const t = await launch(file, { timeout: 120000 });
  await t.eval(() => window.__ls.features.pagenumbers.applySet({ slots: { bc: 'Page {page} of {total}' } }));
  await t.idle(500);
  let peak = 0, stop = false;
  const sampler = (async () => {
    while (!stop) {
      try {
        const kb = await t.app.evaluate(({ app }) => Math.max(...app.getAppMetrics().filter((m) => m.type === 'Tab').map((m) => m.memory.workingSetSize)));
        peak = Math.max(peak, kb / 1024);
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
  })();
  const out = OUT + 'p241_stamped.pdf';
  const t0 = Date.now();
  await t.save(out);
  const s = (Date.now() - t0) / 1000;
  stop = true;
  await sampler;
  console.log(`600 stamped scan pages: save ${s.toFixed(1)} s, tab peak ${Math.round(peak)} MB`);
  qpdfCheck(out);
  // every stamp real text: its words extract, and each page still has only its scan as an image
  const r = JSON.parse(execFileSync(py, ['-c', `import sys,json,pikepdf,pdfplumber
p=pikepdf.open(sys.argv[1])
imgs=[sum(1 for k,v in (pg.obj.Resources.get('/XObject') or {}).items() if v.get('/Subtype')=='/Image') for pg in p.pages]
with pdfplumber.open(sys.argv[1]) as pdf:
  found=sum(1 for i in (0,299,599) if ('Page %d of 600' % (i+1)) in pdf.pages[i].extract_text())
print(json.dumps({'maxImages':max(imgs),'found':found}))`, out], { encoding: 'utf8' }));
  console.log(JSON.stringify(r));
  assert(r.maxImages === 1, 'a stamp was saved as a picture: ' + JSON.stringify(r));
  assert(r.found === 3, 'stamps not found as text: ' + JSON.stringify(r));
  assert(s < 6, `Save took ${s.toFixed(1)} s (budget 6 s)`);
  assert(peak < 1000, `tab memory peaked at ${Math.round(peak)} MB (budget 1000 MB)`);
  assert(!t.errors().filter((e) => !/Warning: /.test(e)).length, t.errors().join('\n'));
  await t.close();
};
