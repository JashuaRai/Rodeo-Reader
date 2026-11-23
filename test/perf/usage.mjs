// What the app costs: CPU-seconds and memory of every process of it, in the states a user
// leaves it in. CPU is the processes' own CPU time (ps) over a window, so it means the same on
// a loaded machine; memory is macOS's physical footprint (Activity Monitor's Memory), the app's
// own share of it. Everything in a hidden window, made-up documents.
//   env -u ELECTRON_RUN_AS_NODE node test/perf/usage.mjs [scan|vector|packet|tabs] [label]
// (the numbers in docs/MEASUREMENTS.md, "CPU and memory by process")
import { execFileSync } from 'node:child_process';
import { readFileSync, unlinkSync, mkdirSync, writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 'M:SS.cc' or 'H:MM:SS.cc' -> seconds
const secs = (s) => s.split(':').reduce((a, x) => a * 60 + +x, 0);

// every process of the app: the ones Electron lists, and any other child (the OCR and font helpers)
export async function procs(t) {
  const m = await t.app.evaluate(({ app }) => app.getAppMetrics().map((x) => ({ pid: x.pid, type: x.type, wakeups: x.cpu.idleWakeupsPerSecond })));
  const ps = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,time=,rss=,comm=']).toString().trim().split('\n').map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(.*)$/)).filter(Boolean)
    .map(([, pid, ppid, time, rss, comm]) => ({ pid: +pid, ppid: +ppid, cpu: secs(time), rss: rss / 1024, comm }));
  const main = m.find((x) => x.type === 'Browser').pid;
  const mine = new Set([main]);
  for (let n = -1; n !== mine.size; ) (n = mine.size), ps.forEach((p) => mine.has(p.ppid) && mine.add(p.pid));
  const type = new Map(m.map((x) => [x.pid, x.type]));
  const name = (p) => ({ Browser: 'main', Tab: 'renderer', GPU: 'gpu', Utility: 'utility' }[type.get(p.pid)] || p.comm.split('/').pop());
  return ps.filter((p) => mine.has(p.pid) && !/\(ps\)|^ps$/.test(p.comm)).map((p) => ({ pid: p.pid, name: name(p), cpu: p.cpu, rss: p.rss }));
}
// physical footprint (MB) of each pid
export function footprints(pids) {
  const f = TMP + `fp-${process.pid}.json`;
  try {
    execFileSync('/usr/bin/footprint', ['-j', f, ...pids.map(String)], { stdio: 'ignore', timeout: 60000 });
    const out = new Map(JSON.parse(readFileSync(f, 'utf8')).processes.map((p) => [p.pid, p.footprint / 2 ** 20]));
    unlinkSync(f);
    return out;
  } catch {
    return new Map();
  }
}
const sumBy = (list, get) => {
  const o = {};
  for (const p of list) o[p.name] = (o[p.name] || 0) + get(p);
  o.app = list.reduce((a, p) => a + get(p), 0);
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * 100) / 100]));
};
// MB by process kind now (`app`: all of them)
export async function memoryNow(t) {
  const list = await procs(t), fp = footprints(list.map((p) => p.pid));
  const o = Object.fromEntries(Object.entries(sumBy(list, (p) => fp.get(p.pid) || 0)).map(([k, v]) => [k, Math.round(v)]));
  o.rendererRss = Math.round(list.filter((p) => p.name === 'renderer').reduce((a, p) => a + p.rss, 0)); // (resident: also counts freed pages macOS hasn't taken back, and shared libraries)
  return o;
}
// CPU-seconds each kind of process used over `ms`, as CPU-seconds per minute
export async function cpuOver(t, ms = 60000) {
  const a = await procs(t), t0 = Date.now();
  await sleep(ms);
  const b = await procs(t), k = 60000 / (Date.now() - t0), was = new Map(a.map((p) => [p.pid, p.cpu]));
  return sumBy(b.map((p) => ({ ...p, cpu: (p.cpu - (was.get(p.pid) || 0)) * k })), (p) => p.cpu);
}
// the whole document, a screen at a time (the measure.mjs scroll), each page given time to show
export async function scrollThrough(t, pauseMs = 'shown') {
  return t.win.evaluate(async (pause) => {
    const vp = document.getElementById('viewport');
    let last = performance.now(), stall = 0, on = true;
    const tick = () => { const n = performance.now(); stall = Math.max(stall, n - last - 5); last = n; if (on) setTimeout(tick, 5); };
    tick();
    vp.scrollTop = 0;
    // (pause 'shown': every page of the document is given time to show, 1.5 s at most)
    const a = window.__ls, onScreen = () => [...a.views.values()].filter((v) => v.visible && v.el.getBoundingClientRect().bottom > 0 && v.el.getBoundingClientRect().top < innerHeight);
    while (vp.scrollTop + vp.clientHeight < vp.scrollHeight - 2) {
      vp.scrollBy(0, vp.clientHeight);
      await new Promise((r) => setTimeout(r, pause === 'shown' ? 30 : pause));
      for (let i = 0; pause === 'shown' && i < 100 && !(onScreen().length && onScreen().every((v) => v.paintedAt)); i++) await new Promise((r) => setTimeout(r, 15));
    }
    await new Promise((r) => setTimeout(r, 300));
    on = false;
    return Math.round(stall);
  }, pauseMs);
}
export async function openDoc(t, path) {
  await t.win.evaluate((p) => window.__ls.openPath(p), path);
  await t.win.waitForFunction((n) => window.__ls.doc?.path === n && window.__ls.views.get(window.__ls.current)?.paintedAt, path, { timeout: 120000, polling: 100 });
}
// The app at rest: nothing queued, the caches that go at rest gone (the shown pages' decoded
// pictures, 10 s), and a forced collection of the page and of its workers.
export async function atRest(t, ms = 12000) {
  await t.win.waitForTimeout(ms);
  for (let i = 0; i < 300 && !(await t.win.evaluate(() => window.__ls.quiet?.() ?? true)); i++) await sleep(100);
  if (!t._gc) {
    const cdp = (t._gc = await t.win.context().newCDPSession(t.win));
    t._workers = new Set();
    cdp.on('Target.attachedToTarget', (e) => t._workers.add(e.sessionId));
    cdp.on('Target.detachedFromTarget', (e) => t._workers.delete(e.sessionId));
    await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: false });
    await sleep(300);
  }
  for (let k = 0; k < 2; k++) {
    await t._gc.send('HeapProfiler.collectGarbage');
    for (const s of t._workers) await t._gc.send('Target.sendMessageToTarget', { sessionId: s, message: JSON.stringify({ id: 1, method: 'HeapProfiler.collectGarbage' }) }).catch(() => {});
    await sleep(1000);
  }
}
// the window as macOS has it in the background: hidden, background throttling on
export const setHidden = (t, on) => t.app.evaluate(({ BrowserWindow }, on) => {
  const w = BrowserWindow.getAllWindows()[0];
  w.webContents.setBackgroundThrottling(on);
}, on);

