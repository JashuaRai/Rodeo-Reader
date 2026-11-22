// Show Editable Boxes: with the Text tool, every box on the page is exactly what a click
// inside it opens, and every line's click opens a run that has a box (letter, justified
// report, two columns, a table, a form, raised and lowered marks, turned text, a /Rotate
// page, a scan with recognized text). ⌥ makes the boxes single lines, as the click.
import { assert, boxesEqualClicks, showPage, hoverEqualsClick, ringAtZooms, makeOverlap, makeNested } from './lib_editboxes.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const cases = [
    ['test/fixtures/word_letter.pdf', 0, 'letter with a table'],
    ['test/fixtures/clean_mixed.pdf', 1, 'justified report'],
    ['test/fixtures/clean_mixed.pdf', 0, 'ruled table, notices'],
    ['test/fixtures/text_columns.pdf', 0, 'two columns'],
    ['test/fixtures/invoice.pdf', 0, 'invoice form'],
    ['test/fixtures/pn3_tablecell.pdf', 0, 'table cells'],
    ['test/fixtures/text_reflow.pdf', 5, 'raised and lowered marks, lists'],
    ['test/fixtures/text_reflow.pdf', 2, 'turned text'],
    ['test/fixtures/text_reflow.pdf', 3, 'a /Rotate 90 page'],
    ['test/fixtures/text_reflow.pdf', 0, 'lists, an address beside a paragraph'],
    ['test/fixtures/search_layouts.pdf', 0, 'a two-column table'],
    ['test/fixtures/search_layouts.pdf', 1, 'search layouts, page 2'],
    [await makeOverlap(TMP + 'eb_overlap.pdf'), 0, 'two boxes overlapping over blank paper'],
    [await makeNested(TMP + 'eb_nested.pdf'), 0, 'a small line inside a paragraph\u2019s box'],
  ];
  let t = null, last = null;
  for (const [f, page, what] of process.env.EB_SKIP ? [] : cases) {
    if (f !== last) {
      if (t) await t.close();
      t = await launch((last = f));
      await t.tool('text');
    }
    const r = await boxesEqualClicks(t, page, what);
    console.log(`${what}: ${JSON.stringify(r)}, hover = click: ${JSON.stringify(await hoverEqualsClick(t, page, what))}`);
    await ringAtZooms(t, page, what);
    if (what.startsWith('lists')) {
      // a list item's marker is in its item's box, for every item ("1.", "2.", "3.")
      const L = await t.eval(() => window.__ls.doc.pages[0]._textModel.lines.map((l) => ({ id: l.id, text: l.text })));
      const B = await t.eval(() => window.__lsEditBoxes.boxes(0));
      for (const n of ['1.', '2.', '3.']) {
        const l = L.find((x) => x.text.startsWith(n + ' '));
        assert(l && B.some((b) => b.ids?.includes(l.id)), `list item ${n}: the marker starts its item's line: ${JSON.stringify(L.filter((x) => /^\d\.|item/i.test(x.text)).map((x) => x.text.slice(0, 30)))}`);
        assert(!L.some((x) => x.text === n), `list item ${n}: no box of its own for the marker`);
      }
    }
    if (what === 'a two-column table') {
      const L = await t.eval(() => window.__ls.doc.pages[0]._textModel.lines.map((l) => l.text));
      assert(!L.some((x) => /mouth Potassium/.test(x)), 'the table row is two lines, one per column: ' + JSON.stringify(L));
    }
  }
  // ⌥: single lines; the click with ⌥ opens one line, which is a box then
  if (t) await t.close();
  t = await launch('test/fixtures/clean_mixed.pdf');
  await t.tool('text');
  const para = await showPage(t, 1);
  await t.win.keyboard.down('Alt');
  await t.idle(100);
  const single = await t.eval(() => window.__lsEditBoxes.boxes(1));
  await t.win.keyboard.up('Alt');
  await t.idle(100);
  assert(single.filter((b) => b.kind === 'text').length > para.filter((b) => b.kind === 'text').length, '⌥ held: more boxes (single lines)');
  assert(JSON.stringify(await t.eval(() => window.__lsEditBoxes.boxes(1))) === JSON.stringify(para), '⌥ let go: paragraphs again');
  const r = await boxesEqualClicks(t, 1, 'justified report, ⌥', { mods: ['Alt'], max: 12 });
  console.log('⌥:', JSON.stringify(r));
  // a scan with recognized text (Recognize Text's page.ocr; no OCR helper call for boxes)
  await t.close();
  t = await launch('test/fixtures/scanned.pdf');
  await t.eval(async () => (await window.__lsOcr.start(window.__ls.doc.pages)).promise);
  await t.app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('ocr');
    ipcMain.handle('ocr', () => { throw new Error('host.ocr called on a page that has page.ocr'); });
  });
  await t.tool('text');
  const s = await boxesEqualClicks(t, 0, 'scan, recognized', { max: 20 });
  console.log('scan:', JSON.stringify(s), JSON.stringify(await hoverEqualsClick(t, 0, 'scan, recognized')));
  const errs = t.errors();
  await t.close();
  assert(!errs.length, 'console errors: ' + errs.join('\n'));
};
