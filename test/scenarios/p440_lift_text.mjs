// Printed text moved with the lasso or the rectangle tool stays text: the lines whose ink lies wholly
// inside the selection travel as text objects (an edit box, a click opens them, Find and the saved
// file have each string once, at the new place), everything else as the picture piece; a line only
// partly inside stays in the picture. One Undo for the whole move.
// (Before: the lift turned the line into a picture: no edit box, no text in the saved file.)
// (S_ONLY=move,copy runs some sections.)
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
import { mouse } from './lib_marquee.mjs';
import { showPage, boxesOf } from './lib_editboxes.mjs';
import { pixels, pixelDiff } from './lib_blocks.mjs';

const ONLY = process.env.S_ONLY?.split(',');
// record-like pages: a label with a value, a second label with a ruled blank, three lines with a rule
// between, a paragraph, a ruled cell with a check mark; page 2 the same, turned 90
async function make() {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), B = await d.embedFont(StandardFonts.HelveticaBold);
  for (const rot of [0, 90, 0]) {
    const p = d.addPage([612, 792]);
    if (rot) p.setRotation(degrees(rot));
    p.drawText('The record header of this page', { x: 60, y: 750, size: 14, font: B });
    p.drawText('Resident:', { x: 60, y: 650, size: 11, font: B });
    p.drawText('MADEUP, Person A', { x: 118, y: 650, size: 11, font: f });
    p.drawText('Room:', { x: 360, y: 650, size: 11, font: B });
    p.drawLine({ start: { x: 398, y: 648 }, end: { x: 500, y: 648 }, thickness: 0.8 });
    p.drawText('First of three lines', { x: 60, y: 560, size: 11, font: f });
    p.drawText('Second of three lines', { x: 60, y: 544, size: 11, font: f });
    p.drawLine({ start: { x: 60, y: 537 }, end: { x: 300, y: 537 }, thickness: 1 });
    p.drawText('Third below the rule', { x: 60, y: 524, size: 11, font: f, color: rgb(0.7, 0.1, 0.1) });
    p.drawText('A paragraph that stays where it is, whatever moves near it.', { x: 60, y: 460, size: 11, font: f });
    p.drawText('Its second line is here and is never touched by a move.', { x: 60, y: 446, size: 11, font: f });
    p.drawRectangle({ x: 60, y: 380, width: 12, height: 12, borderWidth: 1 });
    p.drawLine({ start: { x: 62, y: 386 }, end: { x: 65, y: 382 }, thickness: 1.2 });
    p.drawLine({ start: { x: 65, y: 382 }, end: { x: 71, y: 391 }, thickness: 1.2 });
    p.drawText('Checked box label', { x: 80, y: 382, size: 11, font: f });
  }
  writeFileSync(TMP + 'p440.pdf', await d.save());
  return TMP + 'p440.pdf';
}
export default async ({ launch }) => {
  const t = await launch(await make(), { userData: TMP + 'profile-p440' }), m = await mouse(t);
  await t.eval(() => { window.__ls.inspector?.pinned() || window.__ls.run('view.inspector'); window.__lsGuides.set(false); });
  await t.idle(200);
  const bad = [];
  const ok = (c, what) => c || (bad.push(what), console.log('  FAIL', what));
  const near = (a, b, e = 1) => Math.abs(a - b) <= e;
  const reset = async (tool = 'marquee', p = 0, z = 1) => {
    if (await t.eval(() => window.__ls.editor.isOpen)) { await t.win.keyboard.press('Escape'); await t.idle(50); }
    await t.eval(() => { const a = window.__ls; a.run('deselect'); while (a.history.undoStack.length) a.history.undo(); });
    await m.zoom(z, p);
    await t.eval(() => (document.getElementById('viewport').scrollLeft = 0));
    await m.fresh(tool);
    await t.idle(100);
  };
  // selects the rectangle (units) with the tool: a marquee, or a lasso run round it
  // (page 2 is turned: its units are the page as it shows)
  const map = (p, x, y) => (p === 1 ? [792 - y, x] : [x, y]);
  const select = async (tool, p, [x0, y0, x1, y1]) => {
    await m.fresh(tool);
    const c = async (x, y) => m.client(p, ...map(p, x, y));
    if (tool === 'marquee') await m.drag(await c(x0, y0), await c(x1, y1));
    else {
      const pts = [[x0, y0], [(x0 + x1) / 2, y0 - 1], [x1, y0], [x1 + 1, (y0 + y1) / 2], [x1, y1], [(x0 + x1) / 2, y1 + 1], [x0, y1], [x0, y0 + 2]];
      await m.path(await Promise.all(pts.map((q) => c(...q))));
    }
    await m.done();
  };
  // from a point of the selection, by (dx, dy) units, on page p (or to page q's point `to`)
  const move = async (p, [x, y], [dx, dy], mods = 0) => {
    const A = await m.client(p, ...map(p, x, y)), B = await m.client(p, ...map(p, x + dx, y + dy));
    await m.ev('mouseMoved', A, 0, mods);
    await m.ev('mousePressed', A, 1, mods);
    await m.ev('mouseMoved', [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], 1, mods);
    await t.win.waitForTimeout(40);
    await m.ev('mouseMoved', B, 1, mods);
    await t.win.waitForTimeout(40);
    await m.ev('mouseReleased', B, 0, mods);
    await m.done();
    await t.idle(250);
  };
  const texts = (p) => t.eval((p) => window.__ls.doc.pages[p].objects.map((o) => ({ id: o.id, kind: o.kind, x: o.x, y: o.y, w: o.w, h: o.h, text: o.lines?.map((l) => l.runs.map((r) => r.text).join('')).join('|') })), p);
  const state = () => t.eval(() => JSON.stringify(window.__ls.doc.pages.map((p) => [p.layers.map((l) => l.id), p.objects.map((o) => [o.id, o.x, o.y, o.w])])));
  const undoN = () => t.eval(() => window.__ls.history.undoStack.length);
  // saved and opened again: the page's strings, each with its place (page units)
  let n = 0;
  const saved = async (p) => {
    const f = `${TMP}p440_${n++}.pdf`;
    await t.save(f);
    await t.eval((f) => window.__ls.openPath(f), f);
    await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc === window.__ls.tabs[1].doc);
    const r = await t.eval(async (p) => { const pg = window.__ls.doc.pages[p].pdfPage, vp = pg.getViewport({ scale: 1 }); return (await pg.getTextContent()).items.filter((i) => i.str.trim()).map((i) => { const q = vp.convertToViewportPoint(i.transform[4], i.transform[5]); return { s: i.str, x: q[0], y: q[1] }; }); }, p);
    await t.eval(() => window.__ls.run('closeTab'));
    await t.win.waitForFunction(() => window.__ls.tabs.length === 1 && window.__ls.doc);
    await t.idle(100);
    return r;
  };
  const all = (r) => r.map((i) => i.s).join(' ').replace(/\s+/g, ' ');
  const count = (s, w) => s.split(w).length - 1;
  // page 1's printed places (units, from the top): text baselines at 792 - y
  const ONE = [52, 128, 510, 150], THREE = [52, 218, 310, 276], HALF = [52, 128, 170, 150], HEAD = [52, 26, 320, 48];
  const sections = {
    async one() {
      for (const tool of ['marquee', 'lasso']) for (const p of [0, 1]) {
        const what = `one line, ${tool}, page ${p + 1}`;
        await reset(tool, p);
        const s0 = await state(), u0 = await undoN();
        await select(tool, p, ONE);
        await move(p, [200, 140], [10, 40]);
        const o = await texts(p), w = (s) => o.find((x) => x.text?.includes(s));
        ok(w('Resident:') && w('MADEUP, Person A') && w('Room:'), `${what}: text objects: ` + JSON.stringify(o));
        if (!p) ok(w('Room:') && near(w('Room:').x, 370, 1.5), `${what}: at its offset: ` + JSON.stringify(w('Room:')));
        ok(o.filter((x) => x.kind === 'image').length === 1, `${what}: the ruled blank as a picture: ` + JSON.stringify(o.map((x) => x.kind)));
        ok((await undoN()) === u0 + 1, `${what}: one Undo step`);
        // the saved file
        const r = await saved(p), s = all(r);
        for (const x of ['Resident:', 'MADEUP, Person A', 'Room:', 'The record header', 'A paragraph that stays']) ok(count(s, x) === 1, `${what}: "${x}" ${count(s, x)} times in the saved file: ` + s.slice(0, 300));
        const room = r.find((i) => i.s.includes('Room:'));
        const want = map(p, 370, 182);
        ok(room && near(room.x, want[0], 1) && near(room.y, want[1], 1), `${what}: its place in the saved file: ` + JSON.stringify(room));
        // Edit Text: a box, a click opens it
        await t.tool('text');
        await showPage(t, p);
        const at = map(p, 385, 178), b = (await boxesOf(t, p)).find((b) => at[0] >= b.x && at[0] <= b.x + b.w && at[1] >= b.y && at[1] <= b.y + b.h && Math.max(b.w, b.h) < 60);
        ok(!!b, `${what}: an edit box on it: ` + JSON.stringify((await boxesOf(t, p)).map((b) => [b.kind, Math.round(b.x), Math.round(b.y)])));
        if (b) {
          await t.click(p, ...at);
          await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 5000 }).catch(() => {});
          const e = await t.eval(() => window.__ls.editor.isOpen && document.querySelector('.text-editor').textContent);
          ok(e && e.includes('Room:'), `${what}: a click opens it: ` + e);
          await t.key('Escape');
        }
        await t.eval(() => { const a = window.__ls; a.setTool('move'); while (a.history.undoStack.length > 1) a.history.undo(); });
        await t.eval(() => window.__ls.run('undo'));
        await t.idle(150);
        ok((await state()) === s0, `${what}: Undo restores everything`);
        await t.eval(() => window.__ls.run('redo'));
        await t.idle(200);
        ok((await texts(p)).some((x) => x.text?.includes('Room:')), `${what}: Redo`);
      }
    },
    // the old place is clean and the new one looks as it was printed
    async look() {
      await reset('marquee');
      const R = { x: 50, y: 126, w: 345, h: 26 } /* (the words; a rule's own picture is as it always was) */, before = await pixels(t, 0, R);
      await select('marquee', 0, ONE);
      await move(0, [200, 140], [0, 40]);
      await t.eval(() => window.__ls.run('deselect'));
      await t.tool('move');
      await m.ev('mouseMoved', [5, 5], 0);
      await t.idle(300);
      const old = await t.eval(async () => { const a = window.__ls, p = a.doc.pages[0], { renderComposite } = await import('./js/render.js'); const c = await renderComposite(p, 2), d = c.getContext('2d').getImageData(50 * 2, 126 * 2, 470 * 2, 26 * 2).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 250) n++; return n; });
      ok(old === 0, `look: the old place has ${old} dark pixels`);
      const d = await pixelDiff(t, before, await pixels(t, 0, { ...R, y: R.y + 40 }), 60);
      ok(near(d.inkRatio, 1, 0.06) && Math.hypot(...d.shift) < 0.8, 'look: the new place as printed: ' + JSON.stringify({ n: d.n, ink: d.inkRatio, shift: d.shift }));
    },
    async three() {
      for (const tool of ['marquee', 'lasso']) {
        await reset(tool);
        await select(tool, 0, THREE);
        await move(0, [100, 236], [150, 260]);
        const o = await texts(0), s = o.map((x) => x.text).join(' / ');
        ok(/First of three lines/.test(s) && /Second of three lines/.test(s) && /Third below the rule/.test(s) && o.filter((x) => x.kind === 'image').length === 1, `three, ${tool}: ` + JSON.stringify(o));
        const f = all(await saved(0));
        for (const x of ['First of three lines', 'Second of three lines', 'Third below the rule', 'A paragraph that stays']) ok(count(f, x) === 1, `three, ${tool}: "${x}" ${count(f, x)} times: ${f.slice(0, 300)}`);
        // straight after the drop it moves again as one, then each on its own
        await move(0, [250, 496], [-40, -60]);
        const o2 = await texts(0);
        ok(o2.length === o.length && o2.every((x, i) => near(x.x - o[i].x, -40, 0.6) && near(x.y - o[i].y, -60, 0.6)), `three, ${tool}: a second move takes all of it: ` + JSON.stringify([o, o2].map((q) => q.map((x) => [x.kind, Math.round(x.x), Math.round(x.y)]))));
        await t.win.keyboard.press('ArrowRight');
        await t.idle(100);
        ok((await texts(0)).every((x, i) => near(x.x - o2[i].x, 1, 0.01)), `three, ${tool}: an arrow too`);
      }
    },
    // what was lifted together: one box round it, a corner scales all of it; by the Move tool too;
    // deselected, each is on its own again
    async group() {
      await reset('marquee');
      await select('marquee', 0, ONE);
      await move(0, [200, 140], [0, 60]);
      const o = await texts(0), hs = () => t.eval(() => [...document.querySelectorAll('.sel-box [data-h]')].map((h) => h.dataset.h).join());
      ok((await hs()) === 'nw,ne,sw,se', 'group: its handles: ' + (await hs()));
      const h = await t.eval(() => { const r = document.querySelector('.sel-box [data-h="se"]').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
      await m.ev('mouseMoved', h, 0);
      await m.ev('mousePressed', h, 1);
      await m.ev('mouseMoved', [h[0] - 100, h[1] - 5], 1);
      await t.win.waitForTimeout(40);
      await m.ev('mouseMoved', [h[0] - 229, h[1] - 11], 1);
      await t.win.waitForTimeout(40);
      await m.ev('mouseReleased', [h[0] - 229, h[1] - 11], 0);
      await m.done();
      await t.idle(150);
      const o2 = await texts(0), k = o2[0].w / o[0].w;
      ok(near(k, 0.5, 0.03) && o2.every((x, i) => near(x.w / o[i].w, k, 0.03) && near(x.x - o2[0].x, (o[i].x - o[0].x) * k, 0.6) && near(x.y - o2[0].y, (o[i].y - o[0].y) * k, 0.6)), 'group: scaled together: ' + JSON.stringify([o, o2]));
      await t.eval(() => window.__ls.run('undo'));
      await t.idle(150);
      await t.eval(() => { const a = window.__ls; a.setTool('move'); a.selectObject(null); });
      const r = o.find((x) => x.text === 'Room:');
      await move(0, [r.x + r.w / 2, r.y + r.h / 2], [0, 100]);
      const o3 = await texts(0);
      ok(o3.filter((x, i) => Math.abs(x.y - o[i].y) > 1).length === 1, 'group: deselected, one moves alone: ' + JSON.stringify([o, o3].map((q) => q.map((x) => [x.kind, Math.round(x.y)]))));
    },
    async half() {
      for (const tool of ['marquee', 'lasso']) {
        await reset(tool);
        await select(tool, 0, HALF); // (cuts the value's line in two: "Resident:" and it are one line or two)
        await move(0, [80, 140], [0, 40]);
        const o = await texts(0);
        ok(!o.some((x) => x.text?.includes('MADEUP')) && o.some((x) => x.kind === 'image'), `half a line, ${tool}: stays a picture: ` + JSON.stringify(o));
      }
    },
    async copy() {
      // ⌥-drag, Duplicate, Copy and Paste: the text as text, the page's own untouched
      await reset('marquee');
      await select('marquee', 0, HEAD);
      await move(0, [100, 36], [40, 40], 1);
      let o = await texts(0);
      ok(o.length === 1 && o[0].text?.includes('The record header') && near(o[0].x, 100, 1.5), 'copy: ⌥-drag: ' + JSON.stringify(o));
      let s = all(await saved(0));
      ok(count(s, 'The record header of this page') === 2, 'copy: twice in the saved file: ' + s.slice(0, 200));
      await reset('marquee');
      await select('marquee', 0, HEAD);
      await t.eval(() => window.__ls.run('duplicate'));
      await t.idle(250);
      o = await texts(0);
      ok(o.length === 1 && o[0].text?.includes('The record header'), 'copy: Duplicate: ' + JSON.stringify(o));
      await reset('marquee');
      await select('marquee', 0, HEAD);
      await t.eval(() => window.__ls.copySelection());
      await t.idle(200);
      await m.ev('mouseMoved', await m.client(0, 300, 300), 0);
      await t.eval(async () => { const c = window.__ls.testClip; await window.__ls.pasteFrom({ imageBlob: c.png ? new Blob([c.png], { type: 'image/png' }) : null, text: c.text }); });
      await t.idle(200);
      o = await texts(0);
      ok(o.length === 1 && o[0].text?.includes('The record header') && near(o[0].y + o[0].h / 2, 300, 4), 'copy: pasted: ' + JSON.stringify(o));
    },
    async move() {
      // only text in it: nothing else of the page changes (no picture, no painted-over paper)
      await reset('marquee');
      await select('marquee', 0, HEAD);
      await move(0, [100, 36], [30, 60]);
      const L = await t.eval(() => window.__ls.doc.pages[0].layers.map((l) => !!l.srcLines));
      let o = await texts(0);
      ok(o.length === 1 && o[0].kind === 'text' && L.length === 1 && L[0], 'move: only text: ' + JSON.stringify([o, L]));
      const s = all(await saved(0));
      ok(count(s, 'The record header of this page') === 1, 'move: once in the saved file: ' + s.slice(0, 200));
      // lassoed and moved again: still the same text object
      await t.eval(() => window.__ls.run('deselect'));
      await select('lasso', 0, [80, 84, 360, 112]);
      await move(0, [140, 97], [50, 200]);
      const o2 = await texts(0);
      ok(o2.length === 1 && o2[0].kind === 'text' && near(o2[0].x, o[0].x + 50, 0.6) && near(o2[0].y, o[0].y + 200, 0.6), 'move: a second lasso takes the text as text: ' + JSON.stringify([o, o2]));
      ok(count(all(await saved(0)), 'The record header of this page') === 1, 'move: once after the second move');
      // erased: gone from the page and the file
      await t.eval(() => window.__ls.run('deselect'));
      await select('marquee', 0, [100, 280, 420, 315]);
      await t.win.keyboard.press('Backspace');
      await t.idle(300);
      ok(!(await texts(0)).length && !count(all(await saved(0)), 'The record header'), 'move: an erase takes it');
      // a check mark and its box with their label: the picture and the text
      await reset('marquee');
      await select('marquee', 0, [54, 396, 190, 416]);
      await move(0, [100, 406], [200, 30]);
      o = await texts(0);
      ok(o.length === 2 && o.some((x) => x.kind === 'image') && o.some((x) => x.text === 'Checked box label'), 'move: a tick and its label: ' + JSON.stringify(o));
      // to another page: a copy there, as text; the original stays
      await reset('marquee', 0, 0.5);
      await select('marquee', 0, HEAD);
      const A = await m.client(0, 100, 36), B = await t.eval(() => { const r = window.__ls.pageRect(1); return [r.left + 120, r.top + 200]; });
      await m.ev('mousePressed', A, 1);
      await m.ev('mouseMoved', [A[0] + 10, A[1] + 30], 1);
      await t.win.waitForTimeout(60);
      const V = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return r.bottom; });
      await m.ev('mouseMoved', [B[0], Math.min(B[1], V - 60)], 1);
      await t.win.waitForTimeout(80);
      await m.ev('mouseReleased', [B[0], Math.min(B[1], V - 60)], 0);
      await m.done();
      await t.idle(300);
      const [p0, p1] = [await texts(0), await texts(1)];
      ok(!p0.length && p1.length === 1 && p1[0].text?.includes('The record header'), 'move: to page 2: ' + JSON.stringify([p0, p1]));
      await t.eval(() => window.__ls.run('undo'));
      await t.idle(150);
      ok(!(await texts(1)).length, 'move: one Undo');
      // Escape in the middle: as it was
      await reset('marquee');
      const s0 = await state();
      await select('marquee', 0, ONE);
      const C = await m.client(0, 200, 140);
      await m.ev('mousePressed', C, 1);
      await m.ev('mouseMoved', [C[0] + 30, C[1] + 30], 1);
      await t.win.waitForTimeout(500);
      await t.win.keyboard.press('Escape');
      await m.ev('mouseReleased', C, 0);
      await m.done();
      await t.idle(300);
      ok((await state()) === s0 && !!(await m.sel()), 'move: Escape puts it back, selection too');
      // Float to move, then Delete: all of it, one Undo each
      await t.eval(() => window.__ls.selCmd('liftMove', window.__ls.sel));
      await t.idle(300);
      ok((await texts(0)).length >= 3, 'move: floated: ' + (await texts(0)).length);
      await t.win.keyboard.press('Backspace');
      await t.idle(150);
      ok(!(await texts(0)).length, 'move: Delete takes the whole of it');
      for (let k = 0; k < 2; k++) (await t.eval(() => window.__ls.run('undo')), await t.idle(150));
      const s2 = await state();
      ok(s2 === s0, 'move: two Undos: ' + s0.slice(0, 200) + ' / ' + s2.slice(0, 300) + (await undoN()));
    },
    // Find: the moved text once, where it is now
    async find() {
      await reset('marquee');
      await select('marquee', 0, HEAD);
      await move(0, [100, 36], [30, 60]);
      await t.eval(() => window.__ls.run('deselect'));
      await t.eval(() => window.__ls.run('search.find'));
      await t.win.fill('#find-q', 'record header');
      await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.query === 'record header' && s.done && s.last.done; }, null, { timeout: 15000, polling: 50 });
      const r = await t.eval(() => { const s = window.__ls.search.state(); return { n: s.total ?? s.count ?? s.hits?.length, keys: Object.keys(s), text: document.querySelector('#find-bar').textContent }; });
      ok(r.n === 3 || /of 3\b/.test(r.text), 'find: three on three pages: ' + JSON.stringify(r));
      await t.eval(() => window.__ls.run('search.close'));
    },
  };
  for (const [k, run] of Object.entries(sections)) {
    if (ONLY && !ONLY.includes(k)) continue;
    const was = bad.length;
    try { await run(); } catch (e) { bad.push(`${k}: ${e.stack}`); console.log('  FAIL', k, e.stack.split('\n').slice(0, 4).join(' | ')); await m.ev('mouseReleased', [5, 5], 0); await t.idle(200); }
    console.log(k, bad.length === was ? 'ok' : 'FAILED');
  }
  bad.push(...t.errors().filter((l) => !/willReadFrequently/.test(l)));
  if (bad.length) throw new Error(bad.length + ' failures:\n' + bad.join('\n'));
  await t.close();
};
