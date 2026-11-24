// (One file per turn, p322_text_on_page_*. Not a scenario itself.) Text stays on its page (the Codex batch finding: a block nudged down until no reader finds it).
// For a page's own block and a typed box, on an upright page and one turned 90, 180 and 270 degrees,
// at 50 and 100%: each arrow with Shift, 84 times, and a drag far past each side: the whole box stays inside the page's
// box, the preview at the drag's end is where it lands, the saved file has every word, and Undo puts
// it back. A nudge at the edge records nothing and keeps it selected. Across pages: inside the page it
// lands on. Text that already hangs over an edge may stay and come back, no further. A block taller than
// the page covers it. A resize stops where the text would run off the bottom, selected and open.
// The Move tool: its arrows and drags hold a text object, not a picture.
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
import { assert, grabPoint, pageState } from './lib_blocks.mjs';
import { boxesOf, showPage } from './lib_editboxes.mjs';

const E = 0.02;
const state = (t, i = 0) => t.eval(async (i) => {
  const { objectBounds } = await import('./js/render.js');
  const p = window.__ls.doc.pages[i];
  return { W: p.width, H: p.height, text: p.objects.filter((o) => o.kind === 'text').map((o) => ({ id: o.id, ...objectBounds(o) })) };
}, i);
const inside = (s, what, e = E) => { for (const b of s.text) assert(b.x >= -e && b.y >= -e && b.x + b.w <= s.W + e && b.y + b.h <= s.H + e, `${what}: text off its page: ${JSON.stringify(b)} on ${s.W} x ${s.H}`); };
const words = (file, pages = 1) => execFileSync('pdftotext', ['-f', '1', '-l', String(pages), file, '-'], { encoding: 'utf8' }).replace(/\s+/g, ' ');

