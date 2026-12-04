import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const doc = await PDFDocument.create();
  const add = (lines) => {
    const page = doc.addPage([500, 1000]);
    for (const [text, top] of lines) page.drawText(text, { x: 65, y: 1000 - top, size: 14 });
  };
  add([['origin needle later', 100]]);
  add([]);
  add([['needle later', 100], ['needle phrase', 700]]);
  add([['later', 100]]);
  const file = TMP + 'find-from-view.pdf';
  writeFileSync(file, await doc.save());
  const t = await launch(file);
  const find = async (query) => {
    await t.win.locator('#find-q').fill(query);
    await t.win.waitForFunction((q) => {
      const s = window.__ls.search.state();
      return s.query === q && s.done;
    }, query);
    return t.eval(() => window.__ls.search.state().cur);
  };
  const readPageThree = async () => {
    await t.eval(() => {
      const a = window.__ls;
      a.setZoom(1.4);
      a.features.scrollToPage(a.doc.pages[2], false, { x: 65, y: 650 });
    });
    await t.idle();
  };
  await readPageThree();
  await t.key('Meta+f');
  assert.equal((await find('needle')).k, 3, 'the first search starts at the reading position');
  assert.equal((await find('origin')).page, 0);
  await readPageThree();
  assert.equal((await find('needle')).k, 3, 'starts below the visible top of page three');
  assert.equal((await find('needle phrase')).page, 2, 'refining keeps the starting point');
  await readPageThree();
  const later = await find('later');
  assert.equal(later.page, 3, 'continues to the following page when earlier matches are above the view');
  assert.equal((await find('origin')).page, 0, 'wraps only when there are no forward matches');
  await readPageThree();
  assert.equal((await find('later')).page, 3);
  await t.eval(() => {
    const a = window.__ls;
    a.features.scrollToPage(a.doc.pages[0], false);
  });
  assert.equal((await find('later')).page, 0, 're-entering the same term uses the new reading position');
};
