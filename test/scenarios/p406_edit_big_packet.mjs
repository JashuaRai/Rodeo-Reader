// Editing a big packet costs nothing it did not cost before the memory work (perf/cpu-ram): 1200
// pages of vector print, fonts of their own on every page, paragraph pages and flow-sheet tables
// with drawn ticks and a logo, in a tall window (four or five pages in the render window).
// What is counted, so that a loaded machine can't hide it: what the click, the return and the
// rest make the two pdf.js readers do. A page read once is never read again by the edit copy: not
// on coming back after forty other pages, not by a click at once, after 15 s, after 2 minutes, nor
// after leaving Edit Text for a minute; the copy is opened once. Times are held to limits many times
// what they are, as a last line. And recognition: a click with the Text tool on a page that has text
// never starts one, wherever it lands and whether or not the page's text had been read by then.
// (Fails at cb4d0c4: the edit copy kept two pages, closed after 45 s, and a click before the model
// was read recognized the page for any ink near it.)
import { makeEditPacket } from '../gen/make_editpacket.mjs';
import { pdftext } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';
const BOXES = 3000, BOXES_AGAIN = 1200, CLICK = 1200; // ms
const TABLES = [2, 203, 602, 1001], NOTES = [100, 301, 750]; // page numbers
export default async ({ launch, OUT }) => {
  const file = await makeEditPacket(TMP + 'editpacket1200.pdf', 1200);
  const t = await launch(undefined, { dpr: 2 });
  await t.app.evaluate(({ ipcMain }) => { const m = ipcMain._invokeHandlers; globalThis.__ocr = 0; for (const k of ['ocr', 'feat:ocr-recognize']) { const h = m.get(k); m.set(k, (...a) => (globalThis.__ocr++, h(...a))); } });
  const ocr = () => t.app.evaluate(() => globalThis.__ocr);
  // what is asked of each pdf.js reader (its document's number): operator lists, documents opened
  await t.win.addInitScript(() => {
    window.__asked = {};
    const own = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (m, ...a) {
      if (m?.action) { const k = `${m.targetName || ''} ${m.action}`; window.__asked[k] = (window.__asked[k] || 0) + 1; }
      return own.call(this, m, ...a);
    };
  });
  await t.win.reload();
  await t.win.waitForFunction(() => window.__ls?.commands, null, { polling: 100 });
  const cdp = await t.win.context().newCDPSession(t.win);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 2600, deviceScaleFactor: 2, mobile: false });
  await t.eval((p) => window.__ls.openPath(p), file);
  await t.win.waitForFunction(() => window.__ls.doc?.pages.length === 1200 && window.__ls.views.get(window.__ls.current)?.paintedAt, null, { timeout: 60000, polling: 100 });
  const misses = [];
  const miss = (c, m) => c || misses.push(m);
  const quiet = () => t.win.waitForFunction(() => window.__ls.quiet() && !window.__lsEditBoxes.busy(), null, { polling: 30, timeout: 60000 });
  const asked = () => t.eval(() => {
    const out = { edit: 0, docs: 0 }, main = window.__ls.doc.pages[0].pdfPage._transport.messageHandler.targetName;
    for (const [k, n] of Object.entries(window.__asked)) {
      const [who, what] = k.split(' ');
      if (what === 'GetDocRequest') out.docs += n;
      else if (what === 'GetOperatorList' && who !== main) out.edit += n;
    }
    return out;
  });
  const show = async (n, zoom = 1) => t.eval(async ([n, z]) => {
    const a = window.__ls;
    a.goToPage(n);
    if (Math.abs(a.zoom - z) > 1e-4) a.setZoom(z), a.goToPage(n);
    const t0 = performance.now(), page = a.doc.pages[n - 1];
    while (!a.views.get(page)?.paintedAt && performance.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 5));
  }, [n, zoom]);
  // ms from the page being painted to its boxes drawn, their number, and the pages with boxes
  const boxes = (n) => t.eval(async (i) => {
    const E = window.__lsEditBoxes, t0 = performance.now();
    if (window.__ls.tool !== 'text') window.__ls.setTool('text');
    while (!E.boxes(i)?.length && performance.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 5));
    return { ms: Math.round(performance.now() - t0), n: E.boxes(i)?.length ?? -1, lines: window.__ls.doc.pages[i]._textModel?.lines.length ?? -1 };
  }, n - 1);
  // a click on the page's 12th box or so: ms to the open editor; then Escape
  const click = async (n, k = 12) => {
    const pt = await t.eval(async ([i, k]) => {
      const a = window.__ls, b = window.__lsEditBoxes.boxes(i).filter((x) => x.kind === 'text'), x = b[Math.min(k, b.length - 1)];
      const u = { x: x.x + Math.min(4, x.w / 2), y: x.y + Math.min(5, x.h / 2) };
      a.features.scrollToPage(a.doc.pages[i], false, u);
      await new Promise((r) => setTimeout(r, 120));
      return a.toClient(i, u.x, u.y);
    }, [n - 1, k]);
    await t.win.mouse.move(pt.x, pt.y);
    await t.eval(() => {
      window.__down = window.__open = 0;
      window.addEventListener('pointerdown', () => (window.__down = performance.now()), { once: true, capture: true });
      clearInterval(window.__iv);
      window.__iv = setInterval(() => { if (!window.__open && window.__ls.editor.isOpen) window.__open = performance.now(); }, 4);
    });
    await t.win.mouse.click(pt.x, pt.y);
    const ok = await t.win.waitForFunction(() => window.__open, null, { polling: 20, timeout: 15000 }).then(() => true, () => false);
    const ms = await t.eval(() => (clearInterval(window.__iv), Math.round(window.__open - window.__down)));
    if (!ok) return { ms: 15000, opened: false };
    await t.win.keyboard.press('Escape');
    await t.eval(() => { if (window.__ls.editor.isOpen) window.__ls.features.commitText(); return window.__ls.mutate(() => {}); });
    return { ms, opened: true };
  };
  const stats = (xs) => xs.slice().sort((a, b) => a - b).join(' ');
  await t.tool('text');
  await quiet();

  // 1. first visits
  const first = [], count = {};
  for (const n of [...TABLES, ...NOTES]) {
    await show(n);
    const b = await boxes(n);
    first.push(b.ms);
    count[n] = b;
    await quiet();
  }
  const views = await t.eval(() => [...window.__ls.views.values()].filter((v) => v.visible).length);
  miss(views >= 4, `only ${views} pages in the render window: the window is not tall`);
  for (const n of TABLES) miss(count[n].n > 300, `table page ${n} has ${count[n].n} boxes`);
  for (const n of NOTES) miss(count[n].n >= 1 && count[n].lines === 41, `note page ${n}: ${JSON.stringify(count[n])}`);
  miss(Math.max(...first) <= BOXES, `boxes on a first visit: ${stats(first)} ms > ${BOXES}`);

  // 2. clicks, at once
  const now = [];
  for (const n of [602, 301]) {
    await show(n);
    await boxes(n);
    await quiet();
    for (const k of [12, 30]) { const c = await click(n, k); now.push(c.ms); miss(c.opened, `a click on page ${n} opened nothing`); }
  }
  // 3. forty other pages, then back: nothing is read again
  await t.eval(async () => { const a = window.__ls; for (let k = 0; k < 40; k++) { a.goToPage(1 + ((k * 29 + 400) % 1200)); await new Promise((r) => setTimeout(r, 120)); } });
  await quiet();
  const again = [];
  for (const z of [1, 1.5, 7]) for (const n of [...TABLES, ...NOTES]) {
    const a0 = await asked();
    await show(n, z);
    const b = await boxes(n);
    again.push(b.ms);
    await quiet();
    const a1 = await asked();
    miss(b.n === count[n].n && b.lines === count[n].lines, `page ${n} came back with ${b.n} boxes, ${b.lines} lines, had ${count[n].n}, ${count[n].lines}`);
    // (neighbours of a page at another zoom may never have been read: only at the first zoom is all of it known)
    if (z === 1) miss(a1.edit === a0.edit, `back on page ${n} the edit copy read ${a1.edit - a0.edit} pages again`);
  }
  miss(Math.max(...again) <= BOXES_AGAIN, `boxes on a return visit: ${stats(again)} ms > ${BOXES_AGAIN}`);
  // 4. rest, then click: 15 s, 2 minutes; leaving the tool for a minute
  await show(602);
  await boxes(602);
  await quiet();
  await click(602, 5);
  const rested = [];
  for (const wait of [15000, 120000, -60000]) {
    const a0 = await asked();
    if (wait < 0) await t.tool('move');
    await t.win.waitForTimeout(Math.abs(wait));
    if (wait < 0) {
      await t.tool('text');
      const b = await boxes(602);
      miss(b.ms <= BOXES_AGAIN, `boxes after a minute away from Edit Text: ${b.ms} ms`);
      await quiet();
    }
    const c = await click(602, 40 + rested.length * 7);
    rested.push(c.ms);
    const a1 = await asked();
    miss(c.opened, `after ${wait} ms the click opened nothing`);
    miss(a1.docs === a0.docs, `after ${wait} ms the edit copy was opened again`);
    miss(a1.edit === a0.edit, `after ${wait} ms the click made the edit copy read ${a1.edit - a0.edit} pages again`);
  }
  miss(Math.max(...now, ...rested) <= CLICK, `click to editor: at once ${stats(now)}, after rest ${stats(rested)} ms > ${CLICK}`);
  miss((await ocr()) === 0, `${await ocr()} recognitions by opening boxes`);

  // 5. clicks on ink that is no text (a drawn tick, a ruled line, the logo's edge), on pages never
  // seen, at once (nothing read yet) and later: nothing is recognized, nothing opens or breaks
  for (const [n, delay] of [[1100, 0], [803, 0], [1112, 1500]]) {
    await t.eval(() => (window.__ls.textDelay = 0));
    await show(n);
    if (delay) await t.win.waitForTimeout(delay);
    for (const [x, y] of [[62, 792 - 711 + 19 * 3 - 4], [54, 300], [58 + 36 * 3 + 5, 792 - 714]]) {
      const p = await t.eval(([i, x, y]) => window.__ls.toClient(i, x, y), [n - 1, x, y]);
      await t.win.mouse.click(p.x, p.y);
      await t.idle(300);
      if (await t.eval(() => window.__ls.editor.isOpen)) { await t.win.keyboard.press('Escape'); await t.eval(() => { if (window.__ls.editor.isOpen) window.__ls.features.commitText(); }); }
    }
  }
  miss((await ocr()) === 0, `${await ocr()} recognitions on pages that have text`);
  // a page with no text at all is still recognized by a click (released behaviour), its model finished
  // 6. the text is the page's own font's: an edit and its save
  await show(301);
  await boxes(301);
  await quiet();
  await t.eval(() => window.__ls.setZoom(1));
  const pt = await t.eval(async () => { const a = window.__ls, b = window.__lsEditBoxes.boxes(300).find((x) => x.kind === 'text'); a.features.scrollToPage(a.doc.pages[300], false, { x: b.x + 10, y: b.y + 5 }); await new Promise((r) => setTimeout(r, 200)); return a.toClient(300, b.x + 10, b.y + 5); });
  await t.win.mouse.click(pt.x, pt.y);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { polling: 30, timeout: 15000 });
  await t.win.keyboard.type('QZQ', { delay: 10 });
  await t.eval(() => window.__ls.commitText());
  await t.idle(300);
  await t.save(OUT + 'p406.pdf');
  miss(/QZQ/.test(pdftext(OUT + 'p406.pdf')), 'the edit is not in the saved file');
  const fam = await t.eval(() => window.__ls.doc.pages[300].objects.at(-1).lines[0].runs[0].style.family);
  miss(/lsr-/.test(fam), 'the edit is not in the page\'s own font: ' + fam);
  console.log(`views ${views} | boxes ms first ${stats(first)} | return ${stats(again)} | click ms at once ${stats(now)}, after rest ${rested.join(' ')} | recognitions ${await ocr()}`);
  if (misses.length) throw new Error(misses.length + ' missed:\n' + misses.join('\n'));
};
