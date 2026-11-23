// W5-I review round 1: one section per finding (R1_ONLY=n runs one). Each major's check
// fails on 62bf742.
//  1 Delete never removes a block whose outline left the screen (scroll)
//  2 Backspace after an Edit Text click on blank paper never erases an older marquee selection
//  3 a menu command clears the block selection (then Backspace removes nothing)
//  4 moving a recognized block leaves a typed note overlapping it exactly as it was
//  5 a moved block, and an edit of it, keep each line's own baseline (16 / 20 / 16 pt)
//  6 a corner resize shows as snapped only the edges of the final corner
//  7 Control pressed after the last pointer move: the release applies no snap
//  8 Escape in Add Text with a block selected: one press clears it, the next goes to Edit Text
//  9 arrows move in screen directions, 1 pt whatever the page's unit
// 10 a drag doesn't measure text or read page boxes on every pointer move
// 11 the move cursor doesn't stay when the pointer goes into an open editor
// 12 resting on a page with the Move tool reads its text runs for the guides without opening
//    the PDF's edit copy (p111's memory budget)
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
import { assert, grabPoint, dragBy, pageState } from './lib_blocks.mjs';
import { showPage, boxesOf } from './lib_editboxes.mjs';

const on = (n) => !process.env.R1_ONLY || process.env.R1_ONLY.split(',').includes(String(n));
const objs = (t, i = 0) => t.eval((i) => window.__ls.doc.pages[i].objects.map((o) => ({ id: o.id, kind: o.kind, x: o.x, y: o.y, w: o.w, h: o.h, ax: o.ax, wrap: o.wrap || 0, text: o.lines?.map((l) => l.runs.map((r) => r.text).join('')).join('|') })), i);
async function note(t, i, x, y, text) {
  await t.tool('addtext');
  await t.click(i, x, y);
  await t.type(text);
  await t.key('Escape');
  await t.tool('text');
  return (await objs(t, i)).find((o) => o.text === text);
}
async function blank(file, pages = 1) {
  const d = await PDFDocument.create();
  for (let k = 0; k < pages; k++) d.addPage([612, 792]);
  writeFileSync(file, await d.save());
  return file;
}
const square = (t, i, x, y, s = 40) => t.eval(async ([i, x, y, s]) => {
  const c = document.createElement('canvas');
  c.width = c.height = 80;
  c.getContext('2d').fillRect(0, 0, 80, 80);
  await window.__ls.features.addImageObject(c, s, s, { page: window.__ls.doc.pages[i], x, y });
}, [i, x, y, s]);
// the lines of the edges that are snapped now, in page units of (unturned) page i
const guides = (t, i) => t.eval((i) => {
  const a = window.__ls, o = a.toClient(i, 0, 0);
  return window.__lsGuides.shown().filter((l) => l.snapped).map((l) => (l.vertical ? { x: (l.at - o.x) / a.zoom } : { y: (l.at - o.y) / a.zoom }));
}, i);

