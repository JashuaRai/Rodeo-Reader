// W5-I, the user's live test: grabbing things to move them is forgiving, in screen px at any zoom.
// (Four files per zoom, p319_grab_*: the runner's limit. Not a scenario itself.) At 50, 100, 189 and 300%, points from 12 px outside a box to its centre (all round it), each
// hovered (cursor, outline), pressed with a 6 px drag (does a move start, of which thing) and, every
// third, clicked (nothing ever moves; what the click does). The expected answer is worked out here
// from the boxes and glyph boxes, not asked from the app:
// - a selected object, a 10 pt tick, a typed box, a lifted lasso piece, a marquee selection: anywhere
//   in its box and 8 px outside it; a handle's own 14 px square is the handle's;
// - an edit box that isn't selected: its painted outline and 8 px outside it, never on a glyph; a
//   click anywhere inside the outline opens it at the caret, at a line's start or end left of its
//   first letter or right of its last; the outline stronger while the pointer is in the band;
// - a selected block: anywhere inside and 8 px outside; a click inside opens it at the caret;
// - close and overlapping boxes: the selected one first, then the nearest edge.
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { TMP } from '../tmp.mjs';
import { assert, pageState } from './lib_blocks.mjs';
import { boxesOf, showPage } from './lib_editboxes.mjs';

const dist = (b, x, y) => { // client px: negative inside
  const dx = Math.max(b.left - x, x - b.right), dy = Math.max(b.top - y, y - b.bottom);
  return dx > 0 || dy > 0 ? Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) : Math.max(dx, dy);
};
const client = (t, b) => t.eval((b) => { const a = window.__ls, p = a.toClient(0, b.x, b.y), q = a.toClient(0, b.x + b.w, b.y + b.h); return { left: p.x, top: p.y, right: q.x, bottom: q.y }; }, b);
// points all round box b (client), from 12 px outside to the centre
function ring(b) {
  const out = [], cx = (b.left + b.right) / 2, cy = (b.top + b.bottom) / 2;
  for (const s of [12, 9, 7, 5, 2.5, 1, -1, -3, -5.5, -9]) {
    const L = b.left - s, R = b.right + s, T = b.top - s, B = b.bottom + s;
    if (L > R || T > B) continue;
    for (const [x, y] of [[L, cy], [R, cy], [cx, T], [cx, B], [(L + cx) / 2, T], [(R + cx) / 2, B]]) out.push([x, y]);
  }
  out.push([cx, cy]);
  return out;
}
// each handle's hit area (found by probing), client px
const handles = (t) => t.eval(() => [...document.querySelectorAll('.sel-box .h, .bm-sel .bm-h')].map((h) => {
  const r = h.getBoundingClientRect(), x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2, on = (x, y) => { const e = document.elementFromPoint(x, y); return e === h || (!!h.dataset.bm && e?.dataset?.bm === h.dataset.bm); }; // (a side's three handles do the same: on a short box they overlap)
  if (!on(x, y)) return null; // (off the view)
  const go = (dx, dy) => { let k = 0; while (k < 30 && on(x + dx * (k + 0.5), y + dy * (k + 0.5))) k += 0.5; return k; };
  return { left: x - go(-1, 0), right: x + go(1, 0), top: y - go(0, -1), bottom: y + go(0, 1) };
}).filter(Boolean));
const cursorAt = (t, x, y) => t.eval(([x, y]) => getComputedStyle(document.elementFromPoint(x, y)).cursor, [x, y]);
const inView = (vp, x, y) => x > vp.left + 4 && x < vp.right - 20 && y > vp.top + 4 && y < vp.bottom - 4;

