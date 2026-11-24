// The left panel (features/inspector.js): the tools with their names, under them the properties of the
// tool in hand or of what is selected. Every setting and every command of a selection is in it, none
// right of the page view; nothing opens beside the page, so the page stays exactly where it is through
// choosing tools, selecting objects, blocks and pieces and opening editors (two window sizes, zooms where
// the page fits, just doesn't, and is much wider). ⌥⌘I, the menu item and the button narrow it to a column
// of icons and back (remembered), the page placed by the rule of every change of the view's width; the
// rail stays where it is. In a short window the properties scroll inside themselves. A double-click's
// editor has the focus and the caret; a slider and its number are one value; Save is solid only while
// there is something to save. The page's own commands act on the page the heading names.
import { rmSync, writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { showPage, boxesOf } from './lib_editboxes.mjs';
import { grabPoint } from './lib_blocks.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

// what shows settings or a selection's commands: all of it in the left panel, the view beside it
const where = (t) => t.eval(() => {
  const L = document.getElementById('left').getBoundingClientRect(), v = document.getElementById('viewport').getBoundingClientRect(), rail = document.getElementById('page-rail').getBoundingClientRect();
  const all = [...document.querySelectorAll('[data-t], [data-align], [data-indent], [data-f], [data-opt], [data-k], [data-sw], [data-sid], [data-pcmd], #panel, #tools')].filter((e) => e.getClientRects().length && !e.closest('#find, .sel-bar'));
  const out = all.filter((e) => { const r = e.getBoundingClientRect(); return !e.closest('#left') || r.right > L.right + 0.5 || r.left >= v.right; });
  return { n: all.length, out: out.map((e) => e.outerHTML.slice(0, 60)), tags: [...document.getElementById('main').children].filter((e) => e.getBoundingClientRect().left >= v.right - 0.5 && e.getClientRects().length).map((e) => e.id).sort().join(), left: [L.left, L.right], v: [v.left, v.right], rail: rail.left, title: document.querySelector('#panel h3')?.textContent || '', text: document.getElementById('panel').textContent };
});

export default async ({ launch }) => {
  const userData = TMP + 'profile-p420';
  rmSync(userData, { recursive: true, force: true });
  const t = await launch('test/fixtures/invoice.pdf', { userData });
  const see = () => t.eval(() => {
    const a = window.__ls, b = (id) => document.getElementById(id).getBoundingClientRect(), v = document.getElementById('viewport'), r = a.pageRectModel(0), vr = v.getBoundingClientRect();
    return { left: b('left').width, rail: b('page-rail').left, vl: vr.left, vr: vr.right, gap: r.left - vr.left, gapR: vr.left + v.clientWidth - r.right, pageLeft: r.left, pageTop: r.top, w: r.width, title: document.querySelector('#panel h3')?.textContent || '' };
  });
  const zoom = async (z) => { await t.eval((z) => window.__ls.setZoom(z), z); await t.idle(250); };
  await zoom(1);
  let s = await see();
  const rail = s.rail, vl = s.vl;
  assert(s.left === 256 && s.vl === 256 && s.title === 'Page 1' && Math.abs(s.gap - s.gapR) <= 1, 'Select, nothing selected: the page and its document: ' + JSON.stringify(s));

  // every tool: its settings in the left panel at once, the page where it was, at several zooms
  const TITLE = { text: 'Edit text', addtext: 'Add text', wand: 'Magic wand', heal: 'Remove brush', sign: 'Signatures', hand: 'Page 1', lasso: 'Page 1', marquee: 'Page 1', move: 'Page 1' };
  for (const z of [0.8, 1, 1.25, 2.2]) {
    await zoom(z);
    const a = await see();
    for (const [tool, title] of Object.entries(TITLE)) {
      await t.tool(tool);
      const now = await see(); // (at once: no wait)
      await t.idle(60);
      const b = await see(), w = await where(t);
      assert(now.title === title && b.title === title, `${z}, ${tool}: its settings at once: ` + JSON.stringify([now.title, b.title]));
      for (const x of [now, b]) assert(x.pageLeft === a.pageLeft && x.pageTop === a.pageTop && x.vl === vl && x.vr === a.vr && x.rail === rail, `${z}, ${tool}: the page where it was: ` + JSON.stringify([a, x]));
      assert(!w.out.length && w.n >= 2 && w.tags === 'page-rail,side-grip,sidebar', `${z}, ${tool}: nothing of it right of the page view: ` + JSON.stringify(w));
    }
  }
  // Edit Text and an open box: every text setting, Cancel and Done, in the left panel
  await zoom(1.25);
  await t.tool('text');
  await showPage(t, 0);
  const blk = (await boxesOf(t, 0)).filter((b) => b.ids?.length > 1)[0];
  const a0 = await see();
  const FORM = ['Size', 'Style', 'Align', 'Indent', 'Line', 'Space before', 'Letters', 'Scan blur', 'Cancel', 'Done'];
  let w = await where(t);
  assert(FORM.every((x) => w.text.includes(x)), 'Edit Text: the settings, before a box is open: ' + w.text);
  await t.click(0, blk.x + 20, blk.y + 6);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 15000, polling: 50 });
  await t.idle(300);
  w = await where(t);
  const ctl = await t.eval(() => [...document.querySelectorAll('#panel [data-t]')].map((e) => e.dataset.t).join() + '|' + document.querySelectorAll('#panel [data-align]').length + '|' + document.querySelectorAll('#panel [data-indent]').length + '|' + [...document.querySelectorAll('#panel [data-pcmd]')].map((e) => e.dataset.pcmd).join());
  assert(w.title === 'Text' && FORM.every((x) => w.text.includes(x)) && ctl === 'family,size,color,bold,italic,underline,lh,sb,spacing,soft|4|2|textCancel,textDone', 'an editor open: every text setting: ' + ctl);
  assert(!w.out.length && w.tags === 'page-rail,side-grip,sidebar' && w.left[1] <= w.v[0] + 0.5 && (await t.eval(() => document.getElementById('left').contains(document.querySelector('#panel [data-t=size]')))), 'an editor open: the settings are in the left panel, none right of the page view: ' + JSON.stringify({ ...w, text: '' }));
  let b0 = await see();
  assert(b0.pageLeft === a0.pageLeft && b0.pageTop === a0.pageTop, 'the page did not move: ' + JSON.stringify([a0, b0]));
  // every number has room for five characters beside its unit and its steps, with and without a scrollbar
  const room = () => t.eval(() => [...document.querySelectorAll('#panel input[type=number]')].map((e) => {
    const was = e.value, off = e.disabled, u = e.parentElement.querySelector('.unit'), r = e.getBoundingClientRect(), c = document.createElement('canvas').getContext('2d');
    e.disabled = false;
    e.value = '188.5';
    c.font = getComputedStyle(e).font;
    const w = c.measureText('188.5').width, left = r.left + parseFloat(getComputedStyle(e).paddingLeft), end = u ? u.getBoundingClientRect().left : r.right - (e.classList.contains('plain') ? 8 : 24), over = e.scrollWidth > e.clientWidth;
    e.value = was;
    e.disabled = off;
    return [(e.dataset.t || e.className), Math.round((end - left - w) * 10) / 10, over];
  }));
  const tight = (await room()).filter((x) => x[1] < 1 || x[2]);
  assert((await room()).length >= 5 && !tight.length, 'every number field: five characters clear of the unit: ' + JSON.stringify(await room()));
  // a short window: all of them reachable, by the properties' own scrolling
  await t.win.setViewportSize({ width: 1000, height: 600 });
  await t.idle(300);
  const short = await t.eval(() => { const p = document.getElementById('panel'), d = p.querySelector('[data-pcmd=textDone]'); d.scrollIntoView({ block: 'nearest' }); const r = d.getBoundingClientRect(), h = document.getElementById('status').getBoundingClientRect(); return { scrolls: p.scrollHeight > p.clientHeight, hit: d.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)), hint: h.bottom <= innerHeight + 0.5 && h.height > 20, tools: document.querySelector('[data-tool=sign]').getBoundingClientRect().bottom <= p.getBoundingClientRect().top + 0.5 }; });
  assert(short.scrolls && short.hit && short.hint && short.tools, 'a short window: the properties scroll inside themselves: ' + JSON.stringify(short));
  assert(!(await room()).some((x) => x[1] < 1 || x[2]), 'with the scrollbar too: ' + JSON.stringify(await room()));
  await t.win.setViewportSize({ width: 1440, height: 900 });
  await t.idle(300);
  await t.eval(() => document.querySelector('#panel [data-pcmd=textCancel]').click());
  await t.idle(400);

  // an object selected, dragged, let go
  await t.tool('move');
  await t.eval(async () => {
    const c = document.createElement('canvas');
    c.width = 200; c.height = 100;
    const g = c.getContext('2d');
    g.fillStyle = '#2a62c8';
    g.fillRect(0, 0, 200, 100);
    await window.__ls.features.addImageObject(c, 100, 50, { page: window.__ls.doc.pages[0], x: 60, y: 40 });
    window.__ls.selectObject(null);
  });
  await t.idle(700);
  const before = await see();
  await t.click(0, 110, 65);
  s = await see();
  w = await where(t);
  assert(s.title === 'Image' && s.pageLeft === before.pageLeft && !w.out.length && ['Position', 'Opacity', 'Duplicate', 'All pages', 'Merge', 'Delete', 'Remove background'].every((x) => w.text.includes(x)), 'an object: its properties in the left panel, the page where it was: ' + JSON.stringify([s, w.out]));
  let c = await t.pt(0, 110, 65);
  await t.win.mouse.move(c.x, c.y);
  await t.win.mouse.down();
  await t.win.mouse.move(c.x + 30, c.y + 20, { steps: 4 });
  assert(/Shift keeps it on one line/.test(await t.eval(() => document.getElementById('status-hint').textContent)), 'the hint while it is dragged');
  await t.win.mouse.up();
  await t.idle(400);
  assert((await see()).pageLeft === before.pageLeft, 'dragged: the page where it was');
  await t.key('Escape');
  assert((await see()).title === 'Page 1', 'deselected: the page again');
  // a piece selected: its commands (the ones not on the bar under it) and its size
  await t.tool('marquee');
  await t.drag(0, [[100, 120], [300, 180]]);
  await t.idle(300);
  w = await where(t);
  assert(w.title === 'Selection' && /200 × 60 pt/.test(w.text) && ['Cut', 'Select whole page', 'Clear selection'].every((x) => w.text.includes(x)) && !w.out.length, 'a selection: its size and commands: ' + w.text);
  await t.win.click('#panel [data-pcmd="sel.all"]');
  await t.idle(300);
  assert(await t.eval(() => { const q = window.__ls.sel; return q.mask.w >= q.page.width * q.page.workScale - 2; }), 'Select whole page from it');
  await t.win.click('#panel [data-pcmd=deselect]');
  await t.idle(200);
  assert(!(await t.eval(() => !!window.__ls.sel)) && (await see()).title === 'Page 1', 'Clear selection from it');

  // a double-click on text with Select: the editor has the focus and the caret, what is typed lands
  await t.tool('addtext');
  await t.idle(300);
  await t.click(0, 330, 690);
  await t.type('Approved for payment');
  await t.key('Escape');
  await t.key('Escape');
  await t.tool('move');
  await t.eval(() => window.__ls.selectObject(null));
  await t.idle(700);
  const at = await t.eval(() => { const o = window.__ls.doc.pages[0].objects.at(-1); return [o.x + o.w / 2, o.y + o.h / 2]; });
  await t.dblclick(0, at[0], at[1]);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 15000, polling: 50 });
  await t.win.keyboard.type('Q');
  await t.idle(700);
  await t.win.keyboard.type('Z');
  const ed = await t.eval(() => ({ title: document.querySelector('#panel h3').textContent, focus: !!document.activeElement?.closest('.text-editor'), text: document.querySelector('.text-editor').textContent, caret: getSelection().isCollapsed }));
  assert(ed.title === 'Text' && ed.focus && ed.caret && /QZ/.test(ed.text), 'a double-click: the editor keeps the focus and the caret: ' + JSON.stringify(ed));
  // the slider and its number: one value
  const sl = await t.eval(() => {
    const r = document.querySelector('#panel [data-t=spacing]'), n = r.closest('.slide').querySelector('.val');
    r.value = '0.1';
    r.dispatchEvent(new Event('input', { bubbles: true }));
    const shown = n.value;
    n.value = '5';
    n.dispatchEvent(new Event('change', { bubbles: true }));
    return { shown, back: r.value, sp: window.__ls.editor.currentStyle().spacing / window.__ls.editor.currentStyle().size };
  });
  assert(sl.shown === '10' && sl.back === '0.05' && Math.abs(sl.sp - 0.05) < 0.002, 'the slider shows its number, the number moves the slider: ' + JSON.stringify(sl));
  await t.eval(() => document.querySelector('#panel [data-pcmd=textCancel]')?.click());
  await t.idle(600);

  // narrowed to its icons and back: the page placed across by its rule, the rail where it is
  await t.tool('move');
  const item = () => t.app.evaluate(({ Menu }) => { const v = Menu.getApplicationMenu().items.find((i) => i.label === 'View'); const it = v.submenu.items.find((i) => i.label === 'Tools and Properties'); return it && [it.checked, it.accelerator]; });
  assert(JSON.stringify(await item()) === '[true,"CmdOrCtrl+Alt+I"]', 'View ▸ Tools and Properties, checked, ⌥⌘I: ' + JSON.stringify(await item()));
  // (centred if it fits, else its left edge in view where it was, or the same point of it at the view's left edge)
  const placed = (x, was) => (x.gap + x.gapR >= 0 ? Math.abs(x.gap - x.gapR) <= 1 : was.gap < 0 ? Math.abs(x.gap - was.gap) <= 1 : x.gap >= 0 && x.gap <= 33);
  for (const z of [1, 1.6, 2.4]) {
    await t.eval((z) => { window.__ls.setZoom(z); window.__ls.goToPage(1); }, z);
    await t.idle(300);
    const x0 = await see();
    await t.win.click('#cmd-row .inspector-btn');
    await t.idle(300);
    const x1 = await see();
    assert(x1.left === 56 && x1.vl === 56 && x1.rail === rail && x1.vr === x0.vr && placed(x1, x0) && Math.abs(x1.pageTop - x0.pageTop) <= 1 && !(await item())[0], `${z}: narrowed: ` + JSON.stringify([x0, x1]));
    const nt = await t.eval(() => ({ words: [...document.querySelectorAll('#tools .tool span')].filter((e) => e.getClientRects().length).length, tools: [...document.querySelectorAll('#tools .tool')].every((e) => { const r = e.getBoundingClientRect(); return r.width === 40 && e.contains(document.elementFromPoint(r.left + 20, r.top + r.height / 2)); }), panel: document.getElementById('panel').getClientRects().length }));
    assert(!nt.words && nt.tools && !nt.panel, `${z}: the icons alone: ` + JSON.stringify(nt));
    await t.eval(() => window.__ls.run('view.inspector'));
    await t.idle(300);
    const x2 = await see();
    assert(x2.left === 256 && placed(x2, x1) && x2.rail === rail && Math.abs(x2.pageTop - x0.pageTop) <= 1 && (await item())[0], `${z}: and back: ` + JSON.stringify([x0, x2]));
  }
  await zoom(1);
  await t.eval(() => window.__ls.run('view.inspector'));
  await t.idle(300);
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  const t2 = await launch('test/fixtures/invoice.pdf', { userData });
  const p2 = await t2.eval(() => { const v = document.getElementById('viewport'), r = window.__ls.pageRectModel(0), vr = v.getBoundingClientRect(); return { left: document.getElementById('left').offsetWidth, gap: r.left - vr.left, gapR: vr.left + v.clientWidth - r.right }; });
  assert(p2.left === 56 && p2.gap >= 0 && Math.abs(p2.gap - p2.gapR) <= 1, 'remembered: narrow at the next start, the page laid out beside it: ' + JSON.stringify(p2));
  await t2.eval(() => window.__ls.run('view.inspector'));
  await t2.idle(200);
  // Save: solid only while there are unsaved changes
  const save = () => t2.eval(() => document.querySelector('[data-cmd=save]').classList.contains('unsaved'));
  assert(!(await save()), 'Save: nothing to save, quiet');
  // the page's own commands: the page the heading names, or the pages selected in the list
  const st = () => t2.eval(() => ({ n: window.__ls.doc.pages.length, rot: window.__ls.doc.pages.map((p) => p.userRotation).join(), title: document.querySelector('#panel h3').textContent, pages: document.querySelector('#panel [data-d=pages]').textContent }));
  await t2.win.click('#panel [data-pcmd="props.insert"]');
  await t2.idle(300);
  let q = await st();
  assert(q.n === 2 && q.pages === '2' && (await save()), 'Insert page, and Save is solid: ' + JSON.stringify(q));
  await t2.eval(() => window.__ls.goToPage(2));
  await t2.idle(200);
  assert((await st()).title === 'Page 2', 'the heading follows the page');
  await t2.win.click('#panel [data-pcmd="props.right"]');
  await t2.idle(300);
  assert((await st()).rot === '0,90', 'Rotate right: the page it names: ' + (await st()).rot);
  await t2.eval(() => window.__ls.setPageSelection(window.__ls.doc.pages));
  assert((await st()).title === '2 pages', 'several selected: the heading says so');
  await t2.win.click('#panel [data-pcmd="props.left"]');
  await t2.idle(300);
  assert((await st()).rot === '270,0', 'Rotate left: both: ' + (await st()).rot);
  await t2.eval(() => window.__ls.setPageSelection([]));
  await t2.win.click('#panel [data-pcmd="props.delete"]');
  await t2.idle(300);
  q = await st();
  assert(q.n === 1 && q.title === 'Page 1', 'Delete: the page it named: ' + JSON.stringify(q));
  for (let k = 0; k < 4; k++) { await t2.eval(() => window.__ls.run('undo')); await t2.idle(250); }
  assert((await st()).n === 1 && (await st()).rot === '0' && !(await save()), 'all undone, nothing to save: ' + JSON.stringify(await st()));
  const e2 = t2.errors();
  await t2.close();
  assert(!e2.length, 'console errors: ' + e2.join('\n'));

  await matrix(launch);
};

