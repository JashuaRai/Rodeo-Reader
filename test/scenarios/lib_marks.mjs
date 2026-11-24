// The Whole mark scenarios (p460, p461): their pages, and how far a page is from the same page without its signature.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
export const assert = (c, m) => { if (!c) throw new Error(m); };
const root = new URL('..', import.meta.url).pathname;
export function fixtures() {
  execFileSync(root + '.venv/bin/python', [root + 'gen/make_marks.py', TMP]);
  return { file: TMP + 'marks.pdf', base: TMP + 'base.pdf', pages: JSON.parse(readFileSync(TMP + 'marks.json', 'utf8')) };
}
// where a page shows ink (at 300 dpi), as the file would be printed
export const ink = (t, p) => t.eval(async (p) => {
  const R = await import('./js/render.js'), pg = window.__ls.doc.pages[p], s = 300 / 72;
  const c = await R.areaRegion(pg, { x: 0, y: 0, w: pg.width, h: pg.height }, s, { objects: true }), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  const o = new Uint8Array(c.width * c.height);
  for (let i = 0; i < o.length; i++) o[i] = Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
  (window.__ink ||= {})[p] = { W: c.width, H: c.height, o };
  return [c.width, c.height];
}, p);
// the page as it is now against `ref` (a picture kept with keep()): pixels with too much ink (left),
// with too little (lost); those in one of the rects `skip` (units) are counted apart
export const keep = async (t, p, name) => { await ink(t, p); await t.eval(([p, n]) => ((window.__kept ||= {})[n] = window.__ink[p]), [p, name]); };
export const against = async (t, p, name, skip = []) => {
  await ink(t, p);
  return t.eval(([p, n, skip]) => {
    const A = window.__ink[p], R = window.__kept[n], s = 300 / 72, r = { left: 0, lost: 0, skipped: 0, skippedLost: 0, at: [] };
    for (let y = 0; y < A.H; y++) for (let x = 0; x < A.W; x++) {
      const i = y * A.W + x, a = A.o[i], q = R.o[i];
      if (Math.abs(a - q) <= 60) continue;
      const out = skip.some((b) => x >= b[0] * s && x <= (b[0] + b[2]) * s && y >= b[1] * s && y <= (b[1] + b[3]) * s);
      if (out) a < q ? r.skipped++ : r.skippedLost++;
      else if (a < q) r.left++;
      else r.lost++;
      if (!out && r.at.length < 6) r.at.push([+(x / s).toFixed(1), +(y / s).toFixed(1), a, q]);
    }
    return r;
  }, [p, name, skip]);
};
export const mark = (t) => t.eval(() => { const s = window.__ls.eraseMark.shown(); return s && { page: window.__ls.doc.pages.indexOf(s.page), obj: !!s.obj, x: s.x, y: s.y, w: s.w, h: s.h, n: s.mask?.data.reduce((n, v) => n + (v > 100), 0) }; });
// the pointer there, and what it shows once the page's ink is read: { ms, mark }
export async function point(t, p, x, y) {
  const c = await t.pt(p, x, y);
  await t.win.mouse.move(c.x + 1, c.y + 1);
  await t.win.waitForTimeout(700);
  await t.win.mouse.move(c.x, c.y);
  await t.win.waitForTimeout(120);
  return mark(t);
}
export const layers = (t, p) => t.eval((p) => window.__ls.doc.pages[p].layers.length, p);
export const hint = (t) => t.eval(() => document.getElementById('status-hint').textContent);
export const undoDepth = (t) => t.eval(() => window.__ls.history.undoStack.length);
