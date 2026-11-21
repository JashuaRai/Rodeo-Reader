// Replace for the search feature. Rule: it changes exactly the characters of
// matches the user sees highlighted, in the document that was in front when
// the command started. What it can't do exactly it skips and counts.
//
// The operation is frozen when the command starts (document, query, options,
// replacement, the matches and their source characters). Inside the edit
// queue every page is checked again (still the same arrays it was indexed
// with, still the document in front) before anything changes.
//
// The text tool's path, minus the interactive editor: a match in the PDF's
// own text is found in the text model at its glyphs (hitLine, as a click
// there would), its block becomes an editable object (buildTextEdit, with the
// same patches), and only then is the match located in that object: the same
// text, at the same place, exactly once. The commit does what TextEditor.close
// + commitText do: run styles as the editor's spans compute them, same-style
// runs merged, empty runs dropped, withBox(rejustify(...)), rotated text
// keeping its anchor, an emptied object removed.
import { hitLine, buildTextEdit, rejustify } from '../textmodel.js';
import { withBox } from '../render.js';
import { anchorOf, styleCss, readStyle, keepAnchor } from '../texteditor.js';
import { buildEntry, isStale, lineTouched, matchGeometry, matchEntry, sourceRanges, pageGlyphs, fold } from './search-index.js';

const center = (q) => ({ x: (q[0] + q[2] + q[4] + q[6]) / 4, y: (q[1] + q[3] + q[5] + q[7]) / 4 });
const bbox = (q) => {
  const xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]];
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
};
const inBox = (c, q, pad) => {
  const b = bbox(q);
  return c.x >= b.x0 - pad && c.x <= b.x1 + pad && c.y >= b.y0 - pad && c.y <= b.y1 + pad;
};

// Skip reasons, counted and shown to the user.
export const WHY = {
  notEditable: 'not in text that can be edited (recognized text, vertical or right-to-left text, or part of a ligature or accented letter)',
  touched: 'in a paragraph that was already partly edited, erased or covered',
  changed: 'on a page that changed after the search',
  notFound: 'not found exactly in the editable text',
};

// What a match is, frozen: its page, the entry it came from, its source.
// Returns null when Replace can't be offered for it (with the reason).
export async function freezeTarget(page, entry, s, e, key) {
  const maps = page.source.type === 'pdf' ? await pageGlyphs(page) : null;
  const geo = matchGeometry(entry, s, e, maps, page.pdfPage);
  const t = { page, entry, s, e, text: fold(entry.text.slice(s, e), key), quads: geo.quads };
  if (!geo.editable || !geo.quads.length) return { ...t, why: 'notEditable' };
  const ranges = sourceRanges(entry, s, e);
  if (ranges[0].seg >= entry.nItems) {
    const x = entry.extra[ranges[0].seg - entry.nItems];
    t.kind = 'obj';
    t.o = x.o;
    t.runs = ranges.map((r) => {
      const y = entry.extra[r.seg - entry.nItems];
      return { li: y.li, ri: y.ri, a: r.a, b: r.b, src: y.o.lines[y.li].runs[y.ri].text.slice(r.a, r.b) };
    });
  } else t.kind = 'pdf';
  return t;
}

// Occurrences of the frozen query in one text object, with their runs and quads.
function occurrences(o, op) {
  const e = buildEntry({ objects: [o], layers: [], ocr: null }, null);
  const m = matchEntry(e, op.cq, op.key, op.wholeWord);
  const out = [];
  for (let j = 0; j < m.length; j += 2) {
    const g = matchGeometry(e, m[j], m[j + 1], null, null);
    if (!g.editable || !g.quads.length) continue;
    const runs = sourceRanges(e, m[j], m[j + 1]).map((r) => {
      const x = e.extra[r.seg];
      return { li: x.li, ri: x.ri, a: r.a, b: r.b };
    });
    out.push({ text: fold(e.text.slice(m[j], m[j + 1]), op.key), quads: g.quads, runs });
  }
  return out;
}

const styleMemo = new Map();
function editorStyle(st) {
  const k = JSON.stringify(st);
  let v = styleMemo.get(k);
  if (!v) {
    const span = document.createElement('span');
    span.style.cssText = styleCss(st);
    span.hidden = true;
    document.body.appendChild(span);
    v = readStyle(span);
    span.remove();
    styleMemo.set(k, v);
  }
  return { ...v };
}
// Replace source runs of each occurrence ([{ li, ri, a, b }]): the
// replacement goes where the first run's part was, the other parts go.
// Nothing outside the matches changes.
function replaceIn(o, occs, rep) {
  const lines = o.lines.map((ln) => ({ ...ln, runs: ln.runs.map((r) => ({ ...r })) }));
  const key = (r) => [r.li, r.ri, r.a];
  const cmp = (x, y) => y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
  // last occurrence first, so earlier offsets stay valid
  for (const runs of [...occs].sort((x, y) => cmp(key(x[0]), key(y[0])))) {
    [...runs].sort((x, y) => cmp(key(x), key(y))).forEach((r) => {
      const run = lines[r.li].runs[r.ri];
      const first = r === runs[0];
      run.text = run.text.slice(0, r.a) + (first ? rep : '') + run.text.slice(r.b);
    });
  }
  // what parseEditor gives back for these runs
  return lines.map((ln) => {
    const runs = [];
    for (const r0 of ln.runs) {
      if (!r0.text) continue;
      const r = { ...r0, style: editorStyle(r0.style) };
      const last = runs[runs.length - 1];
      if (last && JSON.stringify(last.style) === JSON.stringify(r.style)) last.text += r.text;
      else runs.push(r);
    }
    if (!runs.length) runs.push({ text: '', style: o.style }); // parseEditor's fallback
    return { ...ln, runs };
  });
}
// the committed object, or null when the text is gone (commitText removes it)
function commitLines(o, lines) {
  const anchor = o.rot ? anchorOf(o) : null;
  if (lines.every((l) => l.runs.every((r) => !r.text.trim()))) return null;
  let n = withBox(rejustify(withBox({ ...o, lines })));
  if (anchor) n = keepAnchor(n, anchor);
  return n;
}

