// Find helpers for the integ scenarios (p243-p247). Not a scenario itself.
// Find settled, by its own signal (search.state().done: every page read as it is now, searched,
// and shown), once the edits asked for have been made. No fixed time: an edit leaves Find
// unsettled from the assignment that makes it.
export const settled = async (t) => {
  await t.win.waitForFunction(() => !window.__ls?.pending && document.getElementById('busy').hidden && window.__ls.search.state().done, null, { timeout: 90000, polling: 20 });
};
export const findCount = async (t, q) => {
  await t.eval(() => window.__ls.run('search.find'));
  await t.win.fill('#find-q', q);
  await t.win.waitForFunction((q) => { const s = window.__ls.search.state(); return s.query === q && s.done; }, q, { timeout: 30000, polling: 75 });
  await t.win.waitForTimeout(300);
  return t.eval(() => window.__ls.search.state().total);
};
import { execFileSync } from 'node:child_process';
const norm = (w) => w.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); // (canonically equal forms are one word)
const bag = (words) => {
  const m = {};
  for (const w of words.map(norm).filter(Boolean)) m[w] = (m[w] || 0) + 1;
  return m;
};
// the words of page i (0-based) as Find has indexed them (each glyph once), and as
// Poppler extracts them from `file`: word -> count, case and punctuation aside
export const findWords = async (t, i) => {
  await t.eval(() => window.__ls.run('search.find'));
  await t.win.waitForFunction(() => window.__ls.search.state().done, null, { timeout: 30000, polling: 75 });
  await t.win.waitForTimeout(300);
  const text = await t.eval(async (i) => {
    const { sourceText } = await import('./js/features/search-index.js');
    const e = window.__ls.search.entry(i);
    return e ? sourceText(e, () => true).text.join('') : '';
  }, i);
  return bag(text.split(/\s+/));
};
export const fileWords = (file, i) => bag(execFileSync('pdftotext', ['-raw', '-f', String(i + 1), '-l', String(i + 1), file, '-'], { encoding: 'utf8' }).split(/\s+/));
export const sameBag = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
export const bagDiff = (a, b) => {
  const out = [];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if ((a[k] || 0) !== (b[k] || 0)) out.push(`${k}: find ${a[k] || 0}, file ${b[k] || 0}`);
  return out.join('; ');
};
// Each hit of the current query on page i (0-based) against the recognized words that
// spell it: every quad's centre inside the box of a run of recognized words on one line
// that reads the query (whole words, case and punctuation aside). Hits no recognized run
// spells (the page's own printed text) are counted as `unchecked`.
// { hits, checked, unchecked, bad: [{ hit, c, boxes }] }
export const hitsOnWords = (t, i, q) => t.eval(([i, q]) => {
  const n = (w) => w.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const want = q.split(/\s+/).map(n).filter(Boolean);
  const boxes = [];
  for (const l of window.__ls.doc.pages[i].ocr?.lines || []) {
    const ws = l.words || [];
    for (let a = 0; a + want.length <= ws.length; a++) {
      if (!want.every((t, k) => n(ws[a + k].text) === t)) continue;
      const run = ws.slice(a, a + want.length), x0 = Math.min(...run.map((w) => w.x)), y0 = Math.min(...run.map((w) => w.y));
      boxes.push([x0, y0, Math.max(...run.map((w) => w.x + w.w)), Math.max(...run.map((w) => w.y + w.h))]);
    }
  }
  const out = { hits: 0, checked: 0, unchecked: 0, bad: [] };
  for (const [h, qs] of window.__ls.search.quads(i).entries()) {
    out.hits++;
    if (!boxes.length) { out.unchecked++; continue; }
    out.checked++;
    for (const qd of qs) {
      const cx = (qd[0] + qd[2] + qd[4] + qd[6]) / 4, cy = (qd[1] + qd[3] + qd[5] + qd[7]) / 4;
      if (!boxes.some((b) => cx >= b[0] - 1 && cx <= b[2] + 1 && cy >= b[1] - 1 && cy <= b[3] + 1)) out.bad.push({ hit: h, c: [Math.round(cx), Math.round(cy)], boxes: boxes.map((b) => b.map(Math.round)) });
    }
  }
  return out;
}, [i, q]);
