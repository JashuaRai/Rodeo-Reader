// Image files are laid out at the resolution they declare (JPEG JFIF/EXIF, PNG
// pHYs); only files without one get the 150 dpi fallback. Inserted images
// are sized by the same mapping.
import { py } from '../pdfcheck.mjs';
import { placedImages } from '../dpi.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const root = new URL('../..', import.meta.url).pathname;
export default async ({ launch }) => {
  // test files: PNG with pHYs 300 dpi, JPEG with only EXIF 240 dpi, PNG without density
  py(`import sys,json
from PIL import Image
im=Image.new('RGB',(900,600),(240,240,240))
im.save('${TMP}ls_s32_300.png',dpi=(300,300))
e=Image.Exif(); e[282]=240.0; e[283]=240.0; e[296]=2
im.save('${TMP}ls_s32_exif.jpg',exif=e.tobytes())
im.save('${TMP}ls_s32_none.png')
# a placeholder 72 dpi in front of a real value elsewhere
e2=Image.Exif(); e2[282]=300.0; e2[283]=300.0; e2[296]=2
im.save('${TMP}ls_s32_jfif72_exif300.jpg',dpi=(72,72),exif=e2.tobytes())
im.save('${TMP}ls_s32_phys72_exif300.png',dpi=(72,72),exif=e2.tobytes())
print(json.dumps(1))`);
  const head = py(`import sys,json;b=open(sys.argv[1],'rb').read();print(json.dumps(list(b[:20])))`, `${TMP}ls_s32_exif.jpg`);
  assert(!(head[6] === 0x4a && head[13] === 1), 'test JPEG should carry no JFIF density');
  const t = await launch('test/fixtures/scanned_page.jpg');
  const pg = await t.eval(() => { const p = window.__ls.doc.pages[0]; return { w: p.width * p.ptPerUnit, h: p.height * p.ptPerUnit }; });
  console.log('scanned_page.jpg (200 dpi JFIF):', pg);
  assert(Math.abs(pg.w - 612) < 0.5 && Math.abs(pg.h - 792) < 0.5, 'page not 612x792 pt: ' + JSON.stringify(pg));
  await t.save(`${TMP}ls_s32.pdf`);
  const saved = placedImages(`${TMP}ls_s32.pdf`);
  console.log('saved', JSON.stringify(saved));
  assert(Math.abs(saved.mbox[2] - 612) < 0.5 && Math.abs(saved.mbox[3] - 792) < 0.5, 'saved page size changed');
  assert(Math.abs(saved.images[0].dpi - 200) < 0.5, 'saved scan not at 200 dpi');
  const res = await t.eval(async (files) => {
    const { imageDpi, placeScale } = await import('./js/model.js');
    const out = {};
    for (const f of files) out[f.split('/').pop()] = imageDpi(new Uint8Array((await window.host.loadFile(f)).bytes));
    const p = window.__ls.doc.pages[0];
    out.insert300 = 600 / placeScale(p, 300); // units a 600 px wide 300 dpi image spans
    out.insertNone = 600 / placeScale(p, null);
    out.ppu = p.ptPerUnit;
    return out;
  }, [`${TMP}ls_s32_300.png`, `${TMP}ls_s32_exif.jpg`, `${TMP}ls_s32_none.png`, `${TMP}ls_s32_jfif72_exif300.jpg`, `${TMP}ls_s32_phys72_exif300.png`, root + 'test/fixtures/photo_sign.jpg', root + 'test/fixtures/scanned_page.jpg']);
  console.log('density', res);
  assert(Math.abs(res['ls_s32_300.png'] - 300) < 0.5, 'PNG pHYs not read');
  assert(Math.abs(res['ls_s32_exif.jpg'] - 240) < 0.5, 'EXIF resolution not read');
  assert(res['ls_s32_none.png'] === null && res['photo_sign.jpg'] === null, 'files without density should have none');
  assert(Math.abs(res['scanned_page.jpg'] - 200) < 0.5, 'JFIF density not read');
  assert(Math.abs(res['ls_s32_jfif72_exif300.jpg'] - 300) < 0.5, 'JFIF 72 placeholder hid the EXIF 300 dpi: ' + res['ls_s32_jfif72_exif300.jpg']);
  assert(Math.abs(res['ls_s32_phys72_exif300.png'] - 300) < 0.5, 'pHYs 72 placeholder hid the eXIf 300 dpi: ' + res['ls_s32_phys72_exif300.png']);
  // 600 px at 300 dpi = 2 in = 144 pt = 400 page px (0.36 pt/px); unknown: page pixels
  assert(Math.abs(res.insert300 * res.ppu - 144) < 0.5, 'inserted 300 dpi image not 144 pt wide');
  assert(Math.abs(res.insertNone - 600) < 0.5, 'image without density not placed pixel for pixel on an image page');
  // opening the 300 dpi PNG: 900 px = 3 in = 216 pt
  await t.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('open-path', p), `${TMP}ls_s32_300.png`);
  await t.win.waitForFunction(() => window.__ls.doc?.name === 'ls_s32_300.png' && document.querySelector('.page canvas.base')?.width > 10, null, { timeout: 30000 });
  const p300 = await t.eval(() => { const p = window.__ls.doc.pages[0]; return p.width * p.ptPerUnit; });
  assert(Math.abs(p300 - 216) < 0.5, '300 dpi PNG page is not 216 pt wide: ' + p300);
  console.log('s32 ok');
};
