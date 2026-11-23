// Review round 3 regressions. Text clicks are strictly first-in, first-out:
// an earlier click's editor commits at once and keys typed after it opens go
// to the latest click; a click's lines are chosen at its turn, after earlier
// clicks committed; a dialog opened while the font is matched holds the
// editor until it closes; an editor opening on a page scrolled away doesn't
// scroll back. Raised and lowered marks join their line by attachment (also a
// leading footnote and several marks sharing one raised baseline), unrelated
// raised labels don't. The hover outline follows ⌥. An erased word doesn't
// make untouched lines open empty.
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { assert, FIX, truth, shown, select, commitSame, snapPage, diffPage, editArea } from './lib_reflow.mjs';

const objs = (t, p = 0) => t.eval((p) => window.__ls.doc.pages[p].objects.map((o) => ({ id: o.id, text: o.lines.map((l) => l.runs.map((r) => r.text).join('')).join('|') })), p);
const clickAt = async (t, p, x, y, mods = []) => { for (const m of mods) await t.win.keyboard.down(m); const c = await t.pt(p, x, y); await t.win.mouse.click(c.x, c.y); for (const m of mods) await t.win.keyboard.up(m); };

export default async ({ launch }) => {
  const R = (await truth()).p1;
  const Y = (y) => 792 - y;
  let t = await launch(FIX);
  await t.tool('text');

  // --- 1. A opens while B loads: A commits with its own keys, later keys are B's ---
  await t.eval(() => (window.__ls.textDelay = 450));
  await clickAt(t, 0, 115, Y(R.ragged[1].y));
  await t.win.keyboard.type('AONLY');
  await t.eval(() => (window.__ls.textDelay = 1500));
  await clickAt(t, 0, 115, Y(R.over[1].y));
  await t.win.keyboard.type('BONLY');
  await t.win.waitForFunction(() => window.__ls.doc.pages[0].objects.length === 1, null, { timeout: 5000 });
  assert(!(await t.eval(() => document.activeElement?.closest('.text-editor'))), 'the earlier editor did not keep the focus');
  await t.win.keyboard.type('STILLB');
  await t.idle();
  await t.eval(() => (window.__ls.textDelay = 0));
  await t.key('Escape');
  let o = await objs(t);
  const A = o.find((x) => /quarterly/.test(x.text)), B = o.find((x) => /footer/.test(x.text));
  assert(A && A.text.includes('AONLY') && !A.text.includes('STILLB') && !A.text.includes('BONLY'), 'A has only AONLY: ' + A?.text.slice(0, 60));
  assert(B && B.text.includes('BONLYSTILLB'), 'B has BONLYSTILLB: ' + B?.text.slice(-60));
  await t.close();

  // --- 2. the second click's lines are chosen at its turn ---
  t = await launch(FIX);
  await t.tool('text');
  await snapPage(t, 0);
  await t.eval(() => (window.__ls.textDelay = 650));
  await clickAt(t, 0, 115, Y(R.ragged[2].y), ['Alt']);
  await t.win.keyboard.type('MID');
  await t.eval(() => (window.__ls.textDelay = 0));
  await clickAt(t, 0, 115, Y(R.ragged[1].y));
  await t.win.keyboard.type('ABOVE');
  await t.idle();
  await t.key('Escape');
  o = await objs(t);
  const mid = o.find((x) => x.text.includes('MID')), above = o.find((x) => x.text.includes('ABOVE'));
  assert(o.length === 2 && mid && above && mid.text.split('|').length === 1 && above.text.split('|').length === 2 && /The quarterly/.test(above.text), 'MID on its line, ABOVE in the lines above it: ' + JSON.stringify(o.map((x) => x.text.slice(0, 50))));
  const d2 = await diffPage(t, 0, 'orig', [...(await editArea(t, 0, mid.id)), ...(await editArea(t, 0, above.id))]);
  assert(d2.n === 0, 'nothing else on the page moved: ' + JSON.stringify(d2));

  // --- 3. a dialog opened while the font is matched ---
  await t.eval(() => (window.__ls.textMatchDelay = 900));
  await clickAt(t, 0, 115, Y(R.justified[1].y));
  await t.win.keyboard.type('TYPEAHEAD');
  await t.win.waitForFunction(() => !document.getElementById('busy').hidden && /Matching/.test(document.getElementById('busy-text').textContent), null, { timeout: 5000 });
  await t.eval(() => window.__ls.run('page.prompt'));
  await t.win.waitForTimeout(1300);
  await t.eval(() => (window.__ls.textMatchDelay = 0));
  assert(!(await t.eval(() => window.__ls.editor.isOpen)), 'nothing opened under the dialog');
  await t.win.keyboard.press('Escape');
  await t.idle();
  let ed = await t.eval(() => ({ open: window.__ls.editor.isOpen, focused: !!document.activeElement?.closest('.text-editor'), text: window.__ls.editor.active?.el.textContent || '' }));
  assert(ed.open && ed.focused && ed.text.includes('TYPEAHEAD'), 'after the dialog: open, focused, with the keys: ' + JSON.stringify({ ...ed, text: ed.text.slice(0, 20) }));
  await t.key('Escape');

  // --- 4. an editor opening on a page scrolled away keeps the view where it is ---
  await t.eval(() => (window.__ls.textDelay = 750));
  await clickAt(t, 0, R.center[1].x + 20, Y(R.center[1].y)); // (w5-i: on the line; Edit Text makes nothing on blank paper)
  await t.win.keyboard.type('FAR');
  await t.eval(() => window.__ls.run('page.goto', 4));
  const top = await t.eval(() => document.getElementById('viewport').scrollTop);
  await t.idle();
  await t.eval(() => (window.__ls.textDelay = 0));
  ed = await t.eval(() => ({ open: window.__ls.editor.isOpen, text: window.__ls.editor.active?.el.textContent || '', top: document.getElementById('viewport').scrollTop, toast: document.getElementById('toast').textContent }));
  assert(ed.open && ed.text.includes('FAR') && Math.abs(ed.top - top) < 2 && /page 1/.test(ed.toast), 'opened with the keys, the view stayed, a note says where: ' + JSON.stringify({ ...ed, text: ed.text.slice(-10), was: top }));
  await t.key('Escape');

  // --- 6. the hover outline follows ⌥ ---
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[0], false));
  await t.eval(async () => { const a = window.__ls; await (await import('./js/textmodel.js')).textModelFor(a, a.doc.pages[1]); });
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[1], false));
  await t.idle();
  const box = () => t.eval(() => { const b = document.querySelector('.text-hover'); if (!b || b.hidden) return null; const r = b.getBoundingClientRect(); return r.height / window.__ls.zoom; });
  await t.move(1, 115, 64);
  await t.move(1, 116, 64);
  const plain = await box();
  await t.win.keyboard.down('Alt');
  const one = await box();
  await t.win.keyboard.up('Alt');
  const back = await box();
  assert(plain > 100 && one > 8 && one < 20 && Math.abs(back - plain) < 1, `outline: ${plain} -> ⌥ ${one} -> ${back}`);
  await t.close();

  // --- 7. an erased word doesn't make the lines around it open empty ---
  t = await launch(FIX);
  await t.tool('text');
  await t.eval(async ([y]) => {
    const a = window.__ls, page = a.doc.pages[0], ws = page.workScale;
    const { maskFromRect } = await import('./js/raster.js');
    // around "Staff training" (the erase's patch is much larger than the selection,
    // mostly transparent: its rectangle overlaps more than half of the lines around)
    a.applySelection(page, maskFromRect(240 * ws, (y - 11) * ws, 95 * ws, 16 * ws));
    await a.eraseSelection();
  }, [Y(R.ragged[1].y)]);
  await t.idle();
  await t.tool('text');
  for (const y of [Y(R.ragged[0].y), Y(R.ragged[2].y)]) {
    await t.click(0, 115, y);
    const s = await shown(t);
    assert(s && s.lines.some((l) => l.text.trim().length > 20), `a line next to the erased word opens with its text at y=${y}: ` + JSON.stringify(s?.lines?.slice(0, 2)));
    await t.key('Escape');
  }
  await t.close();

  // --- 5. raised and lowered marks (a synthetic page per case, Times) ---
  const file = TMP + 'p223_marks.pdf';
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.TimesRoman);
  const W = (s, z) => [...s].reduce((w, c) => w + font.widthOfTextAtSize(c, z), 0);
  const cases = [];
  const add = (name, parts, joins = true) => {
    const p = doc.addPage([612, 792]);
    let x = 108;
    for (const [text, size = 12, rise = 0, gap = 0] of parts) {
      x += gap;
      p.drawText(text, { x, y: 650 + rise, size, font });
      x += W(text, size);
    }
    cases.push({ name, parts, joins });
  };
  add('leading footnote and a space', [['1', 10, 6], [' This clinical reference describes normal values.']]);
  add('two footnotes and an ordinal', [['See the first citation'], ['1', 9, 5], [' and the next citation'], ['2', 9, 5], [' in the 1'], ['st', 9, 5], [' edition.']]);
  add('squared unit', [['Area is measured in m'], ['2', 10, 6], [' for this example.']]);
  add('water', [['The formula is H'], ['2', 10, -6], ['O in this example.']]);
  add('shallow drop in the band', [['The formula is H'], ['2', 10, -2.5], ['O in this example.']]);
  add('independent label', [['The review is complete'], ['net', 10, 5, 2.5]], false);
  add('raised punctuation', [['The review is complete'], ['?', 11, 5, 2.5]], false);
  writeFileSync(file, await doc.save());
  t = await launch(file);
  await t.tool('text');
  for (const [p, c] of cases.entries()) {
    await t.eval((p) => window.__ls.features.scrollToPage(window.__ls.doc.pages[p], false), p);
    await t.idle(100);
    await t.click(p, 135, 792 - 650 - 4);
    const s = await shown(t);
    const runs = await t.eval(() => window.__ls.editor.parse().flatMap((l) => l.runs.map((r) => [r.text, Math.round((r.style.rise || 0) * 10) / 10])));
    const marks = c.parts.filter((q) => q[2]);
    const has = marks.every((q) => runs.some(([text, rise]) => text.includes(q[0]) && Math.abs(rise - q[2]) < 0.6));
    if (c.joins) {
      assert(has, `${c.name}: every mark in its line with its offset: ` + JSON.stringify(runs));
      const full = s.lines.map((l) => l.text).join('');
      await select(t, full.slice(0, 6), 0);
      await t.type('Q');
      await commitSame(t, p, c.name, 0.5);
    } else {
      assert(!runs.some(([text]) => text.includes(marks[0][0])), `${c.name}: not part of the line: ` + JSON.stringify(runs));
      await t.key('Escape');
    }
  }
  console.log(t.errors().join('\n'));
  await t.close();
};
