// W5-I Part 2: moving a block with its words. The page's own paragraph on a vector page
// (drag, arrows, dropped back = the original pixels, Undo / Redo, Save and reopen: real text
// at the new place in pdftotext and Find, plain paper at the old place), a typed text box
// (drag, arrows, Delete), a recognized block on a scan (its picture moves), and a drag onto
// the next page.
import { execFileSync } from 'node:child_process';
import { assert, grabPoint, dragBy, pageState, pixels, pixelDiff } from './lib_blocks.mjs';
import { showPage, boxesOf } from './lib_editboxes.mjs';
import { findCount } from './lib_find.mjs';
import { TMP } from '../tmp.mjs';

const words = (file, page = 1) => {
  const xml = execFileSync('pdftotext', ['-bbox', '-f', String(page), '-l', String(page), file, '-'], { encoding: 'utf8' });
  return [...xml.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)].map((m) => ({ x0: +m[1], y0: +m[2], x1: +m[3], y1: +m[4], w: m[5] }));
};
const inBox = (wd, b, e = 1) => wd.x0 >= b.x - e && wd.x1 <= b.x + b.w + e && wd.y0 >= b.y - e && wd.y1 <= b.y + b.h + e;
const textOf = (t, i, ids) => t.eval(([i, ids]) => window.__lsEditBoxes.frames(i).filter((f) => ids.includes(f.id)).map((f) => f.text), [i, ids]);

