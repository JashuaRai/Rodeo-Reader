// Changing a text box's width, selected and open (the user's live test). Not a scenario itself.
// At a zoom, for a wrapped paragraph, a block of hard lines, two mixed blocks (hard lines, blank
// lines, a wrapped paragraph, a list) and a typed box, in both states, from each side (a middle
// handle and a corner, which acts as its side):
// - six handles, each hit where drawn, 14 px, none over a letter, the horizontal resize cursor; a
//   click on one changes nothing;
// - narrower: the other edge stays, every hard line end stays, no line is wider than the box, a
//   wrapped line breaks only where the next word doesn't fit; type, size and line height unchanged;
//   lines that start where an original line started keep their own gap, new wraps have none; the
//   height follows the text; wider again: the lines as they were, where they were;
// - selected: live preview with the page unchanged, one undo step, still selected with its handles;
// - open: the caret and the selection stay, typing goes on, what is shown is what is committed,
//   Escape commits text and width as one undo step, Cancel puts both back;
// - the green lines: the dragged edge's, snapped onto something near, not with Control;
// - Save and reopen: the same lines at the same places; Undo: the page exactly as before.
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { assert, pageState } from './lib_blocks.mjs';
import { boxesOf, showPage } from './lib_editboxes.mjs';
import { allLayouts, makeFile } from './lib_layouts.mjs';
import { printed } from './lib_printed.mjs';

