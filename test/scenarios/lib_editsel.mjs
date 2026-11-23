// The text editor's selection by the pointer (p384 onwards). Not a scenario itself.
// The expected caret for a point comes from the glyph boxes the editor draws, read here on
// their own (no function of the app): the line nearest the point, then the number of its glyphs
// whose middle is left of it; above the box the text's start, below it the text's end.
import { PDFDocument, StandardFonts, PDFName, setWordSpacing, beginText, endText, setFontAndSize, moveText, showText, PDFString, PDFOperator, PDFArray, PDFNumber, PDFHexString } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { showPage } from './lib_editboxes.mjs';
export { assert } from './lib_editboxes.mjs';
export const RING = 3; // CSS px around the box that belong to its text (its outline)

const PROSE = ['The morning visit was quiet and the', 'garden path had been swept before', 'anyone arrived. Two chairs stood by', 'the window, and the kettle was on.', 'A short walk followed after lunch,', 'then reading until the light went.', 'Supper came early that evening, as', 'the kitchen closed at six. Nobody', 'minded, and the talk went on until', 'the lamps were out.'];

// one page of made-up printed text; returns { file, blocks: { name: [x, y from the top] } }
export async function makeFile(name = 'editsel') {
  const d = await PDFDocument.create();
  const p = d.addPage([612, 792]);
  const f = await d.embedFont(StandardFonts.Helvetica), b = await d.embedFont(StandardFonts.HelveticaBold);
  const blocks = {};
  const at = (n, x, top) => ((blocks[n] = [x, top]), [x, 792 - top]);
  const put = (n, x, top, L, font = f, s = 9, g = 12.1) => { const [X, Y] = at(n, x, top); L.forEach((l, i) => p.drawText(l, { x: X, y: Y - g * i, size: s, font })); };
  put('caps', 100, 60, ['WAVY TODAY', '14 Harbor Lane', 'Fairview, NJ 07022']);
  put('bold', 100, 120, ['NORTH WING TOTALS', 'Room And Board'], b, 10, 13);
  put('one', 100, 170, ['Single short line of text'], f, 11);
  put('ten', 100, 210, PROSE, f, 9, 12.1);
  // a font the file only names, not embedded: matched to a system font
  const W = []; for (let c = 32; c < 127; c++) W.push(Math.round(f.widthOfTextAtSize(String.fromCharCode(c), 1000)));
  const desc = d.context.register(d.context.obj({ Type: 'FontDescriptor', FontName: 'ArialUnicodeMS', Flags: 32, FontBBox: [-500, -300, 1200, 1000], ItalicAngle: 0, Ascent: 905, Descent: -212, CapHeight: 716, StemV: 80 }));
  const au = d.context.register(d.context.obj({ Type: 'Font', Subtype: 'TrueType', BaseFont: 'ArialUnicodeMS', Encoding: 'WinAnsiEncoding', FirstChar: 32, LastChar: 126, Widths: W, FontDescriptor: desc }));
  p.node.setFontDictionary(PDFName.of('AU'), au);
  const raw = (n, x, top, L, g, ops) => { const [X, Y] = at(n, x, top); L.forEach((l, i) => p.pushOperators(beginText(), setFontAndSize('AU', 9), moveText(X, Y - g * i), ...ops(l, i), endText())); };
  raw('matched', 350, 60, ['MOSS GREEN', '22 Orchard Row', 'Millbrook, NJ 07011'], 12.1, (l) => [showText(PDFString.of(l))]);
  // kerned pairs (TJ)
  raw('kerned', 350, 120, ['AVATAR WAVE TOY', 'Type Today Very'], 12.1, (l) => [PDFOperator.of('TJ', [d.context.obj([...l].flatMap((c, k) => (k ? [PDFNumber.of(/[AVWTY]/.test(c) ? 60 : 10), PDFString.of(c)] : [PDFString.of(c)])))])]);
  // justified (word spacing)
  const J = PROSE.slice(0, 6), jw = 165, gaps = (l) => l.split(' ').length - 1, wid = (l) => f.widthOfTextAtSize(l, 9);
  raw('justified', 350, 210, J, 12.1, (l, i) => [setWordSpacing(i < J.length - 1 ? (jw - wid(l)) / gaps(l) : 0), showText(PDFString.of(l))]);
  const file = TMP + name + '.pdf';
  writeFileSync(file, await d.save());
  return { file, blocks };
}

