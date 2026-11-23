// W5-I review round 3, findings 1 to 3 (G_ONLY=n runs one): the line gaps after an edit come
// from one mapping of the original line starts (texteditor.js mapLines). Each fails on 2d8ea2e.
// 1 deleting a whole line: the line that follows keeps its own gap (wrapped and fixed lines)
// 2 Enter in a fixed line: the new line takes the normal leading, the lines below keep theirs
// 3 two edits in one session (the first and the last character, same widths): every untouched line keeps
//   its place, in place and after a move
import { assert, grabPoint, dragBy } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';
import { allLayouts, makeFile } from './lib_layouts.mjs';
import { openLines, select, committed, editorText } from './lib_edit.mjs';

const on = (n) => !process.env.G_ONLY || process.env.G_ONLY.split(',').includes(String(n));
async function openBlock(t, all, name) {
  await t.tool('text');
  await showPage(t, 0);
  const [s, x, b] = all[name][0];
  await t.click(0, x + 4, b - 3);
  assert(await t.eval(() => window.__ls.editor.isOpen), `${name}: opens`);
  return openLines(t);
}
const bases = (L) => L.map((l) => +l.base.toFixed(2));

export default async ({ launch }) => {
  const all = await allLayouts();
  if (on(1)) {
    // wrapped: the second visual line taken out whole (from its start to the third's start)
    let t = await launch(await makeFile('wrappedUneven', all.wrappedUneven));
    let L = await openBlock(t, all, 'wrappedUneven');
    await select(t, L[1].at, L[2].at);
    await t.key('Backspace');
    await t.key('Escape');
    let c = await committed(t);
    const r = c.find((l) => l.text.startsWith(L[2].text.split(' ')[0]) && l.at > 0);
    console.log('1 wrapped:', JSON.stringify(c.map((l) => [l.text.slice(0, 12), +l.base.toFixed(2), +l.gap.toFixed(2)])));
    assert(r && Math.abs(r.base - 120) < 0.05, `1: wrapped: the line after the deleted one at ${r?.base}, want 120 (16 + its own 4)`);
    await t.close();
    // fixed lines: "Weekly totals" and its line break taken out
    t = await launch(await makeFile('uneven', all.uneven));
    L = await openBlock(t, all, 'uneven');
    await select(t, L[1].at, L[2].at);
    await t.key('Backspace');
    await t.key('Escape');
    c = await committed(t);
    console.log('1 fixed:', JSON.stringify(c.map((l) => [l.text, +l.base.toFixed(2)])));
    assert(JSON.stringify(bases(c)) === JSON.stringify([100, 120, 136]), `1: fixed: baselines ${JSON.stringify(bases(c))}, want 100, 120 (16 + Visit's own 4), 136`);
    await t.close();
    // raised and lowered marks: the middle line taken out; the last line keeps its own gap
    t = await launch(await makeFile('marks', all.marks));
    L = await openBlock(t, all, 'marks');
    await select(t, L[1].at, L[2].at);
    await t.key('Backspace');
    await t.key('Escape');
    c = await committed(t);
    console.log('1 marks:', JSON.stringify(c.map((l) => [l.text.slice(0, 12), +l.base.toFixed(2), +l.gap.toFixed(2)])), 'opened gaps', JSON.stringify(L.map((l) => +l.gap.toFixed(2))));
    assert(c.length === 2 && Math.abs(c[1].gap - L[2].gap) < 1e-6, `1: marks: the surviving line's own gap ${L[2].gap} kept: ${c[1]?.gap}`);
    await t.close();
  }
  if (on(2)) {
    const t = await launch(await makeFile('uneven', all.uneven));
    const L = await openBlock(t, all, 'uneven');
    await select(t, L[2].at + 'Visit '.length);
    await t.key('Enter');
    await t.type('Inserted ');
    assert((await editorText(t)).includes('Visit \nInserted summary'), '2: setup: the split');
    // (while editing too: the new line shows no extra space, Visit keeps its own)
    const shown = await t.eval(() => [...document.querySelector('.text-editor').children].map((d) => [d.textContent, d.style.marginTop || '']));
    assert(JSON.stringify(shown.slice(2, 4)) === JSON.stringify([['Visit ', '4px'], ['Inserted summary', '']]), '2: while editing: ' + JSON.stringify(shown));
    await t.key('Escape');
    const c = await committed(t);
    console.log('2:', JSON.stringify(c.map((l) => [l.text, +l.base.toFixed(2)])));
    assert(JSON.stringify(bases(c)) === JSON.stringify([100, 116, 136, 152, 168]), `2: baselines ${JSON.stringify(bases(c))}, want 100, 116, 136, 152, 168`);
    await t.close();
  }
  if (on(3)) {
    for (const moved of [false, true]) {
      const t = await launch(await makeFile('wrappedUneven', all.wrappedUneven));
      await t.eval(() => window.__lsGuides.set(false));
      let dy = 0;
      if (moved) {
        await t.tool('text');
        const b = (await showPage(t, 0)).find((x) => x.ids?.length === 4);
        await dragBy(t, 0, await grabPoint(t, 0, b), [51, 201]);
        dy = 201;
        const c0 = await committed(t);
        await t.click(0, c0[0].x + 4, c0[0].base - 3);
      } else await openBlock(t, all, 'wrappedUneven');
      const L = await openLines(t), txt = await editorText(t);
      await select(t, 0, 1);
      await t.type('f'); // (as wide as the 't' it replaces: no re-wrap; the reviewer's N to M on its fixture)
      await select(t, txt.length - 1, txt.length);
      await t.type(',');
      await t.key('Escape');
      const c = await committed(t);
      console.log(`3${moved ? ' moved' : ''}:`, JSON.stringify(c.map((l) => [l.text.slice(0, 10), +l.base.toFixed(2)])));
      assert(c.length === 4 && JSON.stringify(bases(c)) === JSON.stringify([100, 116, 136, 152].map((v) => v + dy)), `3${moved ? ' after a move' : ''}: baselines ${JSON.stringify(bases(c))}`);
      void L;
      await t.close();
    }
  }
  console.log('ok');
};
