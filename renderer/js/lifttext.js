// The printed text a pixel selection holds, lifted as text (app.js selectionParts): the lines of the
// page's text model whose glyphs' ink lies wholly inside the selection's mask leave the page as a
// text edit takes them (textmodel.js buildTextEdits: their operators go, nothing else is touched) and
// travel as text objects. A line with any of its ink outside stays with the picture, whole.
import { freshModel, textModelFor, readInk, buildTextEdits, isConsumed, erasedPart, linesBox } from './textmodel.js';
import { rasterInfo } from './render.js';
import { textContent, baseViewport, withPage, Util } from './pdfengine.js';

const meets = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
// Is any of the PDF's own text near rect r (page units)? (pdf.js's text content, read for Find too: the
// model, and the edit copy of the file it opens, only for a selection that has text)
async function textNear(page, r) {
  const tc = await withPage(page.pdfPage, () => textContent(page.pdfPage)), vp = baseViewport(page.pdfPage);
  return tc.items.some((it) => {
    if (!it.str?.trim()) return false;
    const t = Util.transform(vp.transform, it.transform), k = Math.hypot(t[0], t[1]) || 1, h = Math.hypot(t[2], t[3]) || 1;
    const u = [(t[0] / k) * it.width, (t[1] / k) * it.width], v = [(t[2] / h) * h, (t[3] / h) * h];
    const xs = [t[4], t[4] + u[0], t[4] + v[0], t[4] + u[0] + v[0]], ys = [t[5], t[5] + u[1], t[5] + v[1], t[5] + u[1] + v[1]];
    const x = Math.min(...xs) - h * 0.3, y = Math.min(...ys) - h * 0.3;
    return meets({ x, y, w: Math.max(...xs) + h * 0.3 - x, h: Math.max(...ys) + h * 0.3 - y }, r);
  });
}
function inQuad(q, x, y) {
  let s = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = q[i], [bx, by] = q[(i + 1) % 4], c = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (c && s && Math.sign(c) !== s) return false;
    if (c) s = Math.sign(c);
  }
  return true;
}
// is all of line ln's glyph ink inside mask m (work px)? (the ink of a rule through a glyph's cell isn't its)
function inMask(ln, m, ws) {
  let n = 0;
  for (const { ink } of ln._ink || []) for (let i = 0; i < ink.length; i += 2) {
    const x = Math.floor(ink[i] * ws) - m.x, y = Math.floor(ink[i + 1] * ws) - m.y;
    if (x >= 0 && y >= 0 && x < m.w && y < m.h && m.data[y * m.w + x] > 100) n++;
    else if ((ln._bounds || []).some((q) => inQuad(q, ink[i], ink[i + 1]))) return false;
  }
  return n > 0;
}
// { patches, objs }: the text the mask holds, built as a click would open it, box by box (one for each
// stretch of whole lines of a block); null when it holds none. Nothing on the page changes.
export async function maskText(app, page, mask) {
  if (page.source.type !== 'pdf') return null;
  const ws = page.workScale, r = { x: mask.x / ws, y: mask.y / ws, w: mask.w / ws, h: mask.h / ws };
  await rasterInfo(page);
  if (page.scan && !page.vectorText.some((b) => meets(b, r))) return null; // (a scan: what is printed on it, if anything)
  if (!freshModel(page) && !(await textNear(page, r))) return null;
  if (freshModel(page) && !freshModel(page).lines.some((l) => l.source === 'vector' && meets(linesBox([l]), r))) return null;
  const model = await textModelFor(app, page), all = model.lines;
  await readInk(page, all); // (textModelFor reads it only on a page with pixel edits)
  const held = new Set(all.filter((l) => l.source === 'vector' && meets(linesBox([l]), r) && !isConsumed(page, l) && inMask(l, mask, ws) && !erasedPart(page, l)));
  const runs = [];
  for (const l of all) {
    if (!held.has(l) || runs.some((q) => q.includes(l))) continue;
    const L = l.block?.lines || [l];
    let a = L.indexOf(l), b = a;
    while (a > 0 && held.has(L[a - 1])) a--;
    while (b < L.length - 1 && held.has(L[b + 1])) b++;
    runs.push(a < 0 ? [l] : L.slice(a, b + 1));
  }
  if (!runs.length) return null;
  const made = await buildTextEdits(page, runs);
  return { patches: made.flatMap((m) => m.patches), objs: made.map((m) => m.obj) };
}
