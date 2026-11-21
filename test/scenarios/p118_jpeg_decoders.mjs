// One JPEG decoder for the screen and for edits (pdfengine.js openPdf: pdf.js's
// own). Pins, on synthetic gray, 4:4:4 and 4:2:0 colour scans and a photo:
// 1. the screen render of a page and the work render the edit tools read (same
//    scale) are pixel-identical;
// 2. lifting a copy of a region across a colour edge and leaving it in place
//    changes no pixel of the page at work scale (alpha rounding: 1 level at most):
//    the piece's pixels over the page, before the lift knocks the paper out of it.
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const root = new URL('../..', import.meta.url).pathname;
  const py = root + 'test/.venv/bin/python';
  if (!existsSync(py)) return console.log('no test/.venv (see test/fixtures/README): skipped');
  const dir = TMP + 'jpegs/';
  mkdirSync(dir, { recursive: true });
  execFileSync(py, ['-I', root + 'test/gen/make_jpegs.py', dir]);
  // [file, a rectangle across a colour or ink edge (page units = image pixels)]
  const cases = [['gray_scan_base', [50, 140, 300, 40]], ['color_scan_base_444', [40, 20, 360, 40]], ['color_scan_base_420', [40, 20, 360, 40]], ['photo_base_420', [320, 292, 90, 28]]];
  const t = await launch();
  for (const [tag, rect] of cases) {
    const doc = await PDFDocument.create();
    const im = await doc.embedJpg(readFileSync(dir + tag + '.jpg'));
    doc.addPage([im.width, im.height]).drawImage(im, { x: 0, y: 0, width: im.width, height: im.height });
    writeFileSync(dir + tag + '.pdf', await doc.save());
    await t.eval((p) => window.__ls.openPath(p), dir + tag + '.pdf');
    await t.win.waitForFunction((n) => window.__ls.doc?.name === n && window.__ls.views.get(window.__ls.current)?.paintedAt && window.__ls.current._infoDone, tag + '.pdf');
    await t.idle(200);
    const r = await t.eval(async ([x, y, w, h]) => {
      const a = window.__ls, page = a.doc.pages[0], v = a.views.get(page);
      const render = await import('./js/render.js'), raster = await import('./js/raster.js');
      const px = (c, sx, sy, sw, sh) => c.getContext('2d', { willReadFrequently: true }).getImageData(sx, sy, sw, sh).data;
      const maxDiff = (p, q) => { let m = 0; for (let i = 0; i < p.length; i++) m = Math.max(m, Math.abs(p[i] - q[i])); return m; };
      // 1. screen bitmap vs the work render at the screen's scale
      const s = v.renderedScale;
      const work = await render.renderPristine(page, s);
      const screen = maxDiff(px(v.base, 0, 0, v.base.width, v.base.height), px(work, 0, 0, work.width, work.height));
      // 2. lift a copy in place: the page at work scale before and after, objects included
      const ws = page.workScale, wr = { x: Math.round(x * ws), y: Math.round(y * ws), w: Math.round(w * ws), h: Math.round(h * ws) };
      const big = { x: Math.max(0, wr.x - 20), y: Math.max(0, wr.y - 20), w: wr.w + 40, h: wr.h + 40 };
      const before = px(await render.workRegion(page, big, { objects: true }), 0, 0, big.w, big.h);
      a.setSelection(page, raster.maskFromRect(wr.x, wr.y, wr.w, wr.h));
      await a.liftSelection(true);
      await a.mutate(() => {});
      const objs = page.objects.length, o = page.objects.at(-1);
      // the piece's own pixels (orig: before the paper is knocked out of it, which
      // is by design) drawn back over the page where it was lifted
      const back = await render.workRegion(page, big, { objects: false });
      back.getContext('2d').drawImage(o.orig, o.x * ws - big.x, o.y * ws - big.y, o.w * ws, o.h * ws);
      const after = px(back, 0, 0, big.w, big.h);
      return { screen, lift: maxDiff(before, after), objs, ws, s, pieceScale: o.orig.width / o.w };
    }, rect);
    console.log(tag, JSON.stringify(r));
    assert(r.screen === 0, `${tag}: screen and work renders differ by ${r.screen}`);
    assert(r.objs === 1, `${tag}: the copy was not lifted (${r.objs} objects)`);
    assert(r.lift <= 1, `${tag}: a copy lifted in place changed the page by ${r.lift} levels`);
    await t.eval(() => { const a = window.__ls; a.savedTop = a.history.stateId; a.savedSnap = null; return a.features.runCommand('closeTab'); });
    await t.idle(200);
  }
  const errs = t.errors().filter((e) => !/Warning: /.test(e));
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
