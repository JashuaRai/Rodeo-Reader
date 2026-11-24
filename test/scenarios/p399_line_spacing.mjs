// Line spacing and Space before in an open box, and the keys that close a blank gap (a made-up note
// of single-spaced groups a blank line apart, a wrapped paragraph among them, at 100% and 155%).
// Every step: the lines' baselines are what the rule says to 0.1 pt, the open editor shows them
// there, nothing outside the box moves; Undo and Redo in the editor take each step back and forth;
// saved, reopened, the fields show what was set. The rule: a line's baseline is its line spacing
// plus its space before under the one above; the first line of the box keeps its place.
// 1 Backspace at a line start after a gap closes it and joins nothing, again joins; forward Delete
//   at the end of the line above the same; at a line start without a gap and at the box's first
//   line as before. 2 Space before on one line, several, 0, below 0. 3 Line spacing on one
//   paragraph (the caret), some lines, all lines, a mix, below the least. 4 Enter at a gapped line's
//   start. 5 a selection across a gap deleted, and typed over. 6 commit, Undo, Redo, Save, reopen.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { assert } from './lib_blocks.mjs';
import { showPage } from './lib_editboxes.mjs';
import { openLines, select, editorText } from './lib_edit.mjs';
import { TMP } from '../tmp.mjs';

const P = 12; // the pitch
const NOTE = ['Morning round', 'The doors were opened at six.', 'Nobody was on the stair.', '', ...['The lamps in the hall were looked at first, since two of them had been out for', 'some days and the note in the book said that new ones would come before noon.'], '', 'THINGS SEEN', 'Doors: none stick', 'Windows: closed', 'Kitchen: warm', '', 'Nothing else was seen.', '', 'TO:', 'The office, a copy of this page'];
async function make(file) {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([612, 792]);
  const out = [];
  NOTE.forEach((s, i) => s && (p.drawText(s, { x: 72, y: 792 - (100 + P * i), size: 9, font: f }), out.push({ text: s, base: 100 + P * i })));
  p.drawText('A line of its own far below', { x: 72, y: 792 - 600, size: 9, font: f });
  writeFileSync(file, await d.save());
  return out;
}
const near = (a, b, e = 0.1) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= e);
const state = (t) => t.eval(() => {
  const e = window.__ls.editor, a = e.active, pi = window.__ls.doc.pages.indexOf(a.page), v = a.view;
  return { base: e.previewLines().map((l) => l.base), text: e.previewLines().map((l) => l.text), shown: e.shownLines().map((l) => v.toUnits(l.left, l.base).y), sel: getSelection().toString(), active: document.activeElement === a.el, lh: document.querySelector('#panel [data-t=lh]').value, sb: document.querySelector('#panel [data-t=sb]').value, sbOff: document.querySelector('#panel [data-t=sb]').disabled, pi };
});
const set = async (t, k, v) => {
  await t.eval(([k, v]) => { const f = document.querySelector(`#panel [data-t=${k}]`); f.focus(); f.value = v; f.dispatchEvent(new Event('change', { bubbles: true })); }, [k, String(v)]);
  await t.idle(80);
};

