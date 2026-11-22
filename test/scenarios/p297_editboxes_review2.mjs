// Review round 2 of W4-H, one check per finding (each fails on b63f2cc):
// - Redo after the page's text model was read again keeps the replaced, emptied or erased
//   text taken (line ids are stable), also after Save and reopen;
// - lines a Text click recognized on a scan come back with the page (no second OCR);
// - a click 4.5 px outside a box opens nothing at 50%, 100%, 300% and 600% (margins are
//   at most 3 screen px);
// - turned text: blank space inside its turned box opens nothing, its edited box opens
//   over all of it, and typing goes to its end, as before the boxes;
// - where two boxes overlap, the hover and the click agree.
import { assert, near, boxesOf, showPage, clickOpens } from './lib_editboxes.mjs';
import { makeBig } from '../gen/make_big.mjs';
import { TMP } from '../tmp.mjs';

const rot = (x, y, a) => ({ x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) });
const covers = (boxes, x, y) => boxes.filter((b) => b.ids && b.x <= x && x <= b.x + b.w && b.y <= y && y <= b.y + b.h);

export default async ({ launch }) => {
  const only = process.env.P297_ONLY; // (run one section: confirming each fails on an older head)
  const on = (k) => !only || only === String(k);
  let t, errs;
  if (on(1)) {
  // --- 1. stable ids: Redo after the model was read again ---
  const vfile = await makeBig(TMP + 'big40v.pdf', 40, { scanEvery: 0 });
  t = await launch(vfile);
  await t.tool('text');
  const P = 9;
  const evict = async () => {
    await t.eval(() => (window.__m0 = window.__ls.doc.pages[9]._textModel));
    await t.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[39], false));
    await t.idle(500);
    // (a hover may have put page 10 in the warm list, which keeps its model: let it go as
    // the list's own eviction does)
    await t.eval(() => { const p = window.__ls.doc.pages[9]; if (p._textModel === window.__m0) p._textModel = null; });
    await showPage(t, P);
    assert(await t.eval(() => window.__ls.doc.pages[9]._textModel !== window.__m0), 'setup: the model was read again');
  };
  for (const how of ['replace', 'empty', 'erase']) {
    const orig = await showPage(t, P);
    const big = orig.filter((b) => b.ids).sort((a, b) => b.h - a.h)[0];
    const L = (await t.eval((i) => window.__lsEditBoxes.lines(i), P)).filter((l) => big.ids.includes(l.id));
    const l2 = L[3];
    if (how === 'erase') {
      await t.tool('heal');
      await t.drag(P, [[l2.x + 20, l2.y + l2.h / 2], [l2.x + 24, l2.y + l2.h / 2]]);
      await t.tool('text');
    } else {
      await t.click(P, L[0].x + 10, L[0].y + L[0].h / 2);
      await t.win.keyboard.press('Meta+a');
      if (how === 'replace') await t.win.keyboard.type('Tiny');
      else await t.win.keyboard.press('Backspace');
      await t.key('Escape');
    }
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(300);
    await evict();
    await t.eval(() => window.__ls.run('redo'));
    await t.idle(400);
    const after = await boxesOf(t, P);
    const ghost = covers(after, l2.x + l2.w / 2, l2.y + l2.h / 2);
    assert(!ghost.length, `${how}, Undo, the model read again, Redo: no box over the taken line: ${JSON.stringify(ghost).slice(0, 200)}`);
    const r = await clickOpens(t, P, l2.x + l2.w / 2, l2.y + l2.h / 2);
    assert(r.kind !== 'run', `${how}: a click there doesn't reopen the original text: ${JSON.stringify(r).slice(0, 200)}`);
    if (how === 'replace') {
      // and after Save and reopen
      const out = TMP + 'p297-saved.pdf';
      await t.save(out);
      const t2 = await launch(out);
      await t2.tool('text');
      const re = await showPage(t2, P);
      assert(!covers(re, l2.x + l2.w / 2, l2.y + l2.h / 2).length, 'saved and reopened: no box over the replaced text');
      await t2.close();
    }
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(300);
  }
  errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  }

  if (on(2)) {
  // --- 2. lines a click recognized on a scan page come back with the page ---
  const sfile = await makeBig(TMP + 'big40.pdf', 40);
  t = await launch(sfile);
  await t.tool('text');
  await showPage(t, 2);
  await t.click(2, 171.36, 79.2);
  await t.key('Escape');
  const n0 = (await boxesOf(t, 2)).filter((b) => b.ids).length;
  assert(n0 > 10, 'setup: the click recognized the scan: ' + n0);
  // (no second recognition allowed from here)
  await t.app.evaluate(({ ipcMain }) => { ipcMain.removeHandler('ocr'); ipcMain.handle('ocr', () => { throw new Error('recognized twice'); }); });
  await t.eval(() => (window.__m0 = window.__ls.doc.pages[2]._textModel));
  await t.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[39], false));
  await t.idle(500);
  await t.eval(() => { const p = window.__ls.doc.pages[2]; if (p._textModel === window.__m0) p._textModel = null; });
  const back = await showPage(t, 2);
  assert(await t.eval(() => window.__ls.doc.pages[2]._textModel !== window.__m0), 'setup: the model was read again');
  assert(back.filter((b) => b.ids).length === n0, `back on the page: its ${n0} recognized boxes again, got ${back.filter((b) => b.ids).length}`);
  errs = t.errors().filter((e) => !/recognized twice/.test(e));
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  }
  if (on(3)) {

  // --- 3. margins at most 3 screen px, at any zoom; 5. overlapping boxes ---
  t = await launch('test/fixtures/clean_mixed.pdf');
  await t.tool('text');
  for (const z of [0.5, 1, 3, 6]) {
    await t.eval((z) => window.__ls.setZoom(z), z);
    await t.idle(300);
    const b = (await showPage(t, 0)).filter((x) => x.ids).sort((p, q) => p.y - q.y)[0]; // the heading
    const r = await clickOpens(t, 0, b.x + b.w + (2 + 4.5) / z, b.y + b.h / 2);
    assert(r.kind === 'new', `at ${z * 100}%: a click 4.5 px right of the heading's outline opens nothing: ${JSON.stringify(r)}`);
  }
  await t.eval(() => window.__ls.setZoom(1));
  await showPage(t, 0);
  // (260, 253): inside two boxes (the account reference and the batch notice)
  const both = covers(await boxesOf(t, 0), 260, 253);
  const hov = await t.eval(async () => {
    const c = window.__ls.toClient(0, 260, 253);
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: c.x, clientY: c.y, pointerId: 1, bubbles: true }));
    const h = document.querySelector('.text-hover');
    return h && !h.hidden;
  });
  const want = await t.eval(() => window.__lsEditBoxes.clickBox(0, 260, 253));
  console.log(`(260, 253): inside ${both.length} boxes, the click opens ${JSON.stringify(want)}, hover ${hov}`);
  assert(!!want === hov, 'overlap: the hover shows exactly when the click opens a block');
  errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  }
  if (on(4)) {

  // --- 4. turned text ---
  t = await launch('test/fixtures/text_reflow.pdf');
  await t.tool('text');
  await showPage(t, 2);
  const fr = (await t.eval(() => window.__lsEditBoxes.frames(2))).filter((l) => Math.abs(Math.sin(2 * l.angle)) > 0.02);
  assert(fr.length >= 2, 'setup: turned lines: ' + fr.length);
  const tb = (await boxesOf(t, 2)).filter((b) => b.turn);
  assert(tb.length && tb.every((b) => Math.abs(Math.sin((2 * b.turn.deg * Math.PI) / 180)) > 0.02), 'turned blocks have turned boxes');
  // blank space inside the turned box, right of its shortest line, opens nothing
  const a = fr[0].angle, same = fr.filter((l) => Math.abs(l.angle - a) < 1e-3);
  const x1 = Math.max(...same.map((l) => l.x + l.w)), short = same.reduce((p, q) => (q.x + q.w < p.x + p.w ? q : p));
  console.log(`turned block: ${same.length} lines at ${(a * 180 / Math.PI).toFixed(1)} deg, right edge ${x1.toFixed(1)}, shortest line ends ${(short.x + short.w).toFixed(1)}`);
  assert(x1 - (short.x + short.w) > 6, 'setup: a turned line shorter than its block');
  {
    const p = rot(x1 - 2, (short.top + short.bottom) / 2, a);
    const r = await clickOpens(t, 2, p.x, p.y);
    assert(r.kind === 'new', 'blank space inside a turned box opens nothing: ' + JSON.stringify(r));
  }
  // a click on a turned line: typing goes to its end, as before
  const ln = same[0], c = rot(ln.x + ln.w * 0.4, (ln.top + ln.bottom) / 2, a);
  const pt = await t.pt(2, c.x, c.y);
  await t.win.mouse.click(pt.x, pt.y);
  await t.win.keyboard.type('QZX');
  await t.idle(300);
  const typed = await t.eval(() => window.__ls.editor.active?.el.innerText.replace(/\n/g, ' ').trim() || '');
  await t.key('Escape');
  assert(typed.endsWith('QZX'), 'turned text: the keys go at its end: ' + typed.slice(-40));
  // its edited box: a click just inside any corner of the box drawn for it opens it
  const o = await t.eval(() => { const o = window.__ls.doc.pages[2].objects.at(-1); return { id: o.id }; });
  const ob = (await boxesOf(t, 2)).find((b) => b.obj === o.id);
  const r0 = ob.turn || ob, A = ob.turn ? (ob.turn.deg * Math.PI) / 180 : 0, cx = r0.x + r0.w / 2, cy = r0.y + r0.h / 2;
  const z = await t.eval(() => window.__ls.zoom);
  for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const q = rot((dx * r0.w) / 2 - dx * (1 / z), (dy * r0.h) / 2 - dy * (1 / z), A);
    const r = await clickOpens(t, 2, cx + q.x, cy + q.y);
    assert(r.kind === 'object' && r.id === o.id, `the edited turned text opens from its box's corner ${dx},${dy}: ${JSON.stringify(r)}`);
  }
  errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  }
};
