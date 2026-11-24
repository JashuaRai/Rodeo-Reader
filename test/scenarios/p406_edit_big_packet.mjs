// Edit printed text through the UI with a cold reader, after scrolling away, and after idle.
import { makeEditPacket } from '../gen/make_editpacket.mjs';
import { execFileSync } from 'node:child_process';
import { cpuBetween } from '../perf/packet-usage.mjs';
import { procs } from '../perf/usage.mjs';
import { TMP } from '../tmp.mjs';

const pages = [37, 100, 203, 301, 430, 602, 750, 803, 1001, 1133];
const zooms = [1, 1.5, 7];
const waits = [['15s', 15000], ['120s', 120000], ['away', 60000]];
const region = { x: 62, y: 43 }; // inside the printed heading on every vector page
const slow = { boxes: 4000, caret: 4500, key: 150 };

async function installProbe(t) {
  await t.app.evaluate(({ ipcMain }) => {
    globalThis.__p406Ocr = 0;
    for (const k of ['ocr', 'feat:ocr-recognize']) {
      const handlers = ipcMain._invokeHandlers, original = handlers.get(k);
      if (original) handlers.set(k, (...args) => {
        globalThis.__p406Ocr++;
        return original(...args);
      });
    }
  });
  await t.win.addInitScript(() => {
    window.p406 = { requests: {} };
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args) {
      const { action, sourceName, data } = message || {};
      if (['GetDocRequest', 'GetPage', 'GetOperatorList', 'GetTextContent'].includes(action)) {
        const k = [data?.docId || sourceName, action, data?.pageIndex ?? '-'].join(' ');
        window.p406.requests[k] = (window.p406.requests[k] || 0) + 1;
      }
      return post.call(this, message, ...args);
    };
    document.addEventListener('pointerdown', () => {
      const sample = window.p406.sample;
      if (sample) sample.down = performance.now();
    }, true);
    document.addEventListener('keydown', (e) => {
      const sample = window.p406.sample;
      if (sample && e.key === 'z') sample.keydown = performance.now();
    }, true);
    document.addEventListener('input', (e) => {
      const sample = window.p406.sample;
      if (sample?.keydown && e.data === 'z' && e.target.matches('.text-editor')) {
        sample.key = performance.now() - sample.keydown;
      }
    });
  });
  await t.win.reload();
  await t.win.waitForFunction(() => window.__ls?.commands, null, { polling: 30 });
}

