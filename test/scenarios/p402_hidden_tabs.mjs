// A document open in a tab that isn't in front costs its file and little else (perf/cpu-ram):
// three scan packets, each scrolled through, only the last one showing. Each further tab may add
// its file (held once, by pdf.js's worker) and 60 MB; the hidden ones hold no page pictures, no
// decoded images and no thumbnails (an edit copy stays for a while where text was edited). Before (100 MB files): +346 and +329 MB.
import { copyFileSync, statSync } from 'node:fs';
import { makeScans } from '../gen/make_scans.mjs';
import { TMP } from '../tmp.mjs';
import { openDoc, scrollThrough, memoryNow, atRest } from '../perf/usage.mjs';
const EACH = 60;
export default async ({ launch }) => {
  const one = await makeScans(TMP + 'scan300.pdf', 300), F = statSync(one).size / 2 ** 20;
  const files = [one, TMP + 'p402_b.pdf', TMP + 'p402_c.pdf'];
  for (const f of files.slice(1)) copyFileSync(one, f);
  const t = await launch(undefined, { dpr: 2 }), apps = [];
  for (const f of files) {
    await openDoc(t, f);
    await scrollThrough(t);
    await atRest(t);
    apps.push(await memoryNow(t));
  }
  const end = await memoryNow(t);
  const held = await t.eval(async () => {
    const { pageHeld } = await import('./js/pdfengine.js'), a = window.__ls;
    return a.tabs.slice(0, 2).map((x) => ({ held: x.doc.pages.filter((p) => pageHeld(p.pdfPage)).length, own: !!x.doc.sources[0].bytes }));
  });
  const all = end.app - apps[0].app;
  console.log(`file ${F.toFixed(0)} MB; app with 1, 2, 3 tabs: ${apps.map((m) => m.app).join(', ')} MB; at the end ${end.app}: each further tab +${Math.round(all / 2)} (renderer ${end.renderer}, GPU ${end.gpu})`, JSON.stringify(held));
  if (held.some((h) => h.held || h.own)) throw new Error('a hidden tab holds pictures or a second copy of its file: ' + JSON.stringify(held));
  if (all / 2 > F + EACH) throw new Error(`each further tab adds ${Math.round(all / 2)} MB > its file (${F.toFixed(0)}) + ${EACH}`);
  // and back: the first tab is as it was, painted
  await t.eval(() => window.__ls.showTab(0));
  await t.win.waitForFunction(() => window.__ls.views.get(window.__ls.current)?.paintedAt, null, { polling: 50, timeout: 20000 });
};