export async function grab({ launch }, zooms, part = 'objects') {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([612, 792]);
  // an isolated block (a short last line), and two blocks close together
  ['The first line of a printed block', 'a second line of it here', 'short'].forEach((s, i) => p.drawText(s, { x: 150, y: 640 - i * 15, size: 12, font: f }));
  p.drawText('Left neighbour', { x: 150, y: 400, size: 12, font: f });
  p.drawText('Right one', { x: 262, y: 400, size: 12, font: f });
  const file = TMP + 'p319.pdf';
  writeFileSync(file, await d.save());
  let n = 0, moves = 0, clicks = 0;
  for (const zoom of zooms) {
    const t = await launch(file);
    await t.eval((z) => { window.__ls.setZoom(z); window.__lsGuides.set(false); }, zoom);
    await t.idle(400);
    const vpOf = () => t.eval(() => { const r = document.getElementById('viewport').getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; });
    const image = (x, y, s) => t.eval(async ([x, y, s]) => {
      const c = document.createElement('canvas');
      c.width = c.height = 40;
      const g = c.getContext('2d');
      (g.lineWidth = 5), g.beginPath(), g.moveTo(4, 22), g.lineTo(16, 34), g.lineTo(36, 6), g.stroke(); // (a tick: most of its box is see-through)
      await window.__ls.features.addImageObject(c, s, s, { page: window.__ls.doc.pages[0], x, y });
      return window.__ls.doc.pages[0].objects.at(-1).id;
    }, [x, y, s]);
    const objBox = (id) => t.eval((id) => { const o = window.__ls.doc.pages[0].objects.find((o) => o.id === id); return { x: o.x, y: o.y, w: o.w, h: o.h }; }, id);
    // press at (x, y): with a 6 px drag (does a move start?), or not
    const pressed = async (x, y, travel) => {
      await t.win.mouse.move(x, y);
      await t.win.mouse.down();
      if (travel) await t.win.mouse.move(x + 5, y + 3.5, { steps: 3 });
      else await t.win.mouse.move(x + 1.5, y + 1, { steps: 2 }); // (a hand's click: under 4 px of travel)
      await t.win.waitForTimeout(20);
      const r = await t.eval(() => ({ moving: !!window.__lsDragMove.last(), wait: !!window.__ls._held().waiting }));
      if (travel) {
        // (a piece's lift may still be on its way: it is a move)
        if (r.moving || (await t.eval(() => !!window.__ls.drag))) await t.win.keyboard.press('Escape');
        await t.win.mouse.up();
        await t.idle(30);
      } else {
        await t.win.mouse.up();
        await t.idle(60);
      }
      return r.moving;
    };
    const grid = async (what, box, { reach, inside, glyph = () => false, reselect, tool, click }) => {
      await t.tool(tool);
      await reselect();
      await t.eval((b) => { const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(), c = a.toClient(0, b.x + b.w / 2, b.y + b.h / 2); v.scrollTop += c.y - (r.top + r.bottom) / 2; v.scrollLeft += c.x - (r.left + r.right) / 2; }, box);
      await t.idle(250);
      await reselect();
      const vp = await vpOf(), b = await client(t, box), s0 = JSON.stringify(await pageState(t, 0));
      const bad = [];
      for (const [k, [x, y]] of ring(b).entries()) {
        if (!inView(vp, x, y)) continue;
        await reselect();
        await t.win.mouse.move(x + 1, y);
        await t.win.mouse.move(x, y);
        await t.win.waitForTimeout(25);
        const hs = await handles(t);
        if (hs.some((h) => x >= h.left - 1 && x <= h.right + 1 && y >= h.top - 1 && y <= h.bottom + 1)) continue; // (a handle's own square)
        const s = dist(b, x, y), want = !glyph(x, y) && s <= reach + 1e-6 && (inside || s > -1);
        if (Math.abs(s - reach) < 0.6 || (!inside && Math.abs(s + 1) < 0.6)) continue; // (the very edge of the rule: rounding)
        const cur = await cursorAt(t, x, y), where = `${zoom * 100}% ${what} ${s.toFixed(1)} px from its edge (${x.toFixed(0)},${y.toFixed(0)})`;
        if ((cur === 'move') !== want) bad.push(`${where}: cursor ${cur}, want ${want ? 'move' : 'none'}`);
        const moved = await pressed(x, y, true);
        if (moved !== want) bad.push(`${where}: a 6 px drag ${moved ? 'moved' : 'did not move'}, want ${want}`);
        n++;
        if (moved) moves++;
        if (await t.eval(() => window.__ls.editor.isOpen)) await t.key('Escape');
        await t.eval(() => window.__ls.tool === 'marquee' || window.__ls.run('deselect'));
        if (k % 3 === 0) {
          await reselect();
          await pressed(x, y, false);
          await click?.(x, y, want, where, bad);
          if (await t.eval(() => window.__ls.editor.isOpen)) await t.key('Escape');
          clicks++;
        }
        const s1 = JSON.stringify(await pageState(t, 0));
        if (s1 !== s0) bad.push(`${where}: the page changed`), (await t.eval(() => window.__ls.run('undo')), await t.idle());
        if (bad.length > 4) break;
      }
      assert(!bad.length, bad.join('\n'));
    };
    const pickObj = (id) => async () => { await t.eval((id) => { const a = window.__ls, pg = a.doc.pages[0]; a.selectObject(pg, pg.objects.find((o) => o.id === id)); }, id); await t.idle(20); };
    if (part === 'objects' || part === 'pieces') {
    // ----- objects
    const big = await image(400, 120, 60), tick = await image(470, 300, 10);
    for (const [name, id] of part === 'objects' ? [['object', big], ['10 pt tick', tick]] : []) for (const tool of ['move', 'lasso']) {
      await grid(`${name} (${tool})`, await objBox(id), { reach: 8, inside: true, tool, reselect: pickObj(id) });
      await t.tool(tool);
      await pickObj(id)();
      for (const h of await handles(t)) assert(h.right - h.left >= 13.4 && h.bottom - h.top >= 13.4, `${zoom * 100}% ${name}: a handle's hit square is under 14 px: ${JSON.stringify(h)}`);
    }
    if (part === 'pieces') {
    // a lifted lasso piece, after a drop: still selected, grabbed again from its empty corner
    await t.tool('lasso');
    await t.eval(() => window.__ls.selectObject(null));
    await t.drag(0, [[150, 135], [230, 130], [310, 160], [230, 185], [150, 165], [150, 135]]);
    await t.drag(0, [[200, 150], [215, 170], [240, 200]]);
    await t.idle(200);
    const piece = await t.eval(() => window.__ls.selObj?.id);
    assert(piece, `${zoom * 100}%: the piece stays selected after a drop`);
    await grid('lifted lasso piece', await objBox(piece), { reach: 8, inside: true, tool: 'lasso', reselect: pickObj(piece) });
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(200);
    // a marquee selection that isn't lifted yet
    await t.tool('marquee');
    await t.eval(() => window.__ls.selectObject(null));
    const M = { x: 330, y: 420, w: 60, h: 40 };
    const reMarquee = async () => { await t.eval((M) => { const a = window.__ls, pg = a.doc.pages[0], ws = pg.workScale; return import('./js/raster.js').then(({ maskFromRect }) => { a.selectObject(null); a.setSelection(pg, maskFromRect(M.x * ws, M.y * ws, M.w * ws, M.h * ws)); }); }, M); await t.idle(20); };
    const mb = await t.eval((M) => { const ws = window.__ls.doc.pages[0].workScale; return { x: Math.round(M.x * ws) / ws, y: Math.round(M.y * ws) / ws, w: Math.round(M.w * ws) / ws, h: Math.round(M.h * ws) / ws }; }, M);
    await grid('marquee selection', mb, { reach: 8, inside: true, tool: 'marquee', reselect: reMarquee });
    await t.eval(() => window.__ls.run('deselect'));
    }
    }

    if (part === 'edit' || part === 'typed') {
    // ----- edit boxes
    await t.tool('addtext');
    await t.click(0, 380, 560);
    await t.type('Typed');
    await t.key('Escape');
    await t.key('Escape');
    await t.idle();
    const boxes = await showPage(t, 0), block = boxes.filter((b) => b.ids).sort((a, b) => b.ids.length - a.ids.length)[0], note = boxes.find((b) => b.obj && b.kind === 'text') || boxes.find((b) => b.obj);
    assert(block.ids.length === 3, 'setup: the block of three lines');
    const glyphs = async (b) => t.eval(async (b) => {
      const { linesBox } = await import('./js/textmodel.js');
      const a = window.__ls, m = a.doc.pages[0]._textModel, L = b.ids ? b.ids.map((id) => m.lines.find((l) => l.id === id)).map((l) => linesBox([l])) : [];
      if (b.obj) { const o = a.doc.pages[0].objects.find((o) => o.id === b.obj); L.push({ x: o.x, y: o.y, w: o.w, h: o.h }); }
      return L.map((r) => { const p = a.toClient(0, r.x, r.y), q = a.toClient(0, r.x + r.w, r.y + r.h); return { left: p.x, top: p.y, right: q.x, bottom: q.y }; });
    }, b);
    const none = async () => { await t.eval(() => window.__lsBlocks.selected()) && (await t.key('Escape')); if (await t.eval(() => window.__ls.editor.isOpen)) await t.key('Escape'); };
    for (const [name, b] of part === 'edit' ? [['edit box', block]] : [['typed box', note]]) {
      const outline = { x: b.x - 2 / zoom, y: b.y - 2 / zoom, w: b.w + 4 / zoom, h: b.h + 4 / zoom };
      await t.tool('text');
      let G = [];
      await grid(name, outline, {
        reach: 8, inside: false, tool: 'text', reselect: async () => { await none(); G = await glyphs(b); },
        glyph: (x, y) => G.some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom),
        click: async (x, y, want, where, bad) => {
          const s = await t.eval(() => ({ sel: window.__lsBlocks.selected(), open: window.__ls.editor.isOpen }));
          if (want && (!s.sel || s.open)) bad.push(`${where}: a click on the edge selects: ${JSON.stringify(s)}`);
          if (!want && s.sel) bad.push(`${where}: a click off the band selected the block`);
        },
      });
      // the hover outline shows exactly where the band is
      await none();
      const oc = await client(t, outline), G2 = await glyphs(b);
      for (const [x, y] of ring(oc)) {
        const s = dist(oc, x, y);
        if (Math.abs(s - 8) < 0.6 || Math.abs(s + 1) < 0.6) continue;
        await t.win.mouse.move(x + 1, y);
        await t.win.mouse.move(x, y);
        await t.win.waitForTimeout(15);
        const want = s <= 8 && s > -1 && !G2.some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
        const h = await t.eval(() => window.__lsBlocks.hovered());
        assert(!!h === want, `${zoom * 100}% ${name} ${s.toFixed(1)}: the stronger outline ${h ? 'shows' : "doesn't show"}`);
      }
      // selected: from anywhere inside
      const reselect = async () => {
        await none();
        const c = await client(t, outline);
        await t.win.mouse.click((c.left + c.right) / 2, c.top - 4);
        await t.idle(60);
        assert(await t.eval(() => !!window.__lsBlocks.selected()), `${name}: selected by a click on its edge`);
      };
      await grid(`selected ${name}`, outline, {
        reach: 8, inside: true, tool: 'text', reselect,
        click: async (x, y, want, where, bad) => {
          const s = await t.eval(() => ({ sel: !!window.__lsBlocks.selected(), open: window.__ls.editor.isOpen })), G3 = await glyphs(b);
          if (G3.some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) && !s.open) bad.push(`${where}: a click on its text opens it: ${JSON.stringify(s)}`);
        },
      });
      // its handles' hit areas: 14 px, none of it over a glyph
      await reselect();
      const GG = await glyphs(b);
      for (const h of await handles(t)) {
        assert(h.right - h.left >= 13.4 && h.bottom - h.top >= 13.4, `${zoom * 100}% ${name}: a handle's hit square is under 14 px: ${JSON.stringify(h)}`);
        assert(!GG.some((r) => h.left < r.right - 0.5 && h.right > r.left + 0.5 && h.top < r.bottom && h.bottom > r.top), `${zoom * 100}% ${name}: a handle covers letters: ${JSON.stringify(h)}`);
      }
      // a click on its first letters opens it, the caret there, and takes the keys typed right after
      for (const pre of [0, 2.5]) {
        await reselect();
        const [g0] = await glyphs(b), x = g0.left + 3, y = (g0.top + g0.bottom) / 2;
        await t.win.mouse.move(x, y);
        await t.win.mouse.down();
        if (pre) await t.win.mouse.move(x + pre, y + 1, { steps: 3 });
        await t.win.mouse.up();
        await t.type('Zq');
        await t.idle(120);
        const s = await t.eval(() => ({ open: window.__ls.editor.isOpen, text: document.querySelector('.text-editor')?.textContent || '', page: window.__ls.doc.pages[0].objects.length }));
        assert(s.open && s.text.slice(0, 6).includes('Zq'), `${zoom * 100}% ${name}: a click on its text (selected, ${pre} px of travel) opens it there: ${JSON.stringify(s)}`);
        await t.key('Escape');
        await t.idle(80);
        for (let k = 0; k < 3 && !(name === 'typed box' ? await t.eval((id) => window.__ls.doc.pages[0].objects.some((o) => o.id === id && o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('') === 'Typed'), b.obj) : await t.eval((n) => window.__ls.doc.pages[0].objects.filter((o) => o.kind === 'text').length === n, 1)); k++) { await t.eval(() => window.__ls.run('undo')); await t.idle(80); }
        await boxesOf(t, 0);
      }
      await none();
    }
    // a press on any glyph of an unselected box places the caret at that character
    await boxesOf(t, 0);
    const chars = await t.eval(() => {
      const a = window.__ls, m = a.doc.pages[0]._textModel, l = m.lines.find((l) => l.text.startsWith('The first'));
      const k = l.text.length, y = l.baseline - 3;
      return { y, x: l.x, w: l.w ?? l.width, n: k };
    });
    for (const k of [0, 1, 5, chars.n - 1]) {
      const x = await t.eval(async ([k]) => { const c = document.createElement('canvas').getContext('2d'); c.font = '12px Helvetica'; const s = 'The first line of a printed block'; return 150 + c.measureText(s.slice(0, k)).width + 0.3 * c.measureText(s[k]).width; }, [k]);
      await t.click(0, x, chars.y);
      await t.idle(60);
      const at = await t.eval(() => { const s = getSelection(), ed = document.querySelector('.text-editor'); if (!ed?.contains(s.anchorNode)) return null; const r = document.createRange(); r.selectNodeContents(ed); r.setEnd(s.anchorNode, s.anchorOffset); return r.toString().length; });
      assert(at != null && Math.abs(at - k) <= 1, `${zoom * 100}%: a click on character ${k} put the caret at ${at}`);
      await t.key('Escape');
      await t.idle(40);
    }
    // a selected image's handle over a block, in Edit Text (a pasted image): the handle's; and its
    // resize starts from the size it has (no jump by the handle's distance)
    await t.tool('text');
    const over = await image(block.x + 8, block.y + 2, 14 / zoom);
    await t.tool('text'); // (adding an image picks Move)
    await pickObj(over)();
    await t.eval((b) => { const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(), c = a.toClient(0, b.x + 8, b.y); v.scrollTop += c.y - (r.top + r.bottom) / 2; v.scrollLeft += c.x - (r.left + r.right) / 2; }, block);
    await t.idle(200);
    const hp = await t.eval(() => { const r = document.querySelector('.sel-box .h.se').getBoundingClientRect(); return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }; }), o0 = await objBox(over), w0 = JSON.stringify((await pageState(t, 0)).objs.filter((o) => o.id !== over));
    await t.win.mouse.move(hp.x, hp.y);
    await t.win.mouse.down();
    await t.win.mouse.move(hp.x + 10, hp.y + 10, { steps: 4 });
    await t.win.mouse.up();
    await t.idle(100);
    const o1 = await objBox(over);
    assert(Math.abs((o1.w - o0.w) * zoom - 10) < 1.5 && Math.abs((o1.h - o0.h) * zoom - 10) < 1.5, `${zoom * 100}%: a handle over a block resizes its object by what the pointer moved: ${JSON.stringify([o0, o1])}`);
    assert(JSON.stringify((await pageState(t, 0)).objs.filter((o) => o.id !== over)) === w0, `${zoom * 100}%: a handle over a block moved the block`);
    for (let k = 0; k < 2; k++) await t.eval(() => window.__ls.run('undo')), await t.idle(80); // (the resize, the image)
    assert((await pageState(t, 0)).objs.every((o) => o.id !== over), 'setup: the image is gone');
    await t.eval(() => window.__ls.selectObject(null));
    await t.tool('text');
    await showPage(t, 0);
    // inside the outline beside a line's first and last letter: the caret at that line's start or end
    await boxesOf(t, 0);
    {
      const gl = await glyphs(block);
      for (const [k, side] of [[0, 'l'], [0, 'r'], [1, 'l'], [2, 'l']]) {
        const r = gl[k], x = side === 'l' ? r.left - 0.6 : r.right + 0.6, y = (r.top + r.bottom) / 2;
        await t.win.mouse.click(x, y);
        await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 5000 }).catch(() => {});
        await t.idle(80);
        const at = await t.eval(() => { const s = getSelection(), ed = document.querySelector('.text-editor'); if (!ed?.contains(s.anchorNode)) return null; const b = [...ed.children].findIndex((d) => d.contains(s.anchorNode)); const q = document.createRange(); q.selectNodeContents(ed); q.setEnd(s.anchorNode, s.anchorOffset); return { b, n: q.toString().length }; });
        const L = ['The first line of a printed block', 'a second line of it here', 'short'], want = L.slice(0, k).join('').length + (side === 'r' ? L[k].length : 0);
        assert(at && Math.abs(at.n - want) <= 1 + k, `${zoom * 100}%: a click just ${side === 'l' ? 'left' : 'right'} of line ${k + 1} inside the outline puts the caret at ${JSON.stringify(at)}, want ${want}`);
        await t.key('Escape');
        await t.idle(40);
      }
      await boxesOf(t, 0);
    }
    // two close boxes: the nearest edge, and the selected one first
    await boxesOf(t, 0);
    const L = boxes.find((b) => b.ids && Math.abs(b.x - 150) < 3 && Math.abs(b.y + b.h - 395) < 8 && b.w < 100), R = boxes.find((b) => b.ids && Math.abs(b.x - 262) < 4);
    if (L && R) {
      const a = await client(t, L), c = await client(t, R), gap = c.left - a.right, y = (a.top + a.bottom) / 2;
      if (gap > 10 && gap < 24) for (const fx of [0.3, 0.7]) {
        const x = a.right + gap * fx, u = await t.eval(([x, y]) => { const v = window.__ls.views.get(window.__ls.doc.pages[0]); return v.toUnits(x, y); }, [x, y]);
        const g = await t.eval(([x, y]) => window.__lsBlocks.grabAt(0, x, y), [u.x, u.y]);
        assert(g && String(g.ids) === String((fx < 0.5 ? L : R).ids), `${zoom * 100}%: between two boxes, the nearest: ${JSON.stringify(g)}`);
      }
    }
    }
    const errs = t.errors();
    await t.close();
    assert(!errs.length, `console errors: ${errs.join('\n')}`);
  }
  console.log(`ok (${n} drags, ${moves} of them moves; ${clicks} clicks)`);
}
