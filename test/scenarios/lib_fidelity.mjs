// What an edit of one character may change in a saved file (p406 onwards). Not a scenario itself.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { select, editorText } from './lib_edit.mjs';
export { assert } from './lib_editboxes.mjs';

const DPI = 288, K = DPI / 72;
// a file's words (pdftotext) and its pixels (pdftoppm): { words, ink(x0, x1, y0, y1), rgb }
export function readPdf(file, page = 1) {
  const base = TMP + 'fid_px';
  execFileSync('pdftoppm', ['-r', String(DPI), '-f', String(page), '-l', String(page), '-singlefile', file, base]);
  const b = readFileSync(base + '.ppm'), m = b.subarray(0, 40).toString('latin1').match(/^P6\s+(\d+)\s+(\d+)\s+255\s/), W = +m[1], off = m[0].length;
  const sum = (x0, x1, y0, y1) => {
    const c = [0, 0, 0];
    for (let y = Math.round(y0 * K); y < Math.round(y1 * K); y++) for (let x = Math.round(x0 * K); x < Math.round(x1 * K); x++) for (let k = 0; k < 3; k++) c[k] += 255 - b[off + (y * W + x) * 3 + k];
    return c.map((v) => v / 255 / K / K);
  };
  const words = [...execFileSync('pdftotext', ['-f', String(page), '-l', String(page), '-bbox', file, '-'], { encoding: 'utf8' }).matchAll(/<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([^<]*)<\/word>/g)].map(([, x0, y0, x1, y1, w]) => ({ w, x0: +x0, x1: +x1, y0: +y0, y1: +y1 }));
  return { words, sum, text: execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' }) };
}
// the words of line `base` (their boxes around that baseline)
export const lineOf = (d, base) => d.words.filter((w) => w.y0 < base - 1 && w.y1 > base - 4).sort((a, b) => a.x0 - b.x0);
// page 0's text operators as the app reads them (glyph text, render mode, outline, face)
export const operators = (t, i = 0) => t.eval(async (i) => { const { textOpBoxes } = await import('./js/pdfengine.js'); return (await textOpBoxes(window.__ls.doc.pages[i])).map((o) => ({ s: (o.allUni || []).map((u) => u || '').join(''), tr: o.tr, stroke: +(o.stroke || 0).toFixed(3), font: o.gl?.font?.name || '', x: o.geo ? o.geo.m[4] + o.geo.x * o.geo.m[0] : o.x0, y: o.geo ? o.geo.m[5] + o.geo.y * o.geo.m[3] : null })); }, i);
// open the line at (x, base) and put `type` in place of the first `find` in its box
export async function replaceIn(t, x, base, find, type, at = 0) {
  if (!(await t.eval(() => window.__ls.editor.isOpen))) await t.click(0, x + 4, base - 3);
  if (!(await t.eval(() => window.__ls.editor.isOpen))) throw new Error(`nothing opened at ${x}, ${base}`);
  const text = await editorText(t), i = text.indexOf(find);
  if (i < 0) throw new Error(`"${find}" isn't in the box: ${text}`);
  await select(t, i + at, i + at + 1);
  await t.type(type);
  await t.key('Escape');
  await t.idle(50);
  return text;
}
// every word of line `base`, before and after, untouched ones matched in order of their text
export function compareLine(d0, d1, base) {
  const A = lineOf(d0, base), B = lineOf(d1, base), out = [];
  for (const a of A) {
    const same = A.filter((w) => w.w === a.w), b = B.filter((w) => w.w === a.w)[same.indexOf(a)];
    if (!b) { out.push({ w: a.w, gone: true }); continue; }
    const p = d0.sum(a.x0 - 0.6, a.x1 + 0.6, a.y0, a.y1), q = d1.sum(b.x0 - 0.6, b.x1 + 0.6, a.y0, a.y1);
    out.push({ w: a.w, dx: b.x0 - a.x0, dx1: b.x1 - a.x1, ink: q.reduce((x, y) => x + y, 0) / p.reduce((x, y) => x + y, 0), rgb0: p, rgb1: q });
  }
  return { before: A.map((w) => w.w), after: B.map((w) => w.w), words: out };
}
