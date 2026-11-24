// The Remove tool's Whole mark mode: one click on a signature takes all of it (its pen lifts and its dot
// too) and nothing else, on scans and vector pages, clear of the ruled line it is written over and of the
// text beside it; one Undo brings it back; Save and Export Flattened show the same; a placed picture is deleted.
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { fixtures, assert, keep, against, point, layers, undoDepth, mark } from './lib_marks.mjs';
export default async ({ launch }) => {
  const F = fixtures(), t = await launch(F.base), N = F.pages.length - 2, SIG = '[data-erase=mark]';
  for (let p = 0; p < N; p++) await keep(t, p, 'base' + p);
  const tabs = () => t.eval(() => window.__ls.tabs.length);
  const open = async (f) => {
    const n = await tabs();
    await t.eval((f) => window.__ls.openPath(f), f);
    await t.win.waitForFunction((n) => window.__ls.tabs.length === n + 1 && window.__ls.doc === window.__ls.tabs[n].doc, n);
    await t.idle();
  };
  await open(F.file);
  await t.tool('heal');
  assert(!(await t.eval(() => document.querySelector('#panel [data-opt=brush]'))) === false, 'Brush is the default');
  await t.eval((s) => document.querySelector(s).click(), SIG);
  await t.eval(() => {
    window.__tm = {};
    addEventListener('pointermove', () => (window.__tm.move = performance.now()), true);
    addEventListener('pointerdown', () => ((window.__tm.down = performance.now()), (window.__tm.done = 0)), true);
    window.__ls.features.on('page-edited', () => (window.__tm.done ||= performance.now()));
  });
  // what stays by design: the ruled line's own band where the pen crosses it, a text line's box where it is known
  const RULE = [60, 398.8, 280, 2.8], TEXT = [60, 403.8, 280, 10.6], turn = ([x, y, w, h]) => [792 - y - h, x, h, w];
  const SKIP = [[], [RULE], [[60, 397.8, 280, 5.6]], [RULE, TEXT], [RULE, TEXT].map(turn), [RULE, TEXT, [150, 402, 10, 3]], []]; // (the last: a stroke's end, 1 pt out of the box its rest stays in)
  const check = async (p, what) => {
    const r = await against(t, p, 'base' + p, SKIP[p]);
    assert(r.left <= 2 && r.lost <= 2 && r.skippedLost <= 2, `${F.pages[p].name}, ${what}: ${JSON.stringify(r)}`);
    return r;
  };
  for (let p = 0; p < N; p++) {
    const { name, at } = F.pages[p];
    await keep(t, p, 'was' + p);
    // (the sizes it works at: fit page, small, large)
    await t.eval(([p, z]) => { const a = window.__ls; a.current = a.doc.pages[p]; a.setZoom(z); a.scrollToPage(a.doc.pages[p], false); }, [p, [0.8, 1, 0.5, 2, 1, 1.4, 3][p]]);
    await t.win.waitForTimeout(300);
    // (the first time over it: its ink is read)
    const c0 = await t.pt(p, ...at);
    await t.win.mouse.move(c0.x, c0.y);
    await t.win.waitForTimeout(900);
    const first = await t.eval(() => window.__ls.eraseMark.stats.shownAt - window.__tm.move);
    const m = await point(t, p, ...at);
    assert(m && m.page === p && !m.obj, `${name}: nothing shown: ${JSON.stringify(m)}`);
    // off it and on it again, its page read: the time to the preview
    const c = await t.pt(p, ...at), off = await t.pt(p, at[0] + 250, at[1] + (p === 4 ? 150 : 40));
    await t.win.mouse.move(off.x, off.y);
    await t.win.waitForTimeout(100);
    assert(!(await mark(t)), `${name}: something shown over empty paper`);
    await t.win.mouse.move(c.x, c.y);
    await t.win.waitForTimeout(150);
    const preview = await t.eval(() => window.__ls.eraseMark.stats.shownAt - window.__tm.move), read = await t.eval(() => window.__ls.eraseMark.stats.read);
    const d0 = await undoDepth(t);
    await t.click(p, ...at);
    const click = await t.eval(() => window.__tm.done - window.__tm.down);
    assert((await undoDepth(t)) === d0 + 1 && (await layers(t, p)) === 1, `${name}: one step, one patch`);
    const r = await check(p, 'removed');
    console.log(`${name}: first preview ${Math.round(first)} ms (reading it ${Math.round(read)}), later previews ${Math.round(preview)} ms, click ${Math.round(click)} ms, left in the line's band and box ${r.skipped} px`);
    await t.eval(() => window.__ls.run('undo'));
    await t.idle();
    const back = await against(t, p, 'was' + p);
    assert(!back.left && !back.lost && (await layers(t, p)) === 0, `${name}: one Undo: ${JSON.stringify(back)}`);
    await t.eval(() => window.__ls.run('redo'));
    await t.idle();
    await check(p, 'redone');
  }
  // turned by the user, at another zoom: the same click
  const p0 = 0;
  for (let i = 0; i < N; i++) {
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(50);
  }
  assert((await layers(t, 0)) === 0, 'all undone');
  await t.eval(() => { const a = window.__ls; a.setZoom(0.9); a.features.pageOps.rotatePages([a.doc.pages[0]], 90); });
  await t.idle();
  assert((await point(t, p0, ...F.pages[0].at))?.n > 9000, 'a turned page shows it');
  for (let p = 0; p < N; p++) {
    await point(t, p, ...F.pages[p].at);
    await t.click(p, ...F.pages[p].at);
  }
  for (let p = 0; p < N; p++) await check(p, p ? 'again' : 'turned');
  // saved and opened again, and flattened
  await t.save(TMP + 'p460_saved.pdf');
  await t.save(TMP + 'p460_flat.pdf', true);
  for (const f of ['saved', 'flat']) {
    await open(`${TMP}p460_${f}.pdf`);
    for (let p = 1; p < N; p++) {
      if (f === 'saved' || p < 3 || p > 4) { await check(p, f); continue; }
      // (a vector page flattened is drawn again: its own edges differ a little; where the signature was, above the line)
      const rest = [[0, 0, 612, 365], [0, 398, 612, 400]], r = await against(t, p, 'base' + p, p === 4 ? rest.map(turn) : rest);
      assert(!r.left && !r.lost, `${F.pages[p].name}, flattened: ${JSON.stringify(r)}`);
    }
    const words = execFileSync('pdftotext', ['-f', '6', '-l', '6', '-layout', `${TMP}p460_${f}.pdf`, '-'], { encoding: 'utf8' });
    assert(/Signature of the attending physician/.test(words) && /weekly assessment/.test(words), f + ': the words beside it stay: ' + words);
    await t.eval(() => window.__ls.run('closeTab'));
    await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc);
    await t.idle();
  }
  // a picture placed here is deleted, one Undo
  const p = 1, n0 = await layers(t, p);
  await t.eval(async (p) => {
    const a = window.__ls, c = document.createElement('canvas');
    c.width = c.height = 200;
    const g = c.getContext('2d');
    g.lineWidth = 12;
    g.beginPath();
    g.moveTo(10, 190);
    g.lineTo(190, 10);
    g.stroke();
    await a.features.addImageObject(c, 80, 80, { page: a.doc.pages[p], x: 400, y: 500 });
    a.selectObject(null);
  }, p);
  await t.tool('heal');
  const o = await t.eval((p) => { const o = window.__ls.doc.pages[p].objects[0]; return { x: o.x + o.w / 2, y: o.y + o.h / 2, id: o.id }; }, p);
  const m = await point(t, p, o.x, o.y), d0 = await undoDepth(t);
  assert(m?.obj, 'the picture is shown');
  await t.click(p, o.x, o.y);
  const left = await t.eval((p) => window.__ls.doc.pages[p].objects.length, p);
  assert(left === 0 && (await layers(t, p)) === n0 && (await undoDepth(t)) === d0 + 1, 'the picture is deleted, the page as it was');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert((await t.eval((p) => window.__ls.doc.pages[p].objects[0]?.id, p)) === o.id, 'one Undo brings it back');
  const bad = t.errors().filter((l) => !/willReadFrequently/.test(l));
  assert(!bad.length, bad.join('\n'));
  console.log('p460 ok');
  await t.close();
};
