// W5-I review round 2 (R2_ONLY=n runs one section). Each major's check fails on a32f99e.
// 1 Backspace never removes a big block when none of its outline or handles is on screen
// 2 a text tool never erases a pixel selection: choosing it ends the selection
// 4 a drag over another page shows that page's guides only, and the drop lands where they show
// 5 the paper over a recognized block's old place, while it is dragged, is under placed objects
// 6 Control pressed and let go on a held handle, with no move: nothing changes
// (3, the gaps of wrapped lines through an edit: p309, p308 section 5)
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
import { assert, grabPoint, dragBy, pageState, pixels, inkCount } from './lib_blocks.mjs';
import { showPage, boxesOf } from './lib_editboxes.mjs';

const on = (n) => !process.env.R2_ONLY || process.env.R2_ONLY.split(',').includes(String(n));
const objs = (t, i = 0) => t.eval((i) => window.__ls.doc.pages[i].objects.map((o) => ({ id: o.id, kind: o.kind, x: o.x, y: o.y, w: o.w, h: o.h, text: o.lines?.map((l) => l.runs.map((r) => r.text).join('')).join('|') })), i);
const square = (t, i, x, y, s = 40) => t.eval(async ([i, x, y, s]) => {
  const c = document.createElement('canvas');
  c.width = c.height = 80;
  c.getContext('2d').fillRect(0, 0, 80, 80);
  await window.__ls.features.addImageObject(c, s, s, { page: window.__ls.doc.pages[i], x, y });
}, [i, x, y, s]);
// scroll so page point (x, y) of page i is at the viewport's centre
const centre = (t, i, x, y) => t.eval(([i, x, y]) => {
  const vp = document.getElementById('viewport'), r = vp.getBoundingClientRect(), c = window.__ls.toClient(i, x, y);
  vp.scrollBy(c.x - (r.left + vp.clientWidth / 2), c.y - (r.top + vp.clientHeight / 2));
}, [i, x, y]);

