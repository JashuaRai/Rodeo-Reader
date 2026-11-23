// Find in the session equals Find on the saved file, per page (post/kept-layer): the
// machinery of p263 and the scenarios that extend it (p344, p345). Not a scenario itself.
// After each action, for each page of the kind: the words Find has indexed and the hits
// of each phrase are the same in the session, on the normal Save reopened and on Export
// Flattened reopened (but for pages marked flatOpen, where its rules differ by design);
// and each hit's highlight has its centre inside the printed word's box (the recognized
// or typed words that spell it; hits on the page's own printed text are counted apart);
// and no hit is placed without its glyphs (by its share of an item, or as a whole item),
// unless the kind says noFallback: false.
// Poppler's reading of each file is printed alongside (not asserted).
import { findWords, fileWords, sameBag, bagDiff } from './lib_find.mjs';

// The words that spell q on page i: runs of recognized words, with typed words (text
// objects) put on the recognized line they sit on, in order along it; else runs of the
// page's own words (the printed text Save keeps, findOwn), in content order. Each hit's
// quads against those runs' boxes: centre inside, no wider or taller than the word but for a
// margin. { hits, checked, unchecked, bad, share, whole }
export const highlights = (t, i, q) => t.eval(async ([i, q]) => {
  const { findOwn, ownWords } = await import('./js/ocrpage.js');
  // (as Find folds an unaccented query: case and accents aside)
  const n = (w) => w.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); // (and a ligature is its letters)
  const want = q.split(/\s+/).map(n).filter(Boolean);
  const page = window.__ls.doc.pages[i];
  const lines = (page.ocr?.lines || []).map((l) => ({ box: [l.x, l.y, l.x + l.w, l.y + l.h], words: l.words.map((w) => ({ text: w.text, b: [w.x, w.y, w.x + w.w, w.y + w.h] })) }));
  for (const o of page.objects) {
    if (o.kind !== 'text') continue;
    const words = o.lines.map((ln) => ln.runs.map((r) => r.text).join('')).join(' ').split(/\s+/).filter(Boolean);
    const b = [o.x, o.y, o.x + o.w, o.y + o.h], cy = o.y + o.h / 2;
    // (one word per box in the scenarios: its box is the object's)
    const typed = words.map((text) => ({ text, b }));
    const L = lines.find((l) => cy > l.box[1] && cy < l.box[3]);
    if (L) L.words = [...L.words, ...typed].sort((u, v) => u.b[0] - v.b[0]);
    else lines.push({ box: b, words: typed });
  }
  const boxes = [];
  // (a page without recognized text: its own words as Save keeps them)
  const own = (findOwn(page) || (page.ocr ? [] : await ownWords(page))).map((w) => { const xs = w.quad.map((p) => p[0]), ys = w.quad.map((p) => p[1]); return { text: w.text, b: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }; });
  for (const { words: ws } of [...lines, { words: own }]) for (let a = 0; a + want.length <= ws.length; a++) {
    // (Find matches within words: the first word may end with the query's first, the last
    // start with its last; one word may hold it)
    const ok = (t, k) => { const w = n(ws[a + k].text); return want.length === 1 ? w.includes(t) : k === 0 ? w.endsWith(t) : k === want.length - 1 ? w.startsWith(t) : w === t; };
    if (!want.every(ok)) continue;
    const run = ws.slice(a, a + want.length).map((w) => w.b);
    boxes.push([Math.min(...run.map((b) => b[0])), Math.min(...run.map((b) => b[1])), Math.max(...run.map((b) => b[2])), Math.max(...run.map((b) => b[3]))]);
  }
  // (a phrase no run spells, across a line break or across sources, a painted word beside
  // recognized ones: each quad on a word, of any source, that holds part of the query)
  const parts = [];
  for (const w of [...lines.flatMap((l) => l.words), ...own]) {
    const t = n(w.text);
    if (t && want.some((q) => q.includes(t) || t.includes(q))) parts.push(w.b);
  }
  const out = { hits: 0, checked: 0, unchecked: 0, bad: [], share: 0, whole: 0, walk: window.__ls.search.walk?.(i) ?? null };
  // (the hits as drawn once their glyphs are placed; then how many were placed without
  // them: by their share of an item, or as a whole right-to-left or vertical item)
  const stats = () => window.__ls.search.geomStats?.() || { share: 0, whole: 0 }; // (a build without the count)
  await window.__ls.search.geometry(i);
  stats();
  const geo = await window.__ls.search.geometry(i);
  Object.assign(out, stats());
  for (const [h, { quads: qs }] of geo.entries()) {
    out.hits++;
    // (a run that spells it, or, for a phrase across lines or sources, a word holding part of it)
    const on = [...boxes, ...parts];
    if (!on.length) { out.unchecked++; continue; }
    out.checked++;
    for (const qd of qs) {
      const xs = [qd[0], qd[2], qd[4], qd[6]], ys = [qd[1], qd[3], qd[5], qd[7]];
      const cx = xs.reduce((a, v) => a + v) / 4, cy = ys.reduce((a, v) => a + v) / 4, w = Math.max(...xs) - Math.min(...xs), hh = Math.max(...ys) - Math.min(...ys);
      // (its centre inside the word, and no wider or taller than it, but for a small margin)
      const fits = (b) => { const m = Math.max(2, 0.3 * (b[3] - b[1])); return cx >= b[0] - 1 && cx <= b[2] + 1 && cy >= b[1] - 1 && cy <= b[3] + 1 && w <= b[2] - b[0] + m && hh <= b[3] - b[1] + m; };
      // (a phrase's quad may run over neighbouring words of its line: their span)
      const span = () => {
        const L = parts.filter((b) => cy >= b[1] - 1 && cy <= b[3] + 1 && b[2] > Math.min(...xs) - 2 && b[0] < Math.max(...xs) + 2).sort((u, v) => u[0] - v[0]);
        return L.length > 1 && fits([L[0][0], Math.min(...L.map((b) => b[1])), Math.max(...L.map((b) => b[2])), Math.max(...L.map((b) => b[3]))]);
      };
      if (!on.some(fits) && !span()) out.bad.push({ hit: h, c: [Math.round(cx), Math.round(cy)], size: [Math.round(w), Math.round(hh)], boxes: on.map((b) => b.map(Math.round)) });
    }
  }
  return out;
}, [i, q]);

