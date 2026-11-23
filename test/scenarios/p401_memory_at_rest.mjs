// Memory (physical footprint) of one large document: opened, after a scroll through every page of
// it, and at rest after that (perf/cpu-ram). A 300-page scan packet, a 600-page text document.
// F: the file, held once (pdf.js's worker). At rest the page process is back near where it was
// opened, the GPU process holds little, and the whole app with a document open stays small.
// Before (500 scan pages, F 100 MB): renderer 476 after the scroll, 388 at rest; GPU 389 / 236.
import { statSync } from 'node:fs';
import { makeScans } from '../gen/make_scans.mjs';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
import { openDoc, scrollThrough, memoryNow, atRest } from '../perf/usage.mjs';
const AFTER = 300, REST = 220, BACK_TO = 100, GPU_REST = 240, GPU_AFTER = 420, APP_AFTER = 850; // MB (+ F where F counts)
export default async ({ launch }) => {
  const misses = [];
  for (const [what, file] of [['scan300', await makeScans(TMP + 'scan300.pdf', 300)], ['vector600', await makeBig(TMP + 'vector600.pdf', 600, { scanEvery: 0 })]]) {
    const F = Math.round(statSync(file).size / 2 ** 20);
    const t = await launch(undefined, { dpr: 2 });
    await openDoc(t, file);
    await atRest(t);
    const m0 = await memoryNow(t);
    await scrollThrough(t);
    const m1 = await memoryNow(t);
    await atRest(t);
    const m2 = await memoryNow(t);
    const s = (m) => `renderer ${m.renderer}, GPU ${m.gpu}, app ${m.app}`;
    console.log(`${what} (${F} MB): opened ${s(m0)} | scrolled through ${s(m1)} | at rest ${s(m2)}`);
    const miss = (k, got, limit) => got > limit && misses.push(`${what}: ${k} ${got} MB > ${limit}`);
    miss('renderer after the scroll', m1.renderer, AFTER + F);
    miss('renderer at rest', m2.renderer, REST + F);
    miss('renderer at rest over opened', m2.renderer - m0.renderer, BACK_TO);
    miss('GPU process after the scroll', m1.gpu, GPU_AFTER);
    miss('GPU process at rest', m2.gpu, GPU_REST);
    miss('whole app after the scroll', m1.app, APP_AFTER + F);
    await t.close();
  }
  if (misses.length) throw new Error('budget missed:\n' + misses.join('\n'));
};