// open the block at page point (x, y baseline) of page 0 with Edit Text
export async function openAt(t, [x, top]) {
  if (!(await t.eval(() => window.__ls.editor.isOpen))) await t.click(0, x + 5, top - 3);
  if (!(await t.eval(() => window.__ls.editor.isOpen))) throw new Error(`nothing opened at ${x},${top}`);
}
export async function zoomTo(t, z) {
  await t.eval((z) => window.__ls.setZoom(z), z);
  await t.idle(200);
  await showPage(t, 0);
}
// the editor's glyphs as drawn (client px), grouped into lines; offsets count characters only
export const layout = (t) => t.eval(() => {
  const el = document.querySelector('.text-editor'), lines = [], r = document.createRange();
  let n = 0;
  [...el.children].forEach((b) => {
    let prev = null, cur = null;
    const line = (soft) => lines.push((cur = { start: n, end: n, g: [], soft: false })) && soft && (lines.at(-2).soft = true);
    line(false);
    const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    for (let x = w.nextNode(); x; x = w.nextNode()) for (let i = 0; i < x.data.length; i++) {
      r.setStart(x, i), r.setEnd(x, i + 1);
      const q = r.getBoundingClientRect();
      if (prev && q.width && q.top - prev.top > 0.5 * prev.height) line(true);
      cur.g.push({ c: x.data[i], l: q.left, r: q.right, t: q.top, b: q.bottom });
      cur.end = ++n;
      if (q.width) prev = q;
    }
  });
  for (const l of lines) if (l.g.length) { l.x0 = l.g[0].l; l.x1 = l.g.at(-1).r; l.y = (l.g[0].t + l.g[0].b) / 2; }
  const e = el.getBoundingClientRect(), p = window.__ls.views.get(window.__ls.editor.active.page).el.getBoundingClientRect(), v = document.getElementById('viewport').getBoundingClientRect();
  const box = (q) => ({ l: q.left, r: q.right, t: q.top, b: q.bottom });
  return { lines, n, text: el.textContent, el: box(e), page: box(p), view: box(v) };
});
export function caretFor(L, x, y) {
  if (y < L.el.t - RING) return 0;
  if (y > L.el.b + RING) return L.n;
  let best = null;
  for (const l of L.lines) if (l.g.length && (!best || Math.abs(y - l.y) < Math.abs(y - best.y))) best = l;
  return best.start + best.g.filter((c) => (c.l + c.r) / 2 < x).length;
}
export const selected = (t) => t.eval(() => {
  const e = window.__ls.editor;
  return { open: e.isOpen, off: e.active ? e.selOffsets() : null, text: getSelection().toString(), backward: e.active && (() => { const s = getSelection(), r = s.rangeCount && s.getRangeAt(0); return !!r && s.anchorNode !== null && !s.isCollapsed && r.startContainer === s.focusNode && r.startOffset === s.focusOffset; })() };
});
export const collapse = (t) => t.eval(() => { const e = window.__ls.editor; e.caretToEnd(); });
// press at a, through the points, release
export async function drag(t, a, b, steps, { count = 1 } = {}) {
  a = a.map(Math.floor), b = b.map(Math.floor); // (as a real mouse)
  const m = t.win.mouse;
  await m.move(a[0], a[1]);
  for (let k = 1; k <= count; k++) { await m.down({ clickCount: k }); if (k < count) await m.up({ clickCount: k }); }
  for (let k = 1; k <= steps; k++) await m.move(a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps);
  await m.up({ clickCount: count });
  await t.win.waitForTimeout(25);
}
