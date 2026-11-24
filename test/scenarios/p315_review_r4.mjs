// W5-I review round 4: one section per finding (R4_ONLY=n runs one). Each fails on b7afaab.
// 1 a printed block released in a gutter with its page scrolled away: cancelled, nothing written
//   (and an object released in the gutter next to its own page: cancelled too)
// 2 delete a line, Center, Escape: the editor commits (no throw)
// 3 a typed note's drag cancelled by Escape on an image page: the note keeps its picture
// 4 a soft-wrapped line keeps its gap in the open editor: the editor's lines are where a commit
//   now puts them
//   (the paragraph still flows as one: text goes up and down across the gapped line, and an edit
//   undone in the editor commits nothing)
// 5 Right Arrow to a line start, Enter, type: the new line takes the original start's gap
// 6 zoom during a printed block's drag: the paper patch follows the page
// 7 Control held through a wheel zoom from the gutter: no snap, the drop lands unsnapped
// 8 (minor) Move's candidates after a visit to Edit Text are the same text runs
// 9 (minor) an image move: its source and its handles stay hidden through a zoom, a resize and
//   a scroll far from the page and back
// 10 a block held by its outline over the last points of a page: it stops at the page's edge and lands
//   there (p322); arrows stop there too, quietly
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
import { assert, grabPoint, pageState } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';
import { allLayouts, makeFile } from './lib_layouts.mjs';
import { select, openLines, committed, editorText } from './lib_edit.mjs';

const on = (n) => !process.env.R4_ONLY || process.env.R4_ONLY.split(',').includes(String(n));
const square = (t, i, x, y, s = 40) => t.eval(async ([i, x, y, s]) => {
  const c = document.createElement('canvas');
  c.width = c.height = s;
  c.getContext('2d').fillRect(0, 0, s, s);
  await window.__ls.features.addImageObject(c, s, s, { page: window.__ls.doc.pages[i], x, y });
}, [i, x, y, s]);
const cmdWheel = async (t, dy) => {
  await t.win.keyboard.down('Meta');
  await t.win.mouse.wheel(0, dy);
  await t.win.keyboard.up('Meta');
  await t.idle(450);
};
const noErrors = (t, what) => { const e = t.errors(); assert(!e.length, `${what}: console errors: ${e.join('\n')}`); };