// Find's state of the document in front: per page its words; per phrase its hits per
// page; with `hl`, per phrase the highlight check of each page.
// (hits: typed into the find field in the session, where highlights are checked; on a
// reopened file straight from its index, by the same matching, countPages)
export async function findState(t, k, hl = false) {
  const bags = {};
  for (const i of k.pages) bags[i] = await findWords(t, i);
  const hits = {}, marks = {};
  for (const q of k.phrases) {
    if (!hl) {
      hits[q] = await t.eval(([q, pages]) => { const m = new Map(window.__ls.search.countPages(q)); return pages.map((i) => m.get(i) || 0); }, [q, k.pages]);
      continue;
    }
    const nq = await t.eval(async (q) => (await import('./js/features/search-index.js')).normalizeQuery(q).text, q);
    await t.win.fill('#find-q', q);
    await t.win.waitForFunction((q) => { const s = window.__ls.search.state(); return s.query === q && s.done && s.last.done; }, nq, { timeout: 30000, polling: 40 });
    hits[q] = await t.eval((pages) => pages.map((i) => window.__ls.search.quads(i).length), k.pages);
    for (const i of k.pages) marks[q + '|' + i] = await highlights(t, i, q);
  }
  await t.eval(() => window.__ls.run('search.close'));
  return { bags, hits, marks };
}

// the saved file, opened in a second tab: its Find state; the tab closed again
async function reopened(t, f, k) {
  const tabs = await t.eval(() => window.__ls.tabs.length);
  await t.eval((f) => window.__ls.openPath(f), f);
  await t.win.waitForFunction((n) => window.__ls.tabs.length === n + 1 && window.__ls.doc?.pages.length > 0, tabs, { timeout: 30000 });
  await t.idle(500);
  const s = await findState(t, k);
  await t.eval(() => window.__ls.commands.closeTab());
  await t.win.waitForFunction((n) => window.__ls.tabs.length === n, tabs, { timeout: 30000 });
  await t.eval(() => window.__ls.showTab(0));
  await t.idle(300);
  return s;
}