export default async ({ launch }) => {
  const file = TMP + 'spacing.pdf', drawn = await make(file), B = drawn.map((l) => l.base);
  for (const zoom of [1, 1.55]) {
    let t = await launch(file);
    await t.tool('text');
    await t.eval((z) => window.__ls.setZoom(z), zoom);
    await showPage(t, 0);
    const open = async (i = 0) => {
      await t.click(0, 80, B[i] - 3);
      assert(await t.eval(() => window.__ls.editor.isOpen), 'opens');
      return openLines(t);
    };
    const is = async (what, want, text = null) => {
      const s = await state(t);
      assert(near(s.base, want), `${zoom}: ${what}: baselines ${s.base.map((v) => v.toFixed(2))}, want ${want}`);
      assert(near(s.shown.slice(0, want.length), want.filter((_, k) => s.text[k].trim()), 0.6), `${zoom}: ${what}: shown at ${s.shown.map((v) => v.toFixed(1))}, want ${want}`);
      if (text) assert(JSON.stringify(s.text.map((x) => x.trim())) === JSON.stringify(text), `${zoom}: ${what}: ${JSON.stringify(s.text)}`);
      return s;
    };
    const down = (from, d, n = B) => n.map((v, k) => (k >= from ? v + d : v));
    const undo = async () => { await t.key('Meta+z'); };
    const texts = drawn.map((l) => l.text);
    let L = await open();
    const T0 = await editorText(t), at = (s) => T0.indexOf(s);
    let s = await is('opened', B, texts);
    // the fields: a line after a blank gap, one that follows directly, the first line, the paragraph
    for (const [w, lh, sb] of [['Morning', '12', '0'], ['Nobody', '12', '0'], ['The lamps', '12', '12'], ['THINGS', '12', '12'], ['Windows', '12', '0']]) {
      await select(t, at(w) + 2);
      await t.idle(120);
      s = await state(t);
      assert(s.lh === lh && s.sb === sb && s.sbOff === (w === 'Morning'), `${zoom}: at ${w}: line spacing ${s.lh}, space before ${s.sb}`);
    }
    // 1
    const k = texts.indexOf('THINGS SEEN');
    await select(t, at('THINGS'));
    await t.key('Backspace');
    await is('Backspace at a gap', down(k, -P), texts);
    await undo();
    await is('undone', B, texts);
    await t.key('Meta+Shift+z');
    await is('redone', down(k, -P), texts);
    await t.key('Backspace');
    assert((await editorText(t)).includes('noon.THINGS'), `${zoom}: the second Backspace joins: ${await editorText(t)}`);
    await undo();
    await undo();
    await is('both undone', B, texts);
    await select(t, at('THINGS') - 1);
    await t.key('Delete');
    await is('Delete before a gap', down(k, -P), texts);
    await undo();
    await select(t, at('Windows'));
    await t.key('Backspace');
    assert((await state(t)).text.some((x) => x.trim() === 'Doors: none stickWindows: closed'), `${zoom}: at a line start without a gap Backspace joins`);
    await undo();
    await select(t, 0);
    await t.key('Backspace');
    await is('Backspace at the box’s first line', B, texts);
    // 2
    await select(t, at('THINGS') + 3);
    await set(t, 'sb', 0);
    s = await is('space before 0', down(k, -P), texts);
    assert(s.active && s.sb === '0', `${zoom}: the caret is in the text, the field shows ${s.sb}`);
    await set(t, 'sb', 30);
    await is('space before 30', down(k, 30 - P), texts);
    await set(t, 'sb', -5);
    await is('space before below 0', down(k, -P), texts);
    await undo();
    await undo();
    await undo();
    await is('undone', B, texts);
    await select(t, at('Doors'), at('Nothing else') + 5);
    await set(t, 'sb', 3);
    s = await is('space before on several lines', B.map((v, i) => v + (i > k ? 3 * Math.min(i - k, 3) : 0) + (i >= k + 4 ? 3 - P : 0)), texts);
    assert(s.sel.startsWith('Doors') && s.sel.endsWith('Nothi'), `${zoom}: the lines stay selected: ${JSON.stringify(s.sel)}`);
    await undo();
    // 3 the wrapped paragraph at the caret, then some lines, then all, a mix
    const p = texts.findIndex((x) => /^The lamps/.test(x));
    await select(t, at('The lamps') + 4);
    await set(t, 'lh', 15);
    await is('line spacing of a wrapped paragraph', B.map((v, i) => v + (i >= p ? 3 : 0) + (i > p ? 3 : 0)), texts);
    await undo();
    await select(t, at('Doors') + 1, at('Kitchen') + 3);
    await set(t, 'lh', 9);
    s = await is('line spacing of three lines', B.map((v, i) => v - 3 * Math.max(0, Math.min(3, i - k))), texts);
    assert(s.lh === '9' && s.sel.startsWith('oors'), `${zoom}: shows ${s.lh}, selected ${JSON.stringify(s.sel)}`);
    await select(t, at('THINGS') + 1, at('Doors') + 3);
    await t.idle(120);
    s = await state(t);
    assert(s.lh === '', `${zoom}: a mix shows empty: ${s.lh}`);
    await set(t, 'lh', 10);
    await is('a mix set', B.map((v, i) => v + (i >= k ? -2 : 0) + (i > k ? -2 : 0) - 3 * Math.max(0, Math.min(2, i - k - 1))), texts);
    await set(t, 'lh', 1);
    assert(Math.abs(+(await state(t)).lh - 7.2) < 0.05, `${zoom}: the least is 0.8 of the type: ${(await state(t)).lh}`);
    await undo();
    await undo();
    await undo();
    await is('all undone', B, texts);
    await t.key('Meta+a');
    await set(t, 'lh', 14);
    await is('line spacing of everything', B.map((v, i) => v + 2 * i), texts);
    await undo();
    // 4
    await select(t, at('THINGS'));
    await t.key('Enter');
    s = await state(t);
    assert(s.text.length === texts.length + 1 && s.text[k] === '', `${zoom}: Enter at a line start makes a line above`);
    await undo();
    // 5
    await select(t, at('Nobody') + 3, at('THINGS') + 3);
    await t.key('Backspace');
    s = await is('a selection across gaps deleted', [...B.slice(0, 3), ...B.slice(k + 1).map((v) => v - (B[k] - B[2]))]);
    assert(s.text[2].trim() === 'NobNGS SEEN', `${zoom}: the join: ${s.text[2]}`);
    await undo();
    await select(t, at('Nobody'), at('The lamps'));
    await t.type('So ');
    await is('typed over a gap', [...B.slice(0, 3), ...B.slice(p + 1).map((v) => v - (B[p] - B[2]))]);
    await undo();
    await is('undone', B, texts);
    // 6
    await select(t, at('Doors') + 1, at('Kitchen') + 3);
    await set(t, 'lh', 10);
    await select(t, at('Nothing') + 2);
    await set(t, 'sb', 0);
    await select(t, at('TO:') + 1);
    await set(t, 'sb', 10); // (past two blank lines it would be a box of its own when reopened)
    const want = B.map((v, i) => v - 2 * Math.max(0, Math.min(3, i - k)) + (i >= k + 4 ? -P : 0) + (i >= k + 5 ? 10 - P : 0));
    await is('set', want, texts);
    await t.key('Escape');
    const laid = () => t.eval(async () => { const { layoutText } = await import('./js/render.js'); const o = window.__ls.doc.pages[0].objects[0]; return o ? layoutText(o).lines.map((l) => l.baseline) : null; });
    assert(near(await laid(), want), `${zoom}: committed: ${await laid()}`);
    await t.eval(() => window.__ls.run('undo'));
    await t.idle(100);
    assert((await laid()) === null, `${zoom}: Undo after the commit`);
    await t.eval(() => window.__ls.run('redo'));
    await t.idle(100);
    assert(near(await laid(), want), `${zoom}: Redo`);
    const out = TMP + 'spacing-out.pdf';
    await t.save(out);
    const errs = t.errors();
    await t.close();
    assert(!errs.length, 'console errors: ' + errs.join('\n'));
    const far = execFileSync('pdftotext', ['-bbox', out, '-'], { encoding: 'utf8' }).match(/yMin="([\d.]+)"[^>]*>far</), far0 = execFileSync('pdftotext', ['-bbox', file, '-'], { encoding: 'utf8' }).match(/yMin="([\d.]+)"[^>]*>far</);
    assert(far[1] === far0[1], 'the line outside the box is where it was');
    t = await launch(out, { userData: TMP + 'profile-sp2' });
    await t.tool('text');
    await t.eval((z) => window.__ls.setZoom(z), zoom);
    await showPage(t, 0);
    await t.click(0, 80, want[0] - 3);
    L = await openLines(t);
    void L;
    await is('reopened', want, texts);
    for (const [w, lh, sb] of [['Doors', '10', '0'], ['Kitchen', '10', '0'], ['Nothing else', null, '0'], ['TO:', null, '10'], ['THINGS', '12', '12'], ['The lamps', '12', '12']]) {
      await select(t, at(w) + 1);
      await t.idle(120);
      s = await state(t);
      assert((lh == null || s.lh === lh) && Math.abs(+s.sb - +sb) < 0.15, `${zoom}: reopened, at ${w}: line spacing ${s.lh}, space before ${s.sb}, want ${lh}, ${sb}`);
    }
    await t.close();
    console.log(`${zoom * 100}%: ok`);
  }
};
