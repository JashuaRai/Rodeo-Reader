// At rest the app costs close to nothing (perf/cpu-ram): CPU-seconds of every process of it (ps)
// and the page's own timer callbacks, over half a minute each: a scan document just opened, with
// the window in front; with background throttling on (what a hidden window has); right after a
// scroll through all of it (pages the scroll passed are not worked on afterwards); with the Text
// tool's boxes showing; a selection whose ants march costs little, and nothing in the back.
// CPU time, not wall clock: the same on a loaded machine. Budgets are CPU-seconds per minute
// (0.6 = 1% of a core); before: 0.13, 0.04, 28.7, 0.14, 1.6 and 1.6, with 5.6 wakeups a second.
import { makeScans } from '../gen/make_scans.mjs';
import { TMP } from '../tmp.mjs';
import { openDoc, cpuOver, scrollThrough, setHidden, countCallbacks, takeCalls } from '../perf/usage.mjs';
const FRONT = 0.6, BACK = 0.4, AFTER_SCROLL = 1.5, ANTS = 4;
const WINDOW = 30000;
export default async ({ launch }) => {
  const file = await makeScans(TMP + 'scan300.pdf', 300);
  const t = await launch(undefined, { dpr: 2 });
  await countCallbacks(t);
  const misses = [];
  const rest = async (what, limit, calls = 2) => {
    const once = async () => {
      await takeCalls(t);
      const cpu = await cpuOver(t, WINDOW), c = await takeCalls(t), n = Object.values(c).reduce((a, b) => a + b, 0);
      return { cpu, c, n, bad: cpu.app > limit || n > calls };
    };
    let r = await once();
    if (r.bad) r = await once(); // (something of the machine's landed in the window: once more)
    console.log(`${what}: ${cpuText(r.cpu)} (limit ${limit}), ${r.n} callbacks`);
    if (r.cpu.app > limit) misses.push(`${what}: ${r.cpu.app} CPU-s a minute > ${limit}`);
    if (r.n > calls) misses.push(`${what}: ${r.n} timer callbacks in ${WINDOW / 1000} s > ${calls}: ${JSON.stringify(r.c)}`);
  };
  const cpuText = (c) => `${c.app} CPU-s a minute (renderer ${c.renderer}, GPU ${c.gpu}, main ${c.main})`;
  const settle = async () => { for (let i = 0; i < 300 && !(await t.eval(() => window.__ls.quiet())); i++) await t.win.waitForTimeout(100); await t.win.waitForTimeout(12000); };
  await openDoc(t, file);
  await settle();
  await rest('opened, in front', FRONT, 1);
  await setHidden(t, true);
  await rest('throttled', BACK, 1);
  await setHidden(t, false);
  // no settling here: what is left over from the scroll is what is measured
  await scrollThrough(t);
  await t.win.waitForTimeout(3000);
  await takeCalls(t);
  const after = await cpuOver(t, WINDOW), left = await t.eval(() => window.__ls.quiet());
  console.log(`the half minute after a scroll through 300 pages: ${cpuText(after)} (limit ${AFTER_SCROLL})`);
  if (after.app > AFTER_SCROLL || !left) misses.push(`after a scroll: ${after.app} CPU-s a minute > ${AFTER_SCROLL}, quiet ${left}`);
  // the Text tool's boxes showing, the pointer still
  await t.eval(() => window.__ls.goToPage(50));
  await t.tool('text');
  await t.win.mouse.move(700, 450);
  await settle();
  await rest('Edit Text, boxes showing', FRONT);
  await t.tool('move');
  // a selection: its ants march in front (costing little), and stand still in the back
  await t.eval(async () => {
    const a = window.__ls, r = await import('./js/raster.js'), p = a.doc.pages[49], s = p.workScale;
    a.setSelection(p, r.maskFromRect(60 * s, 60 * s, 480 * s, 600 * s));
  });
  await settle();
  await rest('a selection, in front', ANTS, 1e9);
  const ants = async () => { await takeCalls(t); await t.win.waitForTimeout(3000); return Object.entries(await takeCalls(t)).filter(([k]) => /setInterval/.test(k)).reduce((n, [, v]) => n + v, 0); };
  if (!((await ants()) > 5)) misses.push('the ants do not march in front');
  // (Playwright keeps the page focused: the page's own answer is what the app looks at)
  await t.eval(() => (document.hasFocus = () => false));
  await t.win.waitForTimeout(500);
  const back = await ants();
  if (back) misses.push(`the ants march in the back (${back} ticks in 3 s)`);
  await t.eval(() => { delete document.hasFocus; window.dispatchEvent(new Event('focus')); });
  if (!((await ants()) > 5)) misses.push('the ants do not march again in front');
  if (misses.length) throw new Error('budget missed:\n' + misses.join('\n'));
};
