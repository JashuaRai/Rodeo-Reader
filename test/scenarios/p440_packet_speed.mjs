// Editing stays quick on a packet: 1200 made-up pages (make_speed_packet.py: a font subset per
// page, label and value rows, paragraphs, ruled tables, runs of scans), four or more pages in
// view. On a first visit (the click comes before the page is read), a return visit and after
// rests (50 s with the page in view, a minute in another tool): the time to the boxes of every
// page in view and from a click to its editor; what the pdf.js readers were asked again; the app's CPU-seconds, so a loaded machine
// hides nothing. A click anywhere on a printed page (a drawn tick, blank paper) sends nothing to
// recognition. Measured on 5fb6981 (boxes / click, median ms): first 1796 / 826, return 117 / 130,
// after 50 s 137 / 135, after a minute away 121 / 112; CPU-seconds 13.5, 3.4, 4.7, 3.2; no list or
// text of a page read again. The limits leave room for a loaded machine: the counts decide. Fails
// on cb4d0c4 (the edit copy read every page again on a return, and was opened again after a minute
// away), and on ec6985c (a click on a drawn tick before its page was read sent it to recognition).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { TMP } from '../tmp.mjs';

const PAGES = [37, 101, 203, 302, 432, 605, 751, 498, 804]; // (page indices: printed; from 498 scans are in view too, one under an invisible layer)
const HEAD = { x: 90, y: 47 }; // in the heading of every printed page
// a page seen before: nothing of it is read again (its text, the edit copy's lists), and no
// document is opened a second time
const AGAIN = { boxes: 450, click: 450, worst: 900, opened: 0, opsEdit: 0, textEdit: 0, textShown: 0 };
const secs = (s) => s.split(':').reduce((a, x) => a * 60 + +x, 0);

// CPU-seconds so far of every process of the app
async function cpu(t) {
  const main = await t.app.evaluate(() => process.pid);
  const ps = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,time=']).toString().trim().split('\n').map((l) => l.trim().split(/\s+/));
  const mine = new Set([String(main)]);
  for (let n = -1; n !== mine.size; ) (n = mine.size), ps.forEach(([p, pp]) => mine.has(pp) && mine.add(p));
  return ps.reduce((s, [p, , time]) => s + (mine.has(p) ? secs(time) : 0), 0);
}

