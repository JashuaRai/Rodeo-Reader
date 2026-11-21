// The format bar while the caret is in a paragraph: bold/italic/underline,
// size, colour and font apply to the selection, or with no selection to what
// is typed next; ⌘B/⌘I/⌘U and ⌘⇧>/< do the same from the keyboard; a panel
// field that takes the focus still acts on the editor's selection; alignment
// includes justified; indents move the touched paragraph; ⌘A selects the
// paragraph's text. The committed object lays out as the editor showed it.
import { assert, FIX, truth, shown, select, commitSame } from './lib_reflow.mjs';

const runs = (t, id) => t.eval((id) => window.__ls.doc.pages[0].objects.find((x) => x.id === id).lines.flatMap((l) => l.runs.map((r) => ({ text: r.text, weight: r.style.weight, italic: !!r.style.italic, underline: !!r.style.underline, size: Math.round(r.style.size * 100) / 100, color: r.style.color }))), id);
const button = async (t, sel) => {
  const b = await t.eval((sel) => { const r = document.querySelector('#panel ' + sel).getBoundingClientRect(); return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }; }, sel);
  await t.win.mouse.click(b.x, b.y);
  await t.idle(100);
};
// a panel field: it takes the focus, then changes
const field = (t, sel, value, ev) => t.eval(([sel, value, ev]) => { const f = document.querySelector('#panel ' + sel); f.focus(); f.value = value; f.dispatchEvent(new Event(ev, { bubbles: true })); }, [sel, value, ev]);

export default async ({ launch }) => {
  const T = (await truth()).p1;
  const t = await launch(FIX);
  await t.tool('text');
  await t.click(0, 100, 792 - T.ragged[0].y);
  assert(await select(t, 'the end of the month', 3), 'caret');
  const base = await t.eval(() => window.__ls.editor.currentStyle()); // as it was

  // selection + panel button
  assert(await select(t, 'quarterly review'), 'select');
  await button(t, '[data-t=bold]');
  // no selection + keys: only what is typed next
  assert(await select(t, 'covers', 6), 'caret after covers');
  await t.key('Meta+b');
  assert(await t.eval(() => document.querySelector('#panel [data-t=bold]').classList.contains('on')), 'B shows on for what comes next');
  await t.type(' NEW');
  await t.key('Meta+b');
  await t.type('x');
  await t.key('Meta+i');
  await t.type('it');
  await t.key('Meta+i');
  // size from the keyboard on a selection
  assert(await select(t, 'every unit'), 'select');
  await t.key('Meta+Shift+Period');
  // a panel field takes the focus, the selection still gets it
  assert(await select(t, 'building'), 'select');
  await field(t, '[data-t=size]', '14', 'change');
  // colour with no selection: the next typed text
  assert(await select(t, 'changes', 0), 'caret');
  await field(t, '[data-t=color]', '#ff0000', 'input');
  await t.type('R');
  // underline from the panel with no selection
  await button(t, '[data-t=underline]');
  await t.type('U');
  await button(t, '[data-t=underline]');
  // ⌘A selects the paragraph's text only
  await t.key('Meta+a');
  const all = await t.eval(() => [getSelection().toString().replace(/\s+/g, ' ').trim(), window.__ls.editor.active.el.textContent.replace(/\s+/g, ' ').trim()]);
  assert(all[0] === all[1] && all[0].length > 100, '⌘A selects the paragraph: ' + all[0].slice(0, 40));
  assert(await select(t, 'meeting.', 8), 'caret back at the end');
  let { id } = await commitSame(t, 0, 'formatted paragraph');
  const r = await runs(t, id);
  const find = (s) => r.filter((x) => x.text.includes(s));
  const one = (s, what, ok) => assert(find(s).length && find(s).every(ok), `${what}: ${JSON.stringify(find(s))}`);
  one('quarterly review', 'selection bold', (x) => x.weight >= 600);
  one('NEW', 'typed bold', (x) => x.weight >= 600 && !x.text.includes('covers'));
  assert(r.some((x) => x.text.startsWith('x') && x.weight < 600 && !x.italic), 'x plain: ' + JSON.stringify(r.slice(0, 6)));
  assert(r.some((x) => x.text.startsWith('it') && x.italic && x.weight < 600), 'it italic: ' + JSON.stringify(r.slice(0, 6)));
  one('every unit', 'size up by one', (x) => Math.abs(x.size - (base.size + 1)) < 0.05);
  one('building', 'size from the field', (x) => x.size === 14);
  assert(r.some((x) => x.text.startsWith('R') && x.color === '#ff0000'), 'next typed text red: ' + JSON.stringify(r));
  assert(r.some((x) => x.text.startsWith('U') && x.underline), 'next typed text underlined');
  one('the end of the month', 'untouched text unchanged', (x) => x.weight < 600 && !x.italic && x.size === Math.round(base.size * 100) / 100 && x.color === base.color && !x.underline);

  // justified, and indents
  await t.click(0, 100, 792 - T.over[0].y);
  await button(t, '[data-align=justify]');
  assert((await shown(t)).align === 'justify', 'justify chosen');
  await button(t, '[data-indent="1"]');
  const step = 612 * 0.03;
  const s = await shown(t);
  assert(s.lines.every((l) => Math.abs(l.dx - step) < 0.01), 'paragraph indented: ' + JSON.stringify(s.lines.map((l) => l.dx)));
  ({ id } = await commitSame(t, 0, 'justified and indented'));
  const lay = await t.eval(async (id) => {
    const { layoutText } = await import('./js/render.js');
    const o = window.__ls.doc.pages[0].objects.find((x) => x.id === id);
    return { wrap: o.wrap, lines: layoutText(o).lines.map((l) => ({ x: l.x, right: l.x + l.width, soft: !!l.soft })) };
  }, id);
  assert(lay.lines.every((l) => Math.abs(l.x - 72 - step) < 0.1), 'indented lines: ' + JSON.stringify(lay.lines));
  assert(lay.lines.filter((l) => l.soft).every((l) => Math.abs(l.right - 72 - lay.wrap) < 0.6), 'wrapped lines reach the right edge: ' + JSON.stringify(lay));
  await t.click(0, 100, 792 - T.over[0].y);
  await button(t, '[data-indent="-1"]');
  await button(t, '[data-indent="-1"]');
  assert((await shown(t)).lines.every((l) => Math.abs(l.dx) < 0.01), 'decrease stops at the box edge');
  await commitSame(t, 0, 'outdented');
  console.log(t.errors().join('\n'));
  await t.close();
};
