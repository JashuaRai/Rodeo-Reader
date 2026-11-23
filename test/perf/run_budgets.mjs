// Runs every W1-A budget against one file and returns { numbers, misses }.
// A miss is re-measured once before it counts (the machine is shared).
import { statSync, writeFileSync } from 'node:fs';
import { scrollThrough, memoryNow } from './usage.mjs';
import { BUDGET as B, fileHoldMB, memory, gcMemory, openTimed, scrollPass, thumbPass, editCosts, pointerCost, tabSwitch, zoomCost, median } from './bigdoc.mjs';

// the slowest landing (vector / scan page) and the longest task over a set of scroll passes
export function scrollWorst(passes) {
  const js = passes.flatMap((p) => p.jumps);
  const worst = (scan) => Math.max(0, ...js.filter((j) => j.scan === scan).map((j) => j.ms));
  return { vector: worst(false), scan: worst(true), longMs: Math.max(0, ...js.map((j) => j.longMs)) };
}
export async function runBudgets(launch, file, { small, label = file.split('/').pop(), editPage = 399, log = console.log } = {}) {
  const size = statSync(file).size;
  const huge = size > 100 * 2 ** 20;
  const misses = [];
  const num = { file: label, MB: Math.round(size / 2 ** 20) };
  const miss = (what, got, limit) => misses.push(`${label}: ${what} ${got} > ${limit}`);
  // retry(fn, bad): measure, and once more if the first result misses; keep the better one
  const retry = async (fn, bad) => {
    const a = await fn();
    if (!bad(a)) return a;
    const b = await fn();
    return bad(b) ? a : b;
  };

  // open to first paint (fresh app each time)
  const openLimit = huge ? B.openMsHuge : B.openMs;
  let t = null;
  num.openMs = await retry(async () => {
    if (t) await t.close();
    t = await launch(undefined, { dpr: 2 });
    return openTimed(t, file);
  }, (ms) => ms > openLimit);
  if (num.openMs > openLimit) miss('open ms', num.openMs, openLimit);
  const pages = await t.eval(() => window.__ls.doc.pages.length);
  num.pages = pages;

  // memory after 5 s idle
  await t.win.waitForTimeout(5000);
  num.idle = await memory(t);
  const tabLimit = Math.round(B.idleTabMB + fileHoldMB(size));
  if (num.idle.tab > tabLimit) miss('idle tab MB', num.idle.tab, tabLimit);
  if (num.idle.gpu > B.idleGpuMB) miss('idle GPU MB', num.idle.gpu, B.idleGpuMB);

  // first to last page in 40 jumps, twice (the second pass is the leak check).
  // The first pass after opening is the one a user gets, so a miss is measured
  // again in a fresh app, not by scrolling the warmed-up one again.
  // Every pass is followed by a forced GC; the leak check is the median of the
  // growth over the three passes after the first.
  const pass = async () => {
    const jumps = await scrollPass(t, 40);
    await t.win.waitForTimeout(1500);
    const mem = await memory(t);
    return { jumps, mem, gc: await gcMemory(t) };
  };
  const evalPass = (p) => scrollWorst([p]);
  const badScroll = (s) => s.vector > B.landVectorMs || s.scan > B.landScanMs || s.longMs > B.longTaskMs;
  let p1 = await pass(), p2 = await pass();
  const first = evalPass(p1);
  if (badScroll(first)) {
    log(`${label}: first scroll pass missed (${JSON.stringify(first)}, slowest ${JSON.stringify([...p1.jumps].sort((a, b) => b.longMs - a.longMs).slice(0, 3))}); again in a fresh app`);
    await t.close();
    t = await launch(undefined, { dpr: 2 });
    await openTimed(t, file);
    await t.win.waitForTimeout(5000);
    p1 = await pass();
    p2 = await pass();
  }
  num.scroll = { firstTry: first, tab1: p1.mem.tab, tab2: p2.mem.tab, fp1: p1.mem.tabFootprint, fp2: p2.mem.tabFootprint, gpu: p2.mem.gpu, slowest: [...p1.jumps].sort((a, b) => b.ms - a.ms).slice(0, 3) };
  // (footprint: the resident size also counts freed pages macOS hasn't taken back, hundreds of MB right after a scroll)
  const fpLimit = Math.round(B.scrollTabMB + fileHoldMB(size)), fp = Math.max(p1.mem.tabFootprint ?? 0, p2.mem.tabFootprint ?? 0);
  if (fp > fpLimit) miss('tab footprint MB after scrolling', fp, fpLimit);
  const p3 = await pass(), p4 = await pass();
  // (numbers only: a screen every 16 ms top to bottom, the longest main-thread stall; the footprint 12 s after)
  num.stall16Ms = await scrollThrough(t, 16);
  await t.win.waitForTimeout(12000);
  num.rest = await memoryNow(t);
  const restLimit = Math.round(B.restTabMB + fileHoldMB(size));
  if (num.rest.renderer > restLimit) miss('tab footprint MB at rest after scrolling', num.rest.renderer, restLimit);
  if (num.rest.app > B.restAppMB + fileHoldMB(size)) miss('whole app footprint MB at rest after scrolling', num.rest.app, Math.round(B.restAppMB + fileHoldMB(size)));
  // landings and long tasks: the worst over all four passes
  const all = scrollWorst([p1, p2, p3, p4]);
  Object.assign(num.scroll, all, { perPass: [p1, p2, p3, p4].map(evalPass) });
  if (all.vector > B.landVectorMs) miss('vector landing ms (worst of 4 passes)', all.vector, B.landVectorMs);
  if (all.scan > B.landScanMs) miss('scan landing ms (worst of 4 passes)', all.scan, B.landScanMs);
  if (all.longMs > B.longTaskMs) miss('scroll long task ms (worst of 4 passes)', all.longMs, B.longTaskMs);
  const gcs = [p1, p2, p3, p4].map((p) => p.gc.tab);
  const growth = median([gcs[1] - gcs[0], gcs[2] - gcs[1], gcs[3] - gcs[2]]);
  num.scroll.afterGC = gcs;
  num.scroll.growthMedian = growth;
  if (growth > B.leakMB) miss('tab growth per pass (median of 3, after GC) MB', growth, B.leakMB);

  // thumbnail sidebar end to end
  num.thumbs = await retry(() => thumbPass(t, 40), (r) => r.longMs > B.longTaskMs);
  if (num.thumbs.longMs > B.longTaskMs) miss('thumb scroll long task ms', num.thumbs.longMs, B.longTaskMs);
  if (num.thumbs.kept > B.thumbsKept) miss('thumbnails kept', num.thumbs.kept, B.thumbsKept);
  if (!num.thumbs.painted) miss('thumbnails painted on screen', 0, 'none');

  // zoom on the big document
  await t.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[Math.min(10, window.__ls.doc.pages.length - 1)], false));
  await t.win.waitForTimeout(500);
  num.zoomMs = await retry(async () => median(await zoomCost(t, 3)), (ms) => ms > B.zoomMs);
  if (num.zoomMs > B.zoomMs) miss('zoom repaint ms', num.zoomMs, B.zoomMs);
  await t.eval(() => window.__ls.run('zoomFit'));

  // tab switch big <-> small
  if (small) {
    await t.eval((p) => window.__ls.openPath(p), small);
    await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.views.get(window.__ls.current)?.paintedAt);
    await t.win.waitForTimeout(800);
    const sw = await retry(async () => (await tabSwitch(t, 0, 1, 3)).map((x) => x.ms), (xs) => Math.max(...xs) > B.tabSwitchMs);
    num.tabSwitchMs = Math.max(...sw);
    if (num.tabSwitchMs > B.tabSwitchMs) miss('tab switch ms', num.tabSwitchMs, B.tabSwitchMs);
    await t.eval(() => window.__ls.showTab(0));
    await t.win.waitForTimeout(500);
  }

  // edit costs on page ~400 against the same pages cut down to a 5-page
  // document. Load from other work on the machine drifts, and the first text
  // edit of a session leaves every later pointer event ~1 ms slower (any page
  // count; see the W1-A report), so: one discarded warm-up call, then rounds
  // that alternate which document goes first, compared by the median of all
  // their samples.
  const at = Math.min(editPage, pages - 1);
  const samples = { big: {}, small: {} };
  const add = (side, r) => { for (const k in r) (samples[side][k] ||= []).push(...r[k]); };
  const useSmall = (on) => t.eval(([at, on]) => {
    const a = window.__ls;
    window.__allPages ||= a.doc.pages;
    a.doc.pages = on ? window.__allPages.slice(at - 4, at + 1) : window.__allPages;
    a.current = a.doc.pages.at(on ? 4 : at);
    a.features.refreshAll();
  }, [at, on]);
  // pointer moves cost the same before and after the session's first text edit
  // (the warm-up below includes one)
  const moveBefore = await pointerCost(t, at);
  await editCosts(t, at, 2);
  const moveAfter = await pointerCost(t, at);
  num.pointerMove = { before: moveBefore, after: moveAfter };
  if (moveAfter > moveBefore * B.editRatio + 0.2) miss(`pointer move ms after a text edit (before ${moveBefore})`, moveAfter, Math.round((moveBefore * B.editRatio + 0.2) * 1000) / 1000);
  for (let round = 0; round < 4; round++) {
    for (const side of round % 2 ? ['big', 'small'] : ['small', 'big']) {
      await useSmall(side === 'small');
      await t.win.waitForTimeout(800);
      add(side, await editCosts(t, side === 'small' ? 4 : at, 4));
    }
  }
  await useSmall(false);
  const med2 = (xs) => Math.round(median(xs) * 100) / 100;
  const big = {}, smallDoc = {};
  for (const k in samples.big) (big[k] = med2(samples.big[k])), (smallDoc[k] = med2(samples.small[k]));
  num.edit = { big, small: smallDoc, n: samples.big.lasso.length };
  for (const k of Object.keys(big)) {
    const limit = Math.max(smallDoc[k] * B.editRatio, smallDoc[k] + B.editPlusMs);
    if (big[k] > limit) miss(`edit ${k} ms (small ${smallDoc[k]})`, big[k], Math.round(limit * 10) / 10);
  }
  num.errors = t.errors();
  await t.close();
  log(JSON.stringify(num));
  // the numbers of the last run, per file (npm test only shows output on failure)
  writeFileSync(new URL('../out/', import.meta.url).pathname + `budgets-${label.replace(/\W+/g, '_')}.json`, JSON.stringify({ ...num, errors: undefined, misses }, null, 1));
  return { num, misses };
}
