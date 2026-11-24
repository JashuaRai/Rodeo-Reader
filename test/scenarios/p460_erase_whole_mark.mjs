import { TMP } from '../tmp.mjs';
import { fixtures, assert, keep, against, point, layers, undoDepth, hint } from './lib_marks.mjs';
export default async ({ launch, OUT }) => {
  const F = fixtures();
  const t = await launch(F.base);
  const N = F.pages.length;
  for (let p = 0; p < N; p++) await keep(t, p, 'base' + p);
  await t.eval((f) => window.__ls.openPath(f), F.file);
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc === window.__ls.tabs[1].doc);
  await t.idle();
  await t.tool('heal');
  await t.eval(() => document.querySelector('[data-erase=mark]').click());
  for (let p = 0; p < N - 2; p++) {
    const { name, box, at } = F.pages[p];
    await keep(t, p, 'was' + p);
    const m = await point(t, p, ...at), d0 = await undoDepth(t), st = await t.eval(() => ({ ...window.__ls.eraseMark.stats }));
    await t.shotRect('p460_' + p + '_a', p, box[0] - 50, box[1] - 10, 300, 90);
    const ms = await t.eval(async () => { const p = window.__ls; window.__t0 = 0; addEventListener('pointerdown', () => (window.__t0 = performance.now()), { capture: true, once: true }); p.features.on('page-edited', () => (window.__t1 ||= performance.now())); window.__t1 = 0; });
    await t.click(p, ...at);
    const click = await t.eval(() => window.__t1 - window.__t0);
    const r = await against(t, p, 'base' + p, box), w = await against(t, p, 'was' + p, [0, 0, 0, 0]);
    console.log(p, name, JSON.stringify({ m, st, click: Math.round(click), layers: await layers(t, p), d: (await undoDepth(t)) - d0, r, gone: w.off }));
    await t.shotRect('p460_' + p + '_b', p, box[0] - 50, box[1] - 10, 300, 90);
  }
  console.log(t.errors().join('\n'));
  await t.close();
};
