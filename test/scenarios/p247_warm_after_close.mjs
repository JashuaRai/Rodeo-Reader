// A Text-tool warm-up still running when its tab closes doesn't keep the
// closed page (integ review r1, item 6): the page is unreachable after GC.
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const t = await launch('test/fixtures/rev_mixed.pdf');
  await t.eval(() => window.__ls.goToPage(2)); // (the scan page)
  await t.idle();
  // hold the warm-up's render of the edit copy until the tab is closed
  await t.eval(async () => {
    const p = window.__ls.current;
    const { editPage } = await import('./js/pdfengine.js');
    const p2 = await editPage(p);
    const orig = p2.render;
    window.__warmRef = new WeakRef(p);
    p2.render = function (...args) {
      const task = orig.apply(this, args);
      this.render = orig;
      return { ...task, promise: task.promise.then(() => new Promise((r) => (window.__releaseWarm = r))) };
    };
  });
  await t.tool('text');
  await t.win.waitForFunction(() => window.__releaseWarm, null, { timeout: 20000, polling: 75 });
  await t.eval(() => { const a = window.__ls; a.savedTop = a.history.stateId; a.savedSnap = null; return a.features.runCommand('closeTab'); });
  await t.win.waitForFunction(() => !window.__ls.doc, null, { timeout: 10000, polling: 75 });
  await t.eval(() => { window.__releaseWarm(); delete window.__releaseWarm; });
  await t.win.waitForFunction(() => !window.__warmRef.deref()?._textWarm, null, { timeout: 10000, polling: 75 });
  const cdp = await t.win.context().newCDPSession(t.win);
  for (let i = 0; i < 4; i++) await cdp.send('HeapProfiler.collectGarbage');
  const r = await t.eval(() => { const p = window.__warmRef.deref(); return { alive: !!p, warmed: !!p?._textWarmed }; });
  console.log(JSON.stringify(r));
  assert(!r.alive, 'the closed page is still reachable: ' + JSON.stringify(r));
  await t.close();
};
