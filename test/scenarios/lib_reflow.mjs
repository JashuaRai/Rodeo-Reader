import { PDFDocument } from 'pdf-lib';
import { readFileSync } from 'node:fs';
// Helpers for the paragraph-editing scenarios (p210-p239). Not a scenario itself.
export const assert = (c, m) => { if (!c) throw new Error(m); };
export const FIX = 'test/fixtures/text_reflow.pdf';

// The fixture's truth (lines as drawn, PDF coordinates), from its Subject.
export const truth = async () => JSON.parse((await PDFDocument.load(readFileSync(new URL('../../' + FIX, import.meta.url)), { updateMetadata: false })).getSubject());

// The open editor: its lines as shown (text, soft), wrap width, align.
export const shown = (t) => t.eval(() => {
  const ed = window.__ls.editor, a = ed.active;
  if (!a) return null;
  return { wrap: a.obj.wrap, align: a.obj.align, lines: ed.parse().map((l) => ({ text: l.runs.map((r) => r.text).join(''), soft: !!l.soft, dx: l.dx || 0 })), blocks: a.el.children.length, overlap: a.el.classList.contains('overlap') };
});

// Put the caret in the editor: `at` characters into the first occurrence of `str`.
export const caret = (t, str, at = 0) => t.eval(([str, at]) => {
  const ed = document.querySelector('.text-editor');
  const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = w.nextNode())) {
    const i = n.data.indexOf(str);
    if (i >= 0) {
      ed.focus();
      getSelection().collapse(n, i + at);
      return true;
    }
  }
  return false;
}, [str, at]);

// Select `str` in the editor (it may span text nodes), or the caret `at` into it.
export const select = (t, str, at = null) => t.eval(([str, at]) => {
  const ed = document.querySelector('.text-editor');
  const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT), nodes = [];
  let n, all = '';
  while ((n = w.nextNode())) nodes.push([n, all.length]), (all += n.data);
  const i = all.indexOf(str);
  if (i < 0) return false;
  const pos = (k) => { const [node, o] = nodes.findLast(([, o]) => o <= k); return [node, k - o]; };
  ed.focus();
  const sel = getSelection();
  if (at !== null) sel.collapse(...pos(i + at));
  else sel.setBaseAndExtent(...pos(i), ...pos(i + str.length));
  return true;
}, [str, at]);

// Glyph-box centers (page units) of every visible character: in the editor
// as the browser lays it out, and for a committed object through layoutText.
export const editorGlyphs = (t) => t.eval(() => {
  const a = window.__ls.editor.active, out = [];
  const w = document.createTreeWalker(a.el, NodeFilter.SHOW_TEXT), r = document.createRange();
  let n;
  while ((n = w.nextNode())) for (let i = 0; i < n.data.length; i++) {
    if (!n.data[i].trim()) continue;
    r.setStart(n, i);
    r.setEnd(n, i + 1);
    const b = r.getBoundingClientRect();
    const p = a.view.toUnits((b.left + b.right) / 2, (b.top + b.bottom) / 2);
    out.push({ ch: n.data[i], x: p.x, y: p.y });
  }
  return out;
});
export const objectGlyphs = (t, page, id) => t.eval(async ([page, id]) => {
  const { layoutText, textWidth: measure } = await import('./js/render.js');
  const { cssFont } = await import('./js/fonts.js');
  // where the browser puts a glyph box's middle relative to its baseline
  const mids = new Map();
  const mid = (st) => {
    const k = cssFont(st, st.size);
    if (!mids.has(k)) {
      const d = document.createElement('div'), sp = document.createElement('span'), m = document.createElement('span');
      d.style.cssText = `position:absolute;left:-9999px;top:0;font:${k};white-space:pre`;
      sp.textContent = 'Hg';
      m.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
      d.append(sp, m);
      document.body.append(d);
      const r = sp.getBoundingClientRect();
      mids.set(k, (r.top + r.bottom) / 2 - m.getBoundingClientRect().bottom);
      d.remove();
    }
    return mids.get(k);
  };
  const o = window.__ls.doc.pages[page].objects.find((x) => x.id === id);
  if (!o) return null;
  const lay = layoutText(o), out = [];
  const a = ((o.rot || 0) * Math.PI) / 180, cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  const turn = (x, y) => ({ x: cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), y: cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a) });
  for (const ln of lay.lines) for (const r of ln.runs) {
    const st = r.style, ch = [...r.text];
    // pen positions as the shaper places them (a kerning pair narrows its first glyph's box)
    let extra = 0;
    const pen = ch.map((c, k) => {
      const p = measure(ch.slice(0, k + 1).join(''), st) - measure(c, st) + extra;
      extra += (st.spacing || 0) + (c === ' ' ? st.wordSpacing || 0 : 0);
      return p;
    });
    pen.push(measure(r.text, st) + extra);
    ch.forEach((c, k) => {
      if (c.trim()) out.push({ ch: c, ...turn(ln.x + r.x + (pen[k] + pen[k + 1]) / 2, ln.baseline - (st.rise || 0) + mid(st)) });
    });
  }
  return out;
}, [page, id]);

