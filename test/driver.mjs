import { fileURLToPath, pathToFileURL } from 'node:url';
// Scenario driver. node test/driver.mjs <scenario.mjs>
// A scenario exports default async ({ t }) => {...} using the helpers below.
import { _electron as electron } from 'playwright';
import { mkdirSync } from 'node:fs';
import { TMP } from './tmp.mjs';
const root = fileURLToPath(new URL('..', import.meta.url));
const suffix = process.env.LP_TMP_SUFFIX;
export const OUT = root + (suffix ? `test/out/run${suffix}/` : 'test/out/');
mkdirSync(OUT, { recursive: true });

// tests never share the real app's profile (zoom, signatures, window state),
// and each checkout has its own (TMP is per repo root)
// dpr: render as a display with that pixel ratio (the perf probes use 2, like a Retina screen)
export async function launch(file, { userData = TMP + 'profile', timeout = 30000, dpr = 0 } = {}) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  if (!process.env.LS_VISIBLE) env.LS_HIDDEN = '1'; // run in the background unless asked
  // the app's own temp folders go in this checkout's folder too (s25 counts them)
  env.TMPDIR = TMP + 'sys/';
  mkdirSync(env.TMPDIR, { recursive: true });
  const args = ['.'];
  if (userData) args.push(`--user-data-dir=${userData}`);
  if (file) args.push(file.startsWith('/') ? file : root + file);
  const packaged = process.env.PACKAGED && (process.env.PACKAGED === '1' ? root + 'dist.noindex/mac-arm64/Rodeo Reader.app/Contents/MacOS/Rodeo Reader' : process.env.PACKAGED);
  args.push('-ApplePersistenceIgnoreState', 'YES'); // (macOS: no 'reopen windows?' prompt after another instance crashed)
  if (packaged) args.shift();
  const app = await electron.launch({ args, cwd: root, env, ...(packaged ? { executablePath: packaged } : {}) });
  const proc = app.process(); // taken now: asking after the app has gone crashes Playwright
  const win = await app.firstWindow();
  const logs = [];
  win.on('console', (m) => { if (m.type() !== 'debug') logs.push(`[${m.type()}] ${m.text()}`); });
  win.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}\n${e.stack}`));
  await win.setViewportSize?.({ width: 1440, height: 900 }).catch(() => {});
  // hidden windows report a pixel ratio of 1 whatever the screen; emulate one
  if (dpr) await (await win.context().newCDPSession(win)).send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: dpr, mobile: false });
  // painted, and the raster analysis that tools rely on (work scale) has run
  // (polled on a timer: animation frames come seldom in a hidden window, ~4 s apart at times)
  if (file) await win.waitForFunction(() => window.__ls?.doc && document.querySelector('.page canvas.base')?.width > 10 && (window.__ls.current?._infoDone || window.__ls.current?.source.type !== 'pdf'), null, { timeout, polling: 50 });
  await win.waitForTimeout(800);
  const t = makeHelpers(app, win, logs, proc);
  return t;
}

function makeHelpers(app, win, logs, proc) {
  const t = {
    app, win, logs,
    async idle(ms = 300) {
      await win.waitForTimeout(60);
      await win.waitForFunction(() => !window.__ls?.pending && document.getElementById('busy').hidden, null, { timeout: 120000, polling: 30 });
      await win.waitForTimeout(ms);
    },
    // a page point off screen (its view may still be in the render window, 600 px around
    // the viewport): bring the page into view first, painted
    pt: (page, x, y) => win.evaluate(async ([p, x, y]) => {
      const a = window.__ls, pg = a.doc.pages[p], v = a.views.get(pg), vp = document.getElementById('viewport');
      const onScreen = (c) => { const r = vp.getBoundingClientRect(); return c.x >= r.left && c.x < r.left + vp.clientWidth && c.y >= r.top && c.y < r.top + vp.clientHeight; };
      if (v && (!v.visible || !onScreen(a.toClient(p, x, y)))) {
        a.scrollToPage(pg, false);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        // (still off screen, low on a tall page or zoomed in: scroll it to the middle; integ)
        const c = a.toClient(p, x, y), r = vp.getBoundingClientRect();
        if (!onScreen(c)) vp.scrollBy(onScreen({ x: c.x, y: r.top + 1 }) ? 0 : c.x - (r.left + vp.clientWidth / 2), c.y - (r.top + vp.clientHeight / 2));
        for (let i = 0; i < 500 && !(v.visible && v.paintedAt); i++) await new Promise((r) => setTimeout(r, 10));
      }
      return a.toClient(p, x, y);
    }, [page, x, y]),
    async tool(name) { await win.evaluate((n) => window.__ls.setTool(n), name); },
    async move(page, x, y) { const c = await t.pt(page, x, y); await win.mouse.move(c.x, c.y); },
    async click(page, x, y, mods = []) {
      for (const m of mods) await win.keyboard.down(m);
      const c = await t.pt(page, x, y);
      await win.mouse.click(c.x, c.y);
      for (const m of mods) await win.keyboard.up(m);
      await t.idle();
    },
    async dblclick(page, x, y) { const c = await t.pt(page, x, y); await win.mouse.dblclick(c.x, c.y); await t.idle(); },
    // drag through a list of page-unit points
    async drag(page, pts, mods = [], steps = 4) {
      for (const m of mods) await win.keyboard.down(m);
      let c = await t.pt(page, pts[0][0], pts[0][1]);
      await win.mouse.move(c.x, c.y);
      await win.mouse.down();
      for (const [x, y] of pts.slice(1)) {
        c = await t.pt(page, x, y);
        await win.mouse.move(c.x, c.y, { steps });
      }
      await win.mouse.up();
      for (const m of mods) await win.keyboard.up(m);
      await t.idle();
    },
    async dragTo(fromPage, from, toPage, to, mods = []) {
      for (const m of mods) await win.keyboard.down(m);
      const a = await t.pt(fromPage, ...from);
      await win.mouse.move(a.x, a.y);
      await win.mouse.down();
      const b = await t.pt(toPage, ...to);
      await win.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 6 });
      await win.mouse.move(b.x, b.y, { steps: 6 });
      await win.mouse.up();
      for (const m of mods) await win.keyboard.up(m);
      await t.idle();
    },
    lassoRect: (page, x, y, w, h) => t.drag(page, [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y + 1]]),
    // a release as a real hand gives it when the last move is still queued: macOS stamps that move
    // with no button down, so the page gets a buttonless move (and a lost capture) right before the
    // release. Use it in place of win.mouse.up() after the last win.mouse.move(x, y).
    async upLate(x, y) {
      t.cdp ||= await win.context().newCDPSession(win);
      const ev = (type, button) => t.cdp.send('Input.dispatchMouseEvent', { type, x, y, button, buttons: 0, clickCount: type === 'mouseReleased' ? 1 : 0, modifiers: t.heldMods || 0, pointerType: 'mouse' });
      await Promise.all([ev('mouseMoved', 'none'), ev('mouseReleased', 'left')]);
      await win.mouse.up(); // (Playwright's own note of the button; the page has had its release)
    },
    async key(k) { await win.keyboard.press(k); await t.idle(); },
    async type(s) { await win.keyboard.type(s, { delay: 10 }); },
    async shot(name, clip) { await t.idle(200); await win.screenshot({ path: OUT + name + '.png', clip }); return OUT + name + '.png'; },
    // screenshot of a page-unit rectangle
    async shotRect(name, page, x, y, w, h) {
      const a = await t.pt(page, x, y), b = await t.pt(page, x + w, y + h);
      return t.shot(name, { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) });
    },
    eval: (fn, arg) => win.evaluate(fn, arg),
    async zoom(z) { await win.evaluate((z) => window.__ls.commands.zoomFit && (window.__ls.zoom = window.__ls.zoom, 0), z); await win.evaluate((z) => { const a = window.__ls; a.run('zoom100'); }, z); },
    async save(path, flatten = false) { await win.evaluate(([p, f]) => window.__ls.writeDoc(p, { flatten: f }), [path, flatten]); },
    async selectText(str, occurrence = 0) {
      return win.evaluate(([str, occ]) => {
        const ed = document.querySelector('.text-editor');
        const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
        let n, seen = 0;
        while ((n = walker.nextNode())) {
          const i = n.textContent.indexOf(str);
          if (i >= 0 && seen++ === occ) {
            const r = document.createRange();
            r.setStart(n, i);
            r.setEnd(n, i + str.length);
            const s = getSelection();
            s.removeAllRanges();
            s.addRange(r);
            return true;
          }
        }
        return false;
      }, [str, occurrence]);
    },
    editorText: () => win.evaluate(() => [...document.querySelector('.text-editor').children].map((d) => d.textContent)),
    errors: () => logs.filter((l) => /error|warn/i.test(l)),
    close: async () => {
      const shut = (async () => { await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy())).catch(() => {}); await app.close().catch(() => {}); })();
      // a main process stuck on a native dialog never answers: kill it rather than hang the run
      await Promise.race([shut, new Promise((r) => setTimeout(r, 15000))]);
      if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
    },
  };
  return t;
}

if (process.argv[1] && process.argv[1].endsWith('driver.mjs') && process.argv[2]) {
  const mod = await import(new URL(process.argv[2], pathToFileURL(process.cwd() + '/')).href);
  const launched = [];
  const launch2 = async (...a) => { const t = await launch(...a); launched.push(t); return t; };
  try {
    await mod.default({ launch: launch2, OUT });
  } catch (e) {
    console.error('SCENARIO FAILED:', e);
    for (const t of launched) console.error(t.logs.slice(-30).join('\n'));
    process.exitCode = 1;
  }
  for (const t of launched) await t.close();
  process.exit();
}
