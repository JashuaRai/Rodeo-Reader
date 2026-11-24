// A wrapped line's own space above it outlives a narrower box: narrowed and widened again, in two
// drags of the box, with an edit in between, or in the open editor's handle, the line has its place
// back; while no line starts there it has none. (It was lost for good with the first drag.)
import { assert } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';
import { allLayouts, makeFile } from './lib_layouts.mjs';
import { select, editorText } from './lib_edit.mjs';

const handle = (t, sel) => t.eval((sel) => { const b = document.querySelector(sel)?.getBoundingClientRect(); return b && { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }; }, sel);
const lines = (t) => t.eval(async () => { const { layoutText } = await import('./js/render.js'); const o = window.__ls.doc.pages[0].objects.at(-1), L = layoutText(o).lines; return L.map((l, i) => ({ text: o.lines[i].runs.map((r) => r.text).join(''), base: +l.baseline.toFixed(2) })); });
export default async ({ launch }) => {
  const all = await allLayouts(), file = await makeFile('wrappedUneven', all.wrappedUneven), want = [100, 116, 136, 152];
  for (const way of ['two drags', 'an edit between', 'in the editor']) {
    const t = await launch(file), z = await t.eval(() => window.__ls.zoom);
    await t.tool('text');
    await showPage(t, 0);
    const open = async () => { await t.click(0, 84, 97); assert(await t.eval(() => window.__ls.editor.isOpen), 'opens'); };
    const type = async (find, s) => { const i = (await editorText(t)).indexOf(find); await select(t, i, i + find.length); await t.type(s); };
    const drag = async (sel, d) => {
      const h = await handle(t, sel);
      assert(h, `${way}: handle ${sel}`);
      await t.win.mouse.move(h.x, h.y);
      await t.win.mouse.down();
      await t.win.mouse.move(h.x + d * z, h.y + 2, { steps: 4 });
      await t.eval(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await t.win.mouse.up();
      await t.idle(100);
    };
    await open();
    await type('every', 'each');
    await t.key('Escape');
    const L0 = await lines(t);
    assert(JSON.stringify(L0.map((l) => l.base)) === JSON.stringify(want), `${way}: the third line has its own 4: ${JSON.stringify(L0)}`);
    const back = async (when) => {
      const L = await lines(t);
      assert(JSON.stringify(L.map((l) => l.text)) === JSON.stringify(when.text || L0.map((l) => l.text)) && JSON.stringify(L.map((l) => l.base)) === JSON.stringify(want), `${way}, ${when.what}: every line at its place: ${JSON.stringify(L)}`);
    };
    const narrow = async () => {
      const L = await lines(t), gaps = L.slice(1).map((l, i) => +(l.base - L[i].base).toFixed(2));
      assert(L.length > 4 && gaps.every((g) => Math.abs(g - 16) < 0.05), `${way}, narrow: the normal leading everywhere: ${JSON.stringify(L)}`);
    };
    if (way === 'in the editor') {
      await open();
      await drag('.ed-h.e', -100);
      await t.key('Escape');
      await narrow();
      await open();
      await drag('.ed-h.e', 100.5);
      // shown as it will be committed
      const shown = await t.eval(() => window.__ls.editor.shownLines?.()?.length);
      assert(shown === 4, `${way}: four lines shown: ${shown}`);
      const tails = await t.eval(() => [...document.querySelectorAll('.text-editor .ln-tail')].map((e) => e.style.top));
      assert(tails.some((v) => Math.abs(parseFloat(v) - 4) < 0.05), `${way}: the third line is shown 4 lower: ${tails}`);
      await t.key('Escape');
      await back({ what: 'wide again' });
    } else {
      await t.tool('move');
      await t.click(0, 84, 97);
      await drag('.sel-box .h.e', -100);
      await narrow();
      let text;
      if (way === 'an edit between') {
        await t.tool('text');
        await open();
        await type('notes', 'noets');
        await t.key('Escape');
        await narrow();
        text = L0.map((l) => l.text.replace('notes', 'noets'));
        await t.tool('move');
        await t.click(0, 84, 97);
      }
      await drag('.sel-box .h.e', 100.5);
      await back({ what: 'wide again', text });
      await t.eval(() => window.__ls.run('undo'));
      await t.idle(100);
      await narrow();
    }
    const errs = t.errors();
    await t.close();
    assert(!errs.length, 'console errors: ' + errs.join('\n'));
  }
};
