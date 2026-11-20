// Exports of scans stay at the scan's resolution and about its size, and image
// files say their resolution: PNG/JPEG of a 200 dpi scan are 1700x2200 at
// 200 dpi, a flattened scan PDF keeps 200 dpi, an unedited image page keeps
// its own JPEG, vector pages export at 300 dpi.
import { statSync } from 'node:fs';
import { py } from '../pdfcheck.mjs';
import { placedImages } from '../dpi.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const root = new URL('../..', import.meta.url).pathname;
const meta = (f) => py(`import sys,json
from PIL import Image
im=Image.open(sys.argv[1]); print(json.dumps({'size':im.size,'dpi':[round(float(v),1) for v in im.info.get('dpi',(0,0))]}))`, f);
const kb = (f) => Math.round(statSync(f).size / 1024);
export default async ({ launch }) => {
  const t = await launch('test/fixtures/scanned.pdf');
  await t.eval(() => { const a = window.__ls; a.doc.pages = [a.doc.pages[0]]; a.current = a.doc.pages[0]; });
  await t.save(`${TMP}ls_s37.png`);
  await t.save(`${TMP}ls_s37.jpg`);
  await t.save(`${TMP}ls_s37_flat.pdf`, true);
  const src = py(`import sys,json,pikepdf
pdf=pikepdf.open(sys.argv[1]); p=pdf.pages[0]; im=list(p.Resources.XObject.values())[0]
print(json.dumps(len(im.read_raw_bytes())))`, root + 'test/fixtures/scanned.pdf');
  const png = meta(`${TMP}ls_s37.png`), jpg = meta(`${TMP}ls_s37.jpg`), flat = placedImages(`${TMP}ls_s37_flat.pdf`);
  const r = { png, jpg, flat: flat.images.map((i) => [i.px, Math.round(i.dpi)]), srcKB: Math.round(src / 1024), jpgKB: kb(`${TMP}ls_s37.jpg`), flatKB: kb(`${TMP}ls_s37_flat.pdf`) };
  console.log('scan', JSON.stringify(r));
  for (const [k, m] of [['PNG', png], ['JPEG', jpg]]) {
    assert(m.size[0] === 1700 && m.size[1] === 2200, `${k} export not at the scan's 1700x2200: ${m.size}`);
    assert(Math.abs(m.dpi[0] - 200) < 1, `${k} export doesn't say 200 dpi: ${m.dpi}`);
  }
  assert(r.flat.length === 1 && r.flat[0][0][0] === 1700 && Math.abs(r.flat[0][1] - 200) <= 1, 'flattened scan not at 200 dpi');
  assert(r.jpgKB < 1.3 * r.srcKB && r.flatKB < 1.3 * r.srcKB + 20, `scan export ballooned: ${r.jpgKB} / ${r.flatKB} KB from a ${r.srcKB} KB scan`);
  // an unedited image page: its own JPEG goes into the flattened PDF
  await t.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('open-path', p), root + 'test/fixtures/scanned_page.jpg');
  await t.win.waitForFunction(() => window.__ls.doc?.name?.startsWith('scanned_page') && document.querySelector('.page canvas.base')?.width > 10, null, { timeout: 30000 });
  await t.idle(500);
  await t.save(`${TMP}ls_s37_img_flat.pdf`, true);
  const same = py(`import sys,json,pikepdf
pdf=pikepdf.open(sys.argv[1]); p=pdf.pages[0]; im=list(p.Resources.XObject.values())[0]
print(json.dumps(im.read_raw_bytes()==open(sys.argv[2],'rb').read()))`, `${TMP}ls_s37_img_flat.pdf`, root + 'test/fixtures/scanned_page.jpg');
  assert(same, 'flattened unedited image page re-encoded its JPEG');
  // a vector page: 300 dpi, and says so
  await t.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('open-path', p), root + 'test/fixtures/word_letter.pdf');
  await t.win.waitForFunction(() => window.__ls.doc?.name?.startsWith('word_letter') && document.querySelector('.page canvas.base')?.width > 10, null, { timeout: 30000 });
  await t.idle(500);
  await t.eval(() => { const a = window.__ls; a.doc.pages = [a.doc.pages[0]]; a.current = a.doc.pages[0]; });
  await t.save(`${TMP}ls_s37_vec.png`);
  const vec = meta(`${TMP}ls_s37_vec.png`);
  console.log('vector', JSON.stringify(vec));
  assert(vec.size[0] === 2550 && Math.abs(vec.dpi[0] - 300) < 1, 'vector PNG not 2550 px at 300 dpi');
  console.log('s37 ok');
};
