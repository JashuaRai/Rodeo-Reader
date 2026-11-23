// p396's lines saved: a character of the regular part of one box and of the bold part of another
// changed, Save. Poppler draws every untouched word with the ink it had (a regular word that turned
// bold has a fifth more), the file's text operators give each character its part's face, outline and
// copies; reopened, the boxes open with the same two styles, are edited and saved once more.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { makeBold, KINDS, BLOCKS } from './lib_boldrun.mjs';
import { assert, printedChars, openChars, objChars, editorText, select } from './lib_boldcheck.mjs';
import { TMP } from '../tmp.mjs';

const DPI = 220, K = DPI / 72;
// the page's words (pdftotext's boxes) and the ink between x0 and x1 on rows y0 to y1 (pdftoppm's pixels)
function read(file) {
  const base = TMP + 'p397_px';
  execFileSync('pdftoppm', ['-r', String(DPI), '-gray', '-singlefile', file, base]);
  const b = readFileSync(base + '.pgm'), m = b.subarray(0, 40).toString('latin1').match(/^P5\s+(\d+)\s+(\d+)\s+255\s/), W = +m[1], off = m[0].length;
  const ink = (x0, x1, y0, y1) => {
    let n = 0;
    for (let y = Math.round(y0 * K); y < Math.round(y1 * K); y++) for (let x = Math.round((x0 - 0.5) * K); x < Math.round((x1 + 0.5) * K); x++) n += 255 - b[off + y * W + x];
    return n / 255 / K / K;
  };
  const words = [...execFileSync('pdftotext', ['-bbox', file, '-'], { encoding: 'utf8' }).matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)].map(([, x0, y0, x1, y1, w]) => ({ w, x0: +x0, x1: +x1, y0: +y0, y1: +y1 }));
  return { ink, words };
}
export default async ({ launch }) => {
  let worst = 0;
  for (const kind of process.env.P397 ? process.env.P397.split(',') : KINDS) {
    const src = await makeBold(kind, 'p397_' + kind), d0 = read(src);
    let file = src;
    // (box, part changed, character): the same two boxes in each round, another character
    for (const round of [1, 2]) {
      const t = await launch(file);
      await t.tool('text');
      await t.idle(400);
      for (const [b, bold] of [['lv', false], ['mid', true], ['head', false], ['para', false]]) {
        const [x, top] = BLOCKS[b], P = printedChars(b);
        await t.click(0, x + 5, top - 3);
        assert(await t.eval(() => window.__ls.editor.isOpen), `${kind} ${b}, round ${round}: opens`);
        const opened = await openChars(t), text = await editorText(t);
        assert(opened.length === P.length, `${kind} ${b}, round ${round}: ${opened.map((o) => o.c).join('')}`);
        const cls = (f) => [...new Set(opened.filter((_, i) => P[i].b === f).map((o) => o.s.replace(/"#\w+"/, '')))];
        const B = cls(true), R = cls(false);
        assert(B.length === 1 && R.length === 1 && B[0] !== R[0], `${kind} ${b}, round ${round}: its two styles: ${B} / ${R}`);
        const k = P.map((p, i) => i).filter((i) => P[i].b === bold)[round === 1 ? 3 : 1];
        const at = [...text].map((c, i) => i).filter((i) => !/\s/.test(text[i]))[k];
        await select(t, at, at + 1);
        await t.type('c'); // (narrow: no line wraps anew)
        await t.key('Escape');
        await t.idle(50);
        const got = await objChars(t);
        assert(got.length === P.length && got.every((g, i) => g.s === opened[i].s), `${kind} ${b}, round ${round}: a character changed style`);
      }
      const out = TMP + `p397_${kind}_${round}.pdf`;
      await t.save(out);
      const errs = t.errors();
      await t.close();
      assert(!errs.length, `${kind}: console errors: ` + errs.join('\n'));
      file = out;
      const d1 = read(file), lost = [];
      let n = 0;
      for (const w of d0.words) {
        const q = d1.words.filter((v) => v.w === w.w && Math.abs(v.x0 - w.x0) < 8 && Math.abs(v.y0 + v.y1 - w.y0 - w.y1) < 10).sort((a, c) => Math.abs(a.x0 - w.x0) - Math.abs(c.x0 - w.x0))[0];
        if (!q) { lost.push(w.w); continue; } // (a word that was typed into)
        n++;
        // (a face the file doesn't hold: Poppler drew its own stand-in for it before, and the app's copy of it now)
        if (kind === 'base' || kind === 'named') continue;
        const r = d1.ink(q.x0, q.x1, w.y0, w.y1) / d0.ink(w.x0, w.x1, w.y0, w.y1);
        worst = Math.max(worst, Math.abs(r - 1));
        assert(Math.abs(r - 1) < 0.07, `${kind}, save ${round}: "${w.w}" has ${((r - 1) * 100).toFixed(1)}% more ink than printed`);
      }
      assert(lost.length <= 4 * round, `${kind}, save ${round}: words not found: ${lost}`);
    }
    // the saved file's own operators: each character's face, render mode, outline, copies
    const t = await launch(file);
    const ops = await t.eval(async () => { const { textOpBoxes } = await import('./js/pdfengine.js'); return (await textOpBoxes(window.__ls.doc.pages[0])).map((o) => ({ s: (o.allUni || []).map((u) => u || '').join(''), tr: o.tr, stroke: +o.stroke.toFixed(2), font: o.gl?.font?.name || '', x: o.x0 })); });
    const hit = (re) => ops.filter((o) => re.test(o.s));
    for (const o of hit(/2026|23:18/)) assert(kind.includes('tr2') ? o.tr === 0 && !o.stroke : o.tr === 0 || o.tr === 2 === false, `${kind}: the value's operator: ${JSON.stringify(o)}`);
    const label = hit(/Date/);
    assert(label.length === (kind === 'strike' ? 2 : 1), `${kind}: the label is drawn ${label.length} times`);
    if (kind.includes('tr2')) assert(label[0].tr === 2 && Math.abs(label[0].stroke - 0.45) < 0.02, `${kind}: the label's operator: ${JSON.stringify(label)}`);
    const value = hit(/23:18/)[0];
    assert(/^(tr2|strike)/.test(kind) ? label[0].font.replace(/^\w+\+/, '') === value.font.replace(/^\w+\+/, '') : label[0].font !== value.font, `${kind}: faces ${label[0].font}, ${value.font}`);
    await t.close();
    console.log(`${kind}: saved twice, worst ink ${(worst * 100).toFixed(1)}%`);
  }
};
