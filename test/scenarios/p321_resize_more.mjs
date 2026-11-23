// A text box's width, the rest: a recognized block on a scan (its words re-drawn by the text
// renderer over a paper patch, as opening it does; one undo step), a typed box turned 30 degrees in
// the open editor (along its own direction), a box at the page's edge (the drag stops inside it, the
// handles stay in reach), no handles on a selected block that isn't text, and the Move tool's side
// handle (hard lines stay hard; its corner still scales the type).
import { assert, grabPoint, pageState } from './lib_blocks.mjs';
import { boxesOf, showPage } from './lib_editboxes.mjs';

const mid = (t, sel) => t.eval((sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r && { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }; }, sel);
const drag = async (t, h, dx, dy = 0) => {
  await t.win.mouse.move(h.x, h.y);
  await t.win.mouse.down();
  await t.win.mouse.move(h.x + dx, h.y + dy, { steps: 6 });
  await t.win.waitForTimeout(400);
  await t.win.mouse.up();
  await t.idle(300);
};

export default async ({ launch }) => {
  // a recognized block
  let t = await launch('test/fixtures/scanned.pdf');
  await t.eval(async () => (await window.__lsOcr.start(window.__ls.doc.pages)).promise);
  await t.eval(() => { window.__lsGuides.set(false); window.__ls.setZoom(1); });
  await t.idle(300);
  await t.tool('text');
  const sb = (await showPage(t, 0)).filter((x) => x.ids?.length > 1).sort((a, c) => c.w * c.h - a.w * a.h)[0], g = await grabPoint(t, 0, sb);
  assert(g, 'scan: the block has an outline');
  const s0 = JSON.stringify(await pageState(t, 0));
  await t.click(0, ...g);
  await t.idle(150);
  assert((await t.eval(() => document.querySelectorAll('.bm-sel .tb-h').length)) === 6, 'scan: the block has its handles');
  let h = await mid(t, '.bm-sel .tb-h.e');
  await drag(t, h, -0.35 * sb.w);
  const s1 = await pageState(t, 0), o = s1.objs.find((x) => x.kind === 'text');
  assert(o && s1.layers.length > JSON.parse(s0).layers.length, 'scan: its words as a text object over a patch: ' + JSON.stringify(s1).slice(0, 300));
  assert(Math.abs(o.w - 0.65 * sb.w) < 0.04 * sb.w, `scan: narrower: ${o.w} of ${sb.w}`);
  const raster = await t.eval((id) => { const o = window.__ls.doc.pages[0].objects.find((x) => x.id === id); return { scale: o.rasterScale, lines: o.lines.length }; }, o.id);
  assert(raster.scale > 0 && raster.lines > sb.ids.length, 'scan: drawn at the scan\'s own scale, re-wrapped: ' + JSON.stringify(raster));
  assert(await t.eval(() => !!window.__lsBlocks.selected()?.shown), 'scan: still selected');
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(200);
  assert(JSON.stringify(await pageState(t, 0)) === s0, 'scan: one undo step puts it back');
  let errs = t.errors();
  await t.close();
  assert(!errs.length, 'scan: console errors: ' + errs.join('\n'));

  // a turned typed box, open
  t = await launch('test/fixtures/clean_mixed.pdf');
  await t.eval(() => { window.__lsGuides.set(true); window.__ls.setZoom(1); });
  await t.idle(300);
  await t.tool('addtext');
  await t.click(0, 150, 620);
  await t.type('A turned box with several words in it');
  await t.key('Escape');
  await t.key('Escape');
  await t.idle();
  const id = await t.eval(() => { const p = window.__ls.doc.pages[0], o = p.objects.at(-1); p.objects = p.objects.map((x) => (x.id === o.id ? { ...x, rot: 30 } : x)); window.__ls.blockOps.refresh(p); return o.id; });
  await t.tool('text');
  const c = await t.eval((id) => { const o = window.__ls.doc.pages[0].objects.find((x) => x.id === id); return [o.x + o.w / 2, o.y + o.h / 2, o.w]; }, id);
  await t.click(0, c[0], c[1]);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 5000 });
  await t.idle(200);
  assert((await t.eval(() => document.querySelectorAll('.text-box .tb-h').length)) === 6, 'turned: the editor has its handles');
  h = await mid(t, '.text-box .tb-h.e');
  const start = () => t.eval(() => { const r = document.createRange(), n = document.createTreeWalker(document.querySelector('.text-editor'), NodeFilter.SHOW_TEXT).nextNode(); r.setStart(n, 0); r.setEnd(n, 1); const b = r.getBoundingClientRect(); return [(b.left + b.right) / 2, (b.top + b.bottom) / 2]; });
  const p0 = await start(), k = 90;
  await drag(t, h, -k * Math.cos(Math.PI / 6), -k * Math.sin(Math.PI / 6));
  const w = await t.eval(() => window.__ls.editor.active.obj.wrap), p1 = await start();
  assert(Math.abs(w - (c[2] - k)) < 3, `turned: ${k} px along its own direction: ${c[2]} -> ${w}`);
  assert(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 1, `turned: its start stays: ${p0} -> ${p1}`);
  await t.type('');
  await t.key('Escape');
  await t.idle(200);
  const turned = await t.eval((id) => { const o = window.__ls.doc.pages[0].objects.find((x) => x.id === id); return { rot: o.rot, lines: o.lines.length, wrap: o.wrap }; }, id);
  assert(turned.rot === 30 && turned.lines > 1 && Math.abs(turned.wrap - w) < 0.01, 'turned: committed: ' + JSON.stringify(turned));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(200);

  // the page's edge: the drag stops inside it, and the handle is still in reach
  await t.tool('addtext');
  await t.click(0, 470, 560);
  await t.type('Near the edge');
  await t.key('Escape');
  await t.key('Escape');
  await t.idle();
  const eb = (await boxesOf(t, 0)).filter((x) => x.obj).sort((a, b) => b.x - a.x)[0], eg = await grabPoint(t, 0, eb);
  await t.click(0, ...eg);
  await t.idle(150);
  h = await mid(t, '.bm-sel .tb-h.e');
  await drag(t, h, 400);
  const E = await t.eval(() => { const s = window.__lsBlocks.selected(), o = window.__ls.doc.pages[0].objects.find((x) => x.id === s.id); return { right: o.x + o.wrap, W: window.__ls.doc.pages[0].width }; });
  assert(E.right > E.W - 20 && E.right < E.W, 'the page\'s edge: the box stops inside it: ' + JSON.stringify(E));
  h = await mid(t, '.bm-sel .tb-h.e');
  assert(await t.eval((h) => document.elementFromPoint(h.x, h.y)?.classList.contains('tb-h'), h), 'the page\'s edge: the handle is in reach');
  await drag(t, h, -60);
  const E2 = await t.eval(() => { const s = window.__lsBlocks.selected(), o = window.__ls.doc.pages[0].objects.find((x) => x.id === s.id); return o.x + o.wrap; });
  assert(Math.abs(E2 - (E.right - 60)) < 1.5, `the page's edge: and back: ${E.right} -> ${E2}`);
  // the Move tool: its side handle re-wraps, its corner scales the type
  await t.eval(() => window.__lsGuides.set(false));
  const mo = await t.eval(() => window.__lsBlocks.selected().id);
  const obj = () => t.eval((id) => { const o = window.__ls.doc.pages[0].objects.find((x) => x.id === id); return { x: o.x, y: o.y, w: o.w, h: o.h, wrap: o.wrap, size: o.lines[0].runs[0].style.size }; }, mo);
  await t.tool('move');
  let m = await obj();
  await t.click(0, m.x + m.w / 2, m.y + m.h / 2);
  await drag(t, await mid(t, '.sel-box .h.w'), -30);
  let m2 = await obj();
  assert(m2.size === m.size && Math.abs(m2.wrap - m.wrap - 30) < 1.5 && Math.abs(m2.x + m2.wrap - m.x - m.wrap) < 0.6, 'Move, side handle: ' + JSON.stringify([m, m2]));
  await drag(t, await mid(t, '.sel-box .h.se'), 40, 20);
  const m3 = await obj();
  assert(m3.size > m2.size * 1.05, 'Move, corner: scales the type, as before: ' + JSON.stringify([m2, m3]));
  // no width handles on a picture: a text tool's selection is never one
  await t.eval(async () => { const c = document.createElement('canvas'); c.width = c.height = 40; c.getContext('2d').fillRect(0, 0, 40, 40); await window.__ls.features.addImageObject(c, 40, 40, { page: window.__ls.doc.pages[0], x: 60, y: 690 }); });
  await t.tool('text');
  await boxesOf(t, 0);
  await t.click(0, 80, 687);
  await t.idle(150);
  assert(!(await t.eval(() => document.querySelector('.bm-sel'))), 'a picture has no width handles');
  errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  console.log('ok');
};