// Run a frozen operation: op = { doc, idx, key, cq, wholeWord, rep, targets }.
// Returns { done, skipped: { reason: n }, cancelled }.
export async function runReplace(ctx, op) {
  const res = { done: 0, skipped: {}, cancelled: null };
  const skip = (why, n = 1) => n && (res.skipped[why] = (res.skipped[why] || 0) + n);
  const byPage = new Map();
  for (const t of op.targets) {
    if (t.why) {
      skip(t.why);
      continue;
    }
    if (!byPage.has(t.page)) byPage.set(t.page, []);
    byPage.get(t.page).push(t);
  }
  if (!byPage.size) return res;
  if (ctx.app.doc !== op.doc) return { ...res, cancelled: 'another document is in front' };
  await ctx.withTabLock(() => ctx.mutate(() => ctx.busy('Replacing…', async () => {
    // the queue can reach this after a tab switch
    if (ctx.app.doc !== op.doc) return void (res.cancelled = 'another document is in front');
    ctx.history().push();
    try {
      for (const [page, ts] of byPage) {
        const entry = ts[0].entry;
        if (!op.doc.pages.includes(page) || op.idx.entries.get(page) !== entry || isStale(entry, page)) {
          skip('changed', ts.length);
          continue;
        }
        await replaceOnPage(ctx, op, page, ts, res, skip);
      }
    } catch (err) {
      ctx.history().revertLast();
      throw err;
    }
    if (!res.done) ctx.history().revertLast();
  })));
  return res;
}

async function replaceOnPage(ctx, op, page, ts, res, skip) {
  const before = [page.objects, page.layers];
  // 1. matches in text objects: their runs must still say what was found
  const byObj = new Map();
  for (const t of ts.filter((t) => t.kind === 'obj')) {
    if (!byObj.has(t.o)) byObj.set(t.o, []);
    byObj.get(t.o).push(t);
  }
  for (const [o, list] of byObj) {
    const ok = page.objects.includes(o) && list.every((t) => t.runs.every((r) => o.lines[r.li]?.runs[r.ri]?.text.slice(r.a, r.b) === r.src));
    if (!ok) {
      skip('changed', list.length);
      continue;
    }
    // an existing object being edited again: its "original" is what it said before
    const n = commitLines({ ...o, original: JSON.stringify(o.lines) }, replaceIn(o, list.map((t) => t.runs), op.rep));
    page.objects = n ? page.objects.map((x) => (x === o ? n : x)) : page.objects.filter((x) => x !== o);
    res.done += list.length;
  }
  // 2. matches in the PDF's own text, block by block as the text tool edits them
  const pdf = ts.filter((t) => t.kind === 'pdf');
  if (!pdf.length) return finish();
  let model = await ctx.getTextModel(ctx.app, page, { ocr: page.source.type !== 'pdf' });
  const blocks = new Map();
  for (const t of pdf) {
    const c = center(t.quads[0]);
    let ln = hitLine(page, model, c.x, c.y);
    if (!ln && !model.ocrDone) {
      model = await ctx.getTextModel(ctx.app, page, { ocr: true });
      ln = hitLine(page, model, c.x, c.y);
    }
    if (!ln) {
      skip('notEditable');
      continue;
    }
    const k = ln.block || ln;
    if (!blocks.has(k)) blocks.set(k, { lines: ln.block ? ln.block.lines : [ln], ts: [] });
    blocks.get(k).ts.push(t);
  }
  // decided for every block before any of them changes the page
  const touched = new Set([...blocks.keys()].filter((k) => blocks.get(k).lines.some((l) => lineTouched(page, l))));
  for (const [k, { lines, ts: list }] of blocks) {
    if (touched.has(k)) {
      skip('touched', list.length);
      continue;
    }
    const { patches, obj } = await buildTextEdit(page, lines);
    const occ = occurrences(obj, op);
    const chosen = [];
    for (const t of list) {
      const c = center(t.quads[0]);
      const pad = Math.hypot(t.quads[0][6] - t.quads[0][0], t.quads[0][7] - t.quads[0][1]) * 0.25;
      // the same text, starting where the match does, and only one such
      const cands = occ.filter((o) => o.text === t.text && inBox(center(o.quads[0]), t.quads[0], pad) && inBox(c, o.quads[0], pad));
      if (cands.length === 1 && !chosen.includes(cands[0])) chosen.push(cands[0]);
      else skip('notFound');
    }
    if (!chosen.length) continue; // nothing changes in this block, not even its patches
    const n = commitLines(obj, replaceIn(obj, chosen.map((o) => o.runs), op.rep));
    page.layers = [...page.layers, ...patches];
    if (n) page.objects = [...page.objects, n];
    res.done += chosen.length;
  }
  return finish();
  function finish() {
    if (page.objects !== before[0] || page.layers !== before[1]) ctx.refresh(page);
  }
}

// One line for the toast: what happened, and what was skipped and why.
export function summary(res, total) {
  if (res.cancelled) return `Replace cancelled: ${res.cancelled}.`;
  const sk = Object.entries(res.skipped);
  const n = sk.reduce((a, [, v]) => a + v, 0);
  let s = `Replaced ${res.done} of ${total}.`;
  if (n) s += ' Skipped ' + sk.map(([k, v]) => `${v} ${WHY[k] || k}`).join('; ') + '.';
  return s;
}
