import { execFileSync } from 'node:child_process';
import { readFileSync, unlinkSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
// Big-document performance probes (W1-A budgets). Each probe takes a launched app
// (t from driver.launch(), no file yet or the file already open) and returns numbers;
// `check` turns numbers + budgets into a list of misses. Scenarios p110/p111 wire them up.
// Timing on a shared machine is noisy: callers repeat a probe before failing a budget.

export const BUDGET = {
  openMs: 3000, openMsHuge: 6000, // first page painted after open (huge: files over 100 MB)
  idleTabMB: 460, // + the file bytes the tab must hold (see fileHoldMB)
  idleGpuMB: 300,
  landVectorMs: 400, landScanMs: 800, longTaskMs: 100,
  // footprint (+ the file): the tab right after a scroll pass, at rest (12 s) after four and a fast
  // scroll; every process of the app at rest then
  scrollTabMB: 800, restTabMB: 700, restAppMB: 1200,
  leakMB: 100, // median growth over three more passes (each after a forced GC)
  thumbsKept: 80, // thumbnail canvases alive after scrolling the sidebar end to end
  // big-doc action time <= the larger of 1.5x and +2 ms of the small-doc time
  // (sub-millisecond actions: ratios are noise); no other slack
  editRatio: 1.5, editPlusMs: 2,
  tabSwitchMs: 300, zoomMs: 200,
};

// The file's bytes live once in the tab process, in pdf.js's worker (a thread of it), for the life
// of the document; the app asks for them when something needs them (pdfengine.js sourceBytes).
// Text editing opens a second pdf.js document (the edit copy) while it is used, but not in these probes.
export const fileHoldMB = (bytes) => bytes / 2 ** 20;

// working set (resident) per process type, plus the tab's macOS phys_footprint
// (what Activity Monitor calls Memory: resident minus pages already handed back)
export async function memory(t) {
  const m = await t.app.evaluate(({ app }) => app.getAppMetrics().map((x) => ({ type: x.type, pid: x.pid, kb: x.memory.workingSetSize })));
  const mb = (type) => Math.round(m.filter((x) => x.type === type).reduce((a, x) => a + x.kb, 0) / 1024);
  return { tab: mb('Tab'), gpu: mb('GPU'), tabFootprint: footprint(m.find((x) => x.type === 'Tab')?.pid) };
}
// memory after a forced garbage collection (main thread; the pdf.js worker's
// own heap is small, see the W1-A report)
export async function gcMemory(t) {
  t._cdp ||= await t.win.context().newCDPSession(t.win);
  await t._cdp.send('HeapProfiler.collectGarbage');
  await t.win.waitForTimeout(1000);
  return memory(t);
}
function footprint(pid) {
  if (!pid) return null;
  try {
    const f = TMP + `fp-${pid}.json`;
    execFileSync('/usr/bin/footprint', ['-j', f, String(pid)], { stdio: 'ignore', timeout: 20000 });
    const mbs = Math.round(JSON.parse(readFileSync(f, 'utf8')).processes[0].footprint / 2 ** 20);
    unlinkSync(f);
    return mbs;
  } catch {
    return null;
  }
}

// open `path` in the running app; ms until page 1 has painted
export async function openTimed(t, path) {
  return t.win.evaluate(async (p) => {
    const a = window.__ls;
    const t0 = performance.now();
    const before = a.doc;
    a.openPath(p);
    for (;;) {
      await new Promise((r) => setTimeout(r, 5));
      const v = a.doc !== before && a.doc && a.views.get(a.doc.pages[0]);
      if (v?.paintedAt) return Math.round(v.paintedAt - t0);
      if (performance.now() - t0 > 60000) return 99999;
    }
  }, path);
}

// in-page: start collecting long tasks into window.__lt
const LONGTASKS = () => {
  if (window.__ltObs) return;
  window.__lt = [];
  window.__ltObs = new PerformanceObserver((l) => window.__lt.push(...l.getEntries().map((e) => ({ at: e.startTime, ms: e.duration }))));
  window.__ltObs.observe({ type: 'longtask', buffered: false });
};

// Jump through the document in `jumps` steps; each step waits for the landing page
// to paint. Returns per-jump { page, ms, scan, longMs }.
export async function scrollPass(t, jumps = 40) {
  await t.win.evaluate(LONGTASKS);
  return t.win.evaluate(async (jumps) => {
    const a = window.__ls, n = a.doc.pages.length, out = [];
    for (let k = 0; k < jumps; k++) {
      const page = a.doc.pages[Math.round((k * (n - 1)) / (jumps - 1))];
      const t0 = performance.now();
      const lt0 = window.__lt.length;
      a.scrollToPage(page, false);
      let ms = 99999;
      for (;;) {
        await new Promise((r) => setTimeout(r, 4));
        const v = a.views.get(page);
        if (v?.paintedAt >= t0 || (v?.renderedScale && v.paintedAt)) { ms = v.paintedAt >= t0 ? v.paintedAt - t0 : 0; break; }
        if (performance.now() - t0 > 10000) break;
      }
      // let the jump's own work (neighbours, analysis) land before the next one;
      // scan or not is known once the landing page's analysis has run
      await new Promise((r) => setTimeout(r, 120));
      for (let i = 0; i < 100 && !page._infoDone; i++) await new Promise((r) => setTimeout(r, 20));
      const lts = window.__lt.slice(lt0).map((e) => e.ms);
      out.push({ page: a.doc.pages.indexOf(page) + 1, ms: Math.round(ms), scan: !!page.scan, longMs: Math.round(Math.max(0, ...lts)) });
    }
    return out;
  }, jumps);
}

// Scroll the thumbnail sidebar top to bottom; returns the worst long task and how
// many thumbnail canvases hold pixels afterwards.
export async function thumbPass(t, steps = 40) {
  await t.win.evaluate(LONGTASKS);
  return t.win.evaluate(async (steps) => {
    const el = document.getElementById('thumbs');
    const lt0 = window.__lt.length;
    // thumbnails holding pixels, over every page's thumbnail (in the DOM or not): the peak during the pass
    let peak = 0;
    for (let k = 0; k <= steps; k++) {
      el.scrollTop = ((el.scrollHeight - el.clientHeight) * k) / steps;
      await new Promise((r) => setTimeout(r, 150));
      peak = Math.max(peak, window.__ls.thumbsHeld());
    }
    await new Promise((r) => setTimeout(r, 800));
    const kept = Math.max(peak, window.__ls.thumbsHeld());
    const painted = [...el.querySelectorAll('.thumb')].filter((x) => x.getBoundingClientRect().bottom > 0 && x.getBoundingClientRect().top < innerHeight && x.querySelector('canvas')?.width > 1).length;
    return { longMs: Math.round(Math.max(0, ...window.__lt.slice(lt0).map((e) => e.ms))), kept, painted, total: el.querySelectorAll('.thumb').length };
  }, steps);
}

// Main-thread ms samples (`reps` of each) for each edit action on page `pageIdx`,
// driven with real input (Playwright mouse / keyboard, as a user's events
// arrive). An action's time is the run time of the tasks its input events
// started (each measured from the event to the end of its task, microtasks
// included) plus the drain until the app is idle again. Every repetition checks
// that the edit really happened.
export async function editCosts(t, pageIdx, reps = 9) {
  const win = t.win;
  await win.evaluate(async (i) => {
    const a = window.__ls;
    a.goToPage(i + 1);
    for (let k = 0; k < 200 && !a.views.get(a.doc.pages[i])?.paintedAt; k++) await new Promise((r) => setTimeout(r, 20));
    if (!window.__busyOn) {
      window.__busyOn = true;
      window.__busy = 0;
      const ch = new MessageChannel(), starts = [];
      ch.port1.onmessage = () => (window.__busy += performance.now() - starts.shift());
      for (const type of ['pointerdown', 'pointermove', 'pointerup', 'keydown', 'keyup', 'input'])
        window.addEventListener(type, () => (starts.push(performance.now()), ch.port2.postMessage(0)), true);
    }
  }, pageIdx);
  // the page as it was: the objects added here are taken out again at the end,
  // so later calls (and the other document, which shares the page) start alike
  await win.evaluate((i) => { const p = window.__ls.doc.pages[i]; window.__probeStart = { page: p, objects: p.objects, layers: p.layers }; }, pageIdx);
  await win.waitForTimeout(300);
  // background work (neighbour renders, thumbnails) would land in the measured
  // tasks' queue: start each repetition with the app quiet
  const begin = () => win.evaluate(async () => {
    for (let i = 0; i < 500 && !window.__ls.quiet(); i++) await new Promise((r) => setTimeout(r, 10));
    window.__busy = 0;
  });
  const finish = () => win.evaluate(async () => {
    const a = window.__ls, t0 = performance.now();
    // (yields without setTimeout's clamp: a sub-millisecond action isn't timed as a timer tick)
    const ch = new MessageChannel(), tick = () => new Promise((r) => ((ch.port1.onmessage = r), ch.port2.postMessage(0)));
    for (let i = 0; i < 4000; i++) {
      await a.mutate(() => {});
      if (!a.pending && document.getElementById('busy').hidden) break;
      await tick();
    }
    return window.__busy + (performance.now() - t0);
  });
  const med = (xs) => xs.slice().sort((p, q) => p - q)[xs.length >> 1];
  const pt = (x, y) => win.evaluate(([i, x, y]) => window.__ls.toClient(i, x, y), [pageIdx, x, y]);
  const check = async (what, fn, v) => {
    const ok = await win.evaluate(fn, [pageIdx, v]);
    if (!ok) {
      const diag = await win.evaluate((i) => {
        const a = window.__ls, v = a.views.get(a.doc.pages[i]), r = v.el.getBoundingClientRect(), c = a.toClient(i, 100, 100);
        return { tool: a.tool, sel: !!a.sel, cur: a.doc.pages.indexOf(a.current), visible: v.visible, connected: v.el.isConnected, rect: [Math.round(r.top), Math.round(r.height)], at: [Math.round(c.x), Math.round(c.y)], hit: document.elementFromPoint(c.x, c.y)?.className, st: document.getElementById('viewport').scrollTop, zoom: a.zoom };
      }, pageIdx);
      throw new Error(`edit probe: ${what} had no effect on page ${pageIdx + 1}: ${JSON.stringify(diag)}`);
    }
  };
  const res = {};

  // lasso: a 12-point loop; it must leave a selection with area
  await win.evaluate(() => window.__ls.setTool('lasso'));
  const loop = [];
  for (let k = 0; k <= 10; k++) loop.push(await pt(100 + k * 15, 100 + (k % 2) * 40));
  loop.push(await pt(100, 160));
  const lasso = [];
  for (let r = 0; r < reps; r++) {
    await begin();
    await win.mouse.move(loop[0].x, loop[0].y);
    await win.mouse.down();
    for (const p of loop.slice(1)) await win.mouse.move(p.x, p.y);
    await win.mouse.up();
    lasso.push(await finish());
    await check('lasso', ([i]) => { const s = window.__ls.sel; return s && s.page === window.__ls.doc.pages[i] && s.mask.w > 10 && s.mask.h > 10; });
    await win.evaluate(() => window.__ls.commands.deselect());
  }
  res.lasso = lasso;

  // object move: a placed image dragged 30 units right / left; its x must change
  // (exactly: snapping to guides off for this timing probe; p306 times the guides, w5-i)
  await win.evaluate(async (i) => {
    const a = window.__ls, page = a.doc.pages[i], c = document.createElement('canvas');
    window.__lsGuides?.set(false);
    a.setTool('move');
    c.width = c.height = 200;
    c.getContext('2d').fillRect(0, 0, 200, 200);
    a.features.addImageObject(c, 80, 80, { page, x: 300, y: 300 });
    await a.mutate(() => {});
  }, pageIdx);
  const move = [];
  for (let r = 0; r < reps; r++) {
    const x0 = await win.evaluate((i) => window.__ls.doc.pages[i].objects.at(-1).x, pageIdx);
    const dx = r % 2 ? -30 : 30;
    const a0 = await pt(x0 + 40, 340), a1 = await pt(x0 + 40 + dx, 340);
    await begin();
    await win.mouse.move(a0.x, a0.y);
    await win.mouse.down();
    for (let k = 1; k <= 6; k++) await win.mouse.move(a0.x + ((a1.x - a0.x) * k) / 6, a0.y);
    await win.mouse.up();
    move.push(await finish());
    await check('object move', ([i, want]) => Math.abs(window.__ls.doc.pages[i].objects.at(-1).x - want) < 1, x0 + dx);
  }
  res.move = move;

  // undo / redo of those moves: each must change the object's x
  for (const cmd of ['undo', 'redo']) {
    const xs = [];
    for (let r = 0; r < reps; r++) {
      const x0 = await win.evaluate((i) => window.__ls.doc.pages[i].objects.at(-1)?.x, pageIdx);
      xs.push(await win.evaluate(async (cmd) => {
        const a = window.__ls, t0 = performance.now();
        await a.commands[cmd]();
        await a.mutate(() => {});
        return performance.now() - t0;
      }, cmd));
      await check(cmd, ([i, x0]) => window.__ls.doc.pages[i].objects.at(-1)?.x !== x0, x0);
    }
    res[cmd] = xs;
  }

  // typing into a new text box, in batches of 50 keys (one key is too cheap to
  // time against a ratio); the text must grow by 50
  await win.evaluate(() => window.__ls.setTool('addtext'));
  // (blank paper above the heading: a press within 3 px of a block's outline picks the block, w4-h)
  const tp = await pt(200, 20);
  await win.mouse.click(tp.x, tp.y);
  await win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 20000 });
  await finish();
  const typing = [];
  for (let r = 0; r < reps; r++) {
    if (r) await win.keyboard.press('Enter'); // (a line each: text past the page's edge is never committed)
    const n0 = await win.evaluate(() => document.querySelector('.text-editor').innerText.split('x').length);
    await begin();
    // a key's time: from its keydown to the end of its input event's handlers (the frames the
    // browser paints between keys are not the app's work, and they made this mostly noise)
    await win.evaluate(() => {
      window.__keyBusy = 0;
      if (window.__keyOn) return;
      window.__keyOn = true;
      let t0 = 0;
      window.addEventListener('keydown', () => (t0 = performance.now()), true);
      window.addEventListener('input', () => t0 && queueMicrotask(() => ((window.__keyBusy += performance.now() - t0), (t0 = 0))));
    });
    for (let k = 0; k < 50; k++) await win.keyboard.press('x');
    await finish();
    typing.push(await win.evaluate(() => window.__keyBusy));
    await check('typing', ([, n0]) => document.querySelector('.text-editor').innerText.split('x').length === n0 + 50, n0);
  }
  res.typing = typing;
  await win.evaluate(() => { window.__ls.features.commitText(); window.__ls.setTool('move'); });
  await finish();
  await win.evaluate(async () => {
    const a = window.__ls, st = window.__probeStart;
    await a.mutate(() => {
      st.page.objects = st.objects;
      st.page.layers = st.layers;
      a.features.refreshAll();
    });
  });
  return res; // raw samples (ms) per action; callers take medians
}

