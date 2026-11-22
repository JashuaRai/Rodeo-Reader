// Find helpers for the integ scenarios (p243-p247). Not a scenario itself.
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
