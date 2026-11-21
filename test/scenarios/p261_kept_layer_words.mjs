// A kept old text layer after Redo, its words and pairing (post/kept-layer, the OCR
// review r10 and seam review r4 findings). Each fails on e7df612.
// 1. Word boundaries come from the layer's glyphs across text operators, with spaces
//    from gaps: Silver Silver Lantern set by TJ gaps alone is three words, (Sil) Tj
//    (ver) Tj one (post_repeated pages 2 and 3): Find, Save and Export Flattened each
//    have Silver twice and Lantern once on page 2, Silver twice on page 3.
// 2. A shifted kept fragment of a joined word doesn't claim a separately printed word
//    (post_pieces pages 4 and 5): Export Flattened has DÉPART once and PART once.
// 3. Find's phrase runs over kept and new words merged by position: Silver lantern
//    (post_phrase page 1) is found in the same session.
// 4. Repeated image tiles before spaced text don't drop the scanned word in the gap
//    (post_spacing pages 8 and 9): PAID is in the recognized words and both outputs.
import { findWords, findCount, fileWords } from './lib_find.mjs';

export default async ({ launch, OUT }) => {
  const fails = [];
  const want = (what, got, exp) => {
    const ok = Object.entries(exp).every(([k, v]) => (got[k] || 0) === v);
    console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${JSON.stringify(Object.fromEntries(Object.keys(exp).map((k) => [k, got[k] || 0])))}`);
    if (!ok) fails.push(`${what}: want ${JSON.stringify(exp)}, got ${JSON.stringify(Object.fromEntries(Object.keys(exp).map((k) => [k, got[k] || 0])))}`);
  };
  const redo = (t, idx) => t.eval(async (idx) => {
    const j = window.__lsOcr.start(idx.map((i) => window.__ls.doc.pages[i]), { redo: true });
    await j.promise;
    return j.ocred;
  }, idx);
  const saveBoth = async (t, name) => {
    const a = `${OUT}p261_${name}.pdf`, f = `${OUT}p261_${name}_flat.pdf`;
    await t.save(a);
    await t.save(f, true);
    return [a, f];
  };

  // 1. boundaries
  let t = await launch('test/fixtures/post_repeated.pdf');
  await redo(t, [1, 2]);
  await t.idle(300);
  let [a, f] = await saveBoth(t, 'repeated');
  for (const [i, exp] of [[1, { silver: 2, lantern: 1, silversilverlantern: 0 }], [2, { silver: 2, sil: 0, ver: 0 }]]) {
    want(`page ${i + 1} Find`, await findWords(t, i), exp);
    want(`page ${i + 1} Save`, fileWords(a, i), exp);
    want(`page ${i + 1} Export Flattened`, fileWords(f, i), exp);
  }
  await t.close();

  // 2. fragments assembled before pairing
  t = await launch('test/fixtures/post_pieces.pdf');
  await redo(t, [3, 4]);
  await t.idle(300);
  [a, f] = await saveBoth(t, 'pieces');
  for (const i of [3, 4]) {
    const w = fileWords(f, i);
    want(`pieces page ${i + 1} Export Flattened`, { depart: (w.depart || 0) + (w['départ'] || 0), part: w.part || 0 }, { depart: 1, part: 1 });
  }
  await t.close();

  // 3. a phrase across a kept word and a new one
  t = await launch('test/fixtures/post_phrase.pdf');
  await redo(t, [0]);
  await t.idle(300);
  const n = await findCount(t, 'Silver lantern');
  console.log(`${n === 1 ? 'ok  ' : 'BAD '} phrase: ${n}`);
  if (n !== 1) fails.push(`Find "Silver lantern": ${n}, want 1`);
  await t.close();

  // 4. repeated image tiles before spaced text
  t = await launch('test/fixtures/post_spacing.pdf');
  await redo(t, [7, 8]);
  await t.idle(300);
  [a, f] = await saveBoth(t, 'spacing');
  for (const i of [7, 8]) {
    const inModel = await t.eval((i) => (window.__ls.doc.pages[i].ocr?.lines || []).some((l) => l.words.some((w) => /^paid$/i.test(w.text))), i);
    if (!inModel) fails.push(`spacing page ${i + 1}: PAID not among the recognized words`);
    want(`spacing page ${i + 1} Save`, fileWords(a, i), { paid: 1 });
    want(`spacing page ${i + 1} Export Flattened`, fileWords(f, i), { paid: 1 });
  }
  await t.close();
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p261 ok');
};
