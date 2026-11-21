// The text tool on a page Recognize Text has read uses page.ocr: no second OCR
// (host.ocr is made to fail), and the click opens the editor on the right line.
export default async ({ launch }) => {
  const t = await launch('test/fixtures/scanned.pdf');
  await t.eval(async () => (await window.__lsOcr.start(window.__ls.doc.pages)).promise);
  await t.app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('ocr');
    ipcMain.handle('ocr', () => { throw new Error('host.ocr called on a page that has page.ocr'); });
  });
  await t.eval(() => window.__ls.run('zoom100'));
  await t.idle(500);
  await t.eval(() => { const c = window.__ls.toClient(0, 60, 150); document.getElementById('viewport').scrollBy(c.x - 300, c.y - 200); });
  await t.idle(500);
  await t.tool('text');
  // same spot as s6_scan: the "Eleanor Whitfield" address line
  const t0 = Date.now();
  await t.click(0, 120, 185);
  const ms = Date.now() - t0;
  const lines = await t.editorText();
  console.log(`click -> editor ${ms} ms (s6_scan without Recognize Text: ~OCR + match)`, JSON.stringify(lines));
  if (!lines.join(' ').includes('Eleanor')) throw new Error('editor did not open on the OCR line');
  await t.selectText('Eleanor');
  await t.type('Margaret');
  await t.key('Escape');
  const obj = await t.eval(() => window.__ls.doc.pages[0].objects.at(-1)?.lines?.map((l) => l.runs.map((r) => r.text).join('')).join(' '));
  if (!obj?.includes('Margaret')) throw new Error('edit did not land: ' + obj);
  // the edited line's OCR words are gone from page.ocr (the edit's patch covers them)
  const still = await t.eval(() => window.__ls.doc.pages[0].ocr.lines.some((l) => l.words.some((w) => w.text === 'Eleanor')));
  if (still) throw new Error('edited words still in page.ocr');
  // page 2 too: no helper call either
  await t.eval(() => window.__ls.features.scrollToPage(window.__ls.doc.pages[1], false));
  await t.idle(500);
  const hit = await t.eval(() => { const l = window.__ls.doc.pages[1].ocr.lines.find((l) => l.text.includes('Raman')) || window.__ls.doc.pages[1].ocr.lines[3]; return { x: l.x + 5, y: l.y + l.h / 2, text: l.text }; });
  await t.click(1, hit.x, hit.y);
  const l2 = await t.editorText();
  console.log('page 2:', JSON.stringify(l2));
  if (!l2.join(' ').includes(hit.text.split(' ')[0])) throw new Error('page 2 editor: ' + l2);
  await t.key('Escape');
  if (t.errors().length) throw new Error(t.errors().join('\n'));
};
