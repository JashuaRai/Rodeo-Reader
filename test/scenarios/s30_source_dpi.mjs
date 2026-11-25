// Edits on a scan come out at the scan's own resolution (200 dpi here), on
// vector pages at the high-resolution policy: retyped text, lifted piece,
// erase, heal, signature and inserted image, measured in the saved PDF
// (retyped text on a vector page is real text, so no image there).
import { fileURLToPath } from 'node:url';
import { newImages } from '../dpi.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
const near = (v, want, tol, what) => assert(Math.abs(v - want) <= tol, `${what}: ${v.toFixed(1)} dpi, want ${want}`);
const root = fileURLToPath(new URL('../..', import.meta.url));

export default async ({ launch }) => {
  for (const [file, scan] of [['test/fixtures/scanned.pdf', true], ['test/fixtures/word_letter.pdf', false]]) {
    const t = await launch(file);
    const name = scan ? 'scan' : 'vector';
    const out = (e) => `${TMP}ls_s30_${name}_${e}.pdf`;
    const ws = await t.eval(() => { const a = window.__ls; a.doc.pages = [a.doc.pages[0]]; a.current = a.doc.pages[0]; return a.current.workScale; });
    if (scan) near((ws * 72), 200, 0.5, 'scan work scale');
    else assert(ws === 4, 'vector work scale changed: ' + ws);
    await t.save(out('base'));
    const reset = () => t.eval(() => { const p = window.__ls.current; p.layers = []; p.objects = []; });
    const dpis = (e) => newImages(out(e), out('base')).map((i) => i.dpi).sort((a, b) => a - b);
    const got = {};
    // retyped text: patch + text overlay
    await t.eval(async () => {
      const a = window.__ls, p = a.current;
      const { getTextModel, buildTextEdit } = await import('./js/textmodel.js');
      const { withBox } = await import('./js/render.js');
      const m = await getTextModel(a, p, { ocr: true });
      const ln = m.lines.find((l) => l.text.includes('Eleanor')) || m.lines[0];
      const { obj, patches } = await buildTextEdit(p, [ln]);
      obj.lines[0].runs[0].text += ' TEST';
      p.objects = [withBox(obj)];
      p.layers = patches;
    });
    await t.save(out('text'));
    got.text = dpis('text');
    await reset();
    // small lifted piece (+ the patch where it was)
    const kind = await t.eval(async (width) => {
      const a = window.__ls, p = a.current, ws = p.workScale;
      const { maskFromRect } = await import('./js/raster.js');
      a.setSelection(p, maskFromRect(68 * ws, 72 * ws, width * ws, 28 * ws));
      const o = await a.liftSelection(false);
      if (o) p.objects = p.objects.map((x) => (x.id === o.id ? { ...x, x: x.x + 10 } : x));
      return o?.kind;
    }, scan ? 265 : 120); // cut through the vector heading so it stays a pixel selection
    assert(kind === 'image', name + ' pixel selection lifted as ' + kind);
    await t.save(out('lasso'));
    got.lasso = dpis('lasso');
    await reset();
    await t.eval(async () => {
      const a = window.__ls, p = a.current, ws = p.workScale;
      const { maskFromRect } = await import('./js/raster.js');
      a.setSelection(p, maskFromRect(100 * ws, 300 * ws, 90 * ws, 20 * ws));
      await a.eraseSelection();
    });
    await t.save(out('erase'));
    got.erase = dpis('erase');
    await reset();
    await t.tool('heal');
    await t.drag(0, [[100, 320], [120, 320]]);
    await t.save(out('heal'));
    got.heal = dpis('heal');
    await reset();
    const sigPx = await t.eval(async () => {
      const a = window.__ls;
      const { typedSignature } = await import('./js/signature.js');
      const c = typedSignature('J. Rai', 'Snell Roundhand', '#111111');
      a.activeSig = { id: 'sig30', canvas: c, widthPt: 150, png: c.toDataURL() };
      return [c.width, c.height];
    });
    await t.tool('sign');
    await t.click(0, 300, 500);
    await t.save(out('sign'));
    got.sign = dpis('sign');
    const sigImg = newImages(out('sign'), out('base'))[0];
    await reset();
    await t.eval(async (path) => {
      const a = window.__ls, p = a.current;
      const f = await window.host.loadFile(path);
      const bmp = await createImageBitmap(new Blob([f.bytes], { type: f.mime }));
      const c = document.createElement('canvas');
      c.width = bmp.width; c.height = bmp.height;
      c.getContext('2d').drawImage(bmp, 0, 0);
      // 1600 px over 400 pt = 288 dpi (older builds without the hook: placed directly)
      if (a.addImageObject) a.addImageObject(c, 400, 175, { page: p, x: 100, y: 400 });
      else p.objects = [{ kind: 'image', id: 1e6, canvas: c, orig: c, x: 100, y: 400, w: 400, h: 175, rot: 0, opacity: 1 }];
    }, root + 'test/fixtures/signature_clean.png');
    await t.save(out('insert'));
    got.insert = dpis('insert');
    console.log(name, JSON.stringify(got));
    if (scan) {
      for (const [e, list] of Object.entries(got)) {
        assert(list.length, `${e}: no overlay saved`);
        for (const d of list) near(d, 200, 2, `scan ${e}`);
      }
    } else {
      // retyped text on a vector page is real text now (p131), and its patch
      // over blank paper is dropped: no image at all
      assert(!got.text.length, 'vector text saved as images: ' + got.text);
      near(got.lasso[1], 576, 1, 'vector piece');
      for (const e of ['erase', 'heal']) near(got[e][0], 288, 1, 'vector ' + e);
      // the signature keeps its own pixels: not enlarged, not resampled
      assert(sigImg.px[0] === sigPx[0] && sigImg.px[1] === sigPx[1], `signature resampled ${sigImg.px} vs ${sigPx}`);
      assert(got.sign[0] >= 440, 'typed signature below 450 dpi at its placed width: ' + got.sign[0]);
      near(got.insert[0], 288, 1, 'vector inserted image (native pixels)');
    }
    await t.close();
  }
  console.log('s30 ok');
};
