// Find shows what Save writes for a recognized page (integ review r2): after each
// action on a recognized scan (erase part of a word, erase a word, type a text box,
// stamp a page number, place an image, each undone again; Redo that replaces the old
// layer; Redo that keeps it), the words Find has indexed for the page equal the
// words Poppler extracts from a file saved at that moment, by a normal Save and by
// Export Flattened.
import { findWords, fileWords, sameBag, bagDiff } from './lib_find.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };

export default async ({ launch, OUT }) => {
  const fails = [];
  let n = 0;
  const check = async (t, i, what) => {
    await t.idle(300);
    const find = await findWords(t, i);
    for (const flat of [false, true]) {
      const f = `${OUT}p256_${++n}${flat ? '_flat' : ''}.pdf`;
      await t.save(f, flat);
      const file = fileWords(f, i);
      const ok = sameBag(find, file);
      console.log(`${ok ? 'same' : 'DIFF'}  ${what}${flat ? ' (flattened)' : ''}${ok ? '' : ': ' + bagDiff(find, file)}`);
      if (!ok) fails.push(`${what}${flat ? ' (flattened)' : ''}: ${bagDiff(find, file)}`);
    }
  };
  const undo = async (t) => { await t.eval(() => window.__ls.commands.undo()); await t.idle(300); };
  const recognize = (t, i, redo = false) => t.eval(async ([i, redo]) => {
    const j = window.__lsOcr.start([window.__ls.doc.pages[i]], { redo });
    await j.promise;
    return { ocred: j.ocred, kept: j.kept, replaces: window.__ls.doc.pages[i].ocrReplacesLayer };
  }, [i, redo]);

  // a recognized scan (page 2 of rev_mixed) and the edits
  let t = await launch('test/fixtures/rev_mixed.pdf');
  assert((await recognize(t, 1)).ocred === 1, 'page 2 recognized');
  await check(t, 1, 'recognized');
  const erase = async (x, y, w, h) => {
    await t.tool('marquee');
    await t.drag(1, [[x, y], [x + w, y + h]]);
    await t.eval(() => window.__ls.eraseSelection());
    await t.idle(300);
  };
  await erase(38.68, 123.2, 67.82, 12.24); // across the top of a word
  await check(t, 1, 'part of a word erased');
  await undo(t);
  await check(t, 1, 'undo the partial erase');
  const w = await t.eval(() => { const x = window.__ls.doc.pages[1].ocr.lines.at(-1).words[0]; return [x.x - 2, x.y - 2, x.w + 4, x.h + 4]; });
  await erase(...w);
  await check(t, 1, 'a word erased');
  await undo(t);
  await t.tool('text');
  await t.click(1, 60, 480);
  await t.type('Typed note here');
  await t.key('Escape');
  await check(t, 1, 'a typed text box');
  await undo(t);
  await t.eval(() => window.__ls.features.pagenumbers.applySet({ slots: { bc: 'Page {page} of {total}' }, from: 2, to: 2, start: 2 }));
  await check(t, 1, 'a page-number stamp');
  await undo(t);
  await t.eval(async () => {
    const c = document.createElement('canvas');
    c.width = c.height = 40;
    c.getContext('2d').fillRect(0, 0, 40, 40);
    await window.__ls.features.addImageObject(c, 30, 30, { page: window.__ls.doc.pages[1], x: 360, y: 500 });
  });
  await check(t, 1, 'an image placed');
  await undo(t);
  await check(t, 1, 'everything undone');
  await t.close();

  // Redo that replaces the old layer, and Redo that keeps it
  for (const [fixture, what] of [['rev_replace', 'Redo replacing the old layer'], ['rev2_shifted', 'Redo keeping the old layer (in register)'], ['rev2_wrong', 'Redo keeping the old layer (a wrong word)']]) {
    t = await launch(`test/fixtures/${fixture}.pdf`);
    const r = await recognize(t, 0, true);
    assert(r.ocred === 1, fixture + ' recognized');
    await check(t, 0, what);
    await t.close();
  }
  assert(!fails.length, 'Find and the saved file differ:\n' + fails.join('\n'));
};
