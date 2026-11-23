// The inspector (features/inspector.js): closed with nothing to show, opened by a text tool, by a
// selected object and by ⌥⌘I (pinned, remembered). The paper does not move when it opens or closes
// (two window sizes; zooms where the page fits beside it, just doesn't, and is much wider; objects,
// blocks, lasso pieces and editors at the page's left, middle and far right), but for the least move
// that brings what it opened for 16 px clear of it; five boxes clicked in a row move nothing; a jump,
// a zoom or the window ends the hold. Never during a press; a double-click's editor has the focus and
// the caret when it appears. The caret typed towards it stays in view. The rail stays where it is.
import { rmSync, writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { showPage, boxesOf } from './lib_editboxes.mjs';
import { grabPoint } from './lib_blocks.mjs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch }) => {
  const userData = TMP + 'profile-p420';
  rmSync(userData, { recursive: true, force: true });
  const t = await launch('test/fixtures/invoice.pdf', { userData });
  const see = () => t.eval(() => {
    const a = window.__ls, b = (id) => document.getElementById(id).getBoundingClientRect(), v = document.getElementById('viewport'), r = a.pageRectModel(0), vr = v.getBoundingClientRect();
    return { open: !document.getElementById('panel').hidden, rail: b('page-rail').left, vRight: vr.right, panel: b('panel').left, gap: r.left - vr.left, gapR: vr.left + v.clientWidth - r.right, pageLeft: r.left, w: r.width, title: document.querySelector('#panel h3')?.textContent || '' };
  });
  const zoom = async (z) => { await t.eval((z) => window.__ls.setZoom(z), z); await t.idle(250); };
  await zoom(1);
  let s = await see();
  const rail = s.rail;
  assert(!s.open && s.vRight === rail && Math.abs(s.gap - s.gapR) <= 1, 'Select, nothing selected: closed, the view ends at the rail: ' + JSON.stringify(s));

  // a text tool opens it, Hand closes it, at several zooms: the page where it was on screen
  for (const z of [0.8, 1, 1.25, 1.6, 2.2]) {
    await zoom(z);
    await t.tool('move');
    await t.idle(200);
    const a = await see();
    await t.tool('text');
    await t.idle(200);
    const b = await see();
    assert(b.open && b.rail === rail && Math.abs(b.vRight - b.panel) <= 0.5 && /Edit text/.test(b.title), `${z}: Edit Text opens it, the rail stays: ` + JSON.stringify(b));
    assert(Math.abs(b.pageLeft - a.pageLeft) <= 0.5, `${z}: the page stays where it was: ` + JSON.stringify([a, b]));
    await t.tool('hand');
    await t.idle(200);
    const c = await see();
    assert(!c.open && Math.abs(c.pageLeft - a.pageLeft) <= 0.5, `${z}: Hand closes it, the page stays: ` + JSON.stringify([a, c]));
  }

  // an object selected by a click (Select): nothing during the press, nothing moves
  await t.tool('move');
  await zoom(1.25);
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
  assert(!before.open, 'nothing selected: closed');
  let c = await t.pt(0, 110, 65);
  await t.win.mouse.move(c.x, c.y);
  await t.win.mouse.down();
  await t.win.waitForTimeout(500);
  const held = await see();
  assert(!held.open && held.pageLeft === before.pageLeft, 'the press held: still closed, the page where it was');
  await t.win.mouse.up();
  await t.idle(500);
  s = await see();
  assert(s.open && s.title === 'Image' && Math.abs(s.pageLeft - before.pageLeft) <= 0.5, 'released: open, the page where it was: ' + JSON.stringify([before, s]));
  c = await t.pt(0, 110, 65);
  await t.win.mouse.move(c.x, c.y);
  await t.win.mouse.down();
  await t.win.mouse.move(c.x + 30, c.y + 20, { steps: 4 });
  await t.win.mouse.up();
  await t.idle(500);
  assert(Math.abs((await see()).pageLeft - before.pageLeft) <= 0.5 && (await see()).open, 'dragged: the page where it was, still open');
  await t.key('Escape');
  await t.idle(500);
  s = await see();
  assert(!s.open && Math.abs(s.pageLeft - before.pageLeft) <= 0.5, 'deselected: closed, the page where it was: ' + JSON.stringify(s));

  // a double-click on text with Select: the editor has the focus and the caret, what is typed lands
  await zoom(1.25);
  await t.tool('addtext');
  await t.idle(300);
  await t.click(0, 330, 690);
  await t.type('Approved for payment');
  await t.key('Escape');
  await t.key('Escape');
  await t.tool('move');
  await t.eval(() => window.__ls.selectObject(null));
  await t.idle(700);
  assert(!(await see()).open, 'nothing selected again: closed');
  const at = await t.eval(() => { const o = window.__ls.doc.pages[0].objects.at(-1); return [o.x + o.w / 2, o.y + o.h / 2]; });
  await t.dblclick(0, at[0], at[1]);
  await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 15000, polling: 50 });
  await t.win.keyboard.type('Q');
  await t.idle(700);
  await t.win.keyboard.type('Z');
  const ed = await t.eval(() => ({ open: !document.getElementById('panel').hidden, title: document.querySelector('#panel h3').textContent, focus: !!document.activeElement?.closest('.text-editor'), text: document.querySelector('.text-editor').textContent, caret: getSelection().isCollapsed }));
  assert(ed.open && ed.title === 'Text' && ed.focus && ed.caret && /QZ/.test(ed.text), 'a double-click: the editor keeps the focus and the caret while the inspector comes: ' + JSON.stringify(ed));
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
  await t.eval(() => window.__ls.features.runCommand('textCancel')).catch(() => {});
  await t.eval(() => document.querySelector('#panel [data-pcmd=textCancel]')?.click());
  await t.idle(600);

  // × closes it for the tool; ⌥⌘I pins it, with the document's own page; the pin is remembered
  await t.tool('text');
  await t.idle(300);
  await t.win.click('#panel [data-pcmd=panelClose]');
  await t.idle(300);
  assert(!(await see()).open, '×: closed, Edit Text still the tool');
  await t.tool('addtext');
  await t.idle(300);
  assert((await see()).open, 'another tool: open again');
  await t.tool('move');
  await t.idle(300);
  const item = () => t.app.evaluate(({ Menu }) => { const v = Menu.getApplicationMenu().items.find((i) => i.label === 'View'); const it = v.submenu.items.find((i) => i.label === 'Inspector'); return it && [it.checked, it.accelerator]; });
  assert(JSON.stringify(await item()) === '[false,"CmdOrCtrl+Alt+I"]', 'View ▸ Inspector, unchecked, ⌥⌘I: ' + JSON.stringify(await item()));
  await t.win.click('#page-rail .inspector-btn');
  await t.idle(300);
  s = await see();
  assert(s.open && s.title === 'Document' && (await item())[0] === true && (await t.eval(() => document.querySelector('.inspector-btn').classList.contains('on'))), 'pinned: the document\'s name and pages: ' + JSON.stringify(s));
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
  const t2 = await launch('test/fixtures/invoice.pdf', { userData });
  const p2 = await t2.eval(() => { const v = document.getElementById('viewport'), r = window.__ls.pageRectModel(0), vr = v.getBoundingClientRect(); return { open: !document.getElementById('panel').hidden, gap: r.left - vr.left, gapR: vr.left + v.clientWidth - r.right }; });
  assert(p2.open && p2.gap >= 0 && Math.abs(p2.gap - p2.gapR) <= 1, 'remembered: open at the next start, the page laid out beside it: ' + JSON.stringify(p2));
  // Save: solid blue only while there are unsaved changes
  const save = () => t2.eval(() => document.querySelector('[data-cmd=save]').classList.contains('unsaved'));
  assert(!(await save()), 'Save: nothing to save, not blue');
  await t2.eval(() => window.__ls.run('blankPage'));
  await t2.idle(300);
  assert(await save(), 'Save: unsaved changes, blue');
  await t2.eval(() => window.__ls.run('undo'));
  await t2.idle(300);
  assert(!(await save()), 'Save: undone, not blue');
  await t2.eval(() => window.__ls.run('view.inspector'));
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
      for (const [x, y] of [...Object.values(O), ...[0, 1, 2, 3, 4].map((k) => [60 + (k % 3) * 70, 420 + k * 24])]) {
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
    const at = () => t.eval(() => {
      const v = document.getElementById('viewport'), r = v.getBoundingClientRect(), b = window.__ls.pageRectModel(0), e = document.querySelector('.sel-box') || document.querySelector('.text-box'), q = e?.getBoundingClientRect();
      return { open: !document.getElementById('panel').hidden, x: b.left, y: b.top, w: b.width, vl: r.left, vw: v.clientWidth, box: q && [q.left, q.right], l: v.scrollLeft };
    });
    // the least move that brings [l, r] 16 px clear of the view's right edge
    const least = (box, o) => { const over = box[1] - (o.vl + o.vw - 16); return over <= 0 ? 0 : Math.max(0, box[1] - box[0] > o.vw - 32 ? box[0] - o.vl - 16 : over); };
    const opened = (a, b, what) => {
      const moved = a.x - b.x, want = least([b.box[0] + moved, b.box[1] + moved], b);
      assert(b.open && Math.abs(moved - want) <= 1 && Math.abs(a.y - b.y) <= 1, `${what}: the page moved by the least that clears it (${want.toFixed(1)}): ` + JSON.stringify([a, b]));
      return want;
    };
    const stays = (a, b, what, open = null) => assert((open == null || b.open === open) && Math.abs(a.x - b.x) <= 0.6 && Math.abs(a.y - b.y) <= 1, `${what}: the page stays: ` + JSON.stringify([a, b]));
    const W = (await at()).vw, exc = [];
    for (const [name, z] of [['fits beside', (W - 272 - 64 - 60) / 612], ['just does not fit', (W - 64 - 40) / 612], ['much wider', (W * 1.6) / 612]]) {
      // (a page wider than the view: the point at the view's middle, in the right column's case 200 px or so from
      // its right edge, under where the inspector comes)
      const reset = async (x = null, y = 340, edge = false) => {
        await t.eval(() => window.__ls.selectObject(null));
        await t.tool('move');
        await t.idle(150);
        await t.eval((z) => { window.__ls.setZoom(z); window.__ls.goToPage(1); }, z);
        await t.idle(250);
        if (x != null) await t.eval(([x, y, edge]) => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(), c = window.__ls.toClient(0, x, y); v.scrollBy(c.x - (edge ? r.left + v.clientWidth - Math.max(200, 54 * window.__ls.zoom) : r.left + v.clientWidth / 2), c.y < r.top + 60 || c.y > r.bottom - 200 ? c.y - r.top - 300 : 0); }, [x, y, edge]);
        await t.idle(150);
      };
      for (const [col, [x, y]] of Object.entries(OBJ)) {
        const what = `${vw} px, ${name}, ${col}`;
        // an object
        const edge = col === 'right';
        await reset(x + 30, 340, edge);
        let a = await at();
        await t.click(0, x + 30, y + 10);
        await t.idle(500);
        let b = await at();
        if (opened(a, b, `${what}: an object selected`)) exc.push('object');
        // the lock doesn't fight it: a wheel scrolls down only
        await t.win.mouse.move(b.vl + 200, 300);
        await t.win.mouse.wheel(0, 40);
        await t.idle(200);
        let w = await at();
        assert(w.l === b.l && Math.abs(w.x - b.x) <= 0.6, `${what}: a wheel after it scrolls only down: ` + JSON.stringify([b, w]));
        a = w;
        await t.key('Escape');
        await t.idle(500);
        stays(a, await at(), `${what}: deselected`, false);
        // a lasso piece, lifted and dropped
        const line = { left: 40, middle: 250, right: 470 }[col];
        await reset(line + 40, 50, edge);
        await t.tool('lasso');
        await t.idle(200);
        a = await at();
        await t.lassoRect(0, line - 4, 792 - 740 - 14, 90, 22);
        stays(a, await at(), `${what}: a lasso drawn`, false);
        await t.drag(0, [[line + 20, 792 - 740 - 4], [line + 26, 792 - 740 + 4]]);
        await t.idle(700);
        b = await at();
        if (opened(a, b, `${what}: a lasso piece lifted`)) exc.push('lasso piece');
        await t.key('Escape');
        await t.key('Escape');
        await t.idle(500);
        stays(b, await at(), `${what}: the piece let go`, false);
        await t.eval(() => window.__ls.run('undo'));
        await t.idle(200);
        // Edit Text: the tool, a block selected by its outline, let go
        await reset(line + 30, 50, edge);
        a = await at();
        await t.tool('text');
        await t.idle(300);
        stays(a, (b = await at()), `${what}: Edit Text`, true);
        await showPage(t, 0);
        a = await at();
        const boxes = (await boxesOf(t, 0)).filter((q) => q.ids?.length && Math.abs(q.x - line) < 8).sort((p, q) => p.y - q.y);
        assert(boxes.length, `${what}: its boxes`);
        const g = await grabPoint(t, 0, boxes[1] || boxes[0]), gc = await t.eval(([x, y]) => window.__ls.toClient(0, x, y), g);
        if (gc.x > a.vl + 4 && gc.x < a.vl + a.vw - 4) {
          await t.win.mouse.click(gc.x, gc.y);
          await t.idle(500);
          stays(a, await at(), `${what}: a block selected`, true);
          await t.key('Escape');
          await t.idle(200);
          stays(a, await at(), `${what}: the block let go`, true);
        }
        // an editor opened (covered by the inspector: the least move that clears it) and closed
        const q = boxes[0], ec = await t.eval(([x, y]) => window.__ls.toClient(0, x, y), [q.x + 6, q.y + q.h / 2]);
        if (ec.x > a.vl + 2 && ec.x < a.vl + a.vw - 2) {
          await t.win.mouse.click(ec.x, ec.y);
          await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 15000, polling: 50 });
          await t.idle(700);
          b = await at();
          if (opened(a, b, `${what}: an editor opened`)) exc.push('editor');
          await t.key('Escape');
          await t.idle(400);
          stays(b, await at(), `${what}: the editor closed`, true);
        }
        a = await at();
        await t.tool('move');
        await t.idle(300);
        stays(a, await at(), `${what}: the tool left`, false);
      }
      // five boxes in a row in the page's left half: nothing moves at all, with a text tool or Select
      await reset(100, 100);
      let a = await at();
      await t.tool('text');
      await t.idle(300);
      await showPage(t, 0);
      a = await at();
      const L = (await boxesOf(t, 0)).filter((q) => q.ids?.length && Math.abs(q.x - 40) < 8);
      for (const q of L.slice(0, 5)) {
        const p = await t.eval(([x, y]) => window.__ls.toClient(0, x, y), [q.x + 8, q.y + q.h / 2]);
        await t.win.mouse.click(p.x, p.y);
        await t.idle(450);
        stays(a, await at(), `${vw} px, ${name}: box after box, Edit Text`, true);
      }
      await t.key('Escape');
      await reset(130, 430);
      a = await at();
      for (let k = 0; k < 5; k++) {
        const p = await t.eval(([x, y]) => window.__ls.toClient(0, x, y), [60 + (k % 3) * 70 + 20, 420 + k * 24 + 10]);
        await t.win.mouse.click(p.x, p.y);
        await t.idle(400);
        stays(a, await at(), `${vw} px, ${name}: object after object`, true);
      }
      await t.key('Escape');
      await t.idle(300);
      stays(a, await at(), `${vw} px, ${name}: the last let go`, false);
      // a jump places the page by the usual rule again; so does the window
      await reset();
      const n0 = await at();
      await t.tool('text');
      await t.idle(300);
      await t.eval(() => window.__ls.goToPage(2));
      await t.idle(300);
      const j = await t.eval(() => { const v = document.getElementById('viewport'), r = v.getBoundingClientRect(), b = window.__ls.pageRectModel(1); return { gap: b.left - r.left, gapR: r.left + v.clientWidth - b.right, held: window.__ls.inspector.held() }; });
      assert(!j.held && (j.gapR >= 0 ? Math.abs(j.gap - j.gapR) <= 1 : true), `${vw} px, ${name}: a jump ends the hold: ` + JSON.stringify([n0, j]));
      await t.tool('move');
      await t.idle(200);
    }
    for (const k of ['object', 'lasso piece', 'editor']) assert(exc.includes(k), `${vw} px: the exception came up for an ${k}: ` + exc);
    // pinned: the width does not change, nothing moves
    await t.eval(() => window.__ls.run('view.inspector'));
    await t.eval((z) => { window.__ls.setZoom(z); window.__ls.goToPage(1); }, (W - 64 - 40) / 612);
    await t.idle(400);
    const pa = await at();
    await t.click(0, 300, 340);
    await t.idle(500);
    stays(pa, await at(), `${vw} px, pinned: selected`, true);
    await t.key('Escape');
    await t.idle(400);
    stays(pa, await at(), `${vw} px, pinned: deselected`, true);
    await t.eval(() => window.__ls.run('view.inspector'));
    await t.idle(300);
    // typing towards the inspector: the caret stays in view
    await t.eval((z) => { window.__ls.setZoom(z); window.__ls.goToPage(1); }, (W - 64 - 40) / 612);
    await t.tool('addtext');
    await t.idle(300);
    await t.click(0, 330, 600);
    await t.type('typed towards the inspector and on past its edge');
    await t.idle(500);
    const caret = await t.eval(() => { const r = getSelection().getRangeAt(0).getBoundingClientRect(), b = r.width || r.left ? r : document.querySelector('.text-editor').getBoundingClientRect(), v = document.getElementById('viewport'), q = v.getBoundingClientRect(); return { caret: b.right, left: q.left, right: q.left + v.clientWidth, l: v.scrollLeft }; });
    assert(caret.caret <= caret.right + 1 && caret.caret > caret.left, `${vw} px: the caret stays in view: ` + JSON.stringify(caret));
    const el = t.errors();
    await t.close();
    assert(!el.length, 'console errors: ' + el.join('\n'));
  }
}
