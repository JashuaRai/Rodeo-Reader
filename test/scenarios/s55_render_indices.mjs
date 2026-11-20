// Text edits and Save must address the same operators pdf.js renders. Here
// rendering merges path operators, so getOperatorList() indices are shifted:
// the old text must still vanish from the app, the saved render and pdftotext,
// and the lines around it must not move.
import { qpdfCheck, cleanNames, gsRender, diffShare, pdftext, appRender } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';
const SRC = 'test/fixtures/struct_paths.pdf';
const root = new URL('../../', import.meta.url).pathname;
export default async ({ launch }) => {
  const t = await launch(SRC);
  const lists = await t.eval(async () => {
    const { editPage, renderRegion } = await import('./js/pdfengine.js');
    const p2 = await editPage(window.__ls.doc.pages[0]);
    let rl = null;
    await renderRegion(p2, { scale: 0.25, filter: (i, l) => ((rl = l), true) });
    return [(await p2.getOperatorList({ annotationMode: 1 })).fnArray.length, rl.fnArray.length];
  });
  if (lists[0] === lists[1]) throw new Error('fixture no longer exercises shifted indices: ' + lists);
  await t.tool('text');
  await t.click(0, 140, 792 - 645);
  if (!(await t.selectText('Eleanor'))) throw new Error('"Eleanor" not in editor');
  await t.type('Margaret');
  await t.key('Escape');
  const edited = await t.eval(async () => {
    const { paintBounds } = await import('./js/render.js');
    const p = window.__ls.doc.pages[0];
    return [...p.layers, ...p.objects.map(paintBounds)].map((r) => [r.x, r.y, r.w, r.h]);
  });
  const out = `${TMP}ls_s55.pdf`;
  await t.save(out);
  qpdfCheck(out);
  cleanNames(out);
  const text = pdftext(out);
  if (/Eleanor/.test(text) || !/Margaret Vance/.test(text)) throw new Error('saved text layer wrong:\n' + text);
  for (const l of ['Opening line of the letter', 'Closing line stays exactly put']) if (!text.includes(l)) throw new Error('lost: ' + l);
  // the app shows the edit the way the saved file renders it
  const [share] = diffShare(await appRender(t, 0, 2, `${TMP}ls_s55_app.png`), gsRender(out, 1, 144, `${TMP}ls_s55_gs.png`));
  if (share > 0.002) throw new Error(`app and saved file differ on ${(share * 100).toFixed(3)}% of pixels`);
  // nothing moved outside the edit
  const k = 100 / 72;
  const ignore = edited.map(([x, y, w, h]) => [Math.floor(x * k) - 2, Math.floor(y * k) - 2, Math.ceil(w * k) + 4, Math.ceil(h * k) + 4]);
  const [moved] = diffShare(gsRender(root + SRC, 1, 100, `${TMP}ls_s55_a.png`), gsRender(out, 1, 100, `${TMP}ls_s55_b.png`), 64, ignore);
  if (moved > 0.0005) throw new Error(`${(moved * 100).toFixed(3)}% of pixels changed outside the edit`);
  console.log('ok edits address the rendered operators');
};