// Main-thread ms per pointer move over page `pageIdx` (move tool, nothing under
// the pointer): the median of 5 runs of 40 moves.
export async function pointerCost(t, pageIdx) {
  const win = t.win;
  await win.evaluate(async (i) => {
    const a = window.__ls;
    a.setTool('move');
    a.goToPage(i + 1);
    for (let k = 0; k < 200 && !(a.views.get(a.doc.pages[i])?.paintedAt && a.quiet()); k++) await new Promise((r) => setTimeout(r, 20));
    if (!window.__moveBusyOn) {
      window.__moveBusyOn = true;
      const ch = new MessageChannel(), starts = [];
      ch.port1.onmessage = () => (window.__moveBusy += performance.now() - starts.shift());
      window.addEventListener('pointermove', () => (starts.push(performance.now()), ch.port2.postMessage(0)), true);
    }
  }, pageIdx);
  const p = await win.evaluate((i) => window.__ls.toClient(i, 100, 100), pageIdx);
  const runs = [];
  for (let r = 0; r < 5; r++) {
    await win.evaluate(() => (window.__moveBusy = 0));
    for (let k = 0; k < 40; k++) await win.mouse.move(p.x + (k % 20) * 10, p.y + (k % 7) * 10);
    await win.waitForTimeout(60);
    runs.push(await win.evaluate(() => window.__moveBusy / 40));
  }
  return Math.round(median(runs) * 1000) / 1000;
}

