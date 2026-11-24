// Big edit boxes, mixed blocks: hard lines, blank-line gaps and a wrapped paragraph in one box
// (lib_layouts mixedBody, mixedList; p312 runs generated sessions on them). What the open
// editor shows is what a commit gives at every step, while:
// 1 a hard line above and one below the paragraph are edited (nothing else moves);
// 2 the hard line below is joined onto the paragraph (Backspace at its start), and words are
//   typed before it until its first word has been everywhere on a line, a wrap included (its
//   own blank line never comes back inside the paragraph); then it is split off again by
//   Enter; Undo all the way gives the lines back where they were;
// 3 the first hard line is joined the other way (the paragraph onto it) and back by Undo;
// 4 the panel redraws the editor (bold on a word) in the joined state.
import { assert } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';
import { allLayouts, makeFile } from './lib_layouts.mjs';
import { openLines, select, committed, editorText } from './lib_edit.mjs';

const same = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 0.05);
async function shownIsCommit(t, where) {
  const d = await t.eval(() => {
    const e = window.__ls.editor, pi = window.__ls.doc.pages.indexOf(e.active.page);
    return { shown: e.shownLines().map((l) => l.base), lines: e.previewLines().map((l) => ({ text: l.text, base: l.base, y: window.__ls.toClient(pi, l.x, l.base).y })).filter((l) => l.text.length) };
  });
  assert(d.shown.length === d.lines.length && d.shown.every((v, i) => Math.abs(v - d.lines[i].y) < 0.75), `${where}: shown ${d.shown.map((v) => v.toFixed(1))} vs the commit's ${d.lines.map((l) => l.y.toFixed(1))}: ${JSON.stringify(d.lines.map((l) => l.text))}`);
  return d.lines;
}

export default async ({ launch }) => {
  const all = await allLayouts();
  for (const [name, first, below] of [['mixedBody', 'Monday round', 'Seen by the office'], ['mixedList', null, '* check the weekly']]) {
    const want = all[name].map((l) => l[2]);
    const t = await launch(await makeFile(name, all[name]));
    await t.tool('text');
    const box = (await showPage(t, 0)).filter((b) => b.ids);
    assert(box.length === 1 && box[0].ids.length === want.length, `${name}: one box of ${want.length} lines: ${box.map((b) => b.ids.length)}`);
    const open = async () => {
      const [, x, b] = all[name][0];
      await t.click(0, x + 4, b - 3);
      assert(await t.eval(() => window.__ls.editor.isOpen), `${name}: opens`);
      return openLines(t);
    };
    const undo = async () => { await t.eval(() => window.__ls.run('undo')); await t.idle(80); assert((await t.eval(() => window.__ls.doc.pages[0].objects.length)) === 0, `${name}: undone`); await showPage(t, 0); };
    let L = await open();
    const L0 = await shownIsCommit(t, `${name}: opened`);
    assert(same(L0.map((l) => l.base), want), `${name}: opened at ${L0.map((l) => l.base)}`);
    // 1
    for (const k of [0, want.length - 1]) {
      await select(t, L[k].at + 1, L[k].at + 2);
      await t.type('e');
      await shownIsCommit(t, `${name}: 1, line ${k}`);
      await t.key('Escape');
      const c = await committed(t);
      assert(same(c.map((l) => l.base), want) && c.every((l, i) => i === k || l.text === L[i].text), `${name}: 1: a hard line's edit: ${JSON.stringify(c.map((l) => [l.text, l.base]))}`);
      await undo();
      L = await open();
    }
    // 2
    const text0 = await editorText(t), at = text0.indexOf(below);
    await select(t, at);
    // (the space above it goes first, then the break)
    await t.key('Backspace');
    assert((await editorText(t)) === text0, `${name}: 2: the first Backspace takes the space only`);
    await shownIsCommit(t, `${name}: 2, closed up`);
    await t.key('Backspace');
    let lines = await shownIsCommit(t, `${name}: 2, joined`);
    const word = first ? 'Seen' : 'check';
    let wrapped = 0, n = 0;
    // (the paragraph's full stop replaced by a space, then letters typed two characters before it)
    await select(t, at - 2, at - 1);
    await t.type(' ');
    await shownIsCommit(t, `${name}: 2, a space before it`);
    await select(t, at - 4);
    for (; n < 40; n++) {
      await t.type(n % 5 === 4 ? ' ' : 'n');
      lines = await shownIsCommit(t, `${name}: 2, ${n + 1} typed`);
      if (lines.some((l, i) => i && l.text.startsWith(first ? 'Seen' : '* check'))) wrapped++;
      // (inside the paragraph one spacing, its own)
      const k = lines.findIndex((l) => new RegExp(word).test(l.text));
      assert(k > 0 && lines[k].base - lines[k - 1].base < 1.2 * Math.max(14, L.length && want[2] - want[1]), `${name}: 2: "${lines[k]?.text}" ${lines[k]?.base - lines[k - 1]?.base} under the line above`);
    }
    assert(wrapped > 0, `${name}: 2: the joined words began a wrapped line in ${wrapped} steps`);
    console.log(`${name}: joined words at a wrap in ${wrapped} of ${n} steps`);
    // 4
    if (first) {
      await select(t, 0, 6);
      await t.win.locator('[data-t=bold]').click();
      await t.idle(60);
      await shownIsCommit(t, `${name}: 4, bold`);
    }
    // split again
    const j = (await editorText(t)).indexOf(below);
    await select(t, j);
    await t.key('Enter');
    await shownIsCommit(t, `${name}: 2, split again`);
    for (let k = 0; k < 160; k++) {
      await t.win.keyboard.press('Meta+z');
      if ((await editorText(t)) === text0 && same((await t.eval(() => window.__ls.editor.previewLines().map((l) => l.base))), want)) break;
    }
    await t.idle(60);
    if (!first) {
      assert((await editorText(t)) === text0, `${name}: 2: Undo gives the text back: ${JSON.stringify(await editorText(t))}`);
      const U = await shownIsCommit(t, `${name}: 2, undone`);
      assert(same(U.map((l) => l.base), want), `${name}: 2: undone: ${U.map((l) => l.base)} want ${want}`);
    }
    await t.key('Escape');
    if (await t.eval(() => window.__ls.doc.pages[0].objects.length)) await undo();
    // 3
    if (first) {
      L = await open();
      await select(t, L[1].at);
      await t.key('Backspace');
      await t.key('Backspace');
      await shownIsCommit(t, `${name}: 3, joined`);
      await t.key('Meta+z');
      await t.key('Meta+z');
      const U = await shownIsCommit(t, `${name}: 3, undone`);
      assert(same(U.map((l) => l.base), want), `${name}: 3: undone: ${U.map((l) => l.base)}`);
      await t.key('Escape');
    }
    const errs = t.errors();
    await t.close();
    assert(!errs.length, `${name}: console errors: ` + errs.join('\n'));
  }
};
