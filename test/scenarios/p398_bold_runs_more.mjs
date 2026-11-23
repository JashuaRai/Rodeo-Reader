// p396's rule elsewhere: 1 a stack of label-value lines in one big box, every line edited in turn,
// at 100 and 333%; 2 the B, I and U buttons: what the selection is, mixed where it spans both, and
// never a style unless pressed; 3 clicks with the mouse at the boundary: a typed character takes the
// style of the one before the caret; 4 the whole text typed over keeps the label's style; 5 a line
// turned 90 degrees keeps its outline on its label only.
import { PDFDocument, StandardFonts, degrees, PDFName } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { makeBold, BLOCKS, STACK } from './lib_boldrun.mjs';
import { assert, printedChars, openChars, objChars, editorText, select, editsOf, makeEdit } from './lib_boldcheck.mjs';
import { TMP } from '../tmp.mjs';

const plain = (s) => s.replace(/"#\w+"/, '');
export default async ({ launch }) => {
  // 1
  for (const kind of ['tr2', 'two', 'strike', 'same']) {
    const t = await launch(await makeBold(kind, 'p398_' + kind, STACK));
    await t.tool('text');
    await t.idle(400);
    const [x, top, , lead, lines] = STACK.stack, P = printedChars('stack', STACK);
    for (const z of [1, 3.33]) {
      await t.eval((z) => window.__ls.setZoom(z), z);
      await t.idle(200);
      for (let li = 0; li < lines.length; li++) {
        await t.click(0, x + 5, top + li * lead - 3);
        const opened = await openChars(t), text = await editorText(t);
        assert(opened.length === P.length, `1 ${kind} at ${z}: the stack is one box: ${opened.map((o) => o.c).join('')}`);
        const cls = (f) => [...new Set(opened.filter((_, i) => P[i].b === f).map((o) => plain(o.s)))];
        assert(cls(true).length === 1 && cls(false).length === 1 && cls(true)[0] !== cls(false)[0], `1 ${kind} at ${z}: its two styles: ${cls(true)} / ${cls(false)}`);
        // (a regular and a bold character of this line)
        const start = lines.slice(0, li).flat().join('').replace(/[*\s]/g, '').length, len = lines[li].join('').replace(/[*\s]/g, '').length;
        const idx = P.map((_, i) => i).filter((i) => i >= start && i < start + len), at = [...text].map((_, i) => i).filter((i) => !/\s/.test(text[i]));
        const k = idx.find((i) => P[i].b === (li % 2 === 0) && i > start + 1);
        await makeEdit(t, 'stack', { sel: [at[k], at[k] + 1], put: k, del: 1, like: k }, opened, `1 ${kind} at ${z}, line ${li + 1}`);
        await t.eval(() => window.__ls.run('undo'));
        await t.idle(50);
      }
    }
    const errs = t.errors();
    await t.close();
    assert(!errs.length, 'console errors: ' + errs.join('\n'));
  }
  // 2, 3, 4
  let t = await launch(await makeBold('two', 'p398_two'));
  await t.tool('text');
  await t.idle(400);
  const [x, top] = BLOCKS.lv, P = printedChars('lv');
  const buttons = async () => {
    await t.idle(150);
    return t.eval(() => ['bold', 'italic', 'underline'].map((k) => { const b = document.querySelector(`#panel [data-t="${k}"]`); return b.classList.contains('on') ? 'on' : b.classList.contains('mixed') ? 'mixed' : 'off'; }).join());
  };
  await t.click(0, x + 5, top - 3);
  const opened = await openChars(t), text = await editorText(t), L = 'Effective Date:'.length;
  for (const [what, a, b, want] of [['in the label', 3, 3, 'on,off,off'], ['in the value', L + 4, L + 4, 'off,off,off'], ['of the label', 0, L, 'on,off,off'], ['of the value', L + 1, text.length, 'off,off,off'], ['across both', 4, L + 5, 'mixed,off,off'], ['across both, from the value', L + 5, 4, 'mixed,off,off'], ['of all', 0, text.length, 'mixed,off,off'], ['of the label and the space', 0, L + 1, 'on,off,off']]) {
    await select(t, a, b);
    const got = await buttons();
    assert(got === want, `2 the buttons, caret or selection ${what}: ${got}, want ${want}`);
  }
  await t.key('Escape');
  assert(!(await t.eval(() => window.__ls.doc.pages[0].objects.length)), '2: looking at the buttons changes nothing');
  // 3 (characters counted without their spaces; the caret by the mouse, on each side of the boundary's glyphs)
  const glyphs = () => t.eval(() => { const el = document.querySelector('.text-editor'), w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange(), o = []; for (let n = w.nextNode(); n; n = w.nextNode()) for (let i = 0; i < n.data.length; i++) { r.setStart(n, i), r.setEnd(n, i + 1); const q = r.getBoundingClientRect(); o.push([q.left, q.right, (q.top + q.bottom) / 2]); } return o; });
  await t.eval(() => window.__ls.setZoom(2));
  await t.idle(200);
  for (const [what, k, side, like] of [['after the label\'s last letter', L - 1, 'r', L - 2], ['before the value\'s first', L + 1, 'l', L - 1], ['after the value\'s first', L + 1, 'r', L - 1], ['before the label\'s first', 0, 'l', 0]]) {
    await t.click(0, x + 5, top - 3);
    await t.eval(() => { const v = document.getElementById('viewport'), e = document.querySelector('.text-editor').getBoundingClientRect(), q = v.getBoundingClientRect(); v.scrollLeft += (e.left + e.right) / 2 - (q.left + q.right) / 2; });
    const g = (await glyphs())[k];
    await t.win.mouse.click(side === 'l' ? g[0] + 1 : g[1] - 1, g[2]);
    await t.win.waitForTimeout(50);
    await t.type('H');
    await t.key('Escape');
    const got = await objChars(t), at = got.findIndex((o, i) => o.c === 'H' && opened[i]?.c !== 'H');
    assert(got.length === opened.length + 1 && plain(got[at].s) === plain(opened[like].s), `3 typed ${what}: ${got[at]?.s}, want ${opened[like].s}`);
    assert(got.filter((_, i) => i !== at).every((o, i) => o.s === opened[i].s), `3 typed ${what}: another character changed`);
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(50);
  }
  // 4
  await t.click(0, x + 5, top - 3);
  await t.key('Meta+a');
  await t.type('Moved');
  await t.key('Escape');
  const all = await objChars(t);
  assert(all.map((o) => o.c).join('') === 'Moved' && all.every((o) => plain(o.s) === plain(opened[0].s)), `4 typed over all: ${JSON.stringify(all[0])}`);
  await t.close();

  // 6 a wide gap between label and value: what is typed at the value's start isn't spread out
  const e6 = await PDFDocument.create(), p6 = e6.addPage([400, 400]), f6 = await e6.embedFont(StandardFonts.Helvetica), b6 = await e6.embedFont(StandardFonts.HelveticaBold);
  p6.drawText('Ward:', { x: 60, y: 300, size: 11, font: b6 });
  p6.drawText('4 West, bed 12', { x: 60 + b6.widthOfTextAtSize('Ward:', 11) + 15, y: 300, size: 11, font: f6 });
  writeFileSync(TMP + 'p398_gap.pdf', await e6.save());
  t = await launch(TMP + 'p398_gap.pdf');
  await t.tool('text');
  await t.idle(400);
  await t.click(0, 64, 97);
  const g6 = await editorText(t);
  assert(g6 === 'Ward: 4 West, bed 12', `6: one box: ${g6}`);
  await select(t, 6, 6);
  await t.type('HHH');
  await t.key('Escape');
  const w6 = await t.eval(async () => { const { layoutText, textWidth } = await import('./js/render.js'); const o = window.__ls.doc.pages[0].objects.at(-1), ln = layoutText(o).lines[0]; const r = ln.runs.find((r) => r.text.includes('HHH')), s = o.lines[0].runs.find((q) => q.text.includes('HHH')).style; return [r.text, textWidth('HHH', s), textWidth('HHH', { ...s, spacing: 0, wordSpacing: 0 }), ln.runs.find((r) => /West/.test(r.text)).x]; });
  assert(Math.abs(w6[1] - w6[2]) < 0.2, `6: three letters typed after the gap are ${w6[1]} wide, want ${w6[2]}`);
  await t.close();

  // 5
  const d = await PDFDocument.create(), p = d.addPage([400, 400]), f = await d.embedFont(StandardFonts.Helvetica);
  p.node.setFontDictionary(PDFName.of('F'), f.ref);
  const w = f.widthOfTextAtSize('Effective Date:', 12);
  p.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(`q 0.5 w BT /F 12 Tf 2 Tr 0 1 -1 0 200 100 Tm (Effective Date:) Tj ET Q BT /F 12 Tf 0 1 -1 0 200 ${100 + w} Tm ( 07/02/2026 23:18) Tj ET`)));
  writeFileSync(TMP + 'p398_turned.pdf', await d.save());
  t = await launch(TMP + 'p398_turned.pdf');
  await t.tool('text');
  await t.idle(400);
  await t.click(0, 196, 400 - 130);
  assert(await t.eval(() => window.__ls.editor.isOpen), '5: the turned line opens');
  const turned = await openChars(t);
  assert(turned.length === 29 && turned.every((o, i) => /,0\.5,\[\],0\]$/.test(o.s) === i < 14), `5: the outline on the label only: ${turned.map((o) => o.c + o.s.slice(-12)).join(' ')}`);
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
