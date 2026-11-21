// post/kept-layer, review r1 of 94a821b. Each check fails on 94a821b.
// 1. Find keeps each recognized line as the recognizer gave it: on a sideways scan
//    (post_controls page 9) "Market delivery" and "Northern harbor" are found in the
//    session; scans turned 90, 180 and 270 degrees (no kept words) index the words a
//    saved file has.
// 2. A kept word out of register (10 pt above the print, post_market_up10) joins the
//    recognized line it falls nearest: "Silver market" is found in the session.
// 3. Export Flattened carries a kept layer by the same word boundaries as the pairing:
//    two Silver set 5.5 pt apart in one TJ (post_tj_gaps page 1) are never also
//    written fused.
import { PDFDocument, degrees } from 'pdf-lib';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
import { findCount, findWords, fileWords, sameBag, bagDiff } from './lib_find.mjs';

export default async ({ launch, OUT }) => {
  const fails = [];
  const check = (what, ok, got) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${got}`); if (!ok) fails.push(`${what}: ${got}`); };
  const redo = (t, idx) => t.eval(async (idx) => {
    const j = window.__lsOcr.start(idx.map((i) => window.__ls.doc.pages[i]), { redo: true });
    await j.promise;
    return j.ocred;
  }, idx);

  // 1. sideways scan
  let t = await launch('test/fixtures/post_controls.pdf');
  await redo(t, [7, 8]);
  await t.idle(300);
  for (const [q, n] of [['Market delivery', 1], ['Northern harbor', 2]]) {
    const got = await findCount(t, q);
    check(`"${q}"`, got === n, `${got}, want ${n}`);
  }
  await t.close();

  // 1. turned scans without kept words: Find's words are the saved file's
  const src = await PDFDocument.load(readFileSync('test/fixtures/rev_mixed.pdf'));
  const d = await PDFDocument.create();
  for (const r of [90, 180, 270]) {
    const [p] = await d.copyPages(src, [1]);
    p.setRotation(degrees(r));
    d.addPage(p);
  }
  const turned = TMP + 'p262_turned.pdf';
  writeFileSync(turned, await d.save());
  t = await launch(turned);
  await redo(t, [0, 1, 2]);
  await t.idle(300);
  const saved = OUT + 'p262_turned_saved.pdf';
  await t.save(saved);
  for (const i of [0, 1, 2]) {
    const a = await findWords(t, i), b = fileWords(saved, i);
    check(`turned ${[90, 180, 270][i]}: Find equals Save`, sameBag(a, b), sameBag(a, b) ? `${Object.keys(a).length} words` : bagDiff(a, b));
  }
  await t.close();

  // 2. kept layer out of register
  t = await launch('test/fixtures/post_market_up10.pdf');
  await redo(t, [0]);
  await t.idle(300);
  const m = await findCount(t, 'Silver market');
  check('"Silver market"', m === 1, `${m}, want 1`);
  await t.close();

  // 3. flattened carry and pairing agree on word boundaries
  t = await launch('test/fixtures/post_tj_gaps.pdf');
  await redo(t, [0, 1]);
  await t.idle(300);
  const flat = OUT + 'p262_tj_gaps_flat.pdf';
  await t.save(flat, true);
  for (const i of [0, 1]) {
    // (Silver occurrences in the text: Poppler -raw can run a recognized word into the
    // carried one beside it, a known limit, so whole-word counts would miscount)
    const txt = execFileSync('pdftotext', ['-raw', '-f', String(i + 1), '-l', String(i + 1), flat, '-'], { encoding: 'utf8' });
    const n = (txt.match(/silver/gi) || []).length, fused = /silversilver/i.test(txt);
    check(`tj gaps page ${i + 1} Export Flattened`, n === 2 && !fused, JSON.stringify({ silver: n, fused }));
  }
  await t.close();
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p262 ok');
};
