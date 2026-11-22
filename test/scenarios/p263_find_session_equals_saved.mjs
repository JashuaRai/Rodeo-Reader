// Find in the session equals Find on the saved file (post/kept-layer): over a list of
// page kinds (a clean scan upright, turned 90, 180 and 270, skewed 15 and 30 degrees;
// a scan with painted labels, one drawn out of reading order; repeated image tiles; a
// kept layer in register, 10 pt above and below the print, split at accents, in two
// fonts, tightly spaced) and actions (Recognize Text, Redo, erase a word, erase part of
// a word, Undo), after each action the words Find has indexed for each page and the
// hits of each phrase are the same in the session, on the normal Save reopened and on
// Export Flattened reopened (Find in the session speaks for a normal Save; Export
// Flattened is held to it too, but for pages marked flatOpen where its rules differ).
// Poppler's reading of each file is printed alongside (not asserted).
import { findCount, findWords, fileWords, sameBag, bagDiff } from './lib_find.mjs';

const KINDS = [
  // (open: pages that still differ, reported, not failed; each is a known open finding)
  { file: 'post_rotations', pages: [0, 1, 2, 3, 4, 5], redo: false, act: [0, 1, 4], phrases: ['delivery schedule', 'schedule before', 'warehouse coordinator', 'review the delivery'] },
  { file: 'post_mixed_labels', pages: [0, 1], redo: true, act: [1], phrases: ['annual report', 'report annual', 'project status', 'silver market', 'market delivery'] },
  // (flatOpen: a page where Export Flattened differs by design, on that page and that save
  // only: a letter-spaced painted label is carried as one word, as p157 has it)
  { file: 'post_spacing', pages: [7, 8], redo: true, act: [], flatOpen: { 7: 'letter-spaced label carried whole' }, phrases: ['paid'] },
  { file: 'post_kept_offsets', pages: [0, 1, 2], redo: true, act: [1], phrases: ['silver lantern', 'silver silver', 'silver market', 'file this notice'] },
  { file: 'post_pieces', pages: [3, 5], redo: true, act: [3], phrases: ['depart', 'part'] },
  { file: 'post_tj_threshold', pages: [0, 1], redo: true, act: [1], phrases: ['silver silver', 'silver lantern'] },
  // (review r3 of 2e7f2ae)
  { file: 'post_small_skew', pages: null, redo: false, act: [0], phrases: ['schedule before', 'delivery schedule'] },
  { file: 'post_matrix_kept', pages: null, redo: true, act: [], phrases: ['keep this replacement', 'archived replacement'] },
  { file: 'post_painted_seams', pages: null, redo: true, act: [], phrases: ['silver market delivery', 'market delivery'] },
  { file: 'post_paragraph_gap', pages: null, redo: false, act: [], phrases: ['warehouse address change', 'address change'] },
];

export default async ({ launch, OUT }) => {
  const fails = [];
  let n = 0;
  const state = async (t, k) => {
    const bags = {};
    for (const i of k.pages) bags[i] = await findWords(t, i);
    // (each phrase's hits per page)
    const hits = {};
    for (const q of k.phrases) {
      await findCount(t, q);
      hits[q] = await t.eval((pages) => pages.map((i) => window.__ls.search.quads(i).length), k.pages);
    }
    await t.eval(() => window.__ls.run('search.close'));
    return { bags, hits };
  };
  // the saved file, opened in a second tab: its Find state; the tab closed again
  const reopened = async (t, f, k) => {
    const tabs = await t.eval(() => window.__ls.tabs.length);
    await t.eval((f) => window.__ls.openPath(f), f);
    await t.win.waitForFunction((n) => window.__ls.tabs.length === n + 1 && window.__ls.doc?.pages.length > 0, tabs, { timeout: 30000 });
    await t.idle(500);
    const s = await state(t, k);
    await t.eval(() => window.__ls.commands.closeTab());
    await t.win.waitForFunction((n) => window.__ls.tabs.length === n, tabs, { timeout: 30000 });
    await t.eval(() => window.__ls.showTab(0));
    await t.idle(300);
    return s;
  };
  const check = async (t, k, what) => {
    await t.idle(300);
    const live = await state(t, k);
    const a = `${OUT}p263_${++n}.pdf`, f = `${OUT}p263_${n}_flat.pdf`;
    await t.save(a);
    await t.save(f, true);
    for (const [name, file] of [['Save', a], ['Export Flattened', f]]) {
      const r = await reopened(t, file, k);
      for (const i of k.pages) {
        const ex = name === 'Export Flattened' && k.flatOpen?.[i];
        if (!sameBag(live.bags[i], r.bags[i])) (ex ? console.log : (m) => fails.push(m))(`${ex ? 'BY DESIGN ' : ''}${k.file} p${i + 1} ${what}: session vs ${name} reopened: ${bagDiff(live.bags[i], r.bags[i])}`);
        const pop = fileWords(file, i);
        if (!sameBag(live.bags[i], pop)) console.log(`  (poppler ${name} ${k.file} p${i + 1} ${what}: ${bagDiff(live.bags[i], pop)})`);
      }
      for (const q of k.phrases) if (JSON.stringify(live.hits[q]) !== JSON.stringify(r.hits[q])) fails.push(`${k.file} ${what}: "${q}" ${live.hits[q]} in the session, ${r.hits[q]} in ${name} reopened`);
    }
    console.log(`${k.file} ${what}: ${JSON.stringify(live.hits)}`);
  };
  const erase = async (t, i, r) => {
    await t.tool('marquee');
    await t.drag(i, [[r[0], r[1]], [r[0] + r[2], r[1] + r[3]]]);
    await t.eval(() => window.__ls.eraseSelection());
    await t.idle(300);
  };
  const undo = async (t) => { await t.eval(() => window.__ls.commands.undo()); await t.idle(300); };
  // a recognized word's box on page i (the first word of the last line), whole or its first 60%
  const wordBox = (t, i, part) => t.eval(([i, part]) => {
    const l = window.__ls.doc.pages[i].ocr?.lines?.filter((l) => l.words?.length).at(-1), w = l?.words[0];
    return w && [w.x - 1, w.y - 1, (part ? 0.6 : 1) * w.w + (part ? 0 : 2), w.h + 2];
  }, [i, part]);

  for (const k of KINDS) {
    const t = await launch(`test/fixtures/${k.file}.pdf`);
    if (!k.pages) k.pages = [...Array(await t.eval(() => window.__ls.doc.pages.length)).keys()];
    await t.eval(async ([pages, redo]) => {
      const j = window.__lsOcr.start(pages.map((i) => window.__ls.doc.pages[i]), { redo });
      await j.promise;
    }, [k.pages, k.redo]);
    await check(t, k, k.redo ? 'Redo' : 'recognized');
    for (const i of k.act) {
      for (const part of [false, true]) {
        const r = await wordBox(t, i, part);
        if (!r) { fails.push(`${k.file} p${i + 1}: no recognized word to erase`); continue; }
        await erase(t, i, r);
        await check(t, k, `p${i + 1} ${part ? 'part of a word' : 'a word'} erased`);
        await undo(t);
        await check(t, k, `p${i + 1} undone`);
      }
    }
    await t.close();
  }
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p263 ok');
};
