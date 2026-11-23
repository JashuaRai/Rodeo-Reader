// The checks of p396 to p398: what an edit may change. Not a scenario itself.
import { BLOCKS } from './lib_boldrun.mjs';
import { select, editorText } from './lib_edit.mjs';
export { assert } from './lib_editboxes.mjs';
import { assert } from './lib_editboxes.mjs';

// a block's printed characters (spaces left out), each bold or not, and where its parts meet
export function printedChars(b, blocks = BLOCKS) {
  const out = [];
  for (const l of blocks[b][4]) for (const q of l) for (const c of q.replace(/^\*/, '')) if (c !== ' ') out.push({ c, b: q[0] === '*' });
  return out;
}
const SIG = `(s) => JSON.stringify([s.family.replace(/["']/g, ''), s.weight, !!s.italic, +s.size.toFixed(3), s.color, +(s.stroke || 0).toFixed(3), (s.strike || []).map((d) => d.map((v) => +v.toFixed(2))), +(s.rise || 0).toFixed(2)])`;
const CHARS = `(lines, sig) => lines.flatMap((l) => l.runs.flatMap((r) => [...r.text].filter((c) => c !== ' ').map((c) => ({ c, s: sig(r.style) }))))`;
// the characters (spaces left out) with their styles: of the open editor's object as opened, or of the last text object
export const openChars = (t) => t.eval(`(${CHARS})(window.__ls.editor.active.obj.lines, ${SIG})`);
export const objChars = (t, i = 0) => t.eval(`(${CHARS})(window.__ls.doc.pages[${i}].objects.filter((o) => o.kind === 'text').at(-1).lines, ${SIG})`);
// the ink of each word of the open (or last) text object, where its layout puts it, on page i drawn at `scale`
export const wordInk = (t, scale, i = 0, obj = null) => t.eval(async ([scale, i, json]) => {
  const { layoutText, textWidth, renderComposite } = await import('./js/render.js');
  const a = window.__ls, page = a.doc.pages[i], o = json || page.objects.filter((x) => x.kind === 'text').at(-1);
  const c = await renderComposite(page, scale), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  const lay = layoutText(o), out = [];
  lay.lines.forEach((ln, li) => {
    const ch = [];
    ln.runs.forEach((r) => { let pre = ''; for (const k of r.text) { const x0 = ln.x + r.x + textWidth(pre, r.style); pre += k; ch.push({ k, x0, x1: ln.x + r.x + textWidth(pre, r.style), s: r.style.size }); } });
    for (let p = 0; p < ch.length; ) {
      if (ch[p].k === ' ') { p++; continue; }
      let e = p;
      while (e < ch.length && ch[e].k !== ' ') e++;
      const x0 = ch[p].x0 - 0.35, x1 = ch[e - 1].x1 + 0.35, y0 = ln.baseline - 0.8 * ch[p].s, y1 = ln.baseline + 0.27 * ch[p].s;
      let ink = 0;
      for (let y = Math.round(y0 * scale); y < Math.round(y1 * scale); y++) for (let x = Math.round(x0 * scale); x < Math.round(x1 * scale); x++) { const q = (y * c.width + x) * 4; ink += 255 - (d[q] + d[q + 1] + d[q + 2]) / 3; }
      out.push({ w: ch.slice(p, e).map((q) => q.k).join(''), ink: ink / 255 / scale / scale, li });
      p = e;
    }
  });
  return out;
}, [scale, i, obj]);
// a list of edits of a block: { what, sel: [a, b) in the editor's text, type }, their typed
// character's place in the printed characters and whose style it takes
export function editsOf(b, text, blocks = BLOCKS) {
  const P = printedChars(b, blocks), at = []; // (index in the editor's text of each printed character)
  for (let i = 0, k = 0; i < text.length; i++) if (!/\s/.test(text[i])) (at[k++] = i);
  const cut = P.findIndex((p, k) => k && p.b !== P[k - 1].b);
  const reg = P.map((p, k) => k).filter((k) => !P[k].b), bold = P.map((p, k) => k).filter((k) => P[k].b);
  const R = reg[Math.floor(reg.length / 2)], B = bold[Math.floor(bold.length / 2)];
  const E = [
    { what: 'a regular character changed', sel: [at[R], at[R] + 1], put: R, del: 1, like: R },
    { what: 'a bold character changed', sel: [at[B], at[B] + 1], put: B, del: 1, like: B },
    { what: 'typed at the end of the part before the boundary', sel: [at[cut - 1] + 1, at[cut - 1] + 1], put: cut, del: 0, like: cut - 1 },
    { what: 'the character before the boundary changed', sel: [at[cut - 1], at[cut - 1] + 1], put: cut - 1, del: 1, like: cut - 1 },
    { what: 'the character after the boundary changed', sel: [at[cut], at[cut] + 1], put: cut, del: 1, like: cut },
    { what: 'typed at the start', sel: [0, 0], put: 0, del: 0, like: 0 },
    { what: 'typed at the end', sel: [text.length, text.length], put: P.length, del: 0, like: P.length - 1 },
  ];
  if (text[at[cut] - 1] === ' ') E.push({ what: 'the boundary space deleted', sel: [at[cut] - 1, at[cut]], key: 'Backspace', put: -1, del: 0 });
  return E;
}
// make edit e in the open editor, commit, and check every character's style against what was opened
export async function makeEdit(t, b, e, opened, what) {
  await select(t, ...e.sel);
  if (e.key) await t.key(e.key);
  else await t.type('H');
  await t.key('Escape');
  await t.idle(50);
  const got = await objChars(t), want = opened.map((x) => ({ ...x }));
  if (e.put >= 0) want.splice(e.put, e.del, { c: 'H', s: opened[e.like].s });
  const line = (L) => L.map((x) => x.c).join('');
  assert(line(got) === line(want), `${what}: text ${line(got)}, want ${line(want)}`);
  const bad = want.map((w, k) => [k, w, got[k]]).filter(([, w, g]) => w.s !== g.s);
  assert(!bad.length, `${what}: ${bad.length} characters changed style: ${bad.slice(0, 2).map(([k, w, g]) => `${k} "${w.c}" ${g.s}, was ${w.s}`).join('; ')}`);
}
export { select, editorText };