export default async ({ launch }) => {
  const all = (on(2) || on(4) || on(5) || on(6) || on(8)) ? await allLayouts() : null;
  if (on(1)) {
    const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < 5; i++) {
      const p = pdf.addPage([612, 792]);
      if (i === 0) p.drawText('Keep these source words', { x: 100, y: 692, size: 12, font });
    }
    const file = TMP + 'p315_offpage.pdf';
    writeFileSync(file, await pdf.save());
    const t = await launch(file);
    await t.eval(() => window.__ls.setZoom(0.5));
    await t.idle(300);
    await t.tool('text');
    const b = (await showPage(t, 0)).find((x) => x.ids);
    const G = await grabPoint(t, 0, b), A = await t.pt(0, ...G);
    const P = await t.eval(() => {
      const a = window.__ls, b = a.toClient(0, 310, 792), c = a.toClient(1, 310, 0);
      return { x: b.x, y: (b.y + c.y) / 2, pitch: c.y - a.toClient(0, 310, 0).y };
    });
    const before = await pageState(t, 0);
    await t.win.mouse.move(A.x, A.y);
    await t.win.mouse.down();
    await t.win.mouse.move(P.x, P.y, { steps: 5 });
    await t.win.mouse.wheel(0, 2 * P.pitch);
    await t.idle(450);
    assert(!(await t.eval((P) => window.__ls.pageUnder(P.x, P.y), P)), '1: setup: the pointer over no page');
    await t.win.mouse.up();
    await t.idle();
    const after = await pageState(t, 0);
    const out = TMP + 'p315_offpage_saved.pdf';
    await t.save(out);
    const text = execFileSync('pdftotext', [out, '-'], { encoding: 'utf8' });
    console.log('1 block in the gutter:', JSON.stringify(after), JSON.stringify(text.trim()));
    assert(JSON.stringify(after) === JSON.stringify(before), '1: the block drop in the gutter changed the page');
    assert(/Keep these source words/.test(text), '1: the saved file lost the words');
    // an object released in the gutter right next to its own page (on screen): cancelled
    await t.eval(() => window.__ls.goToPage(0));
    await t.idle(300);
    await t.tool('move');
    await square(t, 0, 100, 600);
    const s0 = await pageState(t, 0);
    const S = await t.pt(0, 120, 620), Q = await t.eval(() => { const a = window.__ls, b = a.toClient(0, 120, 792), c = a.toClient(1, 120, 0); return { x: b.x, y: (b.y + c.y) / 2 }; });
    await t.win.mouse.move(S.x, S.y);
    await t.win.mouse.down();
    await t.win.mouse.move(Q.x, Q.y, { steps: 6 });
    await t.idle(200);
    assert(!(await t.eval((P) => window.__ls.pageUnder(P.x, P.y), Q)), '1: setup: the object over no page');
    await t.win.mouse.up();
    await t.idle();
    const s1 = await pageState(t, 0);
    console.log('1 object in the gutter:', JSON.stringify(s1.objs.map((o) => [o.x, o.y])));
    assert(JSON.stringify(s1) === JSON.stringify(s0), '1: the object released in the gutter moved');
    noErrors(t, '1');
    await t.close();
  }
  if (on(2)) {
    const t = await launch(await makeFile('uneven', all.uneven));
    await t.eval(() => window.__ls.setZoom(1));
    await t.tool('text');
    await showPage(t, 0);
    await t.click(0, 84, 96);
    const L = await openLines(t);
    await select(t, L[1].at, L[2].at);
    await t.key('Backspace');
    await t.win.locator('[data-align="center"]').click();
    await t.key('Escape');
    await t.idle();
    const open = await t.eval(() => window.__ls.editor.isOpen);
    const c = !open && (await committed(t));
    console.log('2 delete, centre, Escape:', open ? 'still open' : JSON.stringify(c.map((l) => [l.text, l.base])));
    assert(!open, '2: the editor stayed open');
    assert(c.length === L.length - 1 && !c.some((l) => /Weekly totals/.test(l.text)), '2: the commit is not the edit');
    noErrors(t, '2');
    await t.close();
  }
  if (on(3)) {
    const t = await launch('test/fixtures/scanned_page.jpg');
    await t.tool('addtext');
    await t.click(0, 200, 200);
    await t.type('Scan note stays visible');
    await t.key('Escape');
    await t.idle();
    const z = await t.eval(() => { const o = window.__ls.doc.pages[0].objects.find((o) => o.kind === 'text'); return o.rasterScale / devicePixelRatio; });
    await t.eval((z) => { window.__ls.setZoom(z); window.__lsGuides.set(false); }, z);
    await t.idle(450);
    await t.tool('text');
    const b = (await showPage(t, 0)).find((x) => x.obj);
    const P = await t.pt(0, ...(await grabPoint(t, 0, b)));
    const look = () => t.eval(() => {
      const a = window.__ls, p = a.doc.pages[0], o = p.objects.find((o) => o.kind === 'text'), r = a.views.get(p).objEls.get(o.id);
      return { canvas: !!r.el.querySelector('canvas'), shown: getComputedStyle(r.el).visibility };
    });
    await t.win.mouse.move(P.x, P.y);
    await t.win.mouse.down();
    await t.win.mouse.move(P.x + 90, P.y + 65, { steps: 3 });
    await t.idle();
    await t.key('Escape');
    await t.win.mouse.up();
    await t.idle();
    const s = await look();
    console.log('3 cancelled on a scan:', JSON.stringify(s));
    assert(s.canvas && s.shown === 'visible', '3: the note lost its picture');
    noErrors(t, '3');
    await t.close();
  }
  if (on(4)) {
    const t = await launch(await makeFile('wrappedUneven', all.wrappedUneven));
    await t.eval(() => window.__ls.setZoom(1));
    await t.tool('text');
    await showPage(t, 0);
    await t.click(0, 84, 96);
    await select(t, (await editorText(t)).length);
    await t.type(' Q');
    // each visual line's first glyph top in the open editor (client px), then the commit's
    // baselines: the steps between lines are the same (zoom 1: 1 pt = 1 px)
    const tops = await t.eval(() => {
      const el = window.__ls.editor.active.el, out = [], range = document.createRange();
      let prev = null;
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) for (let i = 0; i < n.data.length; i++) {
        range.setStart(n, i);
        range.setEnd(n, i + 1);
        const r = range.getBoundingClientRect();
        if (!r.width && !r.height) continue;
        if (!prev || (r.left < prev.left && r.top - prev.top > 0.5 * (r.bottom - r.top)) || r.top > prev.bottom) out.push(r.bottom);
        prev = r;
      }
      return out;
    });
    await t.key('Escape');
    await t.idle();
    const bases = (await committed(t)).map((l) => l.base);
    const step = (a) => a.slice(1).map((v, i) => v - a[i]);
    console.log('4 editor steps', step(tops).map((v) => v.toFixed(1)).join(' '), '| commit steps', step(bases).map((v) => v.toFixed(1)).join(' '));
    assert(tops.length === bases.length && step(tops).every((v, i) => Math.abs(v - step(bases)[i]) < 0.75), '4: the open editor\'s lines are not where the commit puts them');
    noErrors(t, '4');
    await t.close();
    // the paragraph flows as one
    const edits = [
      ['a deletion pulls the gapped line up', async (t, s) => { const i = s.indexOf('of the weekly totals '); await select(t, i, i + 21); await t.key('Backspace'); }, [100, 116, 132, 148], 'found that most were entered on time but a few of the visit '],
      ['typing pushes words down into it', async (t, s) => { await select(t, s.indexOf('weekly totals')); await t.type('several new '); }, [100, 116, 132, 148], 'found that most of the several new weekly totals were '],
      ['Backspace at its start deletes the space before it', async (t, s) => { await select(t, s.indexOf('a few of')); await t.key('Backspace'); }, [100, 116, 132, 148], 'found that most of the weekly totals were entered on time '],
      ['the same undone', async (t, s) => { await select(t, s.indexOf('a few of')); await t.key('Backspace'); await t.key('Meta+z'); }, null, null],
    ];
    for (const [name, act, want, second] of edits) {
      const u = await launch(await makeFile('wrappedUneven', all.wrappedUneven));
      await u.eval(() => window.__ls.setZoom(1));
      await u.tool('text');
      await showPage(u, 0);
      await u.click(0, 84, 96);
      await act(u, await editorText(u));
      await u.key('Escape');
      await u.idle();
      const c = await committed(u);
      console.log('4', name, JSON.stringify(c && c.map((l) => [l.text.slice(0, 24), +l.base.toFixed(1)])));
      if (!want) assert(!c, `4: ${name}: something was committed`);
      else assert(JSON.stringify(c.map((l) => Math.round(l.base))) === JSON.stringify(want) && c[1].text === second, `4: ${name}: ${JSON.stringify(c.map((l) => [l.text, l.base]))}`);
      noErrors(u, '4 ' + name);
      await u.close();
    }
  }
  if (on(5)) {
    const t = await launch(await makeFile('uneven', all.uneven));
    await t.eval(() => window.__ls.setZoom(1));
    await t.tool('text');
    await showPage(t, 0);
    await t.click(0, 84, 96);
    const L = await openLines(t);
    const base = (await committed(t)) || null; // (nothing committed yet: null)
    await select(t, L[2].at - 1);
    await t.key('ArrowRight');
    await t.key('Enter');
    await select(t, L[2].at);
    await t.type('Q');
    await t.key('Escape');
    await t.idle();
    const c = await committed(t);
    const q = c.find((l) => l.text === 'Q'), v = c.find((l) => /^Visit summary/.test(l.text));
    console.log('5 arrow, Enter, type:', JSON.stringify(c.map((l) => [l.text, +l.base.toFixed(2), l.gap])), base ? '' : '');
    assert(q && Math.abs(q.base - 136) < 0.3, '5: the new line is not at 136: ' + q?.base);
    assert(v && Math.abs(v.base - 152) < 0.3, '5: "Visit summary" is not at 152: ' + v?.base);
    noErrors(t, '5');
    await t.close();
  }
  if (on(6)) {
    const t = await launch(await makeFile('uneven', all.uneven));
    await t.eval(() => { window.__ls.setZoom(1); window.__lsGuides.set(false); });
    await t.idle(300);
    await t.tool('text');
    const b = (await showPage(t, 0)).find((x) => x.ids);
    const A = await t.pt(0, ...(await grabPoint(t, 0, b))), D = await t.pt(0, 340, 245);
    await t.win.mouse.move(A.x, A.y);
    await t.win.mouse.down();
    await t.win.mouse.move(D.x, D.y, { steps: 4 });
    await t.idle(300);
    await cmdWheel(t, -346);
    const r = await t.eval((b) => {
      const a = window.__ls, c = document.querySelector('.bm-cover')?.getBoundingClientRect(), e = 2 / a.zoom;
      const p = a.toClient(0, b.x, b.y), q = a.toClient(0, b.x + b.w, b.y + b.h);
      return { zoom: a.zoom, cover: c && [c.left, c.top, c.width, c.height], src: [p.x, p.y, q.x - p.x, q.y - p.y] };
    }, b);
    await t.key('Escape');
    await t.win.mouse.up();
    await t.idle();
    console.log('6 zoom mid-drag:', JSON.stringify(r));
    assert(r.zoom > 1.5, '6: setup: the zoom changed');
    assert(r.cover && r.cover[0] <= r.src[0] + 0.5 && r.cover[1] <= r.src[1] + 0.5 && r.cover[0] + r.cover[2] >= r.src[0] + r.src[2] - 0.5 && r.cover[1] + r.cover[3] >= r.src[1] + r.src[3] - 0.5 && r.cover[2] < r.src[2] + 12 * r.zoom, '6: the paper patch does not cover the source lines at the new zoom');
    noErrors(t, '6');
    await t.close();
  }
  if (on(7)) {
    const d = await PDFDocument.create();
    for (let i = 0; i < 3; i++) d.addPage([612, 792]);
    const file = TMP + 'p315_control.pdf';
    writeFileSync(file, await d.save());
    const t = await launch(file);
    await t.eval(() => { window.__ls.setZoom(0.5); window.__lsGuides.set(true); });
    await t.idle(300);
    // (the inspector pinned: the page keeps its place across when something is selected)
    await t.eval(() => { const a = window.__ls; a.inspector?.pinned() || a.run('view.inspector'); });
    await t.idle(200);
    // (opening it holds the paper where it is on screen, off the view's middle, until a zoom: the zoom
    // in the drag would move the page away from under the pointer; placed first, the zoom keeps it there)
    await t.eval(() => { window.__ls.setZoom(0.6); window.__ls.setZoom(0.5); });
    await t.idle(300);
    await square(t, 0, 100, 100);
    await t.tool('move');
    const S = await t.pt(0, 120, 120);
    const P = await t.eval(() => { const a = window.__ls, b = a.toClient(0, 306, 792), c = a.toClient(1, 306, 0); return { x: b.x + 4, y: (b.y + c.y) / 2 }; });
    await t.win.mouse.move(S.x, S.y);
    await t.win.mouse.down();
    await t.win.mouse.move(P.x, P.y, { steps: 8 });
    await t.idle(200);
    await t.win.keyboard.down('Control');
    await t.win.mouse.wheel(0, 22);
    await t.idle(400);
    const mid = await t.eval((P) => ({ z: window.__ls.zoom, over: window.__ls.pageAtPoint(P.x, P.y), guides: window.__lsGuides.shown().filter((l) => l.snapped).length, last: window.__lsDragMove.last() }), P);
    await t.win.mouse.up();
    await t.win.keyboard.up('Control');
    await t.idle();
    const got = await t.eval(() => window.__ls.doc.pages.flatMap((p, i) => p.objects.map((o) => ({ i, c: window.__ls.toClient(i, o.x + o.w / 2, o.y + o.h / 2) }))));
    console.log('7 Control through a zoom:', JSON.stringify(mid), JSON.stringify(got));
    assert(mid.z < 0.5 && mid.over >= 0, '7: setup: zoomed with a page under the pointer');
    assert(!mid.guides, '7: guides shown with Control held');
    assert(got.length === 1 && Math.abs(got[0].c.x - P.x) < 1 && Math.abs(got[0].c.y - P.y) < 1, '7: the drop is not where the pointer is (snapped)');
    noErrors(t, '7');
    await t.eval(() => { const a = window.__ls; a.inspector.pinned() && a.run('view.inspector'); }); // (remembered: the scenarios after this one start without it)
    await t.close();
  }
  if (on(8)) {
    const t = await launch(await makeFile('wrappedUneven', all.wrappedUneven));
    await t.eval(() => { window.__ls.setZoom(1); window.__lsGuides.set(true); });
    await t.idle(300);
    await square(t, 0, 95, 220, 24);
    const one = async () => {
      await t.tool('move');
      await t.move(0, 92, 132);
      await t.move(0, 93, 132);
      await t.idle(550);
      return t.eval(() => [...window.__lsGuides.collect(0).ys].map((v) => +v.toFixed(2)));
    };
    const a = await one();
    await t.tool('text');
    await showPage(t, 0);
    const b = await one();
    console.log('8 Move candidates, before and after Edit Text:', a.length, b.length);
    assert(JSON.stringify(a) === JSON.stringify(b), '8: Move\'s candidates changed after a visit to Edit Text');
    noErrors(t, '8');
    await t.close();
  }
  if (on(9)) {
    const d = await PDFDocument.create();
    for (let i = 0; i < 12; i++) d.addPage([612, 792]);
    const file = TMP + 'p315_handles.pdf';
    writeFileSync(file, await d.save());
    const t = await launch(file);
    await t.eval(() => window.__ls.setZoom(1));
    await t.idle(300);
    await square(t, 0, 130, 180);
    await t.tool('move');
    await t.click(0, 150, 200);
    const s = await t.pt(0, 150, 200), e = await t.pt(0, 340, 275);
    await t.win.mouse.move(s.x, s.y);
    await t.win.mouse.down();
    await t.win.mouse.move(e.x, e.y, { steps: 4 });
    await t.idle();
    await cmdWheel(t, -203);
    const h = await t.eval(() => { const v = window.__ls.views.get(window.__ls.doc.pages[0]); return { z: window.__ls.zoom, box: !!v.selBox, vis: v.selBox && getComputedStyle(v.selBox).visibility }; });
    const look = () => t.eval(() => { const a = window.__ls, v = a.views.get(a.doc.pages[0]), r = v.objEls.get(a.doc.pages[0].objects[0].id); return { mounted: v.mounted, box: !!v.selBox && getComputedStyle(v.selBox).visibility, obj: r && getComputedStyle(r.el).visibility, drag: !!a.drag }; });
    const st0 = await t.eval(() => document.getElementById('viewport').scrollTop);
    const away = [];
    await t.win.evaluate(() => window.dispatchEvent(new Event('resize')));
    await t.idle(200);
    away.push(await look());
    await t.eval(() => (document.getElementById('viewport').scrollTop = 1e6));
    await t.idle(600);
    const out = await look();
    await t.eval((s) => (document.getElementById('viewport').scrollTop = s), st0);
    await t.idle(600);
    away.push(await look());
    console.log('9 resize, then scrolled away and back:', JSON.stringify(away), 'away:', JSON.stringify(out));
    await t.win.mouse.up();
    await t.idle();
    for (const l of [...away, ...(out.mounted ? [out] : [])]) // (the app keeps a dragged page mounted)
      assert(l.drag && (!l.box || l.box === 'hidden') && l.obj === 'hidden', '9: the source shows mid-drag: ' + JSON.stringify(l));
    const end = await look();
    assert(end.obj === 'visible' && end.box === 'visible', '9: not shown after the drop: ' + JSON.stringify(end));
    console.log('9 handles mid-drag after a zoom:', JSON.stringify(h));
    assert(h.z > 1.2, '9: setup: zoomed');
    assert(!h.box || h.vis === 'hidden', '9: the source handles show mid-drag');
    noErrors(t, '9');
    await t.close();
  }
  if (on(10)) {
    const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < 2; i++) { const p = pdf.addPage([612, 792]); if (!i) p.drawText('Held by the top edge', { x: 100, y: 692, size: 12, font }); }
    const file = TMP + 'p315_edge.pdf';
    writeFileSync(file, await pdf.save());
    const t = await launch(file);
    await t.eval(() => { window.__ls.setZoom(0.5); window.__lsGuides.set(false); });
    await t.idle(300);
    await t.tool('text');
    const b = (await showPage(t, 0)).find((x) => x.ids), G = await grabPoint(t, 0, b), A = await t.pt(0, ...G), before = await pageState(t, 0);
    assert(G[1] < b.y, '10: setup: held by the top outline');
    const B = await t.eval(() => window.__ls.toClient(0, 300, 790));
    await t.win.mouse.move(A.x, A.y);
    await t.win.mouse.down();
    await t.win.mouse.move(B.x, B.y, { steps: 6 });
    await t.idle(200);
    const L = await t.eval((P) => ({ over: window.__ls.pageAtPoint(P.x, P.y), last: window.__lsDragMove.last() }), B);
    assert(L.over === 0 && Math.abs(L.last.rect.y + L.last.rect.h - 792) < 0.15, '10: held at the page\'s bottom, all of it on the page: ' + JSON.stringify(L));
    await t.win.mouse.up();
    await t.idle();
    const s1 = await pageState(t, 0), o1 = s1.objs[0];
    console.log('10 dropped over the page\'s last points:', JSON.stringify(o1));
    assert(o1 && Math.abs(o1.y - L.last.rect.y) < 3 && o1.y + 11 <= 792.5, '10: it landed inside the page, where the preview was');
    // arrows at the edge: it stays, selected, nothing recorded
    const n = await t.eval(() => window.__ls.history.undoStack.length);
    for (let k = 0; k < 4; k++) await t.key('Shift+ArrowDown'), await t.idle(150);
    const o = (await pageState(t, 0)).objs[0];
    console.log('10 arrows at the edge:', JSON.stringify(o));
    assert(o.y + o.h <= 792 + 3.5 && (await t.eval(() => window.__ls.history.undoStack.length)) <= n + 1 && (await t.eval(() => !!window.__lsBlocks.selected())), '10: arrows took the block off its page');
    noErrors(t, '10');
    await t.close();
  }
  console.log('ok');
};
