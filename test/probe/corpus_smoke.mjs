// probe: the whole app on one real document, hidden.
//   env -u ELECTRON_RUN_AS_NODE node test/probe/corpus_smoke.mjs <file.pdf> [packaged]
// Opens it, jumps to the middle page, edits a paragraph with the Text tool,
// moves a marquee selection on another page, adds page numbers to every page,
// runs Find for a common word, runs Recognize Text on five pages, saves to
// test/out, reopens the saved file and checks the page count, that the edited
// text and the page numbers are found by Find, and qpdf --check. Prints numbers
// only (times, peak memory, counts), never document text. The saved file stays
// in test/out (gitignored).
import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { launch, OUT } from '../driver.mjs';

const file = process.argv[2];
const name = basename(file, '.pdf');
const out = `${OUT}corpus_${name}.pdf`;
const TOKEN = 'ZQXEDIT';
const MB = 1024; // getAppMetrics is in KB
const res = { file: name, steps: {}, failures: [] };

// peak memory while a step runs: every process of the app, and the page (Tab) process
let t;
async function step(label, fn) {
  let peakAll = 0, peakTab = 0, stop = false;
  const sample = async () => {
    while (!stop) {
      try {
        const m = await t.app.evaluate(({ app }) => app.getAppMetrics().map((x) => [x.type, x.memory.workingSetSize]));
        peakAll = Math.max(peakAll, m.reduce((s, [, kb]) => s + kb, 0));
        peakTab = Math.max(peakTab, ...m.filter(([ty]) => ty === 'Tab').map(([, kb]) => kb));
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
  };
  const s = t ? sample() : null;
  const t0 = Date.now();
  let value, error = null;
  try {
    value = await fn();
  } catch (e) {
    error = String(e?.message || e).split('\n')[0].slice(0, 200);
    res.failures.push(`${label}: ${error}`);
  }
  stop = true;
  await s;
  res.steps[label] = { s: +((Date.now() - t0) / 1000).toFixed(2), peakMB: Math.round(peakAll / MB), tabMB: Math.round(peakTab / MB), ...(error ? { error } : {}) };
  return value;
}
const find = async (q) => {
  await t.eval(() => window.__ls.features.runCommand('search.find'));
  await t.win.fill('#find-q', q);
  await t.win.waitForFunction(() => { const s = window.__ls.search.state(); return s.done && s.query !== null; }, null, { timeout: 120000, polling: 100 });
  await t.win.waitForTimeout(300);
  return t.eval(() => window.__ls.search.state().total);
};

// 1. open
const t0 = Date.now();
t = await launch(file, { timeout: 300000 });
res.steps.open = { s: +((Date.now() - t0) / 1000).toFixed(2) };
const n = await t.eval(() => window.__ls.doc.pages.length);
res.pages = n;
const mid = Math.floor(n / 2);

// 2. jump to the middle page
await step('jump', () => t.eval(async (mid) => {
  const a = window.__ls, p = a.doc.pages[mid], v = a.views.get(p);
  a.features.scrollToPage(p, false);
  for (let i = 0; i < 1000 && !(v.visible && v.paintedAt); i++) await new Promise((r) => setTimeout(r, 10));
  if (!v.paintedAt) throw new Error('middle page not painted');
}, mid));

// 3. a paragraph edited with the Text tool, on the middle page or the next one with text
const edited = await step('textEdit', async () => {
  await t.tool('text');
  for (let k = 0; k < 6; k++) {
    const pi = Math.min(n - 1, mid + k);
    const ln = await t.eval(async (pi) => {
      const { getTextModel } = await import('./js/textmodel.js');
      const a = window.__ls, p = a.doc.pages[pi];
      a.features.scrollToPage(p, false);
      const m = await getTextModel(a, p, { ocr: p.source.type !== 'pdf' || !(p.vectorText?.length) });
      const b = m.blocks.find((b) => b.lines.length >= 2 && b.lines[0].w > 80 && Math.abs(b.lines[0].angle || 0) < 0.02) || m.blocks.find((b) => b.lines[0].w > 40);
      if (!b) return null;
      const l = b.lines[0];
      return { x: l.x + Math.min(20, l.w / 3), y: (l.top + l.bottom) / 2, lines: b.lines.length };
    }, pi);
    if (!ln) continue;
    await t.click(pi, ln.x, ln.y);
    await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { timeout: 60000 }).catch(() => {});
    if (!(await t.eval(() => window.__ls.editor.isOpen))) continue;
    await t.type(` ${TOKEN} more words typed into this paragraph so that it re-wraps`);
    await t.key('Escape');
    await t.idle();
    const ok = await t.eval(([pi, tok]) => window.__ls.doc.pages[pi].objects.some((o) => o.kind === 'text' && JSON.stringify(o.lines).includes(tok)), [pi, TOKEN]);
    if (!ok) throw new Error(`page ${pi + 1}: the edit was not committed`);
    return { page: pi + 1, paragraphLines: ln.lines };
  }
  throw new Error('no editable paragraph found near the middle page');
});
res.edit = edited || null;

// 4. a marquee selection moved on another page
await step('lassoMove', async () => {
  const pi = Math.max(0, mid - 3);
  await t.tool('marquee');
  const before = await t.eval((pi) => window.__ls.doc.pages[pi].layers.length, pi);
  await t.drag(pi, [[100, 120], [260, 200]]);
  await t.drag(pi, [[180, 160], [200, 175], [220, 190]]);
  await t.key('Escape');
  const after = await t.eval((pi) => window.__ls.doc.pages[pi].layers.length, pi);
  if (after <= before) throw new Error(`page ${pi + 1}: nothing moved`);
});

// 5. page numbers on every page
// (a page where the stamp would cover a link or form field is left out on
// purpose, and the feature says so: res.blocked)
let stampWant = n;
await step('pageNumbers', async () => {
  const r = await t.eval(async () => { const r = await window.__ls.features.pagenumbers.applySet({ slots: { bc: 'Page {page} of {total}' } }); return { blocked: (r.blocked || []).map((i) => i + 1), misfit: (r.misfit || []).length }; });
  await t.idle();
  res.stampBlocked = r.blocked;
  stampWant = n - r.blocked.length;
  const k = await t.eval(() => window.__ls.doc.pages.filter((p) => p.objects.some((o) => o.tag?.kind === 'hf')).length);
  if (k !== stampWant) throw new Error(`stamped ${k} of ${n} pages (${r.blocked.length} blocked)`);
});

// 6. Find a common word
res.findThe = await step('find', () => find('the'));

// 7. Recognize Text on five pages
res.ocr = await step('ocr5', () => t.eval(async (mid) => {
  const a = window.__ls, o = window.__lsOcr, pages = [];
  // five pages Recognize Text reads (with Redo: those that already have text too)
  for (let i = mid + 6; i < a.doc.pages.length && i < mid + 200 && pages.length < 5; i++) if (!(await o.plan(a.doc.pages[i], true)).skip) pages.push(a.doc.pages[i]);
  const j = o.start(pages, { redo: true });
  await j.promise;
  return { pages: pages.map((p) => a.doc.pages.indexOf(p) + 1), read: j.ocred ?? j.done, failed: j.failed?.length ?? 0, kept: j.kept, skipped: j.skipped };
}, mid));

// 8. save
await step('save', async () => {
  await t.save(out);
});
const errs = t.errors().filter((e) => !/Warning: /.test(e));
if (errs.length) res.failures.push(`console: ${errs.length} error(s): ${errs.slice(0, 3).map((e) => e.slice(0, 120)).join(' | ')}`);
await t.close();
t = null;

// 9. reopen the saved file
const t1 = Date.now();
t = await launch(out, { timeout: 300000 });
res.steps.reopen = { s: +((Date.now() - t1) / 1000).toFixed(2) };
const n2 = await t.eval(() => window.__ls.doc.pages.length);
if (n2 !== n) res.failures.push(`reopened page count ${n2}, want ${n}`);
res.reopen = {};
res.reopen.token = await step('findEdited', () => find(TOKEN));
res.reopen.pageNumbers = await step('findPageNumbers', () => find(`of ${n}`));
if (edited && !(res.reopen.token >= 1)) res.failures.push('the edited text is not found after reopen');
if (!(res.reopen.pageNumbers >= stampWant)) res.failures.push(`page numbers found ${res.reopen.pageNumbers} times after reopen, want ${stampWant}`);
await t.close();

// 10. qpdf --check
try {
  execFileSync('qpdf', ['--check', out], { stdio: 'pipe' });
  res.qpdf = 'ok';
} catch (e) {
  res.qpdf = e.status === 3 ? 'warnings' : 'errors';
  if (e.status !== 3) res.failures.push('qpdf --check failed');
}
console.log('SMOKE ' + JSON.stringify(res));
process.exit(0);