export default async ({ launch }) => {
  if (on(1)) {
    const t = await launch('test/fixtures/clean_mixed.pdf');
    await t.eval(() => window.__ls.setZoom(1));
    await t.idle(300);
    const n = await note(t, 0, 300, 110, 'OFFNOTE'); // (on blank paper above the first paragraph)
    const b = (await boxesOf(t, 0)).find((x) => x.obj === n.id);
    const g = await grabPoint(t, 0, b);
    await t.click(0, g[0], g[1]);
    assert((await t.eval(() => window.__lsBlocks.selected()))?.shown, '1: selected');
    await t.win.mouse.wheel(0, 420);
    await t.idle(400);
    const out = await t.eval(() => { const r = document.querySelector('.bm-sel')?.getBoundingClientRect(), v = document.getElementById('viewport').getBoundingClientRect(); return !r || r.bottom < v.top; });
    assert(out, '1: setup: the outline is above the viewport');
    await t.key('Delete');
    await t.idle();
    assert((await objs(t, 0)).some((o) => o.id === n.id), '1: Delete removed a block whose outline is off screen');
    assert(!(await t.eval(() => window.__lsBlocks.selected())), '1: the selection went with the scroll');
    console.log('ok 1');
    await t.close();
  }
  if (on(2)) {
    const t = await launch('test/fixtures/invoice.pdf');
    await t.tool('marquee');
    await t.drag(0, [[45, 54], [240, 122]]);
    assert(await t.eval(() => !!window.__ls.sel), '2: setup: a marquee selection');
    await t.tool('text');
    const s0 = await pageState(t, 0), u0 = await t.eval(() => window.__ls.history.undoStack.length);
    await t.click(0, 550, 740);
    await t.key('Backspace');
    await t.idle();
    assert(JSON.stringify(await pageState(t, 0)) === JSON.stringify(s0) && (await t.eval(() => window.__ls.history.undoStack.length)) === u0, '2: Backspace after a blank click erased the older selection');
    assert(!(await t.eval(() => window.__ls.sel)), '2: the blank click ended the pixel selection');
    // a selection made earlier and scrolled away, Text tool, Backspace without a click: nothing
    await t.tool('marquee');
    await t.drag(0, [[45, 54], [240, 122]]);
    await t.tool('text');
    await t.eval(() => window.__ls.setZoom(3));
    await t.idle(300);
    await t.eval(() => (document.getElementById('viewport').scrollTop = 99999));
    await t.idle(300);
    assert(!(await t.eval(() => { const r = window.__ls.toClient(0, 240, 122), v = document.getElementById('viewport').getBoundingClientRect(); return r.y > v.top; })), '2: setup: the selection is above the view');
    await t.eval(() => document.getElementById('viewport').focus());
    await t.key('Backspace');
    await t.idle();
    assert(JSON.stringify(await pageState(t, 0)) === JSON.stringify(s0), '2: Backspace with a text tool erased a selection not on screen');
    console.log('ok 2');
    await t.close();
  }
  if (on(3)) {
    const t = await launch('test/fixtures/invoice.pdf');
    const n = await note(t, 0, 300, 700, 'MENUNOTE');
    const b = (await boxesOf(t, 0)).find((x) => x.obj === n.id);
    const g = await grabPoint(t, 0, b);
    await t.click(0, g[0], g[1]);
    assert((await t.eval(() => window.__lsBlocks.selected()))?.shown, '3: selected');
    await t.app.evaluate(({ Menu, BrowserWindow }) => Menu.getApplicationMenu().items.find((i) => i.label === 'View').submenu.items.find((i) => i.label === 'Snap to Guides').click(undefined, BrowserWindow.getAllWindows()[0]));
    await t.idle(300);
    assert(!(await t.eval(() => window.__lsBlocks.selected())), '3: a menu command left the block selected');
    await t.eval(() => document.getElementById('viewport').focus());
    await t.key('Backspace');
    await t.idle();
    assert((await objs(t, 0)).some((o) => o.id === n.id), '3: Backspace after a menu command removed the note');
    await t.eval(() => window.__ls.run('guides.toggle'));
    // a toolbar button too
    await t.click(0, g[0], g[1]);
    assert((await t.eval(() => window.__lsBlocks.selected()))?.shown, '3: selected again');
    await t.eval(() => document.querySelector('[data-cmd="zoomIn"]').click());
    await t.idle(200);
    assert(!(await t.eval(() => window.__lsBlocks.selected())), '3: a toolbar button left the block selected');
    console.log('ok 3');
    await t.close();
  }
  if (on(4)) {
    const t = await launch('test/fixtures/scanned.pdf');
    await t.eval(async () => (await window.__lsOcr.start(window.__ls.doc.pages)).promise);
    await t.eval(() => window.__lsGuides.set(false));
    const n = await note(t, 0, 318, 90, 'REVIEWNOTE');
    assert(n, '4: setup: the note');
    const head = (await showPage(t, 0)).filter((x) => x.ids).sort((a, c) => a.y - c.y)[0];
    const g = await grabPoint(t, 0, head);
    assert(g, '4: the heading has an outline');
    await dragBy(t, 0, g, [0, 75]);
    const after = await objs(t, 0), m = after.find((o) => o.id === n.id);
    assert(m && m.kind === 'text' && m.text === 'REVIEWNOTE' && ['x', 'y', 'w', 'h'].every((k) => Math.abs(m[k] - n[k]) < 1e-6), '4: the typed note changed: ' + JSON.stringify([n, m]));
    assert(after.some((o) => o.kind === 'image'), '4: the heading moved as a picture');
    console.log('ok 4');
    await t.close();
  }
  if (on(5)) {
    const file = TMP + 'p308_leading.pdf';
    const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([612, 792]);
    const L = [['North Unit', 100], ['Weekly totals', 116], ['Visit summary', 136], ['Follow-up work', 152]];
    for (const [s, b] of L) p.drawText(s, { x: 80, y: 792 - b, size: 12, font: f });
    writeFileSync(file, await d.save());
    const gaps = (bs) => bs.slice(1).map((b, i) => +(b - bs[i]).toFixed(2));
    const savedBaselines = (out) => {
      const xml = execFileSync('pdftotext', ['-bbox', out, '-'], { encoding: 'utf8' });
      const first = ['North', 'Weekly', 'Visit', 'Follow-up'].map((w) => [...xml.matchAll(new RegExp(`<word xMin="[\\d.]+" yMin="([\\d.]+)" xMax="[\\d.]+" yMax="([\\d.]+)">${w}</word>`, 'g'))].map((m) => +m[2]));
      return first.map((ys) => ys.at(-1));
    };
    const screenBaselines = (t) => t.eval(async () => {
      const { layoutText } = await import('./js/render.js');
      const o = window.__ls.doc.pages[0].objects.find((x) => x.kind === 'text');
      return layoutText(o).lines.map((l) => l.baseline);
    });
    // a move
    let t = await launch(file);
    await t.eval(() => window.__lsGuides.set(false));
    await t.tool('text');
    const b = (await showPage(t, 0)).find((x) => x.ids?.length === 4);
    assert(b, '5: setup: the four lines are one block');
    const g = await grabPoint(t, 0, b);
    await dragBy(t, 0, g, [220, 140]);
    let sb = await screenBaselines(t);
    assert(JSON.stringify(gaps(sb)) === JSON.stringify([16, 20, 16]), '5: moved: on screen the gaps are ' + JSON.stringify(gaps(sb)));
    assert(Math.abs(sb[0] - 240) < 0.05, '5: moved: the first baseline at 240: ' + sb[0]);
    let out = TMP + 'p308_leading_moved.pdf';
    await t.save(out);
    let fb = savedBaselines(out);
    assert(JSON.stringify(gaps(fb).map(Math.round)) === JSON.stringify([16, 20, 16]), '5: moved: saved, the gaps are ' + JSON.stringify(gaps(fb)));
    await t.close();
    // an edit that keeps the line count
    t = await launch(file);
    await t.tool('text');
    await showPage(t, 0);
    await t.click(0, 82, 116 - 4);
    await t.key('End');
    await t.type(' done');
    await t.key('Escape');
    sb = await screenBaselines(t);
    assert(JSON.stringify(gaps(sb)) === JSON.stringify([16, 20, 16]) && Math.abs(sb[0] - 100) < 0.05, '5: edited: on screen the baselines are ' + JSON.stringify(sb));
    out = TMP + 'p308_leading_edited.pdf';
    await t.save(out);
    fb = savedBaselines(out);
    assert(JSON.stringify(gaps(fb).map(Math.round)) === JSON.stringify([16, 20, 16]), '5: edited: saved, the gaps are ' + JSON.stringify(gaps(fb)));
    console.log('ok 5', JSON.stringify(sb));
    await t.close();
  }
  if (on(6)) {
    const t = await launch(await blank(TMP + 'p308_blank.pdf'));
    await t.eval(() => window.__ls.setZoom(1));
    await t.eval(() => window.__lsGuides.set(true));
    await square(t, 0, 100, 100);
    await square(t, 0, 255, 250);
    const [s1] = await objs(t, 0);
    await t.tool('move');
    await t.click(0, s1.x + 20, s1.y + 20);
    const se = await t.eval(() => { const r = document.querySelector('.sel-box .h.se').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const to = await t.pt(0, 253, 248);
    await t.win.mouse.move(se.x, se.y);
    await t.win.mouse.down();
    await t.win.mouse.move((se.x + to.x) / 2, (se.y + to.y) / 2, { steps: 4 });
    await t.win.mouse.move(to.x, to.y, { steps: 4 });
    await t.win.waitForTimeout(200);
    const shown = await guides(t, 0);
    await t.win.mouse.up();
    await t.idle();
    const r = (await objs(t, 0)).find((o) => o.id === s1.id), corner = { x: r.x + r.w, y: r.y + r.h };
    console.log('6: guides', JSON.stringify(shown), 'corner', JSON.stringify(corner));
    assert(shown.length > 0, '6: a guide showed');
    for (const gl of shown) assert(gl.x != null ? Math.abs(gl.x - corner.x) < 0.51 : Math.abs(gl.y - corner.y) < 0.51, `6: a guide the corner doesn't land on: ${JSON.stringify(gl)} vs ${JSON.stringify(corner)}`);
    console.log('ok 6');
    await t.close();
  }
  if (on(7)) {
    const t = await launch(await blank(TMP + 'p308_blank.pdf'));
    await t.eval(() => window.__ls.setZoom(1));
    await t.eval(() => window.__lsGuides.set(true));
    await square(t, 0, 400, 300);
    const n = await note(t, 0, 200, 520, 'Wrap me please');
    await t.tool('move');
    await t.click(0, n.x + 5, n.y + n.h / 2);
    const eh = await t.eval(() => { const r = document.querySelector('.sel-box .h.e').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const z = await t.eval(() => window.__ls.zoom);
    await t.win.mouse.move(eh.x, eh.y);
    await t.win.mouse.down();
    await t.win.mouse.move(eh.x + ((398 - (n.x + n.w)) * z) / 2, eh.y, { steps: 3 });
    await t.win.mouse.move(eh.x + (398 - (n.x + n.w)) * z, eh.y, { steps: 3 });
    await t.win.waitForFunction(() => document.querySelectorAll('.guides-layer > .guide-v.snapped').length > 0, null, { timeout: 8000 });
    await t.win.keyboard.down('Control');
    await t.win.waitForTimeout(300);
    const shown = await guides(t, 0);
    await t.win.mouse.up();
    await t.win.keyboard.up('Control');
    await t.idle();
    const m = (await objs(t, 0)).find((o) => o.id === n.id), edge = m.ax + m.wrap;
    console.log('7: guides after Control', JSON.stringify(shown), 'edge', edge);
    assert(!shown.length, '7: an edge still shown as snapped with Control down');
    assert(Math.abs(edge - 400) > 0.3 && Math.abs(edge - 398) < 1.5, '7: the release snapped after Control hid the guide: ' + edge);
    console.log('ok 7');
    await t.close();
  }
  if (on(8)) {
    const t = await launch('test/fixtures/invoice.pdf');
    const n = await note(t, 0, 300, 700, 'ESCNOTE');
    await t.tool('addtext');
    const b = (await boxesOf(t, 0)).find((x) => x.obj === n.id);
    const g = await grabPoint(t, 0, b);
    await t.click(0, g[0], g[1]);
    assert((await t.eval(() => window.__lsBlocks.selected()))?.shown, '8: selected in Add Text');
    await t.key('Escape');
    assert(!(await t.eval(() => window.__lsBlocks.selected())) && (await t.eval(() => window.__ls.tool)) === 'addtext', '8: the first Escape clears the selection only');
    await t.key('Escape');
    assert((await t.eval(() => window.__ls.tool)) === 'text', '8: the second goes to Edit Text');
    console.log('ok 8');
    await t.close();
  }
  if (on(9)) {
    let t = await launch('test/fixtures/invoice.pdf');
    const n = await note(t, 0, 300, 700, 'ROTNOTE');
    await t.eval(() => window.__ls.run('rotatePage'));
    await t.idle(400);
    const b = (await boxesOf(t, 0)).find((x) => x.obj === n.id);
    const g = await grabPoint(t, 0, b);
    await t.click(0, g[0], g[1]);
    assert((await t.eval(() => window.__lsBlocks.selected()))?.shown, '9: selected on the turned page');
    const c0 = await t.eval((id) => { const o = window.__ls.doc.pages[0].objects.find((x) => x.id === id); const a = window.__ls.toClient(0, o.x, o.y); return { ...a, ux: o.x, uy: o.y }; }, n.id);
    await t.key('ArrowRight');
    await t.idle(300);
    const c1 = await t.eval((id) => { const o = window.__ls.doc.pages[0].objects.find((x) => x.id === id); const a = window.__ls.toClient(0, o.x, o.y); return { ...a, ux: o.x, uy: o.y }; }, n.id);
    const z = await t.eval(() => window.__ls.zoom);
    console.log('9: turned page, Right Arrow: screen', (c1.x - c0.x).toFixed(3), (c1.y - c0.y).toFixed(3), 'units', (c1.ux - c0.ux).toFixed(3), (c1.uy - c0.uy).toFixed(3));
    assert(Math.abs(c1.x - c0.x - z) < 0.05 && Math.abs(c1.y - c0.y) < 0.05, '9: on a turned page Right Arrow moves right on screen');
    await t.close();
    t = await launch('test/fixtures/scanned_page.jpg');
    const ppu = await t.eval(() => window.__ls.doc.pages[0].ptPerUnit);
    const m = await note(t, 0, 300, 300, 'PXNOTE');
    const bm = (await boxesOf(t, 0)).find((x) => x.obj === m.id);
    const gm = await grabPoint(t, 0, bm);
    await t.click(0, gm[0], gm[1]);
    await t.key('ArrowRight');
    await t.idle(300);
    const m1 = (await objs(t, 0)).find((o) => o.id === m.id);
    console.log('9: image page, Right Arrow:', (m1.x - m.x).toFixed(3), 'units, ', ((m1.x - m.x) * ppu).toFixed(3), 'pt');
    assert(Math.abs((m1.x - m.x) * ppu - 1) < 0.01, '9: 1 pt on an image page');
    console.log('ok 9');
    await t.close();
  }
  if (on(10)) {
    const t = await launch('test/fixtures/invoice.pdf');
    const n = await note(t, 0, 180, 700, 'COSTNOTE');
    await t.tool('move');
    const a = await t.pt(0, n.x + n.w / 2, n.y + n.h / 2);
    await t.win.mouse.move(a.x, a.y);
    await t.win.mouse.down();
    await t.win.mouse.move(a.x + 10, a.y, { steps: 2 });
    await t.eval(() => {
      window.__cnt = { measure: 0, rect: 0 };
      const m = CanvasRenderingContext2D.prototype.measureText, r = Element.prototype.getBoundingClientRect;
      CanvasRenderingContext2D.prototype.measureText = function (...x) { window.__cnt.measure++; return m.apply(this, x); };
      Element.prototype.getBoundingClientRect = function (...x) { window.__cnt.rect++; return r.apply(this, x); };
    });
    for (let k = 1; k <= 20; k++) await t.win.mouse.move(a.x + 10 + 3 * k, a.y + k);
    const cnt = await t.eval(() => window.__cnt);
    await t.win.mouse.up();
    await t.idle();
    console.log('10: 20 moves:', JSON.stringify(cnt));
    assert(cnt.measure === 0, '10: text measured during the moves: ' + cnt.measure);
    assert(cnt.rect <= 4, '10: page boxes read during the moves: ' + cnt.rect);
    console.log('ok 10');
    await t.close();
  }
  if (on(11)) {
    const t = await launch('test/fixtures/invoice.pdf');
    const n = await note(t, 0, 180, 240, 'CURSORNOTE');
    await t.click(0, n.x + 6, n.y + n.h / 2);
    assert(await t.eval(() => window.__ls.editor.isOpen), '11: the note is open');
    const head = (await t.eval(() => window.__lsEditBoxes.boxes(0))).filter((x) => x.ids).sort((a, c) => a.y - c.y)[0];
    const g = await grabPoint(t, 0, head);
    await t.move(0, g[0], g[1]);
    await t.move(0, g[0] + 1, g[1]);
    assert(await t.eval(() => document.getElementById('viewport').classList.contains('over-block')), '11: setup: the move cursor on the heading outline');
    const e = await t.eval(() => { const r = document.querySelector('.text-editor').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await t.win.mouse.move(e.x, e.y); // (straight in: no move over the page between)
    await t.idle(100);
    assert(!(await t.eval(() => document.getElementById('viewport').classList.contains('over-block'))), '11: the move cursor went into the open editor');
    console.log('ok 11');
    await t.close();
  }
  if (on(12)) {
    const t = await launch('test/fixtures/clean_mixed.pdf');
    await t.tool('move');
    await t.move(0, 200, 300);
    await t.move(0, 201, 300);
    await t.win.waitForFunction(() => window.__lsGuides.collect(0).xs.length > 10, null, { timeout: 8000, polling: 50 });
    const st = await t.eval(async () => {
      const { hasEditDoc } = await import('./js/pdfengine.js');
      const p = window.__ls.doc.pages[0];
      return { model: !!p._textModel, edit: hasEditDoc(p.source.pdf), cand: window.__lsGuides.collect(0).xs.length };
    });
    assert(st.cand > 10 && !st.model, '12: the page\u2019s text runs are read for the guides, not its text model: ' + JSON.stringify(st));
    assert(!st.edit, '12: resting with the Move tool opened the edit copy');
    console.log('ok 12');
    await t.close();
  }
};
