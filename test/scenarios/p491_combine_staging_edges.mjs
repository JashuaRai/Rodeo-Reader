// Combine Files' staging tab, the edges a review found: Add Open Documents while the user switches
// to another tab before the copies are made (nothing goes into that tab; the staging tab gets
// nothing either); a second staging tab started from the first, and a switch between the two,
// keep the grid; an image added with Add Files is labelled "Image".
import { TMP } from '../tmp.mjs';
import { root, assert, install, labeled } from './lib_organize.mjs';

export default async ({ launch }) => {
  const fa = await labeled(TMP + 'edA.pdf', 'Alpha', 3), fb = await labeled(TMP + 'edB.pdf', 'Bravo', 2);
  const t = await launch(fa);
  await t.idle();
  await install(t);
  const grid = () => t.eval(() => ({ combining: !!window.__ls.doc?.combining, open: window.__lsOrganize.isOpen(), n: window.__ls.doc.pages.length, name: window.__ls.doc.name }));
  const staged = (n) => t.win.waitForFunction((n) => window.__ls.tabs.length === n && window.__ls.doc?.combining && window.__lsOrganize.isOpen(), n, { timeout: 10000 });

  // 1. Add Open Documents, its unlock check held for a while, the user switches to the open tab meanwhile
  await t.eval((f) => window.__lsCombine.start([f]), fb);
  await staged(2);
  await t.eval(() => {
    const pdf = window.__ls.tabs[0].doc.sources[0].pdf, orig = pdf.getMetadata.bind(pdf);
    pdf.getMetadata = () => new Promise((r) => setTimeout(r, 800)).then(orig);
    window.__added = window.__lsCombine.addOpen();
  });
  await t.idle(100);
  await t.eval(() => window.__ls.run('prevTab'));
  await t.eval(() => window.__added);
  await t.idle(300);
  const a = await t.eval(() => window.__ls.tabs.map((x) => ({ n: x.doc.pages.length, combining: !!x.doc.combining })));
  assert(a[0].n === 3 && a[1].n === 2 && a[1].combining, 'nothing went into the wrong tab: ' + JSON.stringify(a));
  assert(!(await t.eval(() => document.querySelector('.tab.active').classList.contains('dirty'))), 'the open tab is not Edited');

  // 2. a second staging tab from the first, and switching between them: the grid each time
  await t.eval(() => window.__ls.run('nextTab'));
  await staged(2);
  await t.eval((f) => window.__lsCombine.start([f]), fa);
  await staged(3);
  let g = await grid();
  assert(g.combining && g.open && g.n === 3, 'the second staging tab in the grid: ' + JSON.stringify(g));
  await t.eval(() => window.__ls.run('prevTab'));
  await staged(3);
  g = await grid();
  assert(g.combining && g.open && g.n === 2, 'back on the first, in the grid: ' + JSON.stringify(g));

  // 3. an image through Add Files: "Image" under it
  await t.eval(() => window.__lsOrganize.setSel([]));
  await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f })), [root + 'test/fixtures/photo_sign.jpg']);
  await t.win.click('#organize .org-bar button[aria-label="Add Files…"]');
  await t.win.waitForFunction(() => window.__ls.doc.pages.length === 3, null, { timeout: 10000 });
  await t.eval(() => window.__orgQuiet());
  const l = await t.eval(() => [...document.querySelectorAll('#organize .org-cell')].map((c) => [window.__ls.doc.pages.indexOf(c._page), c.querySelector('span u').textContent]).sort((x, y) => x[0] - y[0]).map((x) => x[1]));
  assert(l.join() === 'edB.pdf,2,Image', 'labels: ' + l);
  assert(!t.errors().length, 'errors: ' + t.errors().join('\n'));
};