// The session against saved files. `files`: [[name, path]] already written from the
// state the session now shows (default: a normal Save and an Export Flattened made now).
// Fails go to `fails`; highlight counts add up in `tally`.
export async function compareSaved(t, k, what, { fails, tally, OUT, tag, files = null }) {
  await t.idle(300);
  const live = await findState(t, k, true);
  for (const [key, r] of Object.entries(live.marks)) {
    tally.checked += r.checked;
    tally.unchecked += r.unchecked;
    if (r.walk) (tally.walked = (tally.walked || new Set())).add(k.file + '|' + key.split('|')[1] + '|' + what);
    if (r.walk && (r.walk.resync || r.walk.lost) && k.walk !== false) fails.push(`${k.file} ${what}: p${+key.split('|')[1] + 1}'s saved form: ${JSON.stringify(r.walk)}`);
    tally.share = (tally.share || 0) + r.share;
    tally.whole = (tally.whole || 0) + r.whole;
    if ((r.share || r.whole) && k.noFallback !== false) fails.push(`${k.file} ${what}: "${key.split('|')[0]}" on p${+key.split('|')[1] + 1}: ${r.share} placed by their share of an item, ${r.whole} as a whole item`);
    if (r.unchecked && !tally.seen?.has(k.file + key)) (tally.seen ||= new Set()).add(k.file + key), console.log(`  (unchecked: ${k.file} "${key.split('|')[0]}" p${+key.split('|')[1] + 1}: ${r.unchecked} hits no word on the page spells)`);
    if (r.bad.length) fails.push(`${k.file} ${what}: highlight of "${key.split('|')[0]}" on p${+key.split('|')[1] + 1} off its word: ${JSON.stringify(r.bad)}`);
  }
  if (!files) {
    tally.n++;
    const a = `${OUT}${tag}_${tally.n}.pdf`, f = `${OUT}${tag}_${tally.n}_flat.pdf`;
    await t.save(a);
    await t.save(f, true);
    files = [['Save', a], ['Export Flattened', f]];
  }
  for (const [name, file] of files) {
    const r = await reopened(t, file, k);
    for (const i of k.pages) {
      const ex = name === 'Export Flattened' && k.flatOpen?.[i];
      if (!sameBag(live.bags[i], r.bags[i])) (ex ? console.log : (m) => fails.push(m))(`${ex ? 'BY DESIGN ' : ''}${k.file} p${i + 1} ${what}: session vs ${name} reopened: ${bagDiff(live.bags[i], r.bags[i])}`);
      const pop = fileWords(file, i);
      if (!sameBag(live.bags[i], pop)) console.log(`  (poppler ${name} ${k.file} p${i + 1} ${what}: ${bagDiff(live.bags[i], pop)})`);
    }
    for (const q of k.phrases) if (JSON.stringify(live.hits[q]) !== JSON.stringify(r.hits[q])) fails.push(`${k.file} ${what}: "${q}" ${live.hits[q]} in the session, ${r.hits[q]} in ${name} reopened`);
  }
  // (expect: phrase -> the fewest hits each page must have, in the session)
  for (const [q, want] of Object.entries(k.expect || {})) k.pages.forEach((i, j) => { const w = Array.isArray(want) ? want[j] : want; if ((live.hits[q]?.[j] ?? 0) < w) fails.push(`${k.file} ${what}: "${q}" ${live.hits[q]?.[j] ?? 0} hits on p${i + 1}, want ${w} or more`); });
  console.log(`${k.file} ${what}: ${JSON.stringify(live.hits)}`);
}

export const erase = async (t, i, r) => {
  await t.tool('marquee');
  await t.drag(i, [[r[0], r[1]], [r[0] + r[2], r[1] + r[3]]]);
  await t.eval(() => window.__ls.eraseSelection());
  await t.idle(300);
};
export const undo = async (t) => { await t.eval(() => window.__ls.commands.undo()); await t.idle(300); };
// a recognized word's box on page i (the first word of the last line), whole or its first 60%
export const wordBox = (t, i, part) => t.eval(([i, part]) => {
  const l = window.__ls.doc.pages[i].ocr?.lines?.filter((l) => l.words?.length).at(-1), w = l?.words[0];
  return w && [w.x - 1, w.y - 1, (part ? 0.6 : 1) * w.w + (part ? 0 : 2), w.h + 2];
}, [i, part]);
export const rotate = (t, pages) => t.eval(async (pages) => {
  const a = window.__ls;
  a.setPageSelection(pages.map((i) => a.doc.pages[i]));
  await a.commands.rotatePage();
  a.setPageSelection([]);
}, pages);
export const recognize = (t, pages, redo = false) => t.eval(async ([pages, redo]) => {
  const j = window.__lsOcr.start(pages.map((i) => window.__ls.doc.pages[i]), { redo });
  await j.promise;
  return j.ocred;
}, [pages, redo]);