export const KINDS = ['wrappedUneven', 'uneven', 'mixedBody', 'mixedList', 'typed', 'twoLines', 'oneLine'];
// the user's case: a box of two hard lines, a short one then a longer sentence, neither wrapping
// (it showed no handles); and a single line
const OWN = {
  twoLines: [['Seen on the round:', 80, 100], ['the doors on the north side stick a little in the mornings.', 80, 114]],
  oneLine: [['Copy kept with the office.', 80, 100]],
};
const join = (L) => L.map((l, i) => l.text + (i < L.length - 1 && !l.soft ? '\n' : '')).join('');
const hards = (L) => join(L).split('\n');
// the text object `id` as laid out
const lines = (t, id) => t.eval(async (id) => {
  const { layoutText } = await import('./js/render.js');
  const o = window.__ls.doc.pages[0].objects.find((x) => x.id === id), lay = layoutText(o);
  return { x: lay.x, w: lay.w, h: lay.h, wrap: o.wrap || 0, ax: o.ax, y: o.y, align: o.align, lh: o.lineHeight, L: o.lines.map((l, i) => ({ text: l.runs.map((r) => r.text).join(''), soft: !!l.soft, gap: l.gap || 0, dx: l.dx || 0, inset: l.inset || 0, sizes: l.runs.map((r) => r.style.size).join(), x: lay.lines[i].x, width: lay.lines[i].width, base: lay.lines[i].baseline })) };
}, id);
// the open editor's lines as a commit now would give them
const openNow = (t) => t.eval(async () => {
  const { layoutText, withBox } = await import('./js/render.js');
  const e = window.__ls.editor, a = e.active, L = e.current(), o = withBox({ ...a.obj, lines: L }), lay = layoutText(o);
  return { x: lay.x, w: lay.w, h: lay.h, wrap: o.wrap || 0, align: o.align, lh: o.lineHeight, L: L.map((l, i) => ({ text: l.runs.map((r) => r.text).join(''), soft: !!l.soft, gap: l.gap || 0, dx: l.dx || 0, inset: l.inset || 0, sizes: l.runs.map((r) => r.style.size).join(), x: lay.lines[i].x, width: lay.lines[i].width, base: lay.lines[i].baseline })) };
});
const shownIs = async (t, what) => {
  const d = await t.eval(() => { const e = window.__ls.editor; return { s: e.shownLines().map((l) => l.base), p: e.previewLines().filter((l) => l.text.length).map((l) => window.__ls.toClient(0, l.x, l.base).y) }; });
  const z = await t.eval(() => window.__ls.zoom);
  assert(d.s.length === d.p.length && d.s.every((v, i) => Math.abs(v - d.p[i]) < 0.75 * Math.max(1, z)), `${what}: shown ${d.s.map((v) => v.toFixed(1))}, a commit gives ${d.p.map((v) => v.toFixed(1))}`);
};
const handlesOf = (t, sel) => t.eval((sel) => [...document.querySelectorAll(sel)].map((h) => {
  const r = h.getBoundingClientRect(), x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2, on = (x, y) => document.elementFromPoint(x, y) === h;
  const go = (dx, dy) => { let k = 0; while (k < 30 && on(x + dx * (k + 0.5), y + dy * (k + 0.5))) k += 0.5; return k; };
  return { at: ['nw', 'ne', 'sw', 'se', 'w', 'e'].find((c) => h.classList.contains(c)), x, y, drawn: [r.width, r.height], on: on(x, y), box: { left: x - go(-1, 0), right: x + go(1, 0), top: y - go(0, -1), bottom: y + go(0, 1) }, cursor: getComputedStyle(h).cursor };
}), sel);
const glyphRects = (t) => t.eval(() => {
  const a = window.__ls, ed = document.querySelector('.text-editor'), out = [], rg = document.createRange();
  if (ed) {
    const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) for (let k = 0; k < n.data.length; k++) {
      if (!n.data[k].trim()) continue; // (a wrapped line's trailing space hangs past the edge)
      rg.setStart(n, k);
      rg.setEnd(n, k + 1);
      const r = rg.getBoundingClientRect();
      out.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    }
    return out;
  }
  const s = window.__lsBlocks.selected(), p = a.toClient(0, s.box.x, s.box.y), q = a.toClient(0, s.box.x + s.box.w, s.box.y + s.box.h);
  return [{ left: p.x, top: p.y, right: q.x, bottom: q.y }];
});
async function checkHandles(t, what, sel) {
  const hs = await handlesOf(t, sel), G = await glyphRects(t);
  assert(hs.length === 6 && new Set(hs.map((h) => h.at)).size === 6, `${what}: ${hs.length} handles`);
  for (const h of hs) {
    assert(h.on, `${what}: the ${h.at} handle isn't hit where it is drawn`);
    assert(h.drawn[0] >= 7.9 && h.drawn[1] >= 7.9, `${what}: the ${h.at} handle is drawn ${h.drawn}`);
    assert(h.box.right - h.box.left >= 13 && h.box.bottom - h.box.top >= 13, `${what}: the ${h.at} handle's hit area ${JSON.stringify(h.box)}`);
    assert(h.cursor === 'ew-resize', `${what}: the ${h.at} handle's cursor is ${h.cursor}`);
    assert(!G.some((r) => h.box.left < r.right - 0.5 && h.box.right > r.left + 0.5 && h.box.top < r.bottom - 0.5 && h.box.bottom > r.top + 0.5), `${what}: the ${h.at} handle covers text`);
  }
  return Object.fromEntries(hs.map((h) => [h.at, h]));
}
// the rules a re-wrapped text keeps: from `a` (as it was) to `b`
async function rules(t, what, a, b, { fixedEdge }) {
  assert(JSON.stringify(hards(b.L).map((s) => s.trimEnd())) === JSON.stringify(hards(a.L).map((s) => s.trimEnd())), `${what}: the hard lines changed: ${JSON.stringify([hards(a.L), hards(b.L)])}`);
  assert(a.lh === b.lh && b.L.every((l) => l.sizes === '' || a.L.some((x) => x.sizes.includes(l.sizes.split(',')[0]))), `${what}: type size or line height changed`);
  // (the other edge: the box's left or right limit)
  const lim = (o) => [o.x, o.x + (o.wrap || o.w)];
  if (fixedEdge === 'left') assert(Math.abs(lim(a)[0] - lim(b)[0]) < 0.02, `${what}: the left edge moved ${lim(a)[0]} -> ${lim(b)[0]}`);
  else assert(Math.abs(lim(a)[1] - lim(b)[1]) < 0.52, `${what}: the right edge moved ${lim(a)[1]} -> ${lim(b)[1]}`);
  // every line inside the limits (its trailing space hangs), each wrap needed
  const over = b.L.filter((l) => l.text.trim().includes(' ') && l.x + l.width > lim(b)[1] + 0.6);
  assert(!over.length, `${what}: lines past the box's right limit: ${JSON.stringify(over.map((l) => [l.text, l.x + l.width]))}`);
  const early = await t.eval(async ([L, wrap]) => {
    const { runWidth } = await import('./js/render.js');
    const e = window.__ls.editor.active?.obj || null;
    for (let i = 0; i + 1 < L.length; i++) if (L[i].soft && (L[i].width + (L[i].next || 0) + L[i].dx < wrap - (L[i].inset || 0) - 1.5)) return [L[i].text, L[i].width, L[i].next, wrap];
    void e, runWidth;
    return null;
  }, [b.L.map((l, i) => ({ ...l, next: b.L[i + 1] ? (b.L[i + 1].width * (b.L[i + 1].text.split(/(?<=[\s-])/)[0].trim().length + 1)) / Math.max(1, b.L[i + 1].text.trim().length) : 0 })), b.wrap]);
  if (b.align !== 'justify' && early && early[1] + 2.2 * early[2] < b.wrap - 8) assert(false, `${what}: a wrap that isn't needed: ${JSON.stringify(early)}`);
  // gaps: a line that starts at an original line's start has that line's, any other none
  const starts = (L) => { let n = 0; return L.map((l, i) => { const s = n; n += l.text.length + (i < L.length - 1 && !l.soft ? 1 : 0); return s; }); };
  const sa = starts(a.L), sb = starts(b.L);
  b.L.forEach((l, i) => {
    if (!i) return;
    const k = sa.indexOf(sb[i]), want = k > 0 ? a.L[k].gap : 0;
    assert(Math.abs(l.gap - want) < 1e-6, `${what}: line ${i + 1} "${l.text.slice(0, 18)}" gap ${l.gap}, want ${want}`);
    assert(l.base > b.L[i - 1].base + 2, `${what}: lines ${i} and ${i + 1} overlap`);
  });
  for (const h of hards(b.L)) void h;
}

