// What the big jobs leave behind (perf/cpu-ram): a minute after Recognize Text of 20 pages, Edit
// Text on a few pages with a Save, Find and Organize, the page process is near where it was
// before them, one OCR helper at most is left, and it goes too. Before: 120 s after the OCR the
// app was at 1023 MB (674 at rest before it), with a 100 MB file.
import { makeScans } from '../gen/make_scans.mjs';
import { TMP } from '../tmp.mjs';
import { openDoc, memoryNow, atRest, procs } from '../perf/usage.mjs';
const LEFT = 180; // MB over the document at rest (the edit copy the erase rule opened stays a quarter of an hour: the file again)
export default async ({ launch, OUT }) => {
  const t = await launch(undefined, { dpr: 2 });
  await openDoc(t, await makeScans(TMP + 'scan100.pdf', 100));
  await atRest(t);
  const m0 = await memoryNow(t), misses = [];
  const helpers = async () => (await procs(t)).filter((p) => p.name === 'lsocr').length;
  const r = await t.eval(async () => { const j = window.__lsOcr.start(window.__ls.doc.pages.slice(0, 20), { redo: true }); await j.promise; return { read: j.ocred, failed: j.failed.length }; });
  if (r.read !== 20) throw new Error('not all pages read: ' + JSON.stringify(r));
  const peak = await memoryNow(t);
  await t.win.waitForTimeout(20000);
  const h1 = await helpers();
  await t.eval(() => window.__ls.run('organize.toggle'));
  await t.win.waitForTimeout(4000);
  await t.eval(() => window.__ls.run('organize.toggle'));
  await t.eval(() => window.__ls.run('search.find'));
  await t.win.waitForSelector('#find-q');
  await t.eval(() => { const q = document.getElementById('find-q'); q.value = 'the'; q.dispatchEvent(new Event('input')); });
  await t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 180000, polling: 250 });
  const hits = await t.eval(() => window.__ls.search.state().total);
  await t.eval(() => window.__ls.run('search.close'));
  await t.save(OUT + 'p403.pdf');
  await t.win.waitForTimeout(40000);
  await atRest(t);
  const m1 = await memoryNow(t), h2 = await helpers();
  const s = (m) => `renderer ${m.renderer}, GPU ${m.gpu}, helpers ${m.lsocr || 0}, app ${m.app}`;
  console.log(`before ${s(m0)} | OCR just done ${s(peak)} | a minute after the work ${s(m1)}; helpers 20 s after ${h1}, at the end ${h2}; ${hits} hits found`);
  if (!hits) throw new Error('Find found nothing in the recognized text');
  if (h1 > 1) misses.push(`${h1} OCR helpers 20 s after the run`);
  if (h2) misses.push(`${h2} OCR helpers a minute after the run`);
  if (m1.renderer - m0.renderer > LEFT) misses.push(`renderer ${m1.renderer - m0.renderer} MB over where it was > ${LEFT}`);
  if (m1.gpu > 260) misses.push(`GPU process ${m1.gpu} MB > 260`);
  if (misses.length) throw new Error('budget missed:\n' + misses.join('\n'));
};
