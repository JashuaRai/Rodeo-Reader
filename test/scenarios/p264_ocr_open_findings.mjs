// Recognize Text, the older open findings (post/kept-layer round 2). Each fails on 2e7f2ae
// or earlier.
// 1. A partial erase over most of a word on text tilted 30 degrees removes it: its ink
//    share is measured in the word's turned box (post_erase page 12, the second
//    MOUNTAIN, lassoed as in OCR review r9).
// 2. A scanned word beside a painted word of the same letters stays: both IT on
//    post_paint_control page 5 are in Save and Export Flattened.
// 3. A kept word in two fonts is one word: post_pieces page 7, normal Save has DEPART
//    once and PART once.
// 4. Export Flattened carries painted labels on a page with repeated image tiles
//    (post_spacing page 9: A, B), and a kept word's accents (post_pieces page 4: DÉPART).
// 5. pdftotext -raw keeps one- and two-letter recognized words apart (post_short).
// 6. Find on a rotated scan finds the same NOW hits in the session and after reopening
//    the saved file (post_erase page 11).
import { findCount } from './lib_find.mjs';
import { execFileSync } from 'node:child_process';

const raw = (f, p) => execFileSync('pdftotext', ['-raw', '-f', String(p), '-l', String(p), f, '-'], { encoding: 'utf8' }).normalize('NFC');
const words = (txt) => txt.split(/\s+/).filter(Boolean);
const count = (txt, w) => words(txt).filter((x) => x.replace(/[^\p{L}]/gu, '').toUpperCase() === w).length;
// (occurrences: Poppler runs some tilted or adjacent words together)
const occ = (txt, w) => (txt.toUpperCase().match(new RegExp(w, 'g')) || []).length;

export default async ({ launch, OUT }) => {
  const fails = [];
  const check = (what, ok, got) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${got}`); if (!ok) fails.push(`${what}: ${got}`); };
  const recognize = (t, idx, redo = false) => t.eval(async ([idx, redo]) => {
    const j = window.__lsOcr.start(idx.map((i) => window.__ls.doc.pages[i]), { redo });
    await j.promise;
    return j.ocred;
  }, [idx, redo]);
  const both = async (t, name) => {
    const a = `${OUT}p264_${name}.pdf`, f = `${OUT}p264_${name}_flat.pdf`;
    await t.save(a);
    await t.save(f, true);
    return [a, f];
  };

  // 1. tilted partial erase
  let t = await launch('test/fixtures/post_erase.pdf');
  await recognize(t, [11]);
  let [a0] = await both(t, 'erase_before');
  const before = occ(raw(a0, 12), 'MOUNTAIN');
  await t.tool('lasso');
  await t.drag(11, [[195.85, 228.62], [283.86, 177.81], [295.11, 197.29], [207.1, 248.11], [195.85, 229.62]]);
  await t.key('Backspace');
  await t.idle(500);
  let [a, f] = await both(t, 'erase');
  for (const [name, file] of [['Save', a], ['Export Flattened', f]]) check(`tilted erase: MOUNTAIN in ${name}`, before >= 2 && occ(raw(file, 12), 'MOUNTAIN') === before - 1, `${occ(raw(file, 12), 'MOUNTAIN')} (before ${before})`);
  await t.close();

  // 2. a scanned IT beside a painted IT
  t = await launch('test/fixtures/post_paint_control.pdf');
  await recognize(t, [4]);
  [a, f] = await both(t, 'paint');
  // (Poppler runs the two together: their occurrences are counted)
  for (const [name, file] of [['Save', a], ['Export Flattened', f]]) check(`IT beside a painted IT in ${name}`, occ(raw(file, 5), 'IT') === 2, JSON.stringify(raw(file, 5)));
  await t.close();

  // 3, 4. two fonts; accents carried
  t = await launch('test/fixtures/post_pieces.pdf');
  await recognize(t, [3, 6], true);
  [a, f] = await both(t, 'pieces');
  check('two fonts: Save has DEPART once, PART once', count(raw(a, 7), 'DEPART') === 1 && count(raw(a, 7), 'PART') === 1, JSON.stringify(raw(a, 7)));
  check('accents carried in Export Flattened', /DÉPART/.test(raw(f, 4)) && !/DEPART/.test(raw(f, 4)), JSON.stringify(raw(f, 4)));
  await t.close();
  t = await launch('test/fixtures/post_spacing.pdf');
  await recognize(t, [8], true);
  [a, f] = await both(t, 'spacing');
  check('painted labels carried in Export Flattened (repeated tiles)', count(raw(f, 9), 'A') === 1 && count(raw(f, 9), 'B') === 1, JSON.stringify(raw(f, 9)));
  await t.close();

  // 5. short words
  t = await launch('test/fixtures/post_short.pdf');
  await recognize(t, [0]);
  [a] = await both(t, 'short');
  const got = words(raw(a, 1)).map((w) => w.replace(/[^\p{L}]/gu, '')).filter(Boolean).join(' ');
  const rec = await t.eval(() => window.__ls.doc.pages[0].ocr.lines.flatMap((l) => l.words.map((w) => w.text.replace(/[^\p{L}]/gu, ''))).filter(Boolean).join(' '));
  check('pdftotext -raw keeps short recognized words apart', got === rec, `${got} | recognized ${rec}`);
  await t.close();
  // 6. NOW on a rotated scan, in the session and reopened
  t = await launch('test/fixtures/post_erase.pdf');
  await recognize(t, [10]);
  const model = await t.eval(() => window.__ls.doc.pages[10].ocr.lines.flatMap((l) => l.words).filter((w) => /^now$/i.test(w.text.replace(/[^\p{L}]/gu, ''))).length);
  const live = await findCount(t, 'NOW');
  [a] = await both(t, 'now');
  await t.close();
  t = await launch(a);
  const again = await findCount(t, 'NOW');
  check('NOW on a rotated scan: session, reopened', model >= 2 && live === again, `model ${model}, session ${live}, reopened ${again}`);
  await t.close();
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p264 ok');
};