// Counts the app's own timer, animation-frame and idle callbacks (main thread): installed by
// reloading the empty window, before any document is open.
export async function countCallbacks(t) {
  await t.win.addInitScript(() => {
    const n = (window.__calls = {});
    const site = () => (new Error().stack.split('\n')[3] || '').replace(/^.*\/(js\/)/, '$1').replace(/\)$/, '');
    for (const name of ['setTimeout', 'setInterval', 'requestAnimationFrame', 'requestIdleCallback']) {
      const own = window[name].bind(window);
      window[name] = (fn, ...a) => {
        if (typeof fn !== 'function') return own(fn, ...a);
        const at = name + ' ' + site();
        return own((...x) => ((n[at] = (n[at] || 0) + 1), fn(...x)), ...a);
      };
    }
  });
  await t.win.reload();
  await t.win.waitForFunction(() => window.__ls?.commands, null, { polling: 100 });
  await t.win.waitForTimeout(1000);
}
export const takeCalls = (t) => t.win.evaluate(() => { const c = { ...window.__calls }; for (const k in window.__calls) delete window.__calls[k]; return c; });

if (process.argv[1]?.endsWith('usage.mjs')) {
  const { launch } = await import('../driver.mjs');
  const { makeBig } = await import('../gen/make_big.mjs');
  const { makeScans } = await import('../gen/make_scans.mjs');
  const { makeOcrPacket } = await import('../gen/make_ocrpacket.mjs');
  const [, , kind = 'scan', label = 'now'] = process.argv;
  const IDLE = +(process.env.IDLE_MS || 60000), only = process.env.STATES?.split(',');
  const scan = await makeScans(TMP + 'scan500.pdf', 500), vector = await makeBig(TMP + 'vector1000.pdf', 1000, { scanEvery: 0 });
  const rows = [];
  let t;
  const row = async (state, { cpu = null, note = '' } = {}) => {
    const mem = await memoryNow(t);
    const calls = await takeCalls(t).catch(() => null);
    rows.push({ state, cpu, mem, note, calls });
    console.log(state, '| cpu s/min', JSON.stringify(cpu), '| MB', JSON.stringify(mem), note, cpu && calls && Object.keys(calls).length ? JSON.stringify(calls) : '');
  };
  const idle = async (state, note) => {
    await takeCalls(t);
    const cpu = await cpuOver(t, IDLE);
    await row(state, { cpu, note });
  };
  const want = (k) => !only || only.includes(k);
  const settle = async () => { for (let i = 0; i < 300 && !(await t.eval(() => window.__ls.quiet())); i++) await sleep(100); await sleep(1500); };
  t = await launch(undefined, { dpr: 2, userData: TMP + 'profile-' + kind });
  await countCallbacks(t);
  await sleep(2000);
  await row('0 empty window');
  if (kind === 'tabs') {
    const copies = [scan, TMP + 'scan500b.pdf', TMP + 'scan500c.pdf'];
    const { copyFileSync } = await import('node:fs');
    for (const c of copies.slice(1)) copyFileSync(scan, c);
    for (const [i, c] of copies.entries()) {
      await openDoc(t, c);
      await settle();
      await scrollThrough(t);
      await settle();
      await row(`i ${i + 1} tabs, the last scrolled through`);
      await idle(`i ${i + 1} tabs, idle`);
    }
  } else {
    const file = kind === 'packet' ? await makeOcrPacket(TMP + 'ocrpacket300.pdf', 300) : kind === 'scan' ? scan : vector;
    await openDoc(t, file);
    await settle();
    await row('a opened');
    if (want('a')) await idle('a opened, idle, in front');
    if (want('b')) {
      await setHidden(t, true);
      console.log('visibility', await t.eval(() => document.visibilityState));
      await idle('b idle, background throttling on');
      await setHidden(t, false);
    }
    if (want('c')) {
      const a = await procs(t), t0 = Date.now();
      const stall = await scrollThrough(t);
      const b = await procs(t), was = new Map(a.map((p) => [p.pid, p.cpu]));
      await row('c scrolled through', { cpu: sumBy(b.map((p) => ({ ...p, cpu: p.cpu - (was.get(p.pid) || 0) })), (p) => p.cpu), note: `(cpu: seconds for the whole scroll, ${((Date.now() - t0) / 1000).toFixed(0)} s; longest stall ${stall} ms)` });
      await idle('d at rest after the scroll');
    }
    if (want('e')) {
      const shown = () => t.eval(() => document.getElementById('sidebar')?.offsetWidth || 0);
      const w0 = await shown();
      await t.eval(() => window.__ls.run('sidebar.toggle'));
      await settle();
      await idle(`e sidebar ${w0 ? 'hidden' : 'shown'}`, `(width ${w0} -> ${await shown()})`);
      await t.eval(() => window.__ls.run('sidebar.toggle'));
      await settle();
      await idle(`e sidebar ${w0 ? 'shown' : 'hidden'}`, `(width ${await shown()})`);
    }
    if (want('f')) {
      await t.eval(() => window.__ls.goToPage(50));
      await t.tool('text');
      const box = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      await t.win.mouse.move(box.x, box.y);
      await sleep(3000);
      await settle();
      await idle('f Edit Text, boxes showing, pointer still', `(${await t.eval(() => window.__lsEditBoxes.layers())} pages with boxes)`);
      await t.tool('move');
    }
    if (want('g')) {
      await t.eval(() => {
        window.__ls.run('search.find');
      });
      await t.win.waitForSelector('#find-q', { timeout: 10000 });
      await t.eval(() => {
        const q = document.getElementById('find-q');
        q.value = 'the';
        q.dispatchEvent(new Event('input'));
      });
      await t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 180000, polling: 250 });
      await settle();
      await row('g Find, all pages indexed', { note: `(${await t.eval(() => window.__ls.search.state().total)} hits)` });
      await idle('g Find open, idle');
      await t.eval(() => window.__ls.run('search.close'));
    }
    if (want('h') && kind !== 'vector') {
      await t.eval(async () => { const j = window.__lsOcr.start(window.__ls.doc.pages.slice(0, 20), { redo: true }); await j.promise; });
      await row('h OCR of 20 pages just done');
      await idle('h 60 s after OCR');
      await idle('h 120 s after OCR');
    }
    if (want('k')) {
      await t.eval(async () => {
        const a = window.__ls, r = await import('./js/raster.js'), p = a.doc.pages[10], s = p.workScale;
        a.goToPage(11);
        a.setSelection(p, r.maskFromRect(60 * s, 60 * s, 480 * s, 600 * s));
      });
      await settle();
      await idle('k a page-sized selection standing, in front');
      await t.eval(() => window.__ls.run('deselect'));
    }
    if (want('j')) {
      await t.eval(() => window.__ls.run('organize.toggle'));
      await settle();
      await sleep(3000);
      await row('j Organize open');
      await t.eval(() => window.__ls.run('organize.toggle'));
      await settle();
      await idle('j Organize closed');
    }
  }
  mkdirSync(TMP + 'usage/', { recursive: true });
  writeFileSync(TMP + `usage/${label}-${kind}.json`, JSON.stringify(rows, null, 1));
  await t.close();
  process.exit();
}