// switch between tab i and tab j `reps` times; ms until the target's first visible page has painted
export async function tabSwitch(t, i, j, reps = 4) {
  return t.win.evaluate(async ([i, j, reps]) => {
    const a = window.__ls, out = [];
    for (let r = 0; r < reps * 2; r++) {
      const to = r % 2 ? i : j;
      const t0 = performance.now();
      await a.showTab(to);
      for (;;) {
        const v = a.views.get(a.current);
        if (v?.paintedAt && v.renderedScale) break;
        await new Promise((r) => setTimeout(r, 4));
        if (performance.now() - t0 > 10000) break;
      }
      out.push({ to, ms: Math.round(performance.now() - t0) });
      await new Promise((r) => setTimeout(r, 200));
    }
    return out;
  }, [i, j, reps]);
}

// zoom in and out on the current page; ms until every page on screen is repainted at the new scale
export async function zoomCost(t, reps = 4) {
  return t.win.evaluate(async (reps) => {
    const a = window.__ls, out = [];
    const vp = document.getElementById('viewport').getBoundingClientRect();
    const onScreen = () => [...a.views.values()].filter((v) => { const b = v.el.getBoundingClientRect(); return b.bottom > vp.top && b.top < vp.bottom; });
    for (let r = 0; r < reps * 2; r++) {
      const t0 = performance.now();
      // a new level every time, so no cached bitmap answers
      a.setZoom(a.zoom * (r % 2 ? 0.93 : 1.17));
      for (;;) {
        await new Promise((r) => setTimeout(r, 4));
        const vs = onScreen();
        if (vs.length && vs.every((v) => v.paintedAt >= t0 && Math.abs(v.renderedScale - v.displayScale()) < 1e-4)) break;
        if (performance.now() - t0 > 10000) break;
      }
      out.push(Math.round(performance.now() - t0));
      await new Promise((r) => setTimeout(r, 200));
    }
    return out;
  }, reps);
}

export const median = (xs) => xs.slice().sort((p, q) => p - q)[xs.length >> 1];
