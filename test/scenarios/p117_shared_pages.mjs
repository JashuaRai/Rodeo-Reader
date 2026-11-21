// pdf.js page holds (pdfengine.js holdPage): an extracted tab shares its pages'
// PDFPageProxy with the original. Cleanup runs only when the last holder lets go:
// the original's view leaving the window doesn't clean a proxy the other tab shows
// or analyzes, and that analysis finishes. Closing the original keeps the holds of the
// tab still sharing the proxy (its view's, a background operation's).
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch }) => {
  const file = await makeBig(TMP + 'big40.pdf', 40);
  const t = await launch(file);
  await t.idle();
  // page 3 is a scan (decoded image objects); extract it to a new tab
  await t.eval(() => window.__ls.goToPage(3));
  await t.idle(400);
  await t.eval(() => { window.__ls.setPageSelection([window.__ls.doc.pages[2]]); return window.__ls.run('extractPages'); });
  await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.views.get(window.__ls.current)?.paintedAt);
  await t.idle(300);
  const r = await t.eval(async () => {
    const a = window.__ls, eng = await import('./js/pdfengine.js');
    const pp = a.doc.pages[0].pdfPage;
    if (pp !== a.tabs[0].doc.pages[2].pdfPage) throw new Error('setup: the proxies are not shared');
    let cleans = 0, whileHeld = 0;
    const orig = pp.cleanup.bind(pp);
    pp.cleanup = (...x) => (cleans++, eng.pageHeld(pp) && whileHeld++, orig(...x));
    const out = {};
    // the original tab shows page 3 and then scrolls far away while the extracted
    // tab's copy is being analyzed (its analysis started from scratch)
    await a.showTab(0);
    await new Promise((r) => setTimeout(r, 300));
    const copy = a.tabs[1].doc.pages[0];
    copy._raster = undefined;
    copy._infoDone = false;
    copy.images = null;
    const { rasterInfo } = await import('./js/render.js');
    const analysis = rasterInfo(copy);
    out.heldDuring = eng.pageHeld(pp);
    a.goToPage(30); // the original's page 3 view leaves the window
    await new Promise((r) => setTimeout(r, 50));
    out.cleansWhileAnalyzing = cleans; // (0 unless the analysis already finished)
    out.finished = await Promise.race([analysis.then(() => true), new Promise((r) => setTimeout(() => r(false), 10000))]);
    await new Promise((r) => setTimeout(r, 700));
    out.cleansAfter = cleans;
    out.heldAfter = eng.pageHeld(pp);
    out.images = copy.images?.length;
    // back on the extracted tab its view holds the page: leaving the original
    // (already away) cleans nothing; closing the extracted tab's view frees it
    await a.showTab(1);
    await new Promise((r) => setTimeout(r, 300));
    const c0 = cleans;
    out.heldShown = eng.pageHeld(pp);
    await a.showTab(0);
    await new Promise((r) => setTimeout(r, 700));
    out.cleanedOnLeave = cleans > c0;
    out.whileHeld = whileHeld;
    return out;
  });
  assert(r.heldDuring && r.whileHeld === 0, 'cleaned while a holder had it: ' + JSON.stringify(r));
  assert(r.finished && r.images >= 1, 'the analysis of the shared page did not finish: ' + JSON.stringify(r));
  assert(r.cleansAfter >= 1 && !r.heldAfter, 'not cleaned after the last holder: ' + JSON.stringify(r));
  assert(r.heldShown && r.cleanedOnLeave, 'view hold of the extracted tab: ' + JSON.stringify(r));
  // the extracted tab in front, its page shown; a background operation holds the shared
  // proxy; the original is closed; the operation lets go: the shown view still holds it
  await t.eval(() => window.__ls.showTab(1));
  await t.win.waitForFunction(() => window.__ls.views.get(window.__ls.current)?.paintedAt);
  await t.idle(300);
  await t.eval(async () => {
    const eng = await import('./js/pdfengine.js');
    window.__release = eng.holdPage(window.__ls.doc.pages[0].pdfPage);
    window.__pp = window.__ls.doc.pages[0].pdfPage;
  });
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(300);
  await t.eval(() => { const a = window.__ls; a.savedTop = a.history.stateId; a.savedSnap = null; return a.features.runCommand('closeTab'); });
  await t.win.waitForFunction(() => window.__ls.tabs.length === 1 && window.__ls.views.get(window.__ls.current)?.paintedAt);
  await t.idle(300);
  const kept = await t.eval(async () => {
    const a = window.__ls, eng = await import('./js/pdfengine.js'), v = a.views.get(a.doc.pages[0]);
    const same = a.doc.pages[0].pdfPage === window.__pp, before = eng.pageHeld(window.__pp);
    window.__release();
    return { same, visible: v.visible, before, after: eng.pageHeld(window.__pp) };
  });
  assert(kept.same && kept.visible && kept.before && kept.after, 'holds of the sharing tab after closing the original: ' + JSON.stringify(kept));
  const errs = t.errors().filter((e) => !/Warning: /.test(e));
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
