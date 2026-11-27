// Files dropped from Finder: on the Organize grid they go in at the gap under the pointer,
// in the order dropped (one Undo step); on Combine Files' staging grid too. Escape keeps a
// staging grid open; Cancel closes it, nothing made.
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

  // Combine Files' staging grid: dropped files go in at the gap
  await t.eval(async (f) => { await window.__lsCombine.start(f); }, [fa]);
  await t.win.waitForFunction(() => window.__ls.doc?.combining && window.__lsOrganize.isOpen() && window.__ls.doc.pages.length === 2, null, { timeout: 10000 });
  await t.eval(() => window.__orgQuiet());
  await dropFiles(t, [fb, img], await t.eval(() => window.__o.gapPoint(1)));
  n = await names();
  assert(n.join() === 'orgA:1,orgB:1,img,orgA:2', 'dropped on the staging grid at the gap: ' + n);
  await t.win.keyboard.press('Escape');
  await t.idle(200);
  assert(await t.eval(() => window.__lsOrganize.isOpen() && !!window.__lsCombine.staging()), 'Escape keeps the staging grid');
  await t.win.click('#organize .org-two .btn:not(.primary)');
  await t.win.waitForFunction(() => !window.__lsCombine.staging(), null, { timeout: 10000 });
  assert((await t.eval(() => window.__ls.tabs.length)) === 1, 'Cancel closes the staging tab, nothing made');
  const errs = t.errors();
  assert(!errs.length, 'errors: ' + errs.join('\n'));
};
