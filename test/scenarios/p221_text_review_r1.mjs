// Review round 1 regressions. Two quick clicks on one loading paragraph open
// it once; a second paragraph clicked while the first loads takes the typed
// keys and the first opens nothing; a tool change cancels a loading click;
// closing after only a typing-style toggle leaves page and history exactly as
// they were; the original page stays pixel-identical outside an edit. A list
// item with its marker inline is its own paragraph; a two-line justified
// paragraph stays justified; tabs, a first word at 40 pt and a raised
// footnote mark lay out where the editor showed them, and the mark is erased
// with its line; rich copy keeps blank lines; text grown past the bottom
// edge is flagged in the editor and on save, and the file keeps every word.
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { assert, FIX, truth, shown, select, commitSame, objLines, snapPage, diffPage, historyState, editArea } from './lib_reflow.mjs';

const P = 5; // the fixture's page 6
const objs = (t, p = P) => t.eval((p) => window.__ls.doc.pages[p].objects.map((o) => ({ id: o.id, text: o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('|') })), p);
const go = (t, p, y) => t.eval(([p, y]) => { window.__ls.features.scrollToPage(window.__ls.doc.pages[p], false); const c = window.__ls.toClient(p, 0, y); document.getElementById('viewport').scrollBy(0, c.y - 400); }, [p, y]);