export async function resize({ launch }, kind, zoom) {
  const all = { ...(await allLayouts()), ...OWN };
  const file = await makeFile(kind === 'typed' ? 'uneven' : kind, all[kind === 'typed' ? 'uneven' : kind]);
  const t = await launch(file);
  await t.eval((z) => { window.__ls.setZoom(z); window.__lsGuides.set(false); }, zoom);
  await t.idle(400);
  await t.tool('text');
  if (kind !== 'typed') await printed(t, 0, `${kind} as opened`, { zooms: [zoom] }).catch((e) => { throw new Error(`setup: ${e.message}`); });
  await t.eval((z) => window.__ls.setZoom(z), zoom);
  await t.idle(300);
  if (kind === 'typed') {
    await t.tool('addtext');
    await t.click(0, 160, 420);
    await t.type('A typed box with a few words on its first line');
    await t.key('Enter');
    await t.type('and a second');
    await t.key('Escape');
    await t.key('Escape');
    await t.idle();
  }
  const boxes = await showPage(t, 0);
  const b = kind === 'typed' ? boxes.find((x) => x.obj) : boxes.filter((x) => x.ids).sort((p, q) => q.ids.length - p.ids.length)[0];
  const s0 = JSON.stringify(await pageState(t, 0)), u0 = await t.eval(() => window.__ls.history.undoStack.length);
  const center = () => t.eval((b) => { const a = window.__ls, v = document.getElementById('viewport'), r = v.getBoundingClientRect(), c = a.toClient(0, b.x + b.w / 2, b.y + b.h / 2); v.scrollTop += c.y - (r.top + r.bottom) / 2; v.scrollLeft += c.x - (r.left + r.right) / 2; }, b);
  const pick = async () => {
    await center();
    await t.idle(150);
    const c = await t.eval((b) => { const a = window.__ls, p = a.toClient(0, b.x, b.y), q = a.toClient(0, b.x + b.w, b.y); return { x: (p.x + q.x) / 2, y: p.y - 5 }; }, b);
    await t.win.mouse.click(c.x, c.y);
    await t.idle(120);
    assert(await t.eval(() => !!window.__lsBlocks.selected()), `${kind}: selected`);
  };
  const drag = async (h, dx, { ctrl = false, end = 'up', look = null } = {}) => {
    await t.win.mouse.move(h.x, h.y);
    await t.win.mouse.down();
    if (ctrl) await t.win.keyboard.down('Control');
    for (let k = 1; k <= 6; k++) await t.win.mouse.move(h.x + (dx * k) / 6, h.y + 7 * k); // (its vertical part is ignored)
    await t.win.waitForTimeout(60);
    await t.eval(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    if (kind !== 'typed') await t.win.waitForTimeout(250);
    const seen = look ? await look() : null;
    if (end === 'Escape') await t.win.keyboard.press('Escape');
    await t.win.mouse.up();
    if (ctrl) await t.win.keyboard.up('Control');
    await t.idle(200);
    return seen;
  };
  const undoAll = async () => {
    for (let g = 0; g < 8 && (await t.eval(() => window.__ls.history.undoStack.length)) > u0; g++) await t.eval(() => window.__ls.run('undo')), await t.idle(80);
    const s1 = JSON.stringify(await pageState(t, 0));
    assert(s1 === s0, `${kind}: Undo did not restore the page: ${s1.slice(0, 300)} vs ${s0.slice(0, 300)}`);
    await boxesOf(t, 0);
  };
  const tag = `${kind} ${zoom * 100}%`;

  // ----- selected
  await pick();
  let H = await checkHandles(t, `${tag} selected`, '.bm-sel .tb-h');
  if (process.env.R_SHOTS && kind === 'mixedBody') await t.win.screenshot({ path: process.env.R_SHOTS + '8-box-selected-handles.png' });
  // a click on a handle changes nothing
  for (const at of ['e', 'nw']) {
    await t.win.mouse.click(H[at].x, H[at].y);
    await t.idle(100);
    assert(JSON.stringify(await pageState(t, 0)) === s0, `${tag}: a click on the ${at} handle changed the page`);
    if (!(await t.eval(() => window.__lsBlocks.selected()))) await pick();
    H = await checkHandles(t, `${tag} selected, after a click on ${at}`, '.bm-sel .tb-h');
  }
  // Escape mid-drag
  await drag(H.e, -60, { end: 'Escape' });
  assert(JSON.stringify(await pageState(t, 0)) === s0 && !(await t.eval(() => document.querySelector('.wrap-preview, .bm-cover, .guides-layer'))), `${tag}: Escape: nothing changed, nothing left`);
  // what it is as a text object with no width change: the block opened and committed as it is
  const base = kind === 'typed' ? await lines(t, b.obj) : await (async () => {
    const L = await t.eval(async (ids) => {
      const { buildTextEdit } = await import('./js/textmodel.js');
      const { layoutText } = await import('./js/render.js');
      const p = window.__ls.doc.pages[0], m = new Map(p._textModel.lines.map((l) => [l.id, l]));
      const { obj: o } = await buildTextEdit(p, ids.map((i) => m.get(i))), lay = layoutText(o);
      return { x: lay.x, w: lay.w, h: lay.h, wrap: o.wrap || 0, align: o.align, lh: o.lineHeight, L: o.lines.map((l, i) => ({ text: l.runs.map((r) => r.text).join(''), soft: !!l.soft, gap: l.gap || 0, dx: l.dx || 0, inset: l.inset || 0, sizes: l.runs.map((r) => r.style.size).join(), x: lay.lines[i].x, width: lay.lines[i].width, base: lay.lines[i].baseline })) };
    }, b.ids);
    return L;
  })();
  const room = (base.wrap || base.w) * zoom;
  let sides = 0;
  for (const [at, f] of [['e', 0.35], ['w', 0.3], ['se', 0.25], ['nw', 0.4]]) {
    if (!(await t.eval(() => window.__lsBlocks.selected()))) await pick();
    H = await checkHandles(t, `${tag} selected before ${at}`, '.bm-sel .tb-h');
    const inward = at.includes('w') ? 1 : -1, what = `${tag} selected ${at}`;
    const seen = await drag(H[at], inward * f * room, { look: () => t.eval(() => ({ prev: !!document.querySelector('.wrap-preview'), same: window.__ls.doc.pages[0].objects.length, lines: document.querySelectorAll('.guides-layer').length })) });
    assert(seen.prev && !seen.lines, `${what}: a live preview (guides off: no lines): ${JSON.stringify(seen)}`);
    assert((await t.eval(() => window.__ls.history.undoStack.length)) === u0 + 1, `${what}: one undo step`);
    const sel = await t.eval(() => window.__lsBlocks.selected());
    assert(sel?.id && sel.shown, `${what}: still selected: ${JSON.stringify(sel)}`);
    const c = await lines(t, sel.id);
    assert(Math.abs(c.wrap - ((base.wrap || base.w) - f * (base.wrap || base.w))) < 1.6 + 1 / zoom, `${what}: width ${c.wrap}, want ${(1 - f) * (base.wrap || base.w)}`);
    await rules(t, what, base, c, { fixedEdge: at.includes('w') ? 'right' : 'left' });
    if (kind === 'twoLines' && at === 'e') assert(c.L.length >= 3 && c.L.filter((l) => !l.soft).length === 2 && !c.L[0].soft && c.L[0].text === 'Seen on the round:', `${what}: the long line wraps, the short one stays: ${JSON.stringify(c.L.map((l) => [l.text, l.soft]))}`);
    if (at === 'e') assert(c.L.length > base.L.length && c.h > base.h + 2, `${what}: it wrapped and grew: ${base.L.length} -> ${c.L.length}`);
    // Save and reopen: the same rows
    if (at === 'e' || at === 'w') {
      const out = TMP + `p320_${kind}.pdf`;
      await t.save(out);
      const rows = [...execFileSync('pdftotext', ['-bbox-layout', out, '-'], { encoding: 'utf8' }).matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)].map((m) => ({ x: +m[1], y: (+m[2] + +m[4]) / 2, r: +m[3], w: m[5] }));
      for (const l of c.L) {
        const w0 = l.text.trim().split(/\s+/)[0];
        if (!w0) continue;
        const hit = rows.find((r) => r.w === w0.replace(/&/g, '&amp;') && Math.abs(r.x - l.x) < 1.2 && Math.abs(r.y - (l.base - 4)) < 6);
        assert(hit, `${what}: saved: the line "${l.text.slice(0, 24)}" isn't at ${l.x.toFixed(1)},${l.base.toFixed(1)}: ${JSON.stringify(rows.filter((r) => r.w === w0))}`);
      }
    }
    // wider again by as much: the lines as they were, where they were
    H = await checkHandles(t, `${what} again`, '.bm-sel .tb-h');
    await drag(H[at], -inward * (f * room + 0.6 * zoom));
    const d = await lines(t, (await t.eval(() => window.__lsBlocks.selected())).id);
    assert(JSON.stringify(d.L.map((l) => [l.text, l.soft])) === JSON.stringify(base.L.map((l) => [l.text, l.soft])), `${what}: wider again: ${JSON.stringify([base.L.map((l) => l.text), d.L.map((l) => l.text)])}`);
    // (a wrapped line's own gap goes with its line start once a narrower width was committed, the
    // markers' rule: from there on the lines are that much nearer; every other line where it was)
    let lost = 0;
    d.L.forEach((l, i) => {
      if (i && base.L[i - 1].soft && Math.abs(base.L[i].gap - l.gap) > 1e-6) lost += base.L[i].gap - l.gap;
      assert(Math.abs(l.base - base.L[i].base + lost) < 0.05 && Math.abs(l.x - base.L[i].x) < 1.2, `${what}: wider again: line ${i + 1} at ${l.x},${l.base}, was ${base.L[i].x},${base.L[i].base} (${lost} of gaps)`);
      if (i && !base.L[i - 1].soft) assert(Math.abs(l.gap - base.L[i].gap) < 1e-6, `${what}: wider again: hard line ${i + 1} lost its gap`);
    });
    sides++;
    await undoAll();
  }
  // narrower and back again within one drag: every line where it was, gaps and all
  if (kind !== 'typed') {
    await pick();
    H = await checkHandles(t, `${tag} there and back`, '.bm-sel .tb-h');
    await t.win.mouse.move(H.e.x, H.e.y);
    await t.win.mouse.down();
    await t.win.mouse.move(H.e.x - 0.35 * room, H.e.y, { steps: 5 });
    await t.win.waitForTimeout(300);
    await t.win.mouse.move(H.e.x + 1.2 * zoom, H.e.y, { steps: 5 });
    await t.win.waitForTimeout(100);
    await t.win.mouse.up();
    await t.idle(200);
    const c = await lines(t, (await t.eval(() => window.__lsBlocks.selected())).id);
    assert(c.L.length === base.L.length && c.L.every((l, i) => l.text === base.L[i].text && Math.abs(l.base - base.L[i].base) < 0.05 && Math.abs(l.gap - base.L[i].gap) < 1e-6), `${tag} there and back in one drag: ${JSON.stringify(c.L.map((l) => [l.text.slice(0, 12), l.base, l.gap]))}`);
    await undoAll();
  }
  // released before the text is read (a slow match): it lands all the same
  if (kind !== 'typed') {
    await t.eval(() => (window.__ls.textMatchDelay = 900));
    await pick();
    H = await checkHandles(t, `${tag} slow`, '.bm-sel .tb-h');
    await t.win.mouse.move(H.e.x, H.e.y);
    await t.win.mouse.down();
    await t.win.mouse.move(H.e.x - 0.3 * room, H.e.y, { steps: 4 });
    await t.win.mouse.up();
    await t.win.waitForFunction((u0) => window.__ls.history.undoStack.length > u0, u0, { timeout: 8000 });
    await t.eval(() => (window.__ls.textMatchDelay = 0));
    await t.idle(300);
    const o = await t.eval(() => window.__ls.doc.pages[0].objects.find((x) => x.kind === 'text')?.id);
    const c = await lines(t, o);
    await rules(t, `${tag} slow`, base, c, { fixedEdge: 'left' });
    assert(c.L.length > base.L.length, `${tag} slow: it wrapped`);
    await undoAll();
  }

  // ----- open
  const first = kind === 'typed' ? { x: b.x + 4, y: b.y + 7 } : { x: b.x + 4, y: b.y + 6 };
  const open = async () => {
    await center();
    await t.idle(120);
    await t.click(0, first.x, first.y);
    await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 8000 });
    await t.idle(150);
  };
  const caretAt = (t) => t.eval(() => { const s = getSelection(), ed = document.querySelector('.text-editor'), off = (n, o) => { const r = document.createRange(); r.selectNodeContents(ed); r.setEnd(n, o); return r.toString().length; }; return ed.contains(s.anchorNode) && document.activeElement === ed ? [off(s.anchorNode, s.anchorOffset), off(s.focusNode, s.focusOffset)] : null; });
  const setSel = (t, a, z) => t.eval(([a, z]) => { const ed = document.querySelector('.text-editor'), w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); let n = 0, A, Z; for (let x = w.nextNode(); x; x = w.nextNode()) { if (!A && a <= n + x.data.length) A = [x, a - n]; if (!Z && z <= n + x.data.length) Z = [x, z - n]; n += x.data.length; } getSelection().setBaseAndExtent(...A, ...Z); }, [a, z]);
  for (const [at, f, sel] of [['e', 0.35, [3, 3]], ['w', 0.3, [2, 9]], ['sw', 0.25, [5, 5]], ['ne', 0.4, [1, 6]]]) {
    const what = `${tag} open ${at}`;
    await open();
    const a = await openNow(t);
    let E = await checkHandles(t, what, '.text-box .tb-h');
    if (process.env.R_SHOTS && kind === 'mixedBody' && at === 'e') await t.win.screenshot({ path: process.env.R_SHOTS + '9-editor-handles.png' });
    await setSel(t, ...sel);
    // a click on a handle, and Escape mid-drag: nothing changes, the editor stays open
    await t.win.mouse.click(E[at].x, E[at].y);
    await drag(E[at], at.includes('w') ? 40 : -40, { end: 'Escape' });
    assert(await t.eval(() => window.__ls.editor.isOpen), `${what}: Escape mid-drag keeps the editor open`);
    let n = await openNow(t);
    assert(JSON.stringify(n) === JSON.stringify(a), `${what}: a click and an Escape changed it: ${JSON.stringify([a, n]).slice(0, 500)}`);
    assert(JSON.stringify(await caretAt(t)) === JSON.stringify(sel), `${what}: the selection after a click and an Escape: ${JSON.stringify(await caretAt(t))}`);
    const w0 = (a.wrap || a.w), inward = at.includes('w') ? 1 : -1;
    await drag(E[at], inward * f * w0 * zoom);
    n = await openNow(t);
    assert(await t.eval(() => window.__ls.editor.isOpen), `${what}: the editor stays open`);
    assert(JSON.stringify(await caretAt(t)) === JSON.stringify(sel), `${what}: the selection stays: ${JSON.stringify(await caretAt(t))} want ${sel}`);
    assert(Math.abs(n.wrap - (1 - f) * w0) < 1.6 + 1 / zoom, `${what}: width ${n.wrap}, want ${(1 - f) * w0}`);
    await rules(t, what, a, n, { fixedEdge: at.includes('w') ? 'right' : 'left' });
    await shownIs(t, what);
    if (at === 'e') assert(n.L.length > a.L.length, `${what}: it wrapped`);
    E = await checkHandles(t, `${what} after`, '.text-box .tb-h');
    // typing goes on
    await t.type('Zz');
    const typed = await t.eval(() => document.querySelector('.text-editor').textContent);
    assert(typed.slice(sel[0], sel[0] + 2) === 'Zz', `${what}: typing goes on at the caret: ${JSON.stringify(typed.slice(0, 24))}`);
    await shownIs(t, `${what} typed`);
    n = await openNow(t);
    if (at === 'ne') {
      // Cancel puts both back
      await t.win.click('#panel [data-pcmd=textCancel]');
      await t.idle(200);
      assert(JSON.stringify(await pageState(t, 0)) === s0, `${what}: Cancel put text and width back`);
      continue;
    }
    await t.key('Escape');
    await t.idle(200);
    assert((await t.eval(() => window.__ls.history.undoStack.length)) === u0 + 1, `${what}: text and width are one undo step`);
    const id = await t.eval(() => window.__ls.doc.pages[0].objects.find((o) => o.kind === 'text').id), c = await lines(t, id);
    assert(Math.abs(c.wrap - n.wrap) < 0.01 && JSON.stringify(c.L.map((l) => [l.text, l.soft, +l.base.toFixed(2)])) === JSON.stringify(n.L.map((l) => [l.text, l.soft, +l.base.toFixed(2)])), `${what}: committed as it was shown`);
    // opened again, wider: it unwraps
    if (at === 'e') {
      await open();
      E = await checkHandles(t, `${what} reopened`, '.text-box .tb-h');
      await drag(E.e, f * w0 * zoom + 22 * zoom);
      const r = await openNow(t);
      if (kind === 'twoLines') assert(r.L.length === 2 && !r.L.some((l) => l.soft) && r.L[0].text.replace('Zz', '') === a.L[0].text && r.L[1].text === a.L[1].text, `${what}: one hard line each again: ${JSON.stringify(r.L.map((l) => [l.text, l.soft]))}`);
      assert(r.L.length <= a.L.length, `${what}: wider again: ${a.L.length} lines, now ${r.L.length}`);
      await shownIs(t, `${what} wider again`);
      await t.key('Escape');
      await t.idle(150);
    }
    await undoAll();
  }

  // ----- the green lines: the dragged edge's, snapped near something, not with Control
  await t.eval(() => window.__lsGuides.set(true));
  const right = b.x + b.w, aim = right - 0.3 * b.w;
  await t.eval(async ([x]) => { const c = document.createElement('canvas'); c.width = c.height = 8; c.getContext('2d').fillRect(0, 0, 8, 8); const p = window.__ls.doc.pages[0]; p.objects = [...p.objects, { kind: 'image', id: 'edge', x, y: 600, w: 30, h: 8, rot: 0, opacity: 1, canvas: c }]; }, [aim - 30]);
  await pick();
  H = await checkHandles(t, `${tag} guides`, '.bm-sel .tb-h');
  const look = async () => {
    assert(!(await t.eval(() => window.__lsDragMove.last())), `${tag}: a resize, not a move`);
    await t.win.waitForFunction(() => window.__lsGuides.shown().some((l) => l.snapped), null, { timeout: 3000, polling: 60 }).catch(() => {}); // (the preview's frame, late in a hidden window)
    return t.eval(() => window.__lsGuides.shown());
  };
  const near = -(0.3 * b.w) * zoom + 3; // (3 px from the image's right edge)
  let g = await drag(H.e, near, { look, end: 'Escape' });
  const edge = (g || []).find((l) => l.side === 'r');
  assert(g?.length >= 4 && edge?.snapped, `${tag}: the dragged edge's line snapped: ${JSON.stringify((g || []).map((l) => [l.side, +l.at.toFixed(1), l.snapped]))}`);
  assert(g.every((l) => !l.snapped || l.side === 'r'), `${tag}: only the dragged edge is snapped`);
  if (!(await t.eval(() => window.__lsBlocks.selected()))) await pick();
  H = await checkHandles(t, `${tag} guides again`, '.bm-sel .tb-h');
  g = await drag(H.e, near, { look, ctrl: true, end: 'Escape' });
  assert(g?.length === 4 && !g.some((l) => l.snapped), `${tag}: with Control nothing is snapped`);
  assert(!(await t.eval(() => document.querySelector('.guides-layer'))), `${tag}: no lines left`);
  await t.eval(() => { const p = window.__ls.doc.pages[0]; p.objects = p.objects.filter((o) => o.id !== 'edge'); });
  const errs = t.errors();
  await t.close();
  assert(!errs.length, `${tag}: console errors: ${errs.join('\n')}`);
  console.log(`ok ${tag} (${sides} sides)`);
}
