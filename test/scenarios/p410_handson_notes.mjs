// A hands-on review's page: label and value lines 6 pt apart (bold face, filled and stroked, printed
// twice), a three-line note with a sentence end at its first line's end, list items, one blank line
// apart. One digit of a value changed: nothing else on the page moves or changes weight. Eight letters
// typed into the note: the note's three lines re-flow as one paragraph; every line after it keeps its
// text and start and moves down as a group.
import { PDFDocument, PDFName } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { ttf, R, B, L } from './lib_boldrun.mjs';
import { assert, readPdf, compareLine } from './lib_fidelity.mjs';
import { editorText, select } from './lib_edit.mjs';
import { TMP } from '../tmp.mjs';

const LABELS = [['Room:', '2718'], ['Visit:', '2026-02-14'], ['Status:', 'Routine observation'], ['Reviewer:', 'Avery Mock']];
const GROUPS = [
  ['Routine observation began at the north window after the morning handoff.', 'Rowan switched from the sample checklist to a notebook and recorded the', 'color of each imaginary marker before the practice visit was complete.'],
  ['Follow-up plan for the fictional exercise:', '1. Count the blue cards and return them to the sample folder.', '2. Review the imaginary handoff and mark the exercise complete.'],
  ['Unique lookup token: cedarnote1.'],
];
const esc = (t) => t.replace(/[()\\]/g, '\\$&');
export default async ({ launch }) => {
  const d = await PDFDocument.create(), width = (fc, s) => [...s].reduce((w, c) => w + fc.f.charToGlyph(c).advanceWidth, 0) / fc.f.unitsPerEm * 11;
  for (const kind of ['face', 'stroke', 'twice']) {
    const p = d.addPage([612, 792]), reg = kind === 'face' ? R : L;
    p.node.setFontDictionary(PDFName.of('F'), ttf(d, reg, 'ABCDEF+Body'));
    p.node.setFontDictionary(PDFName.of('B'), ttf(d, B, 'ABCDEF+Body-Bold', { stem: 140 }));
    let s = '';
    const show = (t, x, y, f = 'F', tr = '') => (s += `BT /${f} 11 Tf ${tr} 1 0 0 1 ${x} ${792 - y} Tm (${esc(t)}) Tj ET\n`);
    LABELS.forEach(([l, v], i) => {
      const y = 112 + i * 20;
      if (kind === 'stroke') (s += 'q .32 w\n'), show(l, 48, y, 'F', '2 Tr'), (s += 'Q\n');
      else show(l, 48, y, kind === 'face' ? 'B' : 'F');
      if (kind === 'twice') show(l, 48.26, y);
      show(v, 48 + width(kind === 'face' ? B : reg, l) + 6, y);
    });
    let y = 205;
    for (const g of GROUPS) {
      for (const l of g) show(l, 48, y), (y += 13);
      y += 13;
    }
    p.node.set(PDFName.of('Contents'), d.context.register(d.context.flateStream(s)));
  }
  const src = TMP + 'p410.pdf';
  writeFileSync(src, await d.save());
  const t = await launch(src);
  await t.tool('text');
  for (const pg of [0, 1, 2]) {
    await t.click(pg, 95, 109);
    assert(await t.eval(() => window.__ls.editor.isOpen), 'opens');
    const i = (await editorText(t)).indexOf('2718');
    await select(t, i + 3, i + 4);
    await t.type('9');
    await t.key('Escape');
  }
  const out = TMP + 'p410_1.pdf';
  await t.save(out);
  for (const pg of [1, 2, 3]) {
    const d0 = readPdf(src, pg), d1 = readPdf(out, pg);
    for (const y of [112, 132, 152, 172, 205, 218, 231, 257, 270, 283, 309]) for (const w of compareLine(d0, d1, y).words) {
      if (w.w === '2718') continue;
      assert(!w.gone, `page ${pg}, ${y}: "${w.w}" is gone`);
      assert(Math.abs(w.dx) < 0.15 && Math.abs(w.dx1) < 0.2 && Math.abs(w.ink - 1) < 0.05, `page ${pg}, ${y}: "${w.w}" moved by ${w.dx.toFixed(2)}, its end by ${w.dx1.toFixed(2)}, ink ${w.ink.toFixed(3)}`);
    }
  }
  // --- the note ---
  for (const pg of [0, 2]) {
    await t.click(pg, 95, 202);
    assert(await t.eval(() => window.__ls.editor.isOpen), 'the note opens');
    const i = (await editorText(t)).indexOf('Routine observation began');
    await select(t, i + 4, i + 4);
    await t.type('TESTTEST');
    await t.key('Escape');
    const c = await t.eval(async (pg) => { const { layoutText } = await import('./js/render.js'); const o = window.__ls.doc.pages[pg].objects.at(-1), L = layoutText(o).lines; return o.lines.map((l, k) => ({ text: l.runs.map((r) => r.text).join('').trimEnd(), x: +L[k].x.toFixed(2), base: +L[k].baseline.toFixed(2) })); }, pg);
    const at = c.findIndex((l) => l.text.startsWith('Routine') || l.text.startsWith('RoutTEST')), n = c.findIndex((l) => l.text.startsWith('Follow-up'));
    const note = c.slice(at, n);
    assert(note.length === 4 && note.map((l) => l.text).join(' ') === GROUPS[0].join(' ').replace('Routine', 'RoutTESTTESTine'), `the note's text, re-flowed: ${JSON.stringify(note)}`);
    assert(note.slice(0, -1).every((l) => l.text.length > 55), `no line of it stands alone: ${JSON.stringify(note)}`);
    assert(note.every((l, k) => Math.abs(l.base - 205 - 13 * k) < 0.1), `13 pt apart: ${JSON.stringify(note)}`);
    const rest = c.slice(n), want = GROUPS.slice(1).flat();
    assert(JSON.stringify(rest.map((l) => l.text)) === JSON.stringify(want), `the rest as it was: ${JSON.stringify(rest)}`);
    assert(rest.every((l, k) => Math.abs(l.x - 48) < 0.1 && Math.abs(l.base - 13 - [257, 270, 283, 309][k]) < 0.1), `and 13 pt lower: ${JSON.stringify(rest)}`);
  }
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
