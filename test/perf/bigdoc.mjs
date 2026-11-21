import { execFileSync } from 'node:child_process';
import { readFileSync, unlinkSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
// Big-document performance probes (W1-A budgets). Each probe takes a launched app
// (t from driver.launch(), no file yet or the file already open) and returns numbers;
// `check` turns numbers + budgets into a list of misses. Scenarios p110/p111 wire them up.
// Timing on a shared machine is noisy: callers repeat a probe before failing a budget.

export const BUDGET = {
  openMs: 3000, openMsHuge: 6000, // first page painted after open (huge: files over 100 MB)
  idleTabMB: 500, // + the file bytes the tab must hold (see fileHoldMB)
  idleGpuMB: 300,
  landVectorMs: 400, landScanMs: 800, longTaskMs: 100,
  scrollTabMB: 1200, leakMB: 100, // second pass may not grow the tab by more than this
  thumbsKept: 80, // thumbnail canvases alive after scrolling the sidebar end to end
  editRatio: 1.5, editSlackMs: 4, // big-doc action time <= 1.5x small-doc time (+ slack for sub-ms noise)
  tabSwitchMs: 300, zoomMs: 200,
};

// pdf.js holds its own copy of the bytes in its worker (same process) and the app
// keeps one for saving, so a PDF costs the tab twice its size.
export const fileHoldMB = (bytes) => (2 * bytes) / 2 ** 20;

// working set (resident) per process type, plus the tab's macOS phys_footprint
// (what Activity Monitor calls Memory: resident minus pages already handed back)
export async function memory(t) {
  const m = await t.app.evaluate(({ app }) => app.getAppMetrics().map((x) => ({ type: x.type, pid: x.pid, kb: x.memory.workingSetSize })));
  const mb = (type) => Math.round(m.filter((x) => x.type === type).reduce((a, x) => a + x.kb, 0) / 1024);
  return { tab: mb('Tab'), gpu: mb('GPU'), tabFootprint: footprint(m.find((x) => x.type === 'Tab')?.pid) };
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
    for (let k = 0; k <= steps; k++) {
      el.scrollTop = ((el.scrollHeight - el.clientHeight) * k) / steps;
      await new Promise((r) => setTimeout(r, 150));
    }
    await new Promise((r) => setTimeout(r, 800));
    const kept = [...el.querySelectorAll('.thumb canvas')].filter((c) => c.width > 1).length;
    const painted = [...el.querySelectorAll('.thumb')].filter((x) => x.getBoundingClientRect().bottom > 0 && x.getBoundingClientRect().top < innerHeight && x.querySelector('canvas')?.width > 1).length;
    return { longMs: Math.round(Math.max(0, ...window.__lt.slice(lt0).map((e) => e.ms))), kept, painted, total: el.querySelectorAll('.thumb').length };
  }, steps);
}

// ms (median of `reps`) for each edit action on page `pageIdx`. Actions are driven
// with synthetic pointer events and commands inside the page and timed until the
// app is idle again (edit queue drained, nothing pending).
export async function editCosts(t, pageIdx, reps = 7) {
  return t.win.evaluate(async ([pageIdx, reps]) => {
    const a = window.__ls;
    const page = a.doc.pages[pageIdx];
    a.scrollToPage(page, false);
    const idle = async () => {
      for (let i = 0; i < 400; i++) {
        await a.mutate(() => {});
        if (!a.pending && document.getElementById('busy').hidden) return;
        await new Promise((r) => setTimeout(r, 2));
      }
    };
    for (let i = 0; i < 200 && !a.views.get(page)?.paintedAt; i++) await new Promise((r) => setTimeout(r, 20));
    await new Promise((r) => setTimeout(r, 300));
    const vp = document.getElementById('viewport');
    const fire = (type, x, y, target = vp) => {
      const c = a.toClient(pageIdx, x, y);
      const e = new PointerEvent(type, { clientX: c.x, clientY: c.y, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, pointerId: 1, isPrimary: true });
      (type === 'pointerdown' ? document.elementFromPoint(c.x, c.y) || target : window).dispatchEvent(e);
    };
    // events are separate tasks in real life (the handlers run in microtasks)
    const ch = new MessageChannel();
    const tick = () => new Promise((r) => { ch.port1.onmessage = r; ch.port2.postMessage(0); });
    const med = (xs) => xs.slice().sort((p, q) => p - q)[xs.length >> 1];
    const time = async (fn) => {
      const t0 = performance.now();
      await fn();
      await idle();
      return performance.now() - t0;
    };
    const res = {};
    // lasso drag: a 12-point loop
    a.setTool('lasso');
    const lasso = [];
    for (let r = 0; r < reps; r++) {
      lasso.push(await time(async () => {
        fire('pointerdown', 100, 100);
        await tick();
        for (let k = 1; k <= 10; k++) fire('pointermove', 100 + k * 15, 100 + (k % 2) * 40), await tick();
        fire('pointermove', 100, 160);
        await tick();
        fire('pointerup', 100, 160);
      }));
      a.commands.deselect();
      await idle();
    }
    res.lasso = med(lasso);
    // object move: a placed image, dragged 30 units and back
    a.setTool('move');
    const c = document.createElement('canvas');
    c.width = c.height = 200;
    c.getContext('2d').fillRect(0, 0, 200, 200);
    a.features.addImageObject(c, 80, 80, { page, x: 300, y: 300 });
    await idle();
    const move = [];
    for (let r = 0; r < reps; r++) {
      const dx = r % 2 ? -30 : 30;
      const o = page.objects.at(-1);
      move.push(await time(async () => {
        fire('pointerdown', o.x + 40, o.y + 40);
        await tick();
        for (let k = 1; k <= 6; k++) fire('pointermove', o.x + 40 + (dx * k) / 6, o.y + 40), await tick();
        fire('pointerup', o.x + 40 + dx, o.y + 40);
      }));
    }
    res.move = med(move);
    if (a.history.undoStack.length < reps) throw new Error('edit probe: the object moves did not register');
    // undo / redo of those moves
    const undo = [], redo = [];
    for (let r = 0; r < reps; r++) undo.push(await time(() => a.commands.undo()));
    for (let r = 0; r < reps; r++) redo.push(await time(() => a.commands.redo()));
    res.undo = med(undo);
    res.redo = med(redo);
    // typing: a new text box, then one character at a time through the editor
    a.setTool('text');
    await a.features.newTextObject?.length; // (exists)
    const tc = a.toClient(pageIdx, 200, 60);
    document.elementFromPoint(tc.x, tc.y).dispatchEvent(new PointerEvent('pointerdown', { clientX: tc.x, clientY: tc.y, button: 0, buttons: 1, bubbles: true }));
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: tc.x, clientY: tc.y, bubbles: true }));
    for (let i = 0; i < 300 && !a.editor.isOpen; i++) await new Promise((r) => setTimeout(r, 20));
    await idle();
    const typing = [];
    if (a.editor.isOpen) {
      for (let r = 0; r < reps * 2; r++) {
        typing.push(await time(async () => {
          document.execCommand('insertText', false, 'x');
          await new Promise((r) => requestAnimationFrame(r));
        }));
      }
      a.features.commitText();
      await idle();
    }
    res.typing = typing.length ? med(typing) : null;
    a.setTool('move');
    for (const k in res) if (res[k] != null) res[k] = Math.round(res[k] * 10) / 10;
    return res;
  }, [pageIdx, reps]);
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
