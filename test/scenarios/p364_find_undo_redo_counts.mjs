// Find's count, list and highlights through Undo and Redo of typed text (integrator's
// regression in 67539f1: moveBack threw with no selection, and the count, kept as a number
// of its own, stayed wrong and went to -1). On a plain scan, a recognized scan and a vector
// page; Find opened after the text is typed (a hit is selected) and before it (none is); one
// box and two. Undo and Redo five times each: after each, the count, the pages, the list,
// the sidebar and the highlights equal a fresh reading of the page, nothing is logged as an
// error, and the selection, where there is one, is a listed hit. Then, with no hit left and
// none selected, everything that uses a selection, and Redo. Last, an error made inside
// the selection's handling leaves all of them right. Fails on 60a8f96.
import { settled } from './lib_find.mjs';

const wait = (t, f, a) => t.win.waitForFunction(f, a, { timeout: 45000, polling: 40 });
export default async ({ launch }) => {
  const fails = [];
  let n = 0;
  const bad = (what, got) => { fails.push(`${what}: ${JSON.stringify(got)}`); console.log(`BAD  ${what}: ${JSON.stringify(got)}`); };
  const compare = async (t, what, want) => {
    await settled(t);
    const r = await t.eval(async () => {
      const a = window.__ls, I = await import('./js/features/search-index.js'), { current } = await import('./js/ocrpage.js'), p = a.doc.pages[0];
      const box = (qs) => { const v = qs.flat(), xs = v.filter((_, k) => k % 2 === 0), ys = v.filter((_, k) => k % 2); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map((x) => Math.round(x * 2) / 2); };
      // a reading of the page made now, from nothing
      const raw = current(p) ? await I.savedText(a.doc, p) : await I.pdfText(p), e = I.buildEntry(p, raw), q = I.normalizeQuery('fee'), k = I.foldKey({}, q);
      const m = I.uniqueMatches(e, I.matchEntry(e, I.compileQuery(q.text, k), k, false)).m, fresh = [];
      for (let j = 0; j < m.length; j += 2) fresh.push(box(I.matchGeometry(e, m[j], m[j + 1], I.positionsOf(raw), false).quads));
      const s = a.search.state();
      return { fresh, drawn: a.search.quads(0).map(box), total: s.total, pages: s.pages, list: a.search.list().length, cur: s.cur, count: document.querySelector('#find-count').textContent, side: document.querySelector('.sr-head')?.textContent, rows: document.querySelectorAll('.sr-row').length };
    });
    n++;
    const N = r.fresh.length, ok = N === want && r.total === N && r.list === N && JSON.stringify(r.pages) === JSON.stringify(N ? [[0, N]] : []) && JSON.stringify(r.drawn) === JSON.stringify(r.fresh) && r.rows === N
      && r.side === (N ? `${N} match${N === 1 ? '' : 'es'} on 1 page` : 'No results') && (N ? r.count.endsWith(` of ${N}`) : r.count === 'No results') && (!r.cur || (r.cur.k >= 1 && r.cur.k <= N));
    const errs = t.logs.filter((l) => /pageerror|\[error\]/.test(l));
    if (!ok) bad(what, { want, ...r });
    if (errs.length) (bad(`${what}: logged`, errs.slice(0, 2)), t.logs.splice(0));
  };
  const add = async (t, y) => { await t.tool('addtext'); await t.click(0, 120, y); await t.win.keyboard.insertText('a fee'); await t.key('Escape'); await t.idle(150); };
  const find = async (t) => { await t.eval(() => window.__ls.run('search.find')); await t.win.fill('#find-q', 'fee'); await wait(t, () => { const s = window.__ls.search.state(); return s.query === 'fee' && s.done && s.last.done; }); await t.eval(() => window.__ls.search.showList()); };
  const PAGES = [['plain scan', 'post_fresh_clean', false], ['recognized scan', 'post_fresh_clean', true], ['vector page', 'post_vector_page', false]];
  const open = async (file, ocr) => {
    const t = await launch(`test/fixtures/${file}.pdf`);
    if (ocr) await t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]]); await j.promise; if (j.ocred !== 1) throw Error('no OCR'); });
    return t;
  };
  for (const [where, file, ocr] of PAGES) for (const selected of [true, false]) for (const boxes of [1, 2]) {
    const t = await open(file, ocr), what = `${where}, ${selected ? 'a hit selected' : 'none selected'}, ${boxes} box${boxes > 1 ? 'es' : ''}`;
    if (!selected) await find(t);
    for (let b = 0; b < boxes; b++) await add(t, 420 + 60 * b);
    if (selected) await find(t);
    await compare(t, `${what}: typed`, boxes);
    for (let k = 1; k <= 5; k++) {
      for (let b = 1; b <= boxes; b++) { await t.eval(() => window.__ls.commands.undo()); await compare(t, `${what}: undo ${k}.${b}`, boxes - b); }
      for (let b = 1; b <= boxes; b++) { await t.eval(() => window.__ls.commands.redo()); await compare(t, `${what}: redo ${k}.${b}`, b); }
    }
    await t.close();
  }
  // no hit left and so no selection (the typed box undone): everything that uses a selection,
  // then Redo brings the hit back, counted, listed and drawn as ever
  const DO = {
    'Next and Previous': (t) => t.eval(() => { const s = window.__ls.search; s.step(1); s.step(-1); s.step(1); }),
    'the list, Find closed and opened': (t) => t.eval(() => { const a = window.__ls; a.search.showList(); a.run('search.close'); a.run('search.find'); a.search.showList(); }),
    'a sweep': (t) => t.eval(() => { window.__ls.search.sweep(); window.__ls.search.sweep(); }),
    'another tab and back': async (t) => {
      await t.eval(() => window.__ls.openPath(window.__ls.doc.path.replace(/post_\w+\.pdf/, 'post_billing.pdf')));
      await wait(t, () => window.__ls.tabs.length === 2);
      await t.idle(400);
      await t.eval(() => window.__ls.showTab(0));
      await t.idle(300);
    },
    'its page recognized': (t) => t.eval(async () => { const j = window.__lsOcr.start([window.__ls.doc.pages[0]], { redo: true }); await j.promise; }),
  };
  for (const [where, file, ocr] of PAGES) for (const selected of [true, false]) for (const [name, act] of Object.entries(DO)) {
    const t = await open(file, ocr), what = `${where}, ${selected ? 'a hit selected' : 'none selected'}: undone, ${name}`;
    if (!selected) await find(t);
    await add(t, 420);
    if (selected) await find(t);
    await t.eval(() => window.__ls.commands.undo());
    await compare(t, `${what.split(',')[0]}: undone`, 0);
    await act(t);
    await compare(t, what, 0);
    await t.eval(() => window.__ls.commands.redo());
    await compare(t, `${what}, redone`, 1);
    await t.eval(() => window.__ls.search.step(1));
    await compare(t, `${what}, redone, Next`, 1);
    await t.close();
  }

  // an error inside the selection's handling: its old entry can't be read
  for (const [where, file, ocr] of PAGES) {
    const t = await open(file, ocr);
    await add(t, 420); await add(t, 480);
    await find(t);
    await t.eval(() => Object.defineProperty(window.__ls.search.entry(0), 'seg', { get() { throw new Error('made by p364'); } }));
    await t.eval(() => window.__ls.commands.undo());
    await t.idle(600);
    const made = t.logs.filter((l) => /could not be kept/.test(l)).length;
    if (!made) bad(`${where}: the error was reached`, t.logs.slice(-3));
    t.logs.splice(0);
    await compare(t, `${where}: after an error in the selection's handling`, 1);
    await t.eval(() => window.__ls.commands.redo());
    await compare(t, `${where}: and after the next edit`, 2);
    await t.close();
  }
  console.log(`${n} states, ${fails.length} failed`);
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p364 ok');
};