// The page's place on screen through selecting and deselecting, everywhere it could have to move.
async function matrix(launch) {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  for (let k = 0; k < 3; k++) {
    const p = d.addPage([612, 792]);
    const X = { left: 40, middle: 250, right: 470 };
    for (const [c, x] of Object.entries(X)) for (let r = 0; r < 5; r++) p.drawText(`${c} box ${r} line`, { x, y: 740 - r * 60, size: 12, font: f });
  }
  const file = TMP + 'p420_matrix.pdf';
  writeFileSync(file, await d.save());
  const userData = TMP + 'profile-p420m';
  rmSync(userData, { recursive: true, force: true });
  for (const [vw, vh] of [[1440, 900], [2000, 1300]]) {
    const t = await launch(file, { userData });
    await t.win.setViewportSize({ width: vw, height: vh });
    await t.idle(300);
    const OBJ = { left: [40, 330], middle: [270, 330], right: [520, 330] };
    await t.eval(async (O) => {
      for (const [x, y] of Object.values(O)) {
        const c = document.createElement('canvas');
        c.width = 60; c.height = 20;
        const g = c.getContext('2d');
        g.fillStyle = '#2a62c8';
        g.fillRect(0, 0, 60, 20);
        await window.__ls.features.addImageObject(c, 60, 20, { page: window.__ls.doc.pages[0], x, y });
      }
      window.__ls.selectObject(null);
    }, OBJ);
    await t.idle(500);
    const at = () => t.eval(() => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(), b = window.__ls.pageRectModel(0); return { x: b.left, y: b.top, w: b.width, vl: r.left, vw: v.clientWidth, l: v.scrollLeft }; });
    const stays = (a, b, what) => assert(a.x === b.x && a.y === b.y && a.vl === b.vl && a.vw === b.vw, `${what}: the page stays: ` + JSON.stringify([a, b]));
    const W = (await at()).vw;
    for (const [name, z] of [['fits', (W - 64 - 60) / 612], ['just does not fit', (W - 64 + 20) / 612], ['much wider', (W * 1.6) / 612]]) {
      const reset = async (x, y = 340) => {
        await t.eval(() => window.__ls.selectObject(null));
        await t.tool('move');
        await t.eval((z) => { window.__ls.setZoom(z); window.__ls.goToPage(1); }, z);
        await t.idle(250);
        // (the point in the view's middle, or as near as it goes)
        await t.eval(([x, y]) => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(), c = window.__ls.toClient(0, x, y); v.scrollBy(c.x - (r.left + v.clientWidth / 2), c.y < r.top + 60 || c.y > r.bottom - 200 ? c.y - r.top - 300 : 0); }, [x, y]);
        await t.idle(150);
      };
      for (const [col, [x, y]] of Object.entries(OBJ)) {
        const what = `${vw} px, ${name}, ${col}`;
        await reset(x + 30);
        let a = await at();
        await t.click(0, x + 30, y + 10);
        await t.idle(300);
        stays(a, await at(), `${what}: an object selected`);
        await t.win.mouse.move(a.vl + 200, 300);
        await t.win.mouse.wheel(0, 40);
        await t.idle(200);
        const b = await at();
        assert(b.l === a.l && b.x === a.x, `${what}: a wheel scrolls only down: ` + JSON.stringify([a, b]));
        await t.key('Escape');
        stays(b, await at(), `${what}: deselected`);
        // a lasso piece, lifted, dropped, let go
        const line = { left: 40, middle: 250, right: 470 }[col];
        await reset(line + 40, 50);
        await t.tool('lasso');
        a = await at();
        await t.lassoRect(0, line - 4, 792 - 740 - 14, 90, 22);
        stays(a, await at(), `${what}: a lasso drawn`);
        await t.drag(0, [[line + 20, 792 - 740 - 4], [line + 26, 792 - 740 + 4]]);
        await t.idle(500);
        stays(a, await at(), `${what}: a lasso piece lifted`);
        await t.key('Escape');
        await t.key('Escape');
        await t.idle(300);
        stays(a, await at(), `${what}: the piece let go`);
        await t.eval(() => window.__ls.run('undo'));
        await t.idle(200);
        // Edit Text: the tool, a block selected by its outline, let go, an editor opened and closed
        await reset(line + 30, 50);
        a = await at();
        await t.tool('text');
        await showPage(t, 0);
        stays(a, await at(), `${what}: Edit Text`);
        const boxes = (await boxesOf(t, 0)).filter((q) => q.ids?.length && Math.abs(q.x - line) < 8).sort((p, q) => p.y - q.y);
        assert(boxes.length, `${what}: its boxes`);
        const g = await grabPoint(t, 0, boxes[1] || boxes[0]), gc = await t.eval(([x, y]) => window.__ls.toClient(0, x, y), g);
        if (gc.x > a.vl + 4 && gc.x < a.vl + a.vw - 4) {
          await t.win.mouse.click(gc.x, gc.y);
          await t.idle(300);
          stays(a, await at(), `${what}: a block selected`);
          await t.key('Escape');
          stays(a, await at(), `${what}: the block let go`);
        }
        const q = boxes[0], ec = await t.eval(([x, y]) => window.__ls.toClient(0, x, y), [q.x + 6, q.y + q.h / 2]);
        if (ec.x > a.vl + 2 && ec.x < a.vl + a.vw - 2) {
          await t.win.mouse.click(ec.x, ec.y);
          await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 15000, polling: 50 });
          await t.idle(400);
          stays(a, await at(), `${what}: an editor opened`);
          await t.key('Escape');
          await t.idle(300);
          stays(a, await at(), `${what}: the editor closed`);
        }
        await t.tool('move');
        await t.idle(100);
        stays(a, await at(), `${what}: the tool left`);
      }
    }
    // typing on past the view's edge: the caret stays in view
    await t.eval((z) => { window.__ls.setZoom(z); window.__ls.goToPage(1); }, (W * 1.3) / 612);
    await t.tool('addtext');
    await t.idle(300);
    await t.click(0, 330, 200);
    await t.type('typed towards the page list and past it');
    await t.idle(500);
    const caret = await t.eval(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(), b = r.width || r.left ? r : document.querySelector('.text-editor').getBoundingClientRect(), v = document.getElementById('viewport'), q = v.getBoundingClientRect(); return { caret: b.right, left: q.left, right: q.left + v.clientWidth, l: v.scrollLeft }; });
    assert(caret.caret <= caret.right + 1 && caret.caret > caret.left, `${vw} px: the caret stays in view: ` + JSON.stringify(caret));
    const el = t.errors();
    await t.close();
    assert(!el.length, 'console errors: ' + el.join('\n'));
  }
}
