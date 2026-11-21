// Files dropped from Finder: on the Organize grid they go in at the gap under the pointer,
// in the order dropped (one Undo step); on the Combine Files dialog they become rows.
import { TMP } from '../tmp.mjs';
import { root, assert, install, open, sel, labeled, dropFiles } from './lib_organize.mjs';

export default async ({ launch }) => {
  const file = await labeled(TMP + 'org12.pdf', 'Page', 12);
  const fa = await labeled(TMP + 'orgA.pdf', 'Alpha', 2), fb = await labeled(TMP + 'orgB.pdf', 'Bravo', 1);
  const img = root + 'test/fixtures/photo_sign.jpg';
  const t = await launch(file);
  await t.idle();
  await install(t);
  await open(t);
  const names = () => t.eval(() => window.__ls.doc.pages.map((p) => p.source.type === 'image' ? 'img' : `${window.__ls.doc.sources.find((s) => s.key === p.source.key)?.path?.split('/').pop().replace('.pdf', '')}:${p.index + 1}`));

  // two PDFs and an image between pages 4 and 5
  const at = await t.eval(() => window.__o.gapPoint(4));
  await dropFiles(t, [fb, img, fa], at);
  let n = await names();
  assert(n.slice(3, 9).join() === 'org12:4,orgB:1,img,orgA:1,orgA:2,org12:5' && n.length === 16, 'dropped at the gap, in order: ' + n);
  assert((await sel(t)).join() === '4,5,6,7', 'the dropped pages are selected: ' + (await sel(t)));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);
  assert((await names()).length === 12, 'one undo takes the drop out');
  // at the very start
  await t.eval(() => (window.__o.scroller().scrollTop = 0));
  await dropFiles(t, [fb], await t.eval(() => window.__o.gapPoint(0)));
  n = await names();
  assert(n[0] === 'orgB:1' && n[1] === 'org12:1', 'dropped at the start: ' + n.slice(0, 3));
  await t.eval(() => window.__ls.run('undo'));
  await t.idle(300);

  // the Combine Files dialog takes dropped files as rows
  await t.eval(() => window.__ls.run('combine.open'));
  await t.win.waitForSelector('.modal.combine');
  const list = await t.eval(() => { const r = document.querySelector('.cb-list').getBoundingClientRect(); return { x: r.left + 40, y: r.top + 20 }; });
  await dropFiles(t, [fa, img], list);
  await t.eval(() => window.__lsCombine.loaded());
  const rows = await t.eval(() => window.__lsCombine.rows());
  assert(rows.length === 2 && rows[0].name === 'orgA.pdf' && rows[0].count === 2 && rows[1].count === 1 && !rows.some((r) => r.error), 'dropped rows: ' + JSON.stringify(rows));
  await t.win.keyboard.press('Escape');
  await t.idle(200);
  assert(!(await t.eval(() => window.__lsCombine.session())) && (await t.eval(() => window.__ls.tabs.length)) === 1, 'Escape closes the dialog, nothing made');
  const errs = t.errors();
  assert(!errs.length, 'errors: ' + errs.join('\n'));
};
