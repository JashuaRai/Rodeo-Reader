// Save keeps layer (optional content) visibility: a group that is off stays
// off, also when pages come from two PDFs with different default states.
import { readFileSync } from 'node:fs';
import { qpdfCheck, gsRender, pixels, appRender, diffShare, addPatches } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';
const root = new URL('../../', import.meta.url).pathname;
const white = (p) => p.every((v) => v > 245);
const green = (p) => p[1] > 120 && p[0] < 60 && p[2] < 60;
export default async ({ launch }) => {
  const t = await launch('test/fixtures/struct_layers.pdf');
  // pages of a second PDF (BaseState /OFF, one group listed in /ON), as Insert Pages from File adds them
  await t.eval(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const { openPdf } = await import('./js/pdfengine.js');
    const { Page } = await import('./js/model.js');
    const pdf = await openPdf(bytes);
    const pp = await pdf.getPage(1);
    const vp = pp.getViewport({ scale: 1 });
    const page = new Page({ source: { type: 'pdf', pdf, key: 'srcB', bytes }, index: 0, width: vp.width, height: vp.height });
    page.pdfPage = pp;
    const d = window.__ls.doc;
    d.sources.push({ key: 'srcB', bytes, pdf });
    d.pages = [...d.pages, page];
  }, readFileSync(root + 'test/fixtures/struct_layers_b.pdf').toString('base64'));
  await addPatches(t, 1, [{ x: 250, y: 100, w: 20, h: 20 }]);
  const out = `${TMP}ls_s50.pdf`;
  await t.save(out);
  qpdfCheck(out);
  for (const i of [0, 1]) {
    const app = await appRender(t, i, 1, `${TMP}ls_s50_app${i}.png`);
    const saved = gsRender(out, i + 1, 72, `${TMP}ls_s50_gs${i}.png`);
    const [hidden, shown] = pixels(saved, [[80, 80], [260, 30]]);
    if (!white(hidden)) throw new Error(`page ${i + 1}: hidden layer shows after Save: ${hidden}`);
    if (!green(shown)) throw new Error(`page ${i + 1}: visible layer lost: ${shown}`);
    const [share] = diffShare(app, saved);
    if (share > 0.005) throw new Error(`page ${i + 1}: app and saved file differ on ${(share * 100).toFixed(2)}% of pixels`);
  }
  console.log('ok layers keep their default visibility');
};