// Same characters in the same places (within tol page units).
export function sameGlyphs(a, b, tol, what) {
  assert(a && b && a.length === b.length, `${what}: ${a?.length} glyphs in the editor, ${b?.length} committed`);
  const ox = 0, oy = 0;
  let worst = 0, at = -1;
  a.forEach((g, i) => {
    assert(g.ch === b[i].ch, `${what}: glyph ${i} is ${JSON.stringify(g.ch)} in the editor, ${JSON.stringify(b[i].ch)} committed`);
    const d = Math.hypot(g.x - b[i].x - ox, g.y - b[i].y - oy);
    if (d > worst) (worst = d), (at = i);
  });
  assert(worst <= tol, `${what}: glyph ${at} (${JSON.stringify(a[at]?.ch)}) is ${worst.toFixed(2)} units from where the editor showed it`);
  return worst;
}

// Commit with Escape and check the committed object lays out exactly as the editor showed it.
export async function commitSame(t, page, what, tol = 0.35) {
  const id = await t.eval(() => window.__ls.editor.active.obj.id);
  const g = await editorGlyphs(t);
  await t.key('Escape');
  const c = await objectGlyphs(t, page, id);
  const worst = sameGlyphs(g, c, tol, what);
  return { id, worst };
}

export const objLines = (t, page, id) => t.eval(([page, id]) => {
  const o = window.__ls.doc.pages[page].objects.find((x) => x.id === id);
  return o && { wrap: o.wrap, align: o.align, lines: o.lines.map((l) => ({ text: l.runs.map((r) => r.text).join(''), soft: !!l.soft, dx: l.dx || 0, rest: l.rest })) };
}, [page, id]);

// Scroll a page into view (page units y near the middle of the window).
export const scrollTo = (t, page, y = 0) => t.eval(([p, y]) => { const c = window.__ls.toClient(p, 0, y); document.getElementById('viewport').scrollBy(0, c.y - 400); }, [page, y]);

// The page as drawn (base, layers, objects) at 2 px per unit, kept under `key`.
export const snapPage = (t, page, key = 'orig') => t.eval(async ([p, key]) => {
  const { renderComposite } = await import('./js/render.js');
  const c = await renderComposite(window.__ls.doc.pages[p], 2);
  (window.__snaps ||= {})[key] = { w: c.width, h: c.height, d: c.getContext('2d').getImageData(0, 0, c.width, c.height).data };
}, [page, key]);
// Pixels that differ from snapshot `key` (by more than 24 in a channel),
// outside the rectangles `except` (page units): { n, box } of the differences.
export const diffPage = (t, page, key = 'orig', except = []) => t.eval(async ([p, key, except]) => {
  const { renderComposite } = await import('./js/render.js');
  const c = await renderComposite(window.__ls.doc.pages[p], 2), s = window.__snaps[key];
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  if (c.width !== s.w || c.height !== s.h) return { n: -1 };
  let n = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) {
    const i = (y * s.w + x) * 4;
    if (Math.abs(d[i] - s.d[i]) <= 24 && Math.abs(d[i + 1] - s.d[i + 1]) <= 24 && Math.abs(d[i + 2] - s.d[i + 2]) <= 24) continue;
    const ux = x / 2, uy = y / 2;
    if (except.some((r) => ux >= r.x && ux <= r.x + r.w && uy >= r.y && uy <= r.y + r.h)) continue;
    n++;
    x0 = Math.min(x0, ux); y0 = Math.min(y0, uy); x1 = Math.max(x1, ux); y1 = Math.max(y1, uy);
  }
  return { n, box: n ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null };
}, [page, key, except]);
// The history as a comparable state.
export const historyState = (t) => t.eval(() => { const h = window.__ls.history; return JSON.stringify([h.undoStack.length, h.redoStack.length, h.stateId]); });
// What an edit may change: its object's painted area and its erase patches.
export const editArea = (t, page, id) => t.eval(async ([p, id]) => {
  const { paintBounds } = await import('./js/render.js');
  const pg = window.__ls.doc.pages[p], o = pg.objects.find((x) => x.id === id);
  return [...(o ? [paintBounds(o)] : []), ...pg.layers.filter((l) => l.srcLines).map((l) => ({ x: l.x - 1, y: l.y - 1, w: l.w + 2, h: l.h + 2 }))];
}, [page, id]);