// Where to type on page i, by the first recognized line with two words or more:
// beside its last word, above its first, between its first two. { x, y, before, after }
export const typeSpot = (t, i, where) => t.eval(([i, where]) => {
  const l = window.__ls.doc.pages[i].ocr?.lines?.find((l) => l.words?.length >= 2);
  if (!l) return null;
  const ws = l.words, h = l.h, cy = l.y + h / 2;
  if (where === 'beside') return { x: ws.at(-1).x + ws.at(-1).w + 0.3 * h, y: cy, before: ws.at(-1).text, after: null };
  if (where === 'above') return { x: ws[0].x, y: l.y - 0.9 * h, before: null, after: ws[0].text };
  return { x: ws[0].x + ws[0].w + 0.15 * h, y: cy, before: ws[0].text, after: ws[1].text };
}, [i, where]);
export async function typeAt(t, i, spot, word) {
  await t.tool('addtext');
  await t.click(i, spot.x, spot.y);
  await t.type(word);
  await t.key('Escape');
  await t.idle(300);
}

// The phrases of page kind k after typing `word` at `spot`: the word alone and with its
// neighbours.
export const typedPhrases = (spot, word) => [word, ...(spot.before ? [spot.before + ' ' + word] : []), ...(spot.after ? [word + ' ' + spot.after] : [])];

// Every recognized word of the pages and each pair of neighbours on a line.
export const ocrPhrases = (t, pages) => t.eval((pages) => [...new Set(pages.flatMap((i) => (window.__ls.doc.pages[i].ocr?.lines || []).flatMap((l) => l.words.flatMap((w, k) => [w.text, ...(k ? [l.words[k - 1].text + ' ' + w.text] : [])]))))], pages);

// The p263 matrix over page kinds: open, (rotate before), recognize, (rotate after),
// check; then per `act` page erase a word and part of a word, each undone; per `type`
// spot type a word, then undo it. Each step checked.
export async function runKinds({ launch, OUT }, KINDS, tag) {
  const fails = [], tally = { n: 0, checked: 0, unchecked: 0 };
  const opts = { fails, tally, OUT, tag };
  for (const k0 of KINDS) {
    const k = { ...k0, phrases: [...(k0.phrases || [])] };
    const t = await launch(`test/fixtures/${k.file}${/\.\w+$/.test(k.file) ? '' : '.pdf'}`);
    if (!k.pages) k.pages = [...Array(await t.eval(() => window.__ls.doc.pages.length)).keys()];
    if (k.rotate === 'before') await rotate(t, k.pages);
    await t.idle(300);
    // (ocr: false, a kind with nothing to recognize)
    const ocred = k.ocr === false ? null : await recognize(t, k.pages, k.redo);
    if (ocred === 0) fails.push(`${k.file}: nothing recognized`);
    if (k.rotate === 'after') await rotate(t, k.pages);
    if (k.pre) await k.pre(t);
    if (k.auto) k.phrases.push(...(await ocrPhrases(t, k.pages)));
    const label = (s) => (k.rotate ? `(rotated ${k.rotate}) ${s}` : s);
    await compareSaved(t, k, label(k.redo ? 'Redo' : 'recognized'), opts);
    for (const i of k.act || []) {
      for (const part of [false, true]) {
        const r = await wordBox(t, i, part);
        if (!r) { fails.push(`${k.file} p${i + 1}: no recognized word to erase`); continue; }
        await erase(t, i, r);
        await compareSaved(t, k, label(`p${i + 1} ${part ? 'part of a word' : 'a word'} erased`), opts);
        await undo(t);
        await compareSaved(t, k, label(`p${i + 1} undone`), opts);
      }
    }
    for (const [i, where, word] of k.type || []) {
      const spot = await typeSpot(t, i, where);
      if (!spot) { fails.push(`${k.file} p${i + 1}: no recognized line to type ${where}`); continue; }
      await typeAt(t, i, spot, word);
      const typed = await t.eval(([i, w]) => window.__ls.doc.pages[i].objects.some((o) => o.kind === 'text' && o.lines.some((l) => l.runs.some((r) => r.text.includes(w)))), [i, word]);
      if (!typed) { fails.push(`${k.file} p${i + 1}: "${word}" not typed ${where}`); continue; }
      const kk = { ...k, phrases: [...k.phrases, ...typedPhrases(spot, word)] };
      await compareSaved(t, kk, label(`p${i + 1} "${word}" typed ${where}`), opts);
      await undo(t);
      await compareSaved(t, kk, label(`p${i + 1} "${word}" undone`), opts);
    }
    await t.close();
  }
  console.log(`highlights: ${tally.checked} hits checked on their words, ${tally.unchecked} on no word of the page; placed without their glyphs: ${tally.share || 0} by their share of an item, ${tally.whole || 0} as a whole item; ${tally.walked?.size || 0} saved forms walked`);
  return fails;
}
