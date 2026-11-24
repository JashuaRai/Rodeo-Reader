// A line edited on a scan keeps the scan's own pixels for the words it didn't change (p451): a lasso
// round the changed word alone takes a picture of it, not the whole line as text; a lasso round the
// whole line takes the line as text, all its words, and leaves nothing of it behind.
import { mouse } from './lib_marquee.mjs';
import { assert } from './lib_editboxes.mjs';
import { findCount } from './lib_find.mjs';

export default async ({ launch }) => {
  const t = await launch('test/fixtures/post_scan_edits.pdf'), m = await mouse(t);
  await t.eval(() => window.__lsGuides?.set(false));
  await t.tool('text');
  await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]]); await j.promise; });
  await t.idle(300);
  const L = await t.eval(() => { const l = window.__ls.doc.pages[0].ocr.lines.find((l) => l.text.startsWith('Scanned intake')), w = l.words.find((w) => w.text === '0523'); return { x: l.x, y: l.y, w: l.w, h: l.h, word: { x: w.x, y: w.y, w: w.w, h: w.h } }; });
  await t.click(0, L.x + 20, L.y + L.h / 2);
  assert(await t.selectText('0523'), 'the number');
  await t.type('8523');
  await t.key('Escape');
  await t.idle(300);
  const objs = () => t.eval(() => window.__ls.doc.pages[0].objects.map((o) => [o.kind, o.lines?.map((l) => l.runs.map((r) => r.text).join('')).join('|') || '', Math.round(o.x), Math.round(o.y)]));
  const o0 = await objs(), u0 = await t.eval(() => window.__ls.history.undoStack.length);
  assert(o0.length === 1 && /8523/.test(o0[0][1]), 'edited: ' + JSON.stringify(o0));
  const go = async (r, pad, dy) => {
    await m.zoom(1, 0);
    await m.fresh('marquee');
    await m.drag(await m.client(0, r.x - pad, r.y - 8 /* (a press nearer takes hold of the line itself) */), await m.client(0, r.x + r.w + pad, r.y + r.h + 6));
    await m.done();
    const A = await m.client(0, r.x + r.w / 2, r.y + r.h / 2), B = await m.client(0, r.x + r.w / 2, r.y + r.h / 2 + dy);
    await m.ev('mouseMoved', A, 0);
    await m.ev('mousePressed', A, 1);
    await m.ev('mouseMoved', [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], 1);
    await t.win.waitForTimeout(400);
    await m.ev('mouseMoved', B, 1);
    await t.win.waitForTimeout(60);
    await m.ev('mouseReleased', B, 0);
    await m.done();
    await t.idle(400);
    await t.eval(() => window.__ls.run('deselect'));
  };
  const ink = (r) => t.eval(async (r) => { const { renderComposite } = await import('./js/render.js'); const c = await renderComposite(window.__ls.doc.pages[0], 2), d = c.getContext('2d').getImageData(Math.round(r.x * 2), Math.round(r.y * 2), Math.round(r.w * 2), Math.round(r.h * 2)).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128) n++; return n; }, r);
  const rest = { x: L.word.x + L.word.w + 3, y: L.y, w: L.x + L.w - L.word.x - L.word.w - 3, h: L.h }, was = await ink(rest), whole = await ink(L);
  // the changed word alone
  await go(L.word, 1, 250);
  const o1 = await objs();
  assert(!o1.some(([k, s]) => k === 'text' && /Scanned/.test(s)) && o1.some(([k]) => k === 'image'), 'the changed word alone goes as a picture: ' + JSON.stringify([o0, o1]));
  const left = await ink(rest);
  assert(Math.abs(left - was) <= 0.03 * was, `the rest of the line stays: ${was} then ${left}`);
  while ((await t.eval(() => window.__ls.history.undoStack.length)) > u0) await t.eval(() => window.__ls.commands.undo());
  await t.idle(200);
  assert(JSON.stringify(await objs()) === JSON.stringify(o0), 'undone');
  // the whole line
  await go(L, 4, 250);
  const o2 = await objs(), tx = o2.find(([k]) => k === 'text');
  assert(tx && /Scanned intake 8523/.test(tx[1]) && Math.abs(tx[3] - o0[0][3] - 250) <= 1, 'the whole line goes as text: ' + JSON.stringify([o0, o2]));
  const old = await ink(L), now = await ink({ ...L, y: L.y + 250 });
  assert(old < 0.02 * whole && Math.abs(now / whole - 1) < 0.25, `nothing of it left behind (${old}), all its words at the new place (${now} of ${whole})`);
  assert((await findCount(t, 'intake 8523')) === 1, 'Find has it once');
  const errs = t.errors().filter((l) => !/willReadFrequently/.test(l));
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