export default async ({ launch }) => {
  if (on(1)) {
    const file = TMP + 'p310_tall.pdf';
    const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([612, 792]);
    for (let k = 0; k < 24; k++) p.drawText(`Record line ${String(k + 1).padStart(2, '0')} of the tall block entry with several more words`, { x: 72, y: 792 - (120 + k * 14), size: 11, font: f });
    writeFileSync(file, await d.save());
    const t = await launch(file);
    await t.tool('text');
    await t.eval(() => window.__ls.setZoom(7));
    await t.idle(500);
    console.log('1: zoom', await t.eval(() => window.__ls.zoom));
    await centre(t, 0, 200, 112);
    await t.idle(400);
    const b = (await boxesOf(t, 0)).find((x) => x.ids?.length === 24);
    assert(b, '1: setup: one 24-line block');
    const g = await grabPoint(t, 0, b);
    await t.win.mouse.click(...Object.values(await t.eval(([x, y]) => window.__ls.toClient(0, x, y), g)));
    await t.idle();
    assert((await t.eval(() => window.__lsBlocks.selected()))?.shown, '1: selected by its top edge');
    const s0 = await pageState(t, 0);
    await centre(t, 0, b.x + b.w / 2, b.y + b.h / 2); // (the block's middle: all four edges beyond the view)
    await t.idle(400);
    const edges = await t.eval(() => {
      const r = document.querySelector('.bm-sel')?.getBoundingClientRect(), v = document.getElementById('viewport').getBoundingClientRect();
      return r ? { L: r.left < v.left, R: r.right > v.right, T: r.top < v.top, B: r.bottom > v.bottom } : null;
    });
    assert(!edges || (edges.L && edges.R && edges.T && edges.B), '1: setup: every edge off screen: ' + JSON.stringify(edges));
    await t.eval(() => document.getElementById('viewport').focus());
    await t.key('Backspace');
    await t.key('Delete');
    await t.idle();
    assert(JSON.stringify(await pageState(t, 0)) === JSON.stringify(s0), '1: Backspace erased a block none of whose outline was on screen');
    assert(!(await t.eval(() => window.__lsBlocks.selected())), '1: the selection went when its outline left the view');
    console.log('ok 1');
    await t.close();
  }
  if (on(2)) {
    const t = await launch('test/fixtures/invoice.pdf');
    await t.eval(() => window.__ls.setZoom(0.85));
    await t.idle(300);
    await t.tool('lasso');
    await t.drag(0, [[25, 50], [100, 50], [100, 650], [510, 650], [510, 50], [585, 50], [585, 710], [25, 710], [25, 52]]);
    assert(await t.eval(() => !!window.__ls.sel), '2: setup: a lasso selection');
    const s0 = await pageState(t, 0), u0 = await t.eval(() => window.__ls.history.undoStack.length);
    await t.tool('text');
    assert(!(await t.eval(() => window.__ls.sel)), '2: choosing a text tool ended the pixel selection');
    await t.eval(() => window.__ls.setZoom(7));
    await t.idle(400);
    await centre(t, 0, 305, 385);
    await t.idle(300);
    await t.eval(() => document.getElementById('viewport').focus());
    await t.key('Backspace');
    await t.idle();
    assert(JSON.stringify(await pageState(t, 0)) === JSON.stringify(s0) && (await t.eval(() => window.__ls.history.undoStack.length)) === u0, '2: Backspace erased the selection');
    console.log('ok 2');
    await t.close();
  }
  if (on(4)) {
    const file = TMP + 'p310_two.pdf';
    const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
    d.addPage([612, 792]).drawText('A printed line starts here', { x: 250, y: 792 - 300, size: 12, font: f });
    d.addPage([612, 792]).drawText('Another printed line', { x: 330, y: 792 - 300, size: 12, font: f });
    writeFileSync(file, await d.save());
    const t = await launch(file);
    await t.eval(() => window.__ls.setZoom(0.5));
    await t.idle(400);
    await t.eval(() => (document.getElementById('viewport').scrollTop = 0));
    await t.idle(300);
    await t.eval(() => window.__lsGuides.set(true));
    await square(t, 0, 100, 100);
    await t.tool('move');
    // (both pages' text runs read: the pointer rests on each line)
    for (const [i, x] of [[0, 270], [1, 350]]) {
      await t.move(i, x, 296);
      await t.move(i, x + 1, 296);
      await t.win.waitForFunction(([i, x]) => window.__lsGuides.collect(i).xs.some((v) => Math.abs(v - x) < 0.5), [i, x - 20], { timeout: 8000, polling: 50 });
    }
    const [sq] = await objs(t, 0);
    const a = await t.pt(0, 120, 120), bpt = await t.eval(() => window.__ls.toClient(1, 352, 160));
    const visible = await t.eval(([b]) => { const v = document.getElementById('viewport').getBoundingClientRect(); return b.y < v.bottom - 5; }, [bpt]);
    assert(visible, '4: setup: page 2 point in view');
    await t.win.mouse.move(a.x, a.y);
    await t.win.mouse.down();
    await t.win.mouse.move((a.x + bpt.x) / 2, (a.y + bpt.y) / 2, { steps: 4 });
    await t.win.mouse.move(bpt.x, bpt.y, { steps: 4 });
    await t.win.waitForTimeout(250);
    const shown = await t.eval(() => [...document.querySelectorAll('.guides-layer')].map((l) => {
      const v = l.closest('.page')._view, p = v.page, i = window.__ls.doc.pages.indexOf(p);
      return { page: i, v: [...l.querySelectorAll('.guide-v')].map((d) => (parseFloat(d.style.left) / 100) * p.width) };
    }));
    await t.win.mouse.up();
    await t.idle();
    const landed = (await objs(t, 1)).find((o) => o.kind === 'image');
    console.log('4: guides while over page 2', JSON.stringify(shown), 'landed', JSON.stringify(landed));
    assert(landed && !(await objs(t, 0)).length, '4: moved onto page 2');
    assert(!shown.some((s) => s.page === 0 && s.v.length), '4: page 1 still showed guides while the pointer was over page 2');
    const xs = shown.filter((s) => s.page === 1).flatMap((s) => s.v);
    assert(xs.length > 0, '4: page 2’s guides showed (its line at x 330)');
    for (const x of xs) assert([landed.x, landed.x + landed.w / 2, landed.x + landed.w].some((v) => Math.abs(v - x) < 0.05), `4: a guide at ${x} the drop doesn't line up with: ${JSON.stringify(landed)}`);
    void sq;
    console.log('ok 4');
    await t.close();
  }
  if (on(5)) {
    const t = await launch('test/fixtures/scanned.pdf');
    await t.eval(async () => (await window.__lsOcr.start(window.__ls.doc.pages)).promise);
    await t.eval(() => window.__ls.setZoom(1));
    await t.eval(() => window.__lsGuides.set(false));
    await t.tool('addtext');
    await t.click(0, 318, 90);
    await t.type('REVIEWNOTE');
    await t.key('Escape');
    await t.tool('text');
    const n = (await objs(t, 0)).find((o) => o.text === 'REVIEWNOTE');
    const head = (await showPage(t, 0)).filter((x) => x.ids).sort((a, c) => a.y - c.y)[0];
    const g = await grabPoint(t, 0, head);
    // the note's own ink, in a strip of it below the heading's ink band (the heading's ink there
    // is covered by the moving block's paper, the note's must stay)
    const strip = { x: n.x + 1, y: n.y + 1, w: Math.min(30, n.w - 2), h: n.h - 2 };
    await t.move(0, 20, 400);
    const ink0 = await inkCount(t, await pixels(t, 0, strip));
    const A = await t.pt(0, g[0], g[1]), z = await t.eval(() => window.__ls.zoom);
    await t.win.mouse.move(A.x, A.y);
    await t.win.mouse.down();
    await t.win.mouse.move(A.x, A.y + 40 * z, { steps: 4 });
    await t.win.mouse.move(A.x, A.y + 75 * z, { steps: 4 });
    await t.win.waitForTimeout(300);
    // the note's left part, over the heading's old place: the note is what shows there
    const covered = await t.eval(() => !!document.querySelector('.bm-cover'));
    const ink1 = await inkCount(t, await pixels(t, 0, strip));
    await t.win.keyboard.press('Escape');
    await t.win.mouse.up();
    await t.idle();
    console.log('5: ink in the note strip before / while dragging:', ink0, ink1, 'cover', covered);
    assert(covered, '5: setup: the old place is covered while dragging');
    assert(ink1 >= 0.7 * ink0 && ink1 > 10, // (the heading's own ink in the strip is covered, the note's, most of it, must show)
      `5: while the heading is dragged, the paper over its old place hides the note (${ink0} -> ${ink1} dark px)`);
    console.log('ok 5');
    await t.close();
  }
  if (on(6)) {
    const d = await PDFDocument.create();
    d.addPage([612, 792]);
    const file = TMP + 'p310_blank.pdf';
    writeFileSync(file, await d.save());
    const t = await launch(file);
    await t.eval(() => window.__ls.setZoom(1));
    await t.eval(() => window.__lsGuides.set(true));
    await square(t, 0, 100, 100);
    await square(t, 0, 145, 144);
    const [s1] = await objs(t, 0);
    await t.tool('move');
    await t.click(0, s1.x + 20, s1.y + 20);
    const u0 = await t.eval(() => window.__ls.history.undoStack.length);
    const se = await t.eval(() => { const r = document.querySelector('.sel-box .h.se').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await t.win.mouse.move(se.x, se.y);
    await t.win.mouse.down();
    await t.win.keyboard.down('Control');
    await t.win.waitForTimeout(150);
    await t.win.keyboard.up('Control');
    await t.win.waitForTimeout(150);
    await t.win.mouse.up();
    await t.idle();
    const r = (await objs(t, 0)).find((o) => o.id === s1.id);
    assert(Math.abs(r.w - 40) < 1e-6 && Math.abs(r.h - 40) < 1e-6 && (await t.eval(() => window.__ls.history.undoStack.length)) === u0, '6: Control on a held, unmoved handle resized it: ' + JSON.stringify(r));
    console.log('ok 6');
    await t.close();
  }
};
