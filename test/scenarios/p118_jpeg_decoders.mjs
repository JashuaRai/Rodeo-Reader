// pdf.js decodes JPEGs either with the browser's WebCodecs ImageDecoder or with
// its own software decoder (pdfengine.js turns ImageDecoder off: it keeps native
// memory on scan packets). Rendered pixels end up in flattened exports and in
// pieces lifted from scans, so both are compared with reference decodes of the
// same files (libjpeg via Pillow, CoreGraphics via sips) on synthetic gray and
// colour scans and a photo, baseline and progressive, 4:2:0 and 4:4:4.
// Pins: the decoder the app uses is at least as close to the references as the
// other one (mean and max), and stays within the bounds measured below.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const root = new URL('../..', import.meta.url).pathname;
  const py = root + 'test/.venv/bin/python';
  if (!existsSync(py)) return console.log('no test/.venv (see test/fixtures/README): skipped');
  const dir = TMP + 'jpegs/';
  mkdirSync(dir, { recursive: true });
  execFileSync(py, ['-I', root + 'test/gen/make_jpegs.py', dir]);
  const tags = readdirSync(dir).filter((f) => f.endsWith('.jpg')).map((f) => f.slice(0, -4)).sort();
  for (const tag of tags) if (!existsSync(dir + tag + '.cg.png')) execFileSync('/usr/bin/sips', ['-s', 'format', 'png', dir + tag + '.jpg', '--out', dir + tag + '.cg.png'], { stdio: 'ignore' });
  const t = await launch();
  for (const tag of tags) {
    const jpg = readFileSync(dir + tag + '.jpg');
    const doc = await PDFDocument.create();
    const im = await doc.embedJpg(jpg);
    const page = doc.addPage([im.width, im.height]);
    page.drawImage(im, { x: 0, y: 0, width: im.width, height: im.height });
    const pdfBytes = await doc.save();
    writeFileSync(dir + tag + '.pdf', pdfBytes);
    const pdf = Buffer.from(pdfBytes).toString('base64');
    for (const [dec, on] of [['webcodecs', true], ['software', false]]) {
      const png = await t.eval(async ([b64, on]) => {
        const lib = await import('./vendor/pdf.mjs');
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const d = await lib.getDocument({ data: bytes, isEvalSupported: false, isImageDecoderSupported: on }).promise;
        const pg = await d.getPage(1);
        const vp = pg.getViewport({ scale: 1 });
        const c = document.createElement('canvas');
        c.width = vp.width;
        c.height = vp.height;
        await pg.render({ canvasContext: c.getContext('2d'), canvas: c, viewport: vp }).promise;
        const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
        const out = new Uint8Array(await blob.arrayBuffer());
        await d.loadingTask.destroy();
        let s = '';
        for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode(...out.subarray(i, i + 0x8000));
        return btoa(s);
      }, [pdf, on]);
      writeFileSync(dir + `${tag}.${dec}.png`, Buffer.from(png, 'base64'));
    }
    // the app's own paths on the opened file: edits/exports and the screen
    await t.eval((p) => window.__ls.openPath(p), dir + tag + '.pdf');
    await t.win.waitForFunction((n) => window.__ls.doc?.name === n && window.__ls.views.get(window.__ls.current)?.paintedAt, tag + '.pdf');
    const two = await t.eval(async () => {
      const r = await import('./js/render.js'), page = window.__ls.doc.pages[0];
      const png = async (c) => {
        const b = new Uint8Array(await (await new Promise((res) => c.toBlob(res, 'image/png'))).arrayBuffer());
        let s = '';
        for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
        return btoa(s);
      };
      return { accurate: await png(await r.renderAccurate(page, { scale: 1 })), display: await png(await r.renderFresh(page, 1)) };
    });
    for (const k in two) writeFileSync(dir + `${tag}.${k}.png`, Buffer.from(two[k], 'base64'));
    await t.eval(() => window.__ls.features.runCommand('closeTab'));
    await t.idle(100);
  }
  const res = JSON.parse(execFileSync(py, ['-I', root + 'test/perf/jpeg_compare.py', dir], { encoding: 'utf8' }));
  writeFileSync(OUT + 'jpeg_decoders.json', JSON.stringify(res, null, 1));
  const line = (tag, dec, ref) => { const r = res[tag][dec][ref]; return `${dec.padEnd(9)} vs ${ref.padEnd(6)} max ${String(r.max).padStart(3)} mean ${r.mean.toFixed(3)} p99.9 ${String(r.p999).padStart(3)} >16: ${String(r.over16).padStart(6)} (chroma edges ${r.over16_on_chroma_edges}, luma edges ${r.over16_on_luma_edges})`; };
  for (const tag of tags) {
    console.log(tag, 'refs pillow vs cg', JSON.stringify(res[tag].refs_pillow_vs_cg));
    for (const dec of ['webcodecs', 'software', 'accurate', 'display']) for (const ref of ['pillow', 'cg']) console.log('  ' + line(tag, dec, ref));
  }
  // the pin: summed over all files, the software decoder (the app's) vs the references
  const sum = (dec, ref, k) => tags.reduce((a, tag) => a + res[tag][dec][ref][k], 0);
  const worst = (dec, ref) => Math.max(...tags.map((tag) => res[tag][dec][ref].max));
  const summary = {};
  for (const dec of ['webcodecs', 'software', 'accurate', 'display']) for (const ref of ['pillow', 'cg']) summary[`${dec}/${ref}`] = { meanSum: +sum(dec, ref, 'mean').toFixed(3), worstMax: worst(dec, ref) };
  console.log('summary', JSON.stringify(summary));
  writeFileSync(OUT + 'jpeg_decoders_summary.json', JSON.stringify(summary, null, 1));
  // the pins: pixels for edits and exports are the accurate decode (libjpeg within
  // 2/255 everywhere); the screen uses pdf.js's decoder, within the bounds measured
  // here (a pdf.js update that changes it shows up as a failure)
  assert(summary['accurate/pillow'].worstMax <= 2 && summary['accurate/pillow'].meanSum <= summary['webcodecs/pillow'].meanSum + 0.05, 'accurate path is not the accurate decoder: ' + JSON.stringify(summary));
  assert(summary['display/pillow'].worstMax <= 110 && summary['display/pillow'].meanSum <= 3, 'display decoder outside its measured bounds: ' + JSON.stringify(summary));
  for (const tag of tags) assert(res[tag].accurate.pillow.max <= 2, `${tag}: accurate path max ${res[tag].accurate.pillow.max}`);
};
