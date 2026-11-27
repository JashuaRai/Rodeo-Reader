// Review r2's three majors, each in a fresh app (all fail on 133accf): 1 a protected PDF open
// in its own tab, added to a staging tab by Add Open Documents (the other pages deleted) and
// combined: the saved pages keep their fields, links and rotation, and the tab keeps its
// protected bytes; 2 a password pdf.js accepts only after SASLprep (a non-breaking
// space for a space, AES-256 R6) unlocks for copying too, through Combine and grid Insert;
// 3 a page menu left open over the grid never acts on another tab after Control+Tab.
import { execSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { root, assert, install, open, labeled } from './lib_organize.mjs';

const forms = root + 'test/fixtures/struct_forms.pdf', rot = TMP + 'r2_rot.pdf', prot = TMP + 'r2_pw.pdf', nbsp = TMP + 'r2_nbsp.pdf';
const annots = (tt) => tt.eval(async () => {
  const out = { rot: window.__ls.doc.pages.map((p) => p.pdfPage.rotate).join(), Widget: 0, Link: 0 };
  for (const p of window.__ls.doc.pages) for (const a of await p.pdfPage.getAnnotations()) out[a.subtype] = (out[a.subtype] || 0) + 1;
  return out;
});
async function reopen(launch, path) {
  const t2 = await launch(path);
  await t2.idle();
  const a = await annots(t2);
  await t2.close();
  return a;
}
async function flow(launch, F, want) {
  const doc12 = await labeled(TMP + 'org12.pdf', 'Page', 12);
  const t = await launch(doc12);
  await t.idle();
  await install(t);
  const C = (fn, a) => t.eval(fn, a);
  const answer = async (pw) => {
    await t.win.waitForSelector('#modal-root input[type=password]', { timeout: 10000 });
    await t.win.fill('#modal-root input', pw);
    await t.win.click('#modal-root [data-ok]');
  };
  const staged = () => t.win.waitForFunction(() => window.__ls.doc?.combining && window.__lsOrganize.isOpen(), null, { timeout: 20000 });
  const combineNow = async () => {
    await C(() => document.querySelector('#organize .org-two .btn.primary').click());
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'Combined', null, { timeout: 20000 });
    await t.idle(300);
  };
  if (F === '1') {
    await C((p) => { window.__ls.openPath(p); }, prot); // (not awaited: it waits for the prompt answered below)
    await answer('secret');
    await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc?.name === 'r2_pw.pdf', null, { timeout: 20000 });
    await t.idle(300);
    const fa = await labeled(TMP + 'cbA.pdf', 'Alpha', 5);
    await C(async (f) => { await window.__lsCombine.start(f); }, [fa]);
    await staged();
    await C(() => document.querySelector('#organize .org-bar button[aria-label="Add Open Documents"]').click());
    await t.win.waitForFunction(() => window.__ls.doc.pages.length > 17, null, { timeout: 10000 });
    // only the protected tab's pages (Alpha's 5 and the 12-page tab's go)
    await C(() => { window.__lsOrganize.setSel(Array.from({ length: 17 }, (_, i) => i)); return window.__ls.run('deletePage'); });
    await t.win.waitForFunction(() => window.__ls.doc.pages.every((p) => window.__ls.doc.combining.names.get(p.source.key) === 'r2_pw.pdf'), null, { timeout: 10000 });
    await combineNow();
    const out = TMP + 'r2_flow1.pdf';
    await t.save(out);
    const got = await reopen(launch, out);
    assert(got.Widget === want.Widget && got.Link === want.Link && got.rot === want.rot, 'flow 1: the open protected tab combined with its fields, links and rotation: ' + JSON.stringify({ got, want }));
    const kept = await C(async () => { const b = await (await import('./js/pdfengine.js')).sourceBytes(window.__ls.tabs[1].doc.sources[0]); return new TextDecoder('latin1').decode(b).includes('/Encrypt'); });
    assert(kept, 'flow 1: the protected tab keeps its own encrypted bytes');
  }
  if (F === '2') {
    await C((f) => { window.__lsCombine.start(f); }, [nbsp]); // (not awaited: it waits for the prompt)
    await answer('two words');
    await staged();
    await combineNow();
    const out = TMP + 'r2_flow2.pdf';
    await t.save(out);
    const got = await reopen(launch, out);
    assert(got.Widget === want.Widget && got.Link === want.Link && got.rot === want.rot, 'flow 2: Combine unlocked the SASLprep password for copying: ' + JSON.stringify({ got, want }));
    // grid Insert, the same file and password
    await C(() => window.__ls.showTab(0));
    await t.idle(300);
    await open(t);
    await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), nbsp);
    await C(() => { window.__o.setSel([11]); return window.__ls.run('addPages'); });
    await answer('two words');
    await t.win.waitForFunction(() => window.__ls.doc.pages.length > 12, null, { timeout: 20000 });
    await t.idle(300);
    const out2 = TMP + 'r2_flow2_insert.pdf';
    await t.save(out2);
    const got2 = await reopen(launch, out2);
    assert(got2.Widget === want.Widget && got2.Link === want.Link && got2.rot.endsWith(',' + want.rot), 'flow 2: grid Insert unlocked it too: ' + JSON.stringify({ got2, want }));
  }
  if (F === '3') {
    const other = await labeled(TMP + 'org40.pdf', 'Page', 40);
    await C((f) => window.__ls.openPath(f), other);
    await t.win.waitForFunction(() => window.__ls.tabs.length === 2 && window.__ls.doc.pages.length === 40);
    await t.idle(300);
    await open(t);
    await C(() => window.__o.setSel([1]));
    await t.win.keyboard.press('Control+Tab');
    await t.win.waitForFunction(() => window.__ls.doc.pages.length === 12);
    await t.idle(300);
    const c = await C(() => window.__o.cellPoint(4));
    await t.win.mouse.click(c.x, c.y, { button: 'right' });
    await t.win.waitForSelector('.org-menu');
    await t.win.keyboard.press('Control+Tab');
    await t.win.waitForFunction(() => window.__ls.doc.pages.length === 40);
    await t.idle(300);
    const stale = await C(() => !!document.querySelector('.org-menu'));
    if (stale) await C(() => [...document.querySelectorAll('.org-menu div')].find((d) => d.textContent.startsWith('Delete')).click());
    await t.idle(300);
    const n = await C(() => window.__ls.tabs.map((x) => x.doc.pages.length).join());
    assert(!stale && n === '12,40', `flow 3: no stale page menu acted on the other tab (menu left open: ${stale}, pages ${n})`);
  }
  const errs = t.errors().filter((l) => !/Invalid object ref|parse invalid object|Indexing all PDF objects/.test(l));
  assert(!errs.length, `flow ${F} errors: ` + errs.join('\n'));
  await t.close();
}
export default async ({ launch }) => {
  execSync(`qpdf --rotate=+90:1 "${forms}" "${rot}"`);
  execSync(`qpdf --encrypt secret owner 256 -- "${rot}" "${prot}"`);
  execSync(`qpdf --encrypt 'two words' owner 256 -- "${rot}" "${nbsp}"`);
  const want = await reopen(launch, rot);
  assert(want.Widget > 0 && want.Link > 0 && want.rot.startsWith('90'), 'test setup: ' + JSON.stringify(want));
  const failed = [];
  for (const F of ['1', '2', '3']) await flow(launch, F, want).catch((e) => failed.push(e.message));
  assert(!failed.length, 'review r2 flows failed:\n' + failed.join('\n'));
};