export async function onPage({ launch }, turns, low = false) {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  for (let k = 0; k < 2; k++) {
    const p = d.addPage([612, 792]);
    if (!k) ['Held words here', 'and a second line'].forEach((s, i) => p.drawText(s, { x: 250, y: 420 - i * 16, size: 12, font: f }));
  }
  const file = TMP + 'p322.pdf';
  writeFileSync(file, await d.save());
  let nudges = 0, drags = 0;
  for (const [turned, zoom] of turns) {
    const t = await launch(file);
    if (turned) await t.eval(async (r) => { const a = window.__ls; await a.features.pageOps.rotatePages([a.doc.pages[0]], r); }, turned);
    await t.eval((z) => { window.__ls.setZoom(z); window.__lsGuides.set(false); }, zoom);
    await t.idle(400);
    await t.tool('addtext');
    await t.click(0, 200, 200);
    await t.type('Typed words too');
    await t.key('Escape');
    await t.key('Escape');
    await t.idle();
    const s0 = JSON.stringify(await pageState(t, 0)), u0 = await t.eval(() => window.__ls.history.undoStack.length);
    const back = async (what) => {
      for (let g = 0; g < 120 && (await t.eval(() => window.__ls.history.undoStack.length)) > u0; g++) await t.eval(() => window.__ls.run('undo')), await t.idle(20);
      assert(JSON.stringify(await pageState(t, 0)) === s0, `${what}: Undo did not restore the page`);
      await boxesOf(t, 0);
    };
    for (const kind of ['page block', 'typed box']) {
      const boxes = await showPage(t, 0), b = kind === 'typed box' ? boxes.find((x) => x.obj) : boxes.find((x) => x.ids?.length === 2);
      assert(b, `${turned} ${kind}: setup`);
      const tag = `${turned} deg ${zoom * 100}% ${kind}`;
      for (const key of ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft']) {
        await boxesOf(t, 0);
        const g = await grabPoint(t, 0, b), c = await t.pt(0, ...g);
        await t.win.mouse.click(c.x, c.y);
        await t.idle(150);
        assert(await t.eval(() => !!window.__lsBlocks.selected()), `${tag}: selected`);
        for (let k = 0; k < 84; k++) {
          await t.win.keyboard.press('Shift+' + key);
          if (k % 15 === 14) await t.idle(60);
        }
        await t.idle(300);
        const s = await state(t), n = await t.eval(() => window.__ls.history.undoStack.length);
        inside(s, `${tag} ${key}`, 4.5); // (the leading of a page block's line boxes)
        // (at an edge: one side of it meets the page's)
        const at = s.text.find((x) => (kind === 'typed box' ? x.id === b.obj : x.id !== boxes.find((q) => q.obj)?.obj));
        assert(at && Math.min(at.x, at.y, s.W - at.x - at.w, s.H - at.y - at.h) < 5, `${tag} ${key}: not at the edge: ${JSON.stringify(at)}`);
        await t.win.keyboard.press('Shift+' + key);
        await t.idle(150);
        const s2 = await state(t);
        assert(JSON.stringify(s2) === JSON.stringify(s) && (await t.eval(() => window.__ls.history.undoStack.length)) === n, `${tag} ${key}: a nudge at the edge moved it or was recorded`);
        assert(await t.eval(() => !!window.__lsBlocks.selected()), `${tag} ${key}: still selected at the edge`);
        if (key === 'ArrowDown' || key === 'ArrowLeft') {
          const out = TMP + 'p322_out.pdf';
          await t.save(out);
          const w = words(out);
          assert(/Held words here/.test(w) && /and a second line/.test(w) && /Typed words too/.test(w), `${tag} ${key}: saved: words lost: ${w}`);
        }
        nudges += 84;
        await back(`${tag} ${key}`);
      }
      // drags far past each side, the pointer still on the page's last points
      for (const [px, py] of [[306, 790], [610, 396], [306, 2], [2, 396], [610, 790], [1, 1]]) {
        await boxesOf(t, 0);
        const g = await grabPoint(t, 0, b), A = await t.pt(0, ...g), B = await t.eval(([x, y]) => window.__ls.toClient(0, x, y), [px, py]);
        const v = await t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { l: r.left + 2, t: r.top + 2, r: r.right - 18, b: r.bottom - 4 }; });
        if (B.x < v.l || B.x > v.r || B.y < v.t || B.y > v.b) continue;
        await t.win.mouse.move(A.x, A.y);
        await t.win.mouse.down();
        await t.win.mouse.move(B.x, B.y, { steps: 6 });
        await t.idle(120);
        const L = await t.eval(() => window.__lsDragMove.last());
        assert(L.page === 0 && L.rect.x >= -E && L.rect.y >= -E && L.rect.x + L.rect.w <= 612 + E && L.rect.y + L.rect.h <= 792 + E, `${tag} to ${px},${py}: the preview off its page: ${JSON.stringify(L)}`);
        await t.win.mouse.up();
        await t.idle(200);
        const s = await state(t);
        inside(s, `${tag} to ${px},${py}`, 4.5); // (a block taken as text has its line boxes: a few points of leading around its glyphs)
        const at = s.text.find((x) => (kind === 'typed box' ? x.id === b.obj : x.id !== boxes.find((q) => q.obj)?.obj));
        assert(at && Math.abs(at.x - L.rect.x) < 3 && Math.abs(at.y + at.h / 2 - L.rect.y - L.rect.h / 2) < 3, `${tag} to ${px},${py}: landed ${JSON.stringify(at)}, the preview ${JSON.stringify(L.rect)}`);
        const out = TMP + 'p322_out.pdf';
        await t.save(out);
        const w = words(out);
        assert(/Held words here/.test(w) && /and a second line/.test(w) && /Typed words too/.test(w), `${tag} to ${px},${py}: saved: words lost: ${w}`);
        drags++;
        await back(`${tag} to ${px},${py}`);
      }
    }
    if (!turned && zoom === 0.5) {
      // onto the next page's last points: inside that page
      const b = (await showPage(t, 0)).find((x) => x.ids?.length === 2), g = await grabPoint(t, 0, b);
      await t.eval(() => (document.getElementById('viewport').scrollTop = 150));
      await t.idle(250);
      const A = await t.eval(([x, y]) => window.__ls.toClient(0, x, y), g), B = await t.eval(() => window.__ls.toClient(1, 606, 8));
      await t.win.mouse.move(A.x, A.y);
      await t.win.mouse.down();
      await t.win.mouse.move(B.x, B.y, { steps: 8 });
      await t.idle(200);
      assert((await t.eval(() => window.__lsDragMove.last().page)) === 1, 'across: over page 2');
      await t.win.mouse.up();
      await t.idle(300);
      inside(await state(t, 1), 'across pages', 4.5);
      assert((await state(t, 1)).text.length === 1, 'across: it is on page 2');
      await back('across');
    }
    if (!turned && zoom === 1) {
      // text that hangs over an edge already: it may stay and come back, no further
      await t.eval(() => { const p = window.__ls.doc.pages[0]; p.objects = p.objects.map((o) => (o.kind === 'text' ? { ...o, ax: 560, x: 560 } : o)); window.__ls.blockOps.refresh(p); });
      await t.idle(150);
      const h = (await state(t)).text[0], over = h.x + h.w;
      assert(over > 612, 'setup: it hangs over');
      await t.tool('move');
      await t.eval((id) => { const a = window.__ls, p = a.doc.pages[0]; a.selectObject(p, p.objects.find((o) => o.id === id)); }, h.id);
      await t.eval(() => document.getElementById('viewport').focus());
      for (let k = 0; k < 3; k++) await t.key('Shift+ArrowRight');
      await t.idle(150);
      assert(Math.abs((await state(t)).text[0].x - h.x) < E, 'hanging over: no further');
      await t.key('Shift+ArrowDown');
      await t.idle(100);
      assert(Math.abs((await state(t)).text[0].y - h.y - 10) < E, 'hanging over: along the edge');
      for (let k = 0; k < 5; k++) await t.key('Shift+ArrowLeft');
      await t.idle(150);
      assert(Math.abs((await state(t)).text[0].x - h.x + 50) < E, 'hanging over: back in');
      // the Move tool: arrows and a drag hold a text object at the edge, and not a picture
      for (let k = 0; k < 84; k++) await t.win.keyboard.press('Shift+ArrowDown');
      await t.idle(400);
      const m = await state(t);
      assert(Math.abs(m.text[0].y + m.text[0].h - 792) < 0.15, 'Move: arrows stop the text at the bottom: ' + JSON.stringify(m.text[0]));
      await t.eval(async () => { const c = document.createElement('canvas'); c.width = c.height = 40; c.getContext('2d').fillRect(0, 0, 40, 40); await window.__ls.features.addImageObject(c, 40, 40, { page: window.__ls.doc.pages[0], x: 300, y: 740 }); });
      await t.eval(() => document.getElementById('viewport').focus());
      for (let k = 0; k < 4; k++) await t.key('Shift+ArrowDown');
      await t.idle(150);
      assert((await t.eval(() => window.__ls.doc.pages[0].objects.find((o) => o.kind === 'image').y)) <= 752.01, 'Move: arrows stop a picture there too');
    }
    const errs = t.errors();
    await t.close();
    assert(!errs.length, `console errors: ${errs.join('\n')}`);
  }
  // a resize that would run the text off the bottom: it stops where the text still ends on the page
  if (low) {
    const d2 = await PDFDocument.create(), f2 = await d2.embedFont(StandardFonts.Helvetica), p = d2.addPage([612, 792]);
    ['the quarterly review covered every unit in the north wing and', 'found that most of the weekly totals were entered on time but', 'a few of the visit summaries were missing the follow up notes.'].forEach((s, i) => p.drawText(s, { x: 80, y: 70 - i * 14, size: 12, font: f2 }));
    const low = TMP + 'p322_low.pdf';
    writeFileSync(low, await d2.save());
    for (const open of [false, true]) {
      const t = await launch(low);
      await t.eval(() => { window.__ls.setZoom(1); window.__lsGuides.set(false); });
      await t.idle(300);
      await t.tool('text');
      const b = (await showPage(t, 0)).find((x) => x.ids);
      await t.eval(() => (document.getElementById('viewport').scrollTop = 1e6));
      await t.idle(200);
      if (open) await t.click(0, b.x + 4, b.y + 6);
      else { const g = await grabPoint(t, 0, b), c = await t.eval(([x, y]) => window.__ls.toClient(0, x, y), g); await t.win.mouse.click(c.x, c.y); }
      await t.idle(300);
      const h = await t.eval((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }; }, open ? '.text-box .tb-h.e' : '.bm-sel .tb-h.e');
      await t.win.mouse.move(h.x, h.y);
      await t.win.mouse.down();
      await t.win.mouse.move(h.x - 290, h.y, { steps: 8 });
      await t.win.waitForTimeout(500);
      await t.win.mouse.up();
      await t.idle(300);
      if (open) await t.key('Escape'), await t.idle(300);
      const s = await state(t), o = s.text[0];
      assert(o && o.w < b.w - 5, `resize near the bottom (${open ? 'open' : 'selected'}): it narrowed: ${JSON.stringify(o)} of ${b.w}`);
      assert(o.y + o.h <= 793.1, `resize near the bottom (${open ? 'open' : 'selected'}): off the page: ${JSON.stringify(o)}`);
      const out = TMP + 'p322_out.pdf';
      await t.save(out);
      assert(/follow up notes\./.test(words(out)), `resize near the bottom (${open ? 'open' : 'selected'}): words lost`);
      const errs = t.errors();
      await t.close();
      assert(!errs.length, `console errors: ${errs.join('\n')}`);
    }
  }
  console.log(`ok (${nudges} nudges, ${drags} drags)`);
}