async function measure(t, file, z, failures, OUT) {
  const check = (ok, message) => { if (!ok) failures.push(`${z * 100}% ${message}`); };
  const ocr = () => t.app.evaluate(() => globalThis.__p406Ocr);
  const cdp = await t.win.context().newCDPSession(t.win);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1440, height: Math.ceil(3.3 * 792 * z + 200), deviceScaleFactor: 2, mobile: false,
  });
  await t.eval((path) => window.__ls.openPath(path), file);
  await t.win.waitForFunction(() => window.__ls.doc?.pages.length === 1200, null, { timeout: 60000, polling: 30 });
  await t.eval((zoom) => window.__ls.setZoom(zoom), z);
  const quiet = () => t.win.waitForFunction(() => window.__ls.quiet() && !window.__lsEditBoxes.busy(), null, { polling: 30, timeout: 240000 });
  await t.tool('text');
  await quiet();

  const requests = () => t.eval(() => ({
    counts: window.p406.requests,
    display: window.__ls.doc.sources[0].pdf.loadingTask.docId,
  }));
  const diff = (a, b, n) => Object.entries(b.counts).flatMap(([k, count]) => {
    const [target, action, index] = k.split(' ');
    const delta = count - (a.counts[k] || 0);
    return delta && (action === 'GetDocRequest' || +index === n - 1) ? [[target === b.display ? 'display' : 'edit', action, delta]] : [];
  });

  // Record when the box layer appears, the caret is in the focused editor, and the typed
  // letter changes its DOM. Use a page coordinate known from the fixture so the click
  // can arrive during the first read, before the text model and its outlines are ready.
  async function visit(n, { resume = false, click = true } = {}) {
    const before = await requests();
    const pt = await t.eval(([n, point, resume, click]) => {
      const a = window.__ls, page = a.doc.pages[n - 1], probe = window.p406;
      const sample = probe.sample = { start: performance.now() };
      if (resume) a.setTool('text');
      {
        a.features.scrollToPage(page, false, point);
        const vp = document.querySelector('#viewport'), bounds = vp.getBoundingClientRect();
        const pt = a.toClient(n - 1, point.x, point.y);
        if (pt.x < bounds.left + 25 || pt.x > bounds.right - 25) vp.scrollLeft += pt.x - bounds.left - vp.clientWidth / 2;
      }
      const view = a.views.get(page);
      const vp = document.querySelector('#viewport').getBoundingClientRect();
      sample.visible = a.doc.pages.slice(n - 4, n + 4).filter((p) => {
        const index = p.index;
        const top = a.toClient(index, 0, 0).y, bottom = a.toClient(index, 0, p.height).y;
        return bottom > vp.top && top < vp.bottom;
      }).length;
      const observe = () => {
        if (sample.boxes == null && view.inner.querySelector('.eb-text')) sample.boxes = performance.now() - sample.start;
        const editor = a.editor.active, selection = getSelection();
        if (sample.down && sample.caret == null && editor?.page === page && document.activeElement === editor.el && selection.isCollapsed && editor.el.contains(selection.anchorNode)) {
          sample.caret = performance.now() - sample.down;
        }
      };
      probe.observer?.disconnect();
      probe.observer = new MutationObserver(observe);
      probe.observer.observe(view.inner, { childList: true, subtree: true });
      const poll = () => {
        if (sample !== probe.sample) return;
        observe();
        if (sample.boxes == null || (click && sample.caret == null)) setTimeout(poll, 4);
      };
      poll();
      return a.toClient(n - 1, point.x, point.y);
    }, [n, region, resume, click]);
    if (click) await t.win.mouse.click(pt.x, pt.y);
    const opened = click && await t.win.waitForFunction(() => window.p406.sample.caret != null, null, { polling: 10, timeout: 5000 }).then(() => true, () => false);
    if (opened) {
      await t.win.keyboard.press('z');
      if (process.env.LS_P406_SAVE === '1' && n === pages[0] && z === 1 && !visit.saved) {
        visit.saved = true;
        await t.win.keyboard.type('QZQ');
        await t.eval(() => window.__ls.commitText());
        await t.save(OUT + 'p406.pdf');
        const page = String(n);
        const printed = execFileSync('pdftotext', ['-f', page, '-l', page, OUT + 'p406.pdf', '-'], { encoding: 'utf8' });
        check(printed.includes('QZQ'), 'the edit is missing from the saved file');
        check(await t.eval((n) => /lsr-/.test(window.__ls.doc.pages[n - 1].objects.at(-1).lines[0].runs[0].style.family), n), 'the editor lost the embedded font');
        await t.eval(() => window.__ls.run('undo'));
      } else {
        await t.win.keyboard.press('Escape');
        await t.eval(() => window.__ls.run('undo'));
      }
    }
    await t.win.waitForFunction(() => window.p406.sample.boxes != null, null, { polling: 10, timeout: 5000 }).catch(() => {});
    await quiet();
    const sample = await t.eval(() => {
      const p = window.p406, { boxes, caret, key, visible } = p.sample;
      p.sample = null;
      p.observer.disconnect();
      return { boxes, caret, key, visible };
    });
    check(sample.visible >= 4, `page ${n}: only ${sample.visible} pages in view`);
    return { page: n, ...sample, requests: diff(before, await requests(), n) };
  }

  const before = await procs(t);
  const batches = {};
  const batch = async (name, order = pages, options) => {
    const rows = batches[name] = [];
    for (const n of order) rows.push(await visit(n, { resume: options?.resume && n === order[0] }));
    console.log('p406', JSON.stringify({ zoom: z, phase: name, rows }));
    for (const r of rows) for (const [kind, max] of Object.entries(slow)) {
      check(r[kind] != null && r[kind] <= max, `${name} page ${r.page}: ${kind} ${r[kind] ?? 'missing'} (limit ${max} ms)`);
    }
  };
  await batch('first');
  for (let k = 0; k < 40; k++) {
    await t.eval((n) => window.__ls.goToPage(n), 400 + (k * 19) % 791);
    await quiet();
  }
  await batch('return');
  const afterVisits = await procs(t);
  for (const [name, ms] of waits) {
    // Leave one of the targets in view for the entire rest. Measure it first on resume.
    const anchor = pages.at(-1);
    if (name === 'away') await t.tool('move');
    const wait = +(process.env.LS_P406_WAIT_SCALE ?? 1) * ms;
    if (wait) await t.win.waitForTimeout(wait);
    await batch(name, [anchor, ...pages.slice(0, -1)], { resume: name === 'away' });
    await t.eval((n) => window.__ls.goToPage(n), anchor);
    await quiet();
  }
  const afterRest = await procs(t);

  for (const page of [211, 999]) {
    const sample = await visit(page, { click: false });
    check(sample.boxes != null && sample.boxes <= slow.boxes, `page ${page}: editable boxes did not appear without a click`);
  }

  // The ruled table has a drawn tick on a page with real text. A click on it
  // must leave the editor closed and must never request recognition.
  const miss = await t.eval(() => {
    const a = window.__ls, n = 1100, u = { x: 62, y: 141 };
    a.features.scrollToPage(a.doc.pages[n - 1], false, u);
    const vp = document.querySelector('#viewport'), r = vp.getBoundingClientRect(), pt = a.toClient(n - 1, u.x, u.y);
    if (pt.x < r.left + 25 || pt.x > r.right - 25) vp.scrollLeft += pt.x - r.left - vp.clientWidth / 2;
    return a.toClient(n - 1, u.x, u.y);
  });
  await t.win.mouse.click(miss.x, miss.y);
  await quiet();
  await t.win.waitForFunction(() => !window.__ls.pending && !window.__ls.editor.isOpen, null, { polling: 25, timeout: 5000 }).catch(() => {});
  const count = await ocr();
  check(count === 0, `${count} OCR requests on printed text pages`);
  for (const [phase, rows] of Object.entries(batches)) {
    if (phase === 'first') continue;
    for (const r of rows) {
      const extra = r.requests.filter(([reader, action]) => reader === 'edit' || action === 'GetTextContent');
      check(!extra.length, `${phase} page ${r.page}: reader repeated ${JSON.stringify(extra)}`);
    }
  }
  const all = await requests();
  const totals = {};
  for (const [key, n] of Object.entries(all.counts)) {
    const [source, action] = key.split(' ');
    const group = `${source === all.display ? 'display' : 'edit'} ${action}`;
    totals[group] = (totals[group] || 0) + n;
  }
  console.log('p406', JSON.stringify({ zoom: z, cpu: { visits: cpuBetween(before, afterVisits), rest: cpuBetween(afterVisits, afterRest) }, ocr: count, totals }));
}

export default async ({ launch, OUT }) => {
  const file = await makeEditPacket(process.env.LS_P406_FILE || TMP + 'editpacket-mixed1200.pdf', 1200);
  const failures = [];
  for (const z of process.env.LS_P406_ZOOM ? [+process.env.LS_P406_ZOOM] : zooms) {
    const t = await launch(undefined, { userData: TMP + `p406-profile-${process.pid}` });
    try {
      await installProbe(t);
      await measure(t, file, z, failures, OUT);
    } finally {
      await t.close();
    }
  }
  if (failures.length) throw new Error(failures.join('\n'));
};