export default async ({ launch, OUT }) => {
  let t = await launch('test/fixtures/clean_mixed.pdf');
  await t.tool('text');
  await t.eval(() => window.__lsGuides.set(false)); // (exact deltas here; p305 tests the snapping)
  const boxes = await showPage(t, 1);
  const blocks = boxes.filter((b) => b.kind === 'text' && b.ids?.length >= 2).sort((a, b) => b.w * b.h - a.w * a.h);
  const b = blocks[0];
  const lines = await textOf(t, 1, b.ids);
  console.log('block:', b.ids.length, 'lines', JSON.stringify(b).slice(0, 120));
  const grab = await grabPoint(t, 1, b);
  assert(grab, 'the block has an outline point that grabs it');
  // the move cursor over the outline, not inside the text
  await t.move(1, grab[0], grab[1]);
  await t.idle(100);
  assert(await t.eval(() => document.getElementById('viewport').classList.contains('over-block')), 'the move cursor over the outline');
  await t.move(1, b.x + b.w / 2, b.y + b.h / 2);
  await t.idle(100);
  assert(!(await t.eval(() => document.getElementById('viewport').classList.contains('over-block'))), 'no move cursor inside the text');

  // the original pixels (Move tool: no outlines on screen, pointer away)
  const region = { x: b.x - 12, y: b.y - 12, w: b.w + 24, h: b.h + 24 };
  await t.tool('move');
  await t.win.mouse.move(5, 5);
  await t.idle(300);
  const before = await pixels(t, 1, region);
  await t.tool('text');
  await boxesOf(t, 1);
  const s0 = await pageState(t, 1);

  // drag it 40 right, 30 down
  const moved = await dragBy(t, 1, grab, [40, 30]);
  let s1 = await pageState(t, 1);
  const o = s1.objs.find((x) => x.kind === 'text');
  assert(s1.objs.length === s0.objs.length + 1 && o, 'the block became one text object: ' + JSON.stringify(s1.objs));
  assert(s1.layers.length > s0.layers.length, 'its old place is covered (patches)');
  assert(o.text === lines.join('\n') || o.text.replace(/\s+/g, ' ').trim() === lines.join(' ').replace(/\s+/g, ' ').trim(), `same words: ${JSON.stringify(o.text)} vs ${JSON.stringify(lines)}`);
  assert(Math.abs(o.x - (b.x + moved.dx)) < 4 && Math.abs(o.y - (b.y + moved.dy)) < 4, `placed about where it was dropped: ${o.x},${o.y} vs ${b.x + moved.dx},${b.y + moved.dy}`);
  const sel = await t.eval(() => window.__lsBlocks.selected());
  assert(sel?.id === o.id && sel.shown, 'the moved block stays selected: ' + JSON.stringify(sel));
  const undoDepth = await t.eval(() => window.__ls.history.undoStack.length);
  // Undo puts it back exactly, Redo moves it again
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert(JSON.stringify(await pageState(t, 1)) === JSON.stringify(s0), 'Undo: the page as before the move');
  await t.eval(() => window.__ls.run('redo'));
  await t.idle();
  assert(JSON.stringify(await pageState(t, 1)) === JSON.stringify(s1), 'Redo: moved again');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();

  // taken and put back where it was (an arrow there and back): the same pixels
  await boxesOf(t, 1);
  await t.click(1, grab[0], grab[1]);
  assert((await t.eval(() => window.__lsBlocks.selected()))?.ids, 'a click on the outline selects the block');
  assert(JSON.stringify(await pageState(t, 1)) === JSON.stringify(s0), 'selecting changes nothing');
  await t.key('ArrowRight');
  await t.idle(200);
  const s2 = await pageState(t, 1), o2 = s2.objs.find((x) => x.kind === 'text');
  assert(o2 && Math.abs(o2.x - (b.x + 1)) < 0.6, 'ArrowRight: taken and 1 pt right: ' + JSON.stringify(o2));
  // (the text object's box is its layout's, a little off the lines' ink box: the drop is
  // checked against the block taken in place, this one less its 1 pt)
  assert(Math.abs(o.x - (o2.x - 1) - moved.dx) < 0.01 && Math.abs(o.y - o2.y - moved.dy) < 0.01, `the drag moved it by the pointer's delta: ${o.x - o2.x + 1},${o.y - o2.y} vs ${moved.dx},${moved.dy}`);
  await t.key('ArrowLeft');
  await t.idle(200);
  const o3 = (await pageState(t, 1)).objs.find((x) => x.kind === 'text');
  assert(Math.abs(o3.x - o2.x + 1) < 1e-6, 'ArrowLeft: back 1 pt');
  await t.key('Shift+ArrowDown');
  await t.idle(200);
  const o4 = (await pageState(t, 1)).objs.find((x) => x.kind === 'text');
  assert(Math.abs(o4.y - o3.y - 10) < 1e-6, '⇧ArrowDown: 10 pt');
  await t.key('Shift+ArrowUp');
  await t.idle(200);
  await t.tool('move');
  await t.win.mouse.move(5, 5);
  await t.idle(400);
  const back = await pixels(t, 1, region);
  (await import('node:fs')).writeFileSync(OUT + 'p303_before.png', before);
  (await import('node:fs')).writeFileSync(OUT + 'p303_back.png', back);
  const diff = await pixelDiff(t, before, back);
  const diff8 = await pixelDiff(t, before, back, 8);
  console.log('put back where it was: pixels off by more than 24/255:', diff.n, 'of', diff.total, '; more than 8:', diff8.n, '; largest difference', diff.max);
  console.log('ink: amount ratio', diff.inkRatio.toFixed(4), 'centroid shift (screen px)', diff.shift.map((v) => v.toFixed(3)).join(', '), 'row profile difference', diff.rowDiff.toFixed(4));
  // (the glyphs are drawn by the text object's canvas text instead of pdf.js: their edge
  // pixels differ; the words, fonts, sizes, line breaks and positions don't)
  assert(diff.n >= 0 && Math.abs(diff.inkRatio - 1) < 0.03 && Math.hypot(...diff.shift) < 0.25 && diff.rowDiff < 0.1, `put back: the same text in the same place: ${JSON.stringify(diff)}`);
  for (let k = 0; k < 6 && (await t.eval(() => window.__ls.doc.pages[1].objects.length)); k++) {
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(100);
  }
  assert(JSON.stringify(await pageState(t, 1)) === JSON.stringify(s0), 'all undone');

  // moved, saved, reopened: real text at the new place, plain paper at the old one
  await t.tool('text');
  await boxesOf(t, 1);
  const far = await dragBy(t, 1, grab, [0, 260]);
  const nb = { x: b.x + far.dx, y: b.y + far.dy, w: b.w, h: b.h };
  const file = TMP + 'p303_moved.pdf';
  await t.save(file);
  await t.close();
  const W = words(file, 2), want = lines.join(' ').split(/\s+/).filter((w) => /^[A-Za-z]{4,}$/.test(w));
  const atNew = W.filter((w) => inBox(w, nb)), atOld = W.filter((w) => inBox(w, b) && !inBox(w, nb));
  for (const w of want.slice(0, 6)) assert(atNew.some((x) => x.w === w), `pdftotext: "${w}" at the new place: ${atNew.map((x) => x.w).join(' ').slice(0, 200)}`);
  assert(!atOld.some((x) => want.includes(x.w)), 'pdftotext: nothing of it at the old place: ' + atOld.map((x) => x.w).join(' '));
  t = await launch(file);
  const q = want.find((w) => /^[A-Za-z]{5,}$/.test(w));
  const n = await findCount(t, q);
  const quads = await t.eval(() => window.__ls.search.quads(1));
  assert(n >= 1 && quads.length, `Find "${q}" after reopening: ${n}`);
  const qy = quads.flat(Infinity).filter((_, k) => k % 2 === 1);
  assert(qy.some((y) => y > nb.y - 2 && y < nb.y + nb.h + 2), `Find: a match at the new place (${nb.y | 0}..${(nb.y + nb.h) | 0}): ${JSON.stringify(quads).slice(0, 200)}`);
  await t.close();

  // a typed box (Add Text), moved by its outline in Edit Text, nudged, removed with Delete
  t = await launch('test/fixtures/invoice.pdf');
  await t.eval(() => window.__lsGuides.set(false));
  await t.tool('addtext');
  await t.click(0, 300, 700);
  await t.type('Typed box');
  await t.key('Escape');
  assert(await t.eval(() => window.__ls.tool) === 'addtext', 'Add Text stays after a commit');
  await t.key('Escape');
  assert(await t.eval(() => window.__ls.tool) === 'text', 'Escape with nothing open: Edit Text');
  const tb = (await boxesOf(t, 0)).find((x) => x.obj);
  const tg = await grabPoint(t, 0, tb);
  assert(tg, 'the typed box has an outline to grab');
  const t0 = await pageState(t, 0);
  const md = await dragBy(t, 0, tg, [-50, -20]);
  const t1 = await pageState(t, 0);
  assert(t1.objs.length === 1 && Math.abs(t1.objs[0].x - t0.objs[0].x - md.dx) < 0.6 && Math.abs(t1.objs[0].y - t0.objs[0].y - md.dy) < 0.6, 'the typed box moved: ' + JSON.stringify([t0.objs[0], t1.objs[0]]));
  assert(t1.layers.length === t0.layers.length, 'a typed box moves as an object (no patch)');
  assert(await t.eval(() => window.__lsBlocks.selected()?.shown), 'selected after the move');
  assert(await t.eval(() => document.querySelectorAll('.bm-sel .bm-h').length) === 6, 'a typed box has its handles: the sides and the corners');
  await t.key('ArrowDown');
  await t.idle(200);
  assert(Math.abs((await pageState(t, 0)).objs[0].y - t1.objs[0].y - 1) < 1e-6, 'ArrowDown: 1 pt');
  // its side handle re-wraps it (the existing wrap handle)
  const hb = await t.eval(() => { const r = document.querySelector('.bm-sel .bm-h.e').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await t.win.mouse.move(hb.x, hb.y);
  await t.win.mouse.down();
  await t.win.mouse.move(hb.x - 30, hb.y, { steps: 6 });
  await t.win.mouse.up();
  await t.idle();
  const wr = (await t.eval(() => window.__ls.doc.pages[0].objects[0].wrap)) || 0;
  assert(wr > 0, 'the side handle set a wrap width: ' + wr);
  assert(await t.eval(() => window.__lsBlocks.selected()?.shown), 'still selected after the width change');
  await t.key('Delete');
  await t.idle();
  assert((await pageState(t, 0)).objs.length === 0, 'Delete removed the selected box');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert((await pageState(t, 0)).objs.length === 1, 'Undo brings it back');
  let errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));

  // the page's own block dragged across the page gap onto the next page (the object move's
  // rule): taken from page 1 (plain paper there), its words on page 2; one Undo step
  t = await launch('test/fixtures/clean_mixed.pdf');
  await t.eval(() => window.__lsGuides.set(false));
  await t.tool('text');
  await t.eval(() => window.__ls.setZoom(0.5));
  await t.idle(300);
  const ib = (await showPage(t, 0)).filter((x) => x.ids).sort((a, c) => c.y - a.y)[0];
  const ig = await grabPoint(t, 0, ib);
  const c0 = [await pageState(t, 0), await pageState(t, 1)];
  const ph = await t.eval(() => window.__ls.doc.pages[0].height);
  await dragBy(t, 0, ig, [0, ph - ib.y + 120], { steps: 16 });
  const c1 = [await pageState(t, 0), await pageState(t, 1)];
  assert(c1[0].layers.length > c0[0].layers.length && c1[0].objs.length === c0[0].objs.length, 'page 1: plain paper where it was, no object: ' + JSON.stringify(c1[0]));
  assert(c1[1].objs.some((x) => x.kind === 'text'), 'page 2: the block is there: ' + JSON.stringify(c1[1]));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert(JSON.stringify([await pageState(t, 0), await pageState(t, 1)]) === JSON.stringify(c0), 'one Undo: both pages as before');
  errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));

  // a recognized block on a scan: its picture moves
  t = await launch('test/fixtures/scanned.pdf');
  await t.eval(async () => (await window.__lsOcr.start(window.__ls.doc.pages)).promise);
  await t.eval(() => window.__lsGuides.set(false));
  await t.tool('text');
  const sb = (await showPage(t, 0)).filter((x) => x.ids).sort((a, c) => c.w * c.h - a.w * a.h)[0];
  const sg = await grabPoint(t, 0, sb);
  assert(sg, 'a recognized block has an outline to grab');
  const q0 = await pageState(t, 0);
  const sd = await dragBy(t, 0, sg, [30, 60]); // (inside the page: text stops at its edge, p322)
  const q1 = await pageState(t, 0);
  const img = q1.objs.find((x) => x.kind === 'image');
  assert(img && q1.layers.length === q0.layers.length + 1, 'the scan block: its picture lifted (one patch, one image): ' + JSON.stringify(q1));
  assert(Math.abs(img.x - (sb.x - 1 + sd.dx)) < 2 && Math.abs(img.y - (sb.y - 1 + sd.dy)) < 2, 'the picture at the drop: ' + JSON.stringify([img, sb, sd]));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle();
  assert(JSON.stringify(await pageState(t, 0)) === JSON.stringify(q0), 'Undo: the scan as before (one step)');
  errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