export default async ({ launch }) => {
  const file = process.env.LP_PACKET || TMP + 'speed1200.pdf';
  if (!existsSync(file)) execFileSync(new URL('../.venv/bin/python', import.meta.url).pathname, ['-I', new URL('../gen/make_speed_packet.py', import.meta.url).pathname, file]);
  const t = await launch(undefined, { userData: TMP + 'p440-profile' });
  const fails = [], row = (name, o) => console.log('p440', name, JSON.stringify(o));
  const check = (ok, what) => { if (!ok) fails.push(what), console.log('BAD  ' + what); };
  await t.app.evaluate(({ ipcMain }) => {
    globalThis.__ocr = 0;
    for (const k of ['ocr', 'feat:ocr-recognize']) {
      const was = ipcMain._invokeHandlers.get(k);
      if (was) ipcMain._invokeHandlers.set(k, (...a) => (globalThis.__ocr++, was(...a)));
    }
  });
  const ocr = () => t.app.evaluate(() => globalThis.__ocr);
  // (what the readers are asked: pdf.js's own messages to its workers)
  await t.win.addInitScript(() => {
    window.__asked = {};
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (m, ...a) {
      // (the display's reader and the edit copy's apart)
      if (['GetDocRequest', 'GetOperatorList', 'GetTextContent'].includes(m?.action)) {
        const k = { GetDocRequest: 'opened', GetOperatorList: 'ops', GetTextContent: 'text' }[m.action] + (m.sourceName === window.__ls?.doc?.sources[0]?.pdf.loadingTask.docId ? 'Shown' : m.action === 'GetDocRequest' ? '' : 'Edit');
        window.__asked[k] = (window.__asked[k] || 0) + 1;
      }
      return post.call(this, m, ...a);
    };
    document.addEventListener('pointerdown', () => { if (window.__v && !window.__v.down) window.__v.down = performance.now(); }, true);
  });
  await t.win.reload();
  await t.win.waitForFunction(() => window.__ls?.commands, null, { polling: 30 });
  const cdp = await t.win.context().newCDPSession(t.win);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 2000, deviceScaleFactor: 2, mobile: false });
  await t.eval((f) => window.__ls.openPath(f), file);
  await t.win.waitForFunction(() => window.__ls.doc?.pages.length === 1200, null, { timeout: 60000, polling: 30 });
  await t.eval(() => window.__ls.setZoom(0.55));
  const quiet = () => t.win.waitForFunction(() => window.__ls.quiet() && !window.__lsEditBoxes.busy() && !window.__ls.pending, null, { polling: 30, timeout: 60000 });
  await t.tool('text');
  await quiet();
  const asked = () => t.eval(() => ({ ...window.__asked }));
  const more = (a, b) => Object.fromEntries(Object.keys(b).map((k) => [k, b[k] - (a[k] || 0)]).filter(([, n]) => n));

  // page n (index) to the top of the view; a click on its heading, at once or when all is read
  async function visit(n, { early = false, stay = false } = {}) {
    const a0 = await asked();
    const pt = await t.eval(([n, HEAD, stay]) => {
      const a = window.__ls, vp = document.getElementById('viewport');
      window.__v = { t0: performance.now(), down: 0, boxes: 0, open: 0 };
      if (!stay) {
        a.scrollToPage(a.doc.pages[n], false);
        vp.scrollTop += a.toClient(n, 0, 0).y - vp.getBoundingClientRect().top - 12;
      }
      const R = vp.getBoundingClientRect(), shown = a.doc.pages.map((p, i) => i).slice(Math.max(0, n - 6), n + 7).filter((i) => a.toClient(i, 0, a.doc.pages[i].height).y > R.top && a.toClient(i, 0, 0).y < R.bottom);
      window.__v.shown = shown.length;
      const v = window.__v, poll = () => {
        if (window.__v !== v) return;
        if (!v.open && a.editor.isOpen) v.open = performance.now();
        if (!v.boxes && shown.every((i) => window.__lsEditBoxes.boxes(i) || (a.editor.active?.page === a.doc.pages[i]))) v.boxes = performance.now();
        if (!v.boxes || !v.open) setTimeout(poll, 4);
      };
      poll();
      return a.toClient(n, HEAD.x, HEAD.y);
    }, [n, HEAD, stay]);
    const boxes = () => t.win.waitForFunction(() => window.__v.boxes, null, { polling: 10, timeout: 20000 }).catch(() => {});
    if (!early) await boxes();
    await t.win.mouse.click(pt.x, pt.y);
    await t.win.waitForFunction(() => window.__v.open, null, { polling: 10, timeout: 20000 }).catch(() => {});
    await boxes();
    const r = await t.eval(() => { const v = window.__v; window.__v = null; return { shown: v.shown, boxes: v.boxes && Math.round(v.boxes - v.t0), click: v.open && Math.round(v.open - v.down) }; });
    if (r.click) await t.win.keyboard.press('Escape');
    await quiet();
    return { n, ...r, asked: more(a0, await asked()) };
  }
  const mid = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1], sum = (rows, k) => rows.reduce((s, r) => s + (r.asked[k] || 0), 0);
  async function phase(name, pages, opts, limits) {
    const c0 = await cpu(t), rows = [];
    for (const n of pages) rows.push(await visit(n, typeof opts === 'function' ? opts(n) : opts));
    const o = {
      boxes: mid(rows.map((r) => r.boxes || 20000)), click: mid(rows.map((r) => r.click || 20000)), worst: Math.max(...rows.map((r) => r.click || 20000)),
      opened: sum(rows, 'opened'), opsEdit: sum(rows, 'opsEdit'), opsShown: sum(rows, 'opsShown'), textEdit: sum(rows, 'textEdit'), textShown: sum(rows, 'textShown'),
      cpu: +((await cpu(t)) - c0).toFixed(2), shown: Math.min(...rows.map((r) => r.shown)),
    };
    row(name, o);
    if (process.env.LP_ROWS) for (const r of rows) row('  ', r);
    check(o.shown >= 4, `${name}: ${o.shown} pages in view`);
    for (const [k, v] of Object.entries(limits)) check(o[k] <= v, `${name}: ${k} ${o[k]}, at most ${v}`);
    return rows;
  }
  const last = PAGES.at(-1);
  await phase('first', PAGES, { early: true }, { boxes: 2500, click: 1300, worst: 2000, opened: 0, opsEdit: 5 * PAGES.length, textEdit: 0, textShown: 8 * PAGES.length, cpu: 20 });
  // (other pages meanwhile: what a reader keeps of the first ones is what it keeps in use)
  for (let k = 0; k < 24; k++) {
    await t.eval((n) => { const a = window.__ls; a.scrollToPage(a.doc.pages[n], false); }, 860 + ((k * 41) % 140));
    await quiet();
  }
  // (the last of them is read once the view rests, 200 ms after the scroll: not a page of this phase)
  await t.win.waitForTimeout(600);
  await quiet();
  await phase('return', PAGES, {}, { ...AGAIN, cpu: 10 });
  // the last page is in view during a rest, and is clicked first after it
  const top = async (n) => { await t.eval((n) => { const a = window.__ls, vp = document.getElementById('viewport'); a.scrollToPage(a.doc.pages[n], false); vp.scrollTop += a.toClient(n, 0, 0).y - vp.getBoundingClientRect().top - 12; }, n); await quiet(); };
  await top(last);
  await t.win.waitForTimeout(50000);
  await phase('rest 50 s', [last, ...PAGES.slice(0, 3)], (n) => ({ stay: n === last }), { ...AGAIN, cpu: 8 });
  // away: another tool for a minute, then the Text tool again
  await top(last);
  await t.tool('move');
  await t.win.waitForTimeout(60000);
  await t.tool('text');
  await phase('away 60 s', [last, ...PAGES.slice(0, 3)], (n) => ({ stay: n === last }), { ...AGAIN, cpu: 8 });
  // clicks that find no text: a drawn tick, blank paper; at once (the page never seen) and again
  for (const [n, u] of [[245, { x: 280, y: 83 }], [245, { x: 280, y: 83 }], [255, { x: 280, y: 83 }], [265, { x: 600, y: 400 }], [266, { x: 300, y: 786 }]]) {
    const pt = await t.eval(([n, u]) => { const a = window.__ls; a.scrollToPage(a.doc.pages[n], false); return a.toClient(n, u.x, u.y); }, [n, u]);
    await t.win.mouse.click(pt.x, pt.y);
    await t.idle(100);
    await quiet();
    check(!(await t.eval(() => window.__ls.editor.isOpen)), `a click on no text opened an editor (page ${n + 1})`);
  }
  check((await ocr()) === 0, `${await ocr()} pages sent to recognition`);
  await t.close();
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p440 ok');
};
