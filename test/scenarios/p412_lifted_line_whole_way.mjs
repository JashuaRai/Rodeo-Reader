// A printed line moved with the lasso, the whole way (moves, text editing, Find, Save and the text
// model's reading together): embedded faces, a bold label with its value, an underline and spread
// words. Edit Text opens it where it was dropped; Find has it there, once; it looks as printed; saved
// and opened again it is text there once, with a box a click opens; one letter edited and saved again
// too. A page never hovered or clicked before the lasso.
import { execFileSync } from 'node:child_process';
import { assert, showPage, boxesOf } from './lib_editboxes.mjs';
import { pixels, pixelDiff } from './lib_blocks.mjs';
import { mouse } from './lib_marquee.mjs';
import { findCount } from './lib_find.mjs';
import { editorText, select } from './lib_edit.mjs';
import { TMP } from '../tmp.mjs';

const root = new URL('../..', import.meta.url).pathname;
const src = TMP + 'p412.pdf';
execFileSync(root + 'test/.venv/bin/python', ['-c', `
import sys
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
root, out = sys.argv[1:]
pdfmetrics.registerFont(TTFont('C', root + 'renderer/fonts/Carlito-Regular.ttf'))
pdfmetrics.registerFont(TTFont('CB', root + 'renderer/fonts/Carlito-Bold.ttf'))
c = canvas.Canvas(out, pagesize=(612, 792))
for n in range(3):
    c.setFont('CB', 14); c.drawString(60, 740, 'Made up record page %d' % (n + 1))
    c.setFont('CB', 11); c.drawString(60, 650, 'Attending:')
    w = c.stringWidth('Attending: ', 'CB', 11)
    c.setFont('C', 11); c.drawString(60 + w, 650, 'Quentin Madeup %d' % (n + 1))
    u = c.stringWidth('Quentin Madeup %d' % (n + 1), 'C', 11)
    c.setLineWidth(0.6); c.line(60 + w, 648.3, 60 + w + u, 648.3)
    t = c.beginText(60, 560); t.setFont('C', 11); t.setWordSpace(6); t.textOut('A spread line numbered %d of words set apart' % (n + 1)); t.setWordSpace(0); c.drawText(t)
    c.setFont('C', 11); c.drawString(60, 500, 'A paragraph that stays where it is.')
    c.showPage()
c.save()
`, root, src]);

