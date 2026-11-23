// The text editor's selection by the pointer and the keys, the rules beside p384's drags:
// 1 a click's caret is between the two glyphs nearest it
// 2 double and triple clicks, held and dragged out of the box; Shift-click, Shift-drag out, Shift-arrows, Command-A
// 3 a press on selected text, dragged out: a new selection from the press; held first, the text's own drag
// 4 held past an edge (the browser scrolls there), over a panel field, out of the box and back in: what shows
//   while held is what the release keeps; the document and the focus stay
// 5 a press on the box's outline is a press in its text: the editor stays open (no commit and reopening)
// 6 a blank line, a recognized scan, turned text, a turned page
import { makeFile, openAt, zoomTo, layout, caretFor, selected, collapse, drag, assert } from './lib_editsel.mjs';
import { boxesOf, showPage } from './lib_editboxes.mjs';

const pause = (t, ms = 600) => t.win.waitForTimeout(ms); // (past the double-click time)
const eq = async (t, want, what) => { const S = await selected(t); assert(S.open && String(S.off) === String(want), `${what}: ${S.open ? S.off : 'closed'}, want ${want} (${S.text})`); };
const sorted = (...a) => a.sort((x, y) => x - y);

export default async ({ launch }) => {
  const { file, blocks } = await makeFile('p385');
  let t = await launch(file);
  const m = t.win.mouse, kb = t.win.keyboard;
  await t.tool('text');
  await zoomTo(t, 1.89);
  await openAt(t, blocks.ten);
  const scroll = await t.eval(() => { const v = document.getElementById('viewport'); return [v.scrollLeft, v.scrollTop]; });
  const home = () => t.eval((s) => { const v = document.getElementById('viewport'); [v.scrollLeft, v.scrollTop] = s; }, scroll);
  const L = await layout(t), text = L.text;

  // 1
  let wrong = 0, n = 0;
  for (const l of [L.lines[0], L.lines[4], L.lines.at(-1)]) for (let x = Math.ceil(l.x0); x < l.x1; x += 3) {
    await m.click(x, Math.floor(l.y));
    const S = await selected(t), e = caretFor(L, x, Math.floor(l.y));
    n++;
    if (S.off[0] !== e || S.off[1] !== e) wrong++;
  }
  assert(!wrong, `1: ${wrong} of ${n} clicks put the caret elsewhere`);
  // at 100%, the box starting on a half pixel and on a whole one: every pixel of a line (Chromium's
  // own hit test rounds the box's place; on fdf4a16 the caret, or an end of a drag inside the text,
  // came out one character off where a glyph's middle is within half a pixel)
  for (const name of ['justified', 'kerned', 'ten', 'matched']) {
    await t.eval(() => window.__ls.editor.isOpen && window.__ls.commitText());
    await zoomTo(t, 1);
    await openAt(t, blocks[name]);
    for (const half of [false, true]) {
      const x0 = (await layout(t)).lines[0].x0 % 1;
      if ((x0 === 0.5) !== half) await t.eval(() => { const p = document.getElementById('pages'); p.style.paddingLeft = p.style.paddingLeft ? '' : '33px'; });
      const J = await layout(t), l = J.lines[0], y = Math.floor(l.y), bad = [];
      assert((l.x0 % 1 === 0.5) === half, `1 ${name}: the box starts at ${l.x0}`);
      for (let x = Math.ceil(l.x0); x < l.x1; x++) {
        await m.click(x, y);
        await t.win.waitForTimeout(5);
        const S = await selected(t), e = caretFor(J, x, y);
        if (String(S.off) !== String([e, e])) bad.push(`click ${x}: ${S.off}, want ${e}`);
        const x2 = Math.ceil(l.x0) + (((x - Math.ceil(l.x0)) * 7 + 31) % Math.floor(l.x1 - l.x0 - 1));
        if (Math.abs(x2 - x) < 8) continue;
        await collapse(t);
        await drag(t, [x, y], [x2, y], 2);
        const D = await selected(t), w = sorted(e, caretFor(J, x2, y));
        if (String(D.off) !== String(w)) bad.push(`drag ${x} to ${x2}: ${D.off}, want ${w}`);
      }
      assert(!bad.length, `1 ${name} at 100%, ${half ? 'half' : 'whole'} pixel: ${bad.length} wrong: ${bad.slice(0, 5).join('; ')}`);
    }
  }
  await t.eval(() => window.__ls.editor.isOpen && window.__ls.commitText());
  await t.eval(() => document.getElementById('pages').removeAttribute('style'));
  await zoomTo(t, 1.89);
  await openAt(t, blocks.ten);
  await t.eval((s) => { const v = document.getElementById('viewport'); [v.scrollLeft, v.scrollTop] = s; }, scroll);
  assert(JSON.stringify((await layout(t)).lines[0]) === JSON.stringify(L.lines[0]), '1: the box is where it was');

  // 2 (in "path", the second line's second word)
  const w = L.lines[1], at = text.indexOf('path'), g = w.g[at - w.start + 1], X = Math.floor((g.l + g.r) / 2), Y = Math.floor(w.y);
  const fresh = async () => { await pause(t); await home(); await collapse(t); };
  await fresh();
  await m.dblclick(X, Y);
  await eq(t, [at, at + 4], '2 double click');
  for (const steps of [1, 4]) {
    await fresh();
    await drag(t, [X, Y], [L.el.l - 40, Y], steps, { count: 2 });
    await eq(t, [w.start, at + 4], `2 double click dragged out left, ${steps}`);
    await fresh();
    await drag(t, [X, Y], [L.el.r + 40, Y], steps, { count: 2 });
    await eq(t, [at, w.end], `2 double click dragged out right, ${steps}`);
    await fresh();
    await drag(t, [X, Y], [X, L.el.b + 30], steps, { count: 2 });
    await eq(t, [at, L.n], `2 double click dragged out below, ${steps}`);
  }
  await fresh();
  await drag(t, [X, Y], [X, Y], 1, { count: 3 });
  await eq(t, [0, L.n], '2 triple click (one paragraph)');
  await fresh();
  await drag(t, [X, Y], [L.el.l - 40, L.el.t - 30], 3, { count: 3 });
  await eq(t, [0, L.n], '2 triple click dragged out');
  await fresh();
  const c = (x, y) => caretFor(L, x, y);
  await m.click(X, Y);
  await kb.down('Shift');
  await m.click(X + 60, Math.floor(L.lines[2].y));
  await kb.up('Shift');
  await eq(t, [c(X, Y), c(X + 60, L.lines[2].y)], '2 Shift-click');
  await fresh();
  await m.click(X, Y);
  await pause(t);
  await kb.down('Shift');
  await drag(t, [X + 60, L.lines[2].y], [L.el.r + 30, L.lines[2].y], 3);
  await kb.up('Shift');
  await eq(t, [c(X, Y), L.lines[2].end], '2 Shift-drag out right');
  await fresh();
  await drag(t, [X, Y], [L.el.l - 30, Y], 2);
  await t.key('Shift+ArrowRight');
  await eq(t, [w.start + 1, c(X, Y)], '2 Shift-arrow moves the end the drag left');
  await t.key('Meta+a');
  await eq(t, [0, L.n], '2 Command-A');

  // 3
  const all = () => t.eval(() => getSelection().selectAllChildren(document.querySelector('.text-editor')));
  for (const steps of [1, 3]) {
    await fresh();
    await all();
    await drag(t, [X, Y], [L.el.l - 40, Y], steps);
    await eq(t, [w.start, c(X, Y)], `3 press on selected text, dragged out, ${steps}`);
  }
  await fresh();
  await all();
  await m.move(X, Y);
  await m.down();
  await t.win.waitForTimeout(400);
  await m.move(X - 6, Y);
  await m.move(L.el.l - 40, Y, { steps: 3 });
  await m.up();
  await pause(t, 150);
  assert((await t.editorText()).join('') === text, '3 selected text held and dragged off the box: the text is unchanged');
  await eq(t, [0, L.n], '3 and stays selected');

  // 4
  for (const [what, to] of [
    ['above', [X + 10, L.el.t - 14]], ['below', [X - 10, L.el.b + 14]], ['the toolbar', [X, 10]],
    ['a panel field', await t.eval(() => { const r = document.querySelector('#panel input[type=number]').getBoundingClientRect(); return [(r.left + r.right) / 2, (r.top + r.bottom) / 2]; })],
    ['off the window', [-30, Y]],
  ]) for (const steps of [1, 3, 20]) {
    await fresh();
    await m.move(X, Y);
    await m.down();
    await m.move(...to, { steps });
    await t.win.waitForTimeout(300);
    const held = (await selected(t)).off;
    await m.up();
    await t.win.waitForTimeout(40);
    const S = await selected(t);
    assert(String(held) === String(S.off), `4 ${what}, ${steps}: held ${held}, released ${S.off}`);
    await eq(t, sorted(c(X, Y), c(...to)), `4 ${what}, ${steps}`);
    assert(await t.eval(() => document.activeElement.className.includes('text-editor')), `4 ${what}: the editor has the keys`);
  }
  await fresh();
  await m.move(X, Y);
  await m.down();
  await m.move(L.el.l - 30, Y);
  await m.move(X + 20, Y);
  await m.move(X + 50, Y + 2, { steps: 3 });
  await t.win.waitForTimeout(40);
  await m.up();
  await eq(t, [c(X, Y), c(X + 50, Y + 2)], '4 out of the box and back in');
  assert((await t.editorText()).join('') === text, '4: the text is unchanged');

  // 5
  const before = await t.eval(() => { window.__el = document.querySelector('.text-editor'); return window.__ls.history.stateId; });
  for (const [what, p, e] of [['left', [L.el.l - 2, Y], w.start], ['right', [L.el.r + 2, Y], w.end], ['top', [X, L.el.t - 2], c(X, L.el.t - 2)], ['bottom', [L.lines.at(-1).x0 + 4, L.el.b + 2], c(L.lines.at(-1).x0 + 4, L.el.b + 2)]]) {
    await fresh();
    await m.click(...p.map(Math.floor));
    await eq(t, [e, e], `5 press on the outline, ${what}`);
  }
  await fresh();
  await m.click(X, Y);
  await pause(t);
  await kb.down('Shift');
  await m.click(Math.floor(L.el.l - 2), Y);
  await kb.up('Shift');
  await eq(t, [w.start, c(X, Y)], '5 Shift-press on the outline');
  assert(await t.eval((b) => window.__el === document.querySelector('.text-editor') && window.__ls.history.stateId === b, before), '5: the same editor, no checkpoint');
  await pause(t);
  await m.click(L.el.l - 2, L.el.t - 40);
  assert(!(await t.eval(() => window.__el.isConnected)), '5: a press well off the box closes it as before');
  let errs = t.errors();

  // 6 a blank line: beside it is on it
  await t.eval(() => window.__ls.editor.isOpen && window.__ls.commitText());
  await openAt(t, blocks.caps);
  await t.eval(() => { const e = window.__ls.editor, b = e.active.el.children[0]; getSelection().collapse(b.firstChild.firstChild, 10); });
  await t.key('Enter');
  const blank = await t.eval(() => { const e = window.__ls.editor, q = [...e.active.el.children].map((x) => x.getBoundingClientRect()), b = q[1]; const p = e.pointAt(b.left - 30, (b.top + b.bottom) / 2); return { text: e.active.el.children[1].textContent, inside: e.active.el.children[1].contains(p.node) }; });
  assert(blank.text === '' && blank.inside, `6: beside a blank line is that line: ${JSON.stringify(blank)}`);
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));

  // a recognized scan
  t = await launch('test/fixtures/scanned.pdf');
  await t.eval(async () => (await window.__lsOcr.start(window.__ls.doc.pages)).promise);
  await t.tool('text');
  await zoomTo(t, 0.9);
  const B = (await boxesOf(t, 0)).filter((b) => b.kind === 'text').sort((a, b) => b.h - a.h)[0];
  await t.click(0, B.x + B.w * 0.3, B.y + 6);
  const S = await layout(t);
  const scr = await t.eval(() => { const v = document.getElementById('viewport'); return [v.scrollLeft, v.scrollTop]; });
  for (const i of [0, S.lines.length - 1]) for (const steps of [1, 3]) {
    await pause(t, 100);
    await t.eval((s) => { const v = document.getElementById('viewport'); [v.scrollLeft, v.scrollTop] = s; }, scr);
    const l = S.lines[i], y = Math.floor(l.y);
    if (y > 860) continue;
    await collapse(t);
    await drag(t, [l.x1 - 1, y], [l.x0 - 60, y], steps);
    await eq(t, [l.start, caretFor(S, Math.floor(l.x1 - 1), y)], `6 scan line ${i + 1} right to left, ${steps}`);
    await collapse(t);
    await drag(t, [l.x0 + 1, y], [S.el.r + 60, y], steps);
    await eq(t, [caretFor(S, Math.floor(l.x0 + 1), y), l.end], `6 scan line ${i + 1} left to right, ${steps}`);
  }
  await t.close();

  // turned text (12 and 90 degrees), and the same file's page turned: along the text, past both ends
  t = await launch('test/fixtures/text_rotated.pdf');
  await t.tool('text');
  for (const turn of [0, 90]) {
    if (turn) await t.eval(() => window.__ls.run('rotatePage')), await t.idle();
    await showPage(t, 0);
    for (const s of ['Rotate original', 'Sideways label', 'Plain upright']) {
      await t.eval(() => window.__ls.editor.isOpen && window.__ls.commitText());
      const p = await t.eval(async (s) => { const l = window.__ls.doc.pages[0]._textModel.lines.find((l) => l.text.startsWith(s)), c = Math.cos(l.angle || 0), q = Math.sin(l.angle || 0), u = l.x + l.w / 2, v = (l.top + l.bottom) / 2; return [u * c - v * q, u * q + v * c]; }, s);
      await t.click(0, ...p);
      assert(await t.eval(() => window.__ls.editor.isOpen), `6 ${s} opens`);
      const E = await t.eval(() => { const el = document.querySelector('.text-editor'), w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange(), o = []; for (let n = w.nextNode(); n; n = w.nextNode()) for (let i = 0; i < n.data.length; i++) { r.setStart(n, i), r.setEnd(n, i + 1); const q = r.getBoundingClientRect(); o.push([(q.left + q.right) / 2, (q.top + q.bottom) / 2]); } return [o[0], o[4], o.at(-1), o.length]; });
      const [a, mid, z, N] = E, d = Math.hypot(z[0] - a[0], z[1] - a[1]), u = [(z[0] - a[0]) / d, (z[1] - a[1]) / d];
      for (const steps of [1, 3]) for (const [what, to, want] of [['past the end', [z[0] + u[0] * 60, z[1] + u[1] * 60], [1, N]], ['past the start', [a[0] - u[0] * 60, a[1] - u[1] * 60], [0, 1]]]) {
        await pause(t, 100);
        await collapse(t);
        await drag(t, mid, to, steps);
        const S = await selected(t);
        const ok = S.open && (what === 'past the end' ? S.off[1] === N && Math.abs(S.off[0] - 4.5) < 1 : S.off[0] === 0 && Math.abs(S.off[1] - 4.5) < 1);
        assert(ok, `6 ${s}, page turned ${turn}, ${what}, ${steps}: ${S.off} of ${N}`);
      }
    }
  }
  errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
