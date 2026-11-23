// Reflow on documents made by real producers: a LibreOffice letter (embedded
// Carlito) and a reportlab page (justified Times, tight and loose leading).
// Each paragraph opens whole with soft wraps, closes without a change leaving
// the page as it was, lays out after typing exactly as the editor showed it,
// and reopens with the same lines. An address block stays fixed lines.
import { assert, shown, select, commitSame, objLines, snapPage, diffPage, historyState, editArea, inkLost, patchRects, wordsMatchSource } from './lib_reflow.mjs';

export default async ({ launch }) => {
  const cases = [
    ['test/fixtures/word_letter.pdf', 0, 498, 792 - 386, '$42.00', 'word letter body'],
    ['test/fixtures/clean_mixed.pdf', 1, 120, 792 - 639, 'statewide', 'justified Times'],
    ['test/fixtures/clean_mixed.pdf', 1, 380, 792 - 609, 'Albuquerque', 'justified, mid-line'],
    ['test/fixtures/clean_mixed.pdf', 1, 120, 792 - 531, 'collections', 'tight leading'],
    ['test/fixtures/clean_mixed.pdf', 1, 150, 792 - 447, 'January', 'loose leading'],
  ];
  let t = null, file = null;
  for (const [f, page, x, y, word, what] of cases) {
    // (a fresh document each time: what opens comes from the PDF, not an earlier edit)
    if (t) await t.close();
    t = await launch((file = f));
    await t.tool('text');
    const state = () => t.eval((p) => ({ o: window.__ls.doc.pages[p].objects.length, l: window.__ls.doc.pages[p].layers.length }), page);
    await t.eval(([p, y]) => { const c = window.__ls.toClient(p, 0, y); document.getElementById('viewport').scrollBy(0, c.y - 400); }, [page, y]);
    const before = await state();
    await snapPage(t, page);
    const h0 = await historyState(t);
    await t.click(page, x, y);
    let s = await shown(t);
    assert(s && s.wrap && s.lines.some((l) => l.soft), `${what}: opens as a paragraph: ` + JSON.stringify(s));
    console.log(`${what}: ${s.lines.length} lines, ${s.lines.filter((l) => l.soft).length} wraps, ${s.align}`);
    // merely opened: the page outside the paragraph is pixel-identical, and no
    // original glyph inside it is missing from what is shown
    const open = await diffPage(t, page, 'orig', await editArea(t, page, await t.eval(() => window.__ls.editor.active.obj.id)));
    assert(open.n === 0, `${what}: opened, the rest of the page as it was: ` + JSON.stringify(open));
    const wm = await wordsMatchSource(t, new URL('../../' + f, import.meta.url).pathname, page);
    console.log(`${what}: ${wm.words} words, largest start difference ${wm.worst.toFixed(2)} (${wm.at})`);
    assert(wm.worst <= 0.25, `${what}: opened, every word starts where it did in the PDF: ${JSON.stringify(wm)}`);
    if (what === 'justified Times') {
      // (the check sees a missing word: drop the last one, then cancel)
      await t.eval(() => { const ed = window.__ls.editor.active.el, w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT); let n, last; while ((n = w.nextNode())) if (n.data.trim()) last = n; window.__kept = [last, last.data]; const i = last.data.trimEnd().lastIndexOf(' '); last.data = last.data.slice(0, i + 1); });
      const miss = await wordsMatchSource(t, new URL('../../' + f, import.meta.url).pathname, page);
      assert(miss.worst === Infinity, 'a dropped word is caught: ' + JSON.stringify(miss).slice(0, 120));
      await t.eval(() => { const [n, d] = window.__kept; n.data = d; });
      // (and sees the editor moved down 14 px)
      await t.eval(() => (window.__ls.editor.active.el.style.translate = '0 14px'));
      const low = await wordsMatchSource(t, new URL('../../' + f, import.meta.url).pathname, page);
      await t.eval(() => (window.__ls.editor.active.el.style.translate = ''));
      assert(low.worst > 5, 'a shifted editor is caught: ' + JSON.stringify(low));
    }
    const lost = await inkLost(t, page, await patchRects(t, page));
    assert(lost < 0.03, `${what}: opened, every original glyph still shown (${(lost * 100).toFixed(1)}% lost)`);
    await t.key('Escape');
    assert(JSON.stringify(await state()) === JSON.stringify(before), `${what}: no change, page as it was`);
    let d = await diffPage(t, page);
    assert(d.n === 0, `${what}: no change, every pixel as it was: ` + JSON.stringify(d));
    assert((await historyState(t)) === h0, `${what}: no change, history as it was`);
    await t.click(page, x, y);
    assert(await select(t, word, 0), `${what}: caret`);
    await t.type('plus some added words ');
    const { id } = await commitSame(t, page, what);
    d = await diffPage(t, page, 'orig', await editArea(t, page, id));
    assert(d.n === 0, `${what}: the page outside the edit is as it was: ` + JSON.stringify(d));
    assert(JSON.parse(await historyState(t))[0] === JSON.parse(h0)[0] + 1, `${what}: one undo step`);
    const o = await objLines(t, page, id);
    await t.click(page, x, y);
    s = await shown(t);
    assert(JSON.stringify(s.lines.map((l) => l.text)) === JSON.stringify(o.lines.map((l) => l.text)), `${what}: reopened with the same lines`);
    await t.key('Escape');
  }
  await t.close();

  // the letter's recipient block: fixed lines
  t = await launch('test/fixtures/word_letter.pdf');
  await t.tool('text');
  await t.click(0, 130, 792 - 607);
  const s = await shown(t);
  // (one box with the letter's body since the big boxes: its lines are hard lines of it)
  const a0 = s?.lines.findIndex((l) => /^Ms\. Eleanor/.test(l.text)) ?? -1;
  assert(a0 >= 0 && s.lines.slice(a0, a0 + 5).length === 5 && s.lines.slice(Math.max(0, a0 - 1), a0 + 5).every((l) => !l.soft), 'address block stays lines: ' + JSON.stringify(s));
  await t.key('Escape');
  console.log(t.errors().join('\n'));
  await t.close();
};