export default async ({ launch }) => {
  const t = await launch(src), m = await mouse(t);
  await t.eval(() => window.__lsGuides?.set(false));
  const DX = 120, DY = 180;
  const lasso = async (p, [x0, y0, x1, y1]) => {
    await t.eval((p) => window.__ls.scrollToPage(window.__ls.doc.pages[p], false), p);
    await t.idle(300);
    await m.fresh('lasso');
    await m.path(await Promise.all([[x0, y0], [(x0 + x1) / 2, y0 - 1], [x1, y0], [x1 + 1, (y0 + y1) / 2], [x1, y1], [(x0 + x1) / 2, y1 + 1], [x0, y1], [x0, y0 + 2]].map(([x, y]) => m.client(p, x, y))));
    await m.done();
  };
  const move = async (p, [x, y], dx, dy) => {
    const A = await m.client(p, x, y), B = await m.client(p, x + dx, y + dy);
    await m.ev('mouseMoved', A, 0);
    await m.ev('mousePressed', A, 1);
    await m.ev('mouseMoved', [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], 1);
    await t.win.waitForTimeout(40);
    await m.ev('mouseMoved', B, 1);
    await t.win.waitForTimeout(40);
    await m.ev('mouseReleased', B, 0);
    await m.done();
    await t.idle(300);
    await t.eval(() => window.__ls.run('deselect'));
  };
  const places = async (q, p) => {
    const n = await findCount(t, q);
    const r = { n, at: await t.eval((p) => window.__ls.search.quads(p).map((qs) => { const xs = qs.flatMap((k) => [k[0], k[2], k[4], k[6]]), ys = qs.flatMap((k) => [k[1], k[3], k[5], k[7]]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(Math.round); }), p) };
    await t.eval(() => window.__ls.run('search.close'));
    return r;
  };
  const opens = async (p, x, y, what) => {
    await t.tool('text');
    await showPage(t, p);
    assert((await boxesOf(t, p)).some((b) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h), `${what}: an edit box on it`);
    await t.click(p, x, y);
    await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 8000 });
    return editorText(t);
  };
  const save = async (name) => {
    const f = TMP + name;
    await t.save(f);
    return f;
  };
  const file = (f, p) => execFileSync('pdftotext', ['-raw', '-f', String(p + 1), '-l', String(p + 1), f, '-'], { encoding: 'utf8' }).replace(/\s+/g, ' ');
  // --- page 3: the label, its value and its underline ---
  await t.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[2], false));
  await t.idle(500);
  const R = { x: 56, y: 130, w: 200, h: 19 }, S = { x: 56, y: 219, w: 330, h: 18 };
  const was = await pixels(t, 2, R), wasS = await pixels(t, 2, S);
  await lasso(2, [52, 127, 250, 150]);
  await move(2, [100, 139], DX, DY);
  let o = await t.eval(() => window.__ls.doc.pages[2].objects.map((x) => [x.kind, x.lines?.map((l) => l.runs.map((r) => r.text).join('')).join('|')]));
  assert(o.some((x) => x[0] === 'text' && /Attending:.*Quentin Madeup 3|Quentin Madeup 3/.test(x[1])), 'dropped as text: ' + JSON.stringify(o));
  // --- the spread line ---
  await lasso(2, [52, 216, 400, 240]);
  await move(2, [100, 228], DX, DY);
  await t.eval(() => window.__ls.setTool('move'));
  await m.ev('mouseMoved', [5, 5], 0);
  await t.idle(400);
  for (const [what, a, b] of [['the label and value', was, { ...R, x: R.x + DX, y: R.y + DY }], ['the spread line', wasS, { ...S, x: S.x + DX, y: S.y + DY }]]) {
    const d = await pixelDiff(t, a, await pixels(t, 2, b), 60);
    console.log(what, JSON.stringify({ ink: d.inkRatio, shift: d.shift, n: d.n }));
    assert(Math.abs(d.inkRatio - 1) < 0.12 && Math.hypot(...d.shift) < 3 /* (a thin underline between two pixel rows is fainter) */, `${what} look as printed at the new place: ` + JSON.stringify({ ink: d.inkRatio, shift: d.shift }));
  }
  const here = (r, x, y, what) => assert(r.n === 1 && r.at.length === 1 && r.at[0][0] >= x - 4 && r.at[0][0] <= x + 110 && r.at[0][1] > y - 16 && r.at[0][3] < y + 8, `${what}: ` + JSON.stringify(r));
  here(await places('Madeup 3', 2), 60 + DX + 50, 142 + DY, 'Find has the value at its new place, once');
  here(await places('line numbered 3 of', 2), 60 + DX + 20, 232 + DY, 'Find has the spread line at its new place, once');
  const text = await opens(2, 60 + DX + 70, 139 + DY, 'in the session');
  assert(/Madeup 3/.test(text), 'Edit Text opens the moved value: ' + text);
  await t.key('Escape');
  // --- saved, opened again ---
  const f = await save('p412-a.pdf'), words = file(f, 2);
  for (const w of ['Attending:', 'Quentin Madeup 3', 'A spread line numbered 3 of words set apart', 'A paragraph that stays']) assert(words.split(w).length === 2, `"${w}" once in the saved file: ${words}`);
  await t.eval((f) => window.__ls.openPath(f), f);
  await t.win.waitForFunction((f) => window.__ls.doc?.path === f && window.__ls.doc.pages.length === 3, f, { timeout: 30000 });
  await t.idle(500);
  here(await places('Madeup 3', 2), 60 + DX + 50, 142 + DY, 'reopened: Find has the value at its new place, once');
  here(await places('line numbered 3 of', 2), 60 + DX + 20, 232 + DY, 'reopened: Find has the spread line at its new place, once');
  await t.eval(() => window.__ls.scrollToPage(window.__ls.doc.pages[2], false));
  await t.idle(500);
  const again = await opens(2, 60 + DX + 70, 139 + DY, 'reopened');
  assert(/Madeup 3/.test(again), 'reopened: Edit Text opens the moved value: ' + again);
  const k = again.indexOf('Madeup 3') + 7;
  await select(t, k, k + 1);
  await t.type('8');
  await t.key('Escape');
  await t.idle(200);
  const g = await save('p412-b.pdf'), end = file(g, 2);
  assert(end.split('Quentin Madeup 8').length === 2 && !/Madeup 3/.test(end), 'edited there and saved again: ' + end);
  const errs = t.errors().filter((l) => !/willReadFrequently/.test(l));
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