// The share of snapshot `key`'s dark pixels inside `rects` (page units) with
// no dark pixel within 1 unit in the page as drawn now (objects included):
// original glyphs that went missing (0 when every one is still shown).
export const inkLost = (t, page, rects, key = 'orig') => t.eval(async ([p, rects, key]) => {
  const { renderComposite } = await import('./js/render.js');
  const c = await renderComposite(window.__ls.doc.pages[p], 2), s = window.__snaps[key];
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  const dark = (a, i) => a[i] + a[i + 1] + a[i + 2] < 300;
  let n = 0, lost = 0;
  for (const r of rects) for (let y = Math.max(2, Math.floor(r.y * 2)); y < Math.min(s.h - 2, Math.ceil((r.y + r.h) * 2)); y++) for (let x = Math.max(2, Math.floor(r.x * 2)); x < Math.min(s.w - 2, Math.ceil((r.x + r.w) * 2)); x++) {
    if (!dark(s.d, (y * s.w + x) * 4)) continue;
    n++;
    let near = false;
    for (let dy = -2; dy <= 2 && !near; dy++) for (let dx = -2; dx <= 2 && !near; dx++) near = dark(d, ((y + dy) * s.w + x + dx) * 4);
    if (!near) lost++;
  }
  return n ? lost / n : 0;
}, [page, rects, key]);
// The erase patches an open edit put down (where the original glyphs were).
export const patchRects = (t, page) => t.eval((p) => window.__ls.doc.pages[p].layers.filter((l) => l.srcLines).map((l) => ({ x: l.x, y: l.y, w: l.w, h: l.h })), page);

// The source PDF's words on a page (pdfplumber: x0 is the first glyph's
// origin, top-left page units), and the open editor's words with the left
// edge of their first glyph; the editor's words must start where the
// source's did. Returns the largest difference and the word.
export async function wordsMatchSource(t, pdf, page) {
  const { py } = await import('../pdfcheck.mjs');
  const src = py(`import sys,json,pdfplumber
p=pdfplumber.open(sys.argv[1]).pages[int(sys.argv[2])]
H=float(p.height)
def base(w):
  c=min((c for c in p.chars if abs(c['x0']-w['x0'])<0.01 and c['top']>=w['top']-0.01 and c['bottom']<=w['bottom']+0.01), key=lambda c: c['x0'], default=None)
  return H-c['matrix'][5] if c else None
print(json.dumps([[w['text'],w['x0'],w['top'],w['bottom'],base(w)] for w in p.extract_words(use_text_flow=True,keep_blank_chars=False)]))`, pdf, String(page));
  const ed = await t.eval(() => {
    const a = window.__ls.editor.active, out = [], r = document.createRange();
    let n, prevSpace = true, block = null;
    const w = document.createTreeWalker(a.el, NodeFilter.SHOW_TEXT);
    while ((n = w.nextNode())) for (let i = 0; i < n.data.length; i++) {
      // (a new block is a new line: its first word starts fresh)
      let b = n.parentElement;
      while (b.parentElement !== a.el) b = b.parentElement;
      if (b !== block) (block = b), (prevSpace = true);
      const sp = !n.data[i].trim();
      if (!sp && prevSpace) {
        r.setStart(n, i); r.setEnd(n, i + 1);
        const b = r.getBoundingClientRect(), p = a.view.toUnits(b.left, (b.top + b.bottom) / 2), top = a.view.toUnits(b.left, b.top).y;
        // its baseline: the glyph box's top plus this font's ascent as the browser lays it out
        const cs = getComputedStyle(n.parentElement), font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const d = document.createElement('div'), sp2 = document.createElement('span'), mk = document.createElement('span');
        d.style.cssText = `position:absolute;left:-9999px;top:0;white-space:pre;font:${font}`;
        sp2.textContent = 'Hg';
        mk.style.cssText = 'display:inline-block;width:0;height:0';
        d.append(sp2, mk);
        document.body.append(d);
        const asc = mk.getBoundingClientRect().bottom - sp2.getBoundingClientRect().top;
        d.remove();
        out.push({ x: p.x, y: p.y, base: top + asc - (parseFloat(cs.verticalAlign) || 0), text: '' });
      }
      if (!sp) out.at(-1).text += n.data[i];
      prevSpace = sp;
    }
    return out;
  });
  // the source paragraph: the PDF's words inside the opened box, in reading
  // order; one editor word for each, same count, same order, same text
  const box = await t.eval(() => { const o = window.__ls.editor.active.obj; return { x: o.x, y: o.y, w: o.w, h: o.h }; });
  const para = src.filter(([, x0, top, bottom]) => (top + bottom) / 2 > box.y - 1 && (top + bottom) / 2 < box.y + box.h + 1 && x0 > box.x - 2 && x0 < box.x + box.w + 2)
    .sort((p, q) => (Math.abs(p[2] - q[2]) > 2 ? p[2] - q[2] : p[1] - q[1]));
  const a = para.map((w) => w[0]).join(' '), b = ed.map((w) => w.text).join(' ');
  if (para.length !== ed.length || a !== b) return { worst: Infinity, at: `words differ: ${para.length} in the PDF, ${ed.length} in the editor`, words: ed.length, pdf: a, editor: b };
  // both coordinates: where the word starts, and its baseline
  let worst = 0, at = null;
  ed.forEach((e, i) => {
    const d = Math.max(Math.abs(para[i][1] - e.x), para[i][4] == null ? 0 : Math.abs(para[i][4] - e.base));
    if (d > worst) (worst = d), (at = e.text);
  });
  return { worst, at, words: ed.length };
}

// A click on a line that must not open: no editor on that line's text (an
// empty box at the point is what such a click opens, for what is typed next).
export const lineRefused = (s) => !s || s.lines.every((l) => !l.text.trim());