export default async ({ launch }) => {
  const T = (await truth()).p6, R = (await truth()).p1;
  const Y = (y) => 792 - y;
  let t = await launch(FIX);
  await t.tool('text');

  // --- B1: two clicks on one loading paragraph: one object, the keys once ---
  await go(t, 0, Y(R.ragged[1].y));
  await t.eval(() => (window.__ls.textDelay = 700));
  for (const x of [115, 130]) { const c = await t.pt(0, x, Y(R.ragged[1].y)); await t.win.mouse.click(c.x, c.y); }
  await t.win.keyboard.type('DOUBLE');
  await t.idle();
  await t.eval(() => (window.__ls.textDelay = 0));
  await t.key('Escape');
  let o = await objs(t, 0);
  assert(o.length === 1 && o[0].text.split('DOUBLE').length === 2, 'one object, the token once: ' + JSON.stringify(o));
  await t.key('Meta+z');
  assert((await objs(t, 0)).length === 0, 'one undo step');

  // the same without a delay, on a page nobody has read yet (two model reads race)
  const L = (await truth()).p2.long;
  await go(t, 1, Y(L[2].y));
  for (const x of [115, 130]) { const c = await t.pt(1, x, Y(L[2].y)); await t.win.mouse.click(c.x, c.y); }
  await t.win.keyboard.type('TWICE');
  await t.idle();
  await t.key('Escape');
  o = await objs(t, 1);
  assert(o.length === 1 && o[0].text.split('TWICE').length === 2, 'cold page: one object, the token once: ' + JSON.stringify(o.map((x) => x.text.slice(0, 40))));

  // two reads of a page's text while it loads give the same lines (one identity per line)
  const same = await t.eval(async () => {
    const { textModelFor } = await import('./js/textmodel.js');
    const a = window.__ls, p = a.doc.pages[2];
    const [m1, m2] = await Promise.all([textModelFor(a, p), textModelFor(a, p)]);
    return m1 === m2 && m1.lines.length > 0;
  });
  assert(same, 'concurrent reads share one model');

  // --- B2: A then B while loading: B gets the keys, A nothing; the page untouched outside B ---
  await snapPage(t, 0);
  const h0 = await historyState(t);
  await t.eval(() => (window.__ls.textDelay = 700));
  for (const y of [Y(R.ragged[1].y), Y(R.over[1].y)]) { const c = await t.pt(0, 115, y); await t.win.mouse.click(c.x, c.y); }
  await t.win.keyboard.type('TARGET-B');
  await t.idle();
  await t.eval(() => (window.__ls.textDelay = 0));
  const sb = await shown(t);
  assert(sb && sb.lines.map((l) => l.text).join('').includes('TARGET-B') && sb.lines.some((l) => /footer/.test(l.text)), 'B has the keys: ' + JSON.stringify(sb?.lines));
  const idB = await t.eval(() => window.__ls.editor.active.obj.id);
  await t.key('Escape');
  o = await objs(t, 0);
  assert(o.length === 1 && o[0].id === idB, 'A opened nothing: ' + JSON.stringify(o));
  let d = await diffPage(t, 0, 'orig', await editArea(t, 0, idB));
  assert(d.n === 0, 'the page is unchanged outside B: ' + JSON.stringify(d));
  await t.key('Meta+z');
  d = await diffPage(t, 0);
  assert(d.n === 0 && JSON.parse(await historyState(t))[0] === JSON.parse(h0)[0], 'undo: pixels and history as before: ' + JSON.stringify(d));

  // --- minor: a tool change cancels a loading click ---
  await t.eval(() => (window.__ls.textDelay = 700));
  { const c = await t.pt(0, 115, Y(R.ragged[2].y)); await t.win.mouse.click(c.x, c.y); }
  await t.tool('move');
  await t.idle();
  await t.eval(() => (window.__ls.textDelay = 0));
  assert(!(await t.eval(() => window.__ls.editor.isOpen)) && (await objs(t, 0)).length === 0 && (await t.eval(() => window.__ls.tool)) === 'move', 'no editor after the tool change');
  await t.tool('text');

  // --- M10: a typing-style toggle alone is no change ---
  await snapPage(t, 0);
  const h1 = await historyState(t);
  await t.click(0, 115, Y(R.ragged[1].y));
  await t.key('Meta+b');
  await t.key('Escape');
  assert((await diffPage(t, 0)).n === 0 && (await historyState(t)) === h1 && (await objs(t, 0)).length === 0, 'Cmd+B then Escape: page and history exactly as before');

  // (the page's lists and paragraphs stack in one column: one box since the big boxes; each
  // edit below is undone, so the next one finds the page as printed)
  const undo = async () => { await t.key('Meta+z'); assert((await objs(t, P)).length === 0, 'undone'); };
  // --- M3: a list item with an inline marker is its own paragraph ---
  await go(t, P, Y(T.bullets[1].y));
  await t.click(P, 115, Y(T.bullets[1].y));
  let s = await shown(t);
  const hardStart = (re) => { const k = s.lines.findIndex((l) => re.test(l.text)); return k === 0 || (k > 0 && !s.lines[k - 1].soft); };
  assert(s && s.lines[0].text.startsWith('• The first') && s.lines[0].soft && hardStart(/^• The second/) && hardStart(/^1\. Numbered/) && hardStart(/^2\. The second/), 'each list item is a paragraph of its own: ' + JSON.stringify(s?.lines));
  const n0 = s.lines.length;
  assert(await select(t, 'first bullet', 0), 'caret');
  await t.type('one two three four five six seven eight nine ten one two three four five six seven eight nine ten ');
  await t.idle(200);
  const { id: bid } = await commitSame(t, P, 'bullet item');
  const grown = await t.eval(async ([p, id]) => {
    const { layoutText } = await import('./js/render.js');
    const o = window.__ls.doc.pages[p].objects.find((x) => x.id === id), lay = layoutText(o);
    return { n: o.lines.length, lines: o.lines.map((l, k) => ({ text: l.runs.map((r) => r.text).join(''), y: lay.lines[k].baseline, x: lay.lines[k].x })) };
  }, [P, bid]);
  const sec = grown.lines.find((l) => /^• The second/.test(l.text));
  assert(grown.n > n0 && Math.abs(sec.x - T.bullets[2].x) < 0.5 && sec.y > Y(T.bullets[2].y) + 10, 'the item grew, the second one moved down whole: ' + JSON.stringify([grown.n, n0, sec]));
  await undo();

  // --- M4: two-line justified ---
  await t.click(P, 115, Y(T.two[1].y));
  s = await shown(t);
  const k2 = s.lines.findIndex((l) => l.text.startsWith(T.two[0].text.slice(0, 12)));
  const justLine = () => t.eval((k) => { const a = window.__ls.editor.active; return a.obj.align === 'justify' || !!a.obj.lines[k].just; }, k2);
  assert(k2 >= 0 && s.lines[k2].soft && !s.lines[k2 + 1].soft && (await justLine()), 'two-line paragraph opens justified: ' + JSON.stringify(s));
  assert(await select(t, 'first one', 0), 'caret');
  await t.type('actual ');
  const { id: two } = await commitSame(t, P, 'two-line justified');
  const e2 = await t.eval(async ([p, id]) => {
    const { layoutText } = await import('./js/render.js');
    const ob = window.__ls.doc.pages[p].objects.find((x) => x.id === id);
    return { wrap: ob.wrap, lines: layoutText(ob).lines.map((l, k) => ({ right: l.x + l.width, soft: !!l.soft, just: ob.align === 'justify' || !!ob.lines[k].just, inset: ob.lines[k].inset || 0, text: l.runs.map((r) => r.text).join('') })) };
  }, [P, two]);
  const e2j = e2.lines.filter((l, k) => l.soft && l.just && /^Two lines|actual|justified/.test(l.text));
  assert(e2j.length && e2j.every((l) => Math.abs(l.right - 72 - e2.wrap + l.inset) < 0.6), 'still justified: ' + JSON.stringify(e2));
  await undo();

  // --- M8: a raised footnote mark ---
  await t.click(P, 115, Y(T.sup[0].y));
  s = await shown(t);
  assert(s && s.lines.map((l) => l.text).join('').includes('statement1'), 'the mark is in its line: ' + JSON.stringify(s?.lines));
  const rise = await t.eval(() => window.__ls.editor.parse().flatMap((l) => l.runs).find((r) => r.text.trim() === '1')?.style.rise);
  assert(rise > 3 && rise < 5, 'as a raised run: ' + rise);
  assert(await select(t, 'The resident', 0), 'caret');
  await t.type('After a short delay, ');
  const { id: supId } = await commitSame(t, P, 'raised mark');
  const leftover = await t.eval(async ([p, m]) => {
    const { renderComposite } = await import('./js/render.js');
    const c = await renderComposite(window.__ls.doc.pages[p], 2, { objects: false });
    const dd = c.getContext('2d').getImageData((m.x - 1) * 2, (792 - m.y - 7) * 2, 8 * 2, 9 * 2).data;
    let n = 0;
    for (let i = 0; i < dd.length; i += 4) if (dd[i] + dd[i + 1] + dd[i + 2] < 500) n++;
    return n;
  }, [P, T.mark]);
  assert(leftover === 0, 'nothing of the old mark is left on the page: ' + leftover);

  // --- M5: a pasted tab and spaces; M6: the first word at 40 pt ---
  await t.click(P, 115, Y(T.sup[1].y + 14));
  await select(t, 'After', 0);
  await t.eval(() => { window.__ls.testClip = { text: 'second\tcolumn  two    words\n' }; window.__ls.editor.active.el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true })); });
  await commitSame(t, P, 'tab and spaces');
  await t.click(P, 115, Y(T.sup[1].y + 14));
  assert(await select(t, 'second'), 'select the first word');
  await t.eval(() => { const f = document.querySelector('#panel [data-t=size]'); f.focus(); f.value = '40'; f.dispatchEvent(new Event('change', { bubbles: true })); });
  await commitSame(t, P, 'first word at 40 pt');

  // --- M7: rich copy keeps a blank line ---
  await t.click(P, 115, Y(T.numbered[1].y));
  await select(t, '1. Numbered', 0);
  await t.eval(() => document.execCommand('insertText', false, 'Alpha\n\nOmega\n'));
  await select(t, 'Alpha\n\nOmega');
  if (!(await t.eval(() => getSelection().toString().includes('Omega')))) await t.eval(() => { const ed = document.querySelector('.text-editor'); const r = document.createRange(); r.setStart(ed.children[0], 0); r.setEnd(ed.children[2], ed.children[2].childNodes.length); getSelection().removeAllRanges(); getSelection().addRange(r); });
  await t.eval(() => document.activeElement.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true })));
  await t.key('Escape');
  await t.click(P, 115, Y(T.two[0].y));
  await select(t, 'Two lines', 0);
  await t.eval(() => document.activeElement.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true })));
  s = await shown(t);
  const txt = s.lines.map((l) => l.text);
  const ai = txt.findIndex((x) => x.startsWith('Alpha'));
  assert(ai >= 0 && txt[ai + 1] === '' && txt[ai + 2].startsWith('Omega'), 'the blank line came along: ' + JSON.stringify(txt.slice(0, 4)));
  await t.key('Escape');

  // --- M9: grown past the bottom edge ---
  await go(t, P, Y(T.bottom[0].y));
  await t.click(P, 115, Y(T.bottom[0].y));
  assert(await select(t, 'the edge.', 9), 'caret at the end');
  const words = Array.from({ length: 22 }, (_, i) => `W${i}ORD`).join(' ');
  await t.type(' ' + words);
  await t.idle(200);
  assert(await t.eval(() => window.__ls.editor.active.el.classList.contains('offpage') && !!document.querySelector('#panel [data-offpage]')), 'flagged in the editor and the panel');
  await t.key('Escape');
  // (text past the edge isn't committed: p404. An object that is there anyway, as an older session's, is saved whole)
  assert(await t.eval(() => window.__ls.editor.isOpen), 'refused: the editor stays open');
  await t.eval(() => (window.__ls.editor.active.page.height += 400));
  await t.key('Escape');
  await t.eval((i) => (window.__ls.doc.pages[i].height -= 400), P);
  assert(await t.eval(() => !window.__ls.editor.isOpen), 'committed on a page that holds it');
  const pdf = TMP + 'p221.pdf';
  const warnings = await t.eval((p) => window.__ls.writeDoc(p), pdf);
  assert(warnings.some((w) => /past the edge of page 6/.test(w)), 'the save warns: ' + JSON.stringify(warnings));
  // (every character of page 6, off the page's box too, through its fonts' ToUnicode:
  // the text is real text in an embedded font now, glyph codes in the content; integ)
  const py = new URL('../.venv/bin/python', import.meta.url).pathname;
  const text = execFileSync(py, ['-c', "import sys,pdfplumber\nwith pdfplumber.open(sys.argv[1]) as pdf: print(''.join(c['text'] for c in pdf.pages[5].chars))", pdf], { encoding: 'utf8' });
  const missing = words.split(' ').filter((w) => !text.includes(w));
  assert(!missing.length, 'the file keeps every word, also past the edge: missing ' + missing.join(' '));
  await t.close();

  // --- minor: resting briefly and leaving warms nothing ---
  t = await launch(FIX);
  // (the hover's own warm-up: Show Editable Boxes, w4-h, reads every page in view by design)
  const boxesOn = await t.eval(() => window.__lsEditBoxes?.on());
  if (boxesOn) await t.eval(() => window.__ls.run('editboxes.toggle'));
  await t.tool('text');
  await go(t, P, 300);
  await t.move(P, 115, 300);
  await t.eval(() => document.getElementById('viewport').dispatchEvent(new PointerEvent('pointerleave')));
  await t.win.waitForTimeout(400);
  const passed = await t.eval((p) => !!window.__ls.doc.pages[p]._textModel, P);
  if (boxesOn) await t.eval(() => window.__ls.run('editboxes.toggle'));
  assert(!passed, 'no model for a page the pointer only passed over');
  console.log(t.errors().join('\n'));
  await t.close();
};
