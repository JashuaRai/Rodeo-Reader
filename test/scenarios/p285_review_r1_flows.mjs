// Review r1's four majors, each as the reviewer reproduced it, in a fresh app (all four fail on
// 62d2f30): 1 a damaged image row, then removing it and combining again; 2 a protected file's
// fields, links and rotation after Combine and Save; 3 Undo while the "+" menu is open; 4 an
// open document's row while a slow insert finishes.
import { writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { root, assert, install, open, labeled } from './lib_organize.mjs';
async function flow(launch, F) {
  const fa = await labeled(TMP + 'cbA.pdf', 'Alpha', 5), fb = await labeled(TMP + 'cbB.pdf', 'Bravo', 3);
  const doc12 = await labeled(TMP + 'org12.pdf', 'Page', 12), three = await labeled(TMP + 'cb3.pdf', 'Three', 3);
  const t = await launch(doc12);
  await t.idle();
  await install(t);
  const C = (fn, a) => t.eval(fn, a);
  if (F === '1') {
    const bad = TMP + 'damaged.png';
    writeFileSync(bad, 'plain text\n');
    await C(() => window.__ls.run('combine.open'));
    await t.win.waitForSelector('.modal.combine');
    await C(async (f) => { await window.__lsCombine.addPaths(f); }, [fa, bad, fb]);
    await C(() => document.querySelector('.combine [data-a="combine"]').click());
    await t.idle(800);
    if (await C(() => !!window.__lsCombine.session())) { // (still open: the bad row failed the combine)
      await C(() => window.__lsCombine.remove(1));
      await C(() => document.querySelector('.combine [data-a="combine"]').click());
      await t.idle(800);
    }
    const n = await C(() => (window.__ls.doc.name === 'Combined' ? window.__ls.doc.pages.length : 0));
    assert(n === 8, 'flow 1: retry after removing the bad row combines both PDFs: ' + n + ' ' + JSON.stringify(await C(() => window.__lsCombine.rows?.())));
  }
  if (F === '2') {
    const forms = root + 'test/fixtures/struct_forms.pdf', rot = TMP + 'cb_forms_rot.pdf', prot = TMP + 'cb_forms_pw.pdf';
    execSync(`qpdf --rotate=+90:1 "${forms}" "${rot}"`);
    execSync(`qpdf --encrypt secret owner 256 -- "${rot}" "${prot}"`);
    await C(() => window.__ls.run('combine.open'));
    await t.win.waitForSelector('.modal.combine');
    await C((f) => { window.__lsCombine.addPaths(f); }, [prot]);
    await t.win.waitForSelector('#modal-root input[type=password]');
    await t.win.fill('#modal-root input', 'secret');
    await t.win.click('#modal-root [data-ok]');
    await t.win.waitForSelector('.modal.combine');
    await C(() => window.__lsCombine.loaded());
    await C(() => document.querySelector('.combine [data-a="combine"]').click());
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'Combined', null, { timeout: 20000 });
    const out = TMP + 'flow2.pdf';
    await t.save(out);
    const t2 = await launch(out);
    await t2.idle();
    const got = await t2.eval(async () => { const o = { rot: window.__ls.doc.pages[0].pdfPage.rotate, Widget: 0, Link: 0 }; for (const p of window.__ls.doc.pages) for (const a of await p.pdfPage.getAnnotations()) o[a.subtype] = (o[a.subtype] || 0) + 1; return o; });
    await t2.close();
    assert(got.Widget > 0 && got.Link > 0 && got.rot === 90, 'flow 2: protected file kept fields, links, rotation: ' + JSON.stringify(got));
  }
  if (F === '3') {
    await open(t);
    const c0 = await C(() => window.__o.cellPoint(0));
    await t.win.mouse.click(c0.x, c0.y);
    await t.win.keyboard.press('Backspace');
    await t.idle(300);
    const p = await C(() => window.__o.gapPoint(3));
    await t.win.mouse.move(p.x - 30, p.y);
    await t.win.mouse.move(p.x + 1, p.y, { steps: 3 });
    await t.win.click('.org-plus');
    await t.win.waitForSelector('.org-menu');
    await C(() => window.__ls.run('undo'));
    await t.idle(300);
    if (await C(() => !!document.querySelector('.org-menu'))) { await C(() => [...document.querySelectorAll('.org-menu div')].find((d) => d.textContent === 'Blank Page').click()); await t.idle(300); }
    const order = await C(() => window.__ls.doc.pages.map((p) => (p.source.type === 'blank' ? 'b' : p.index + 1)).join());
    assert(order === '1,2,3,4,5,6,7,8,9,10,11,12', 'flow 3: no blank landed in a wrong gap (the menu closed): ' + order);
  }
  if (F === '4') {
    await t.app.evaluate(({ dialog }, f) => (dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] })), three);
    await C(() => (window.__ls.insertDelay = 1500));
    await C(() => { window.__ls.setPageSelection([window.__ls.doc.pages[11]]); window.__ls.run('addPages'); });
    await t.win.waitForFunction(() => !document.getElementById('busy').hidden, null, { timeout: 5000 });
    await C(() => window.__ls.run('combine.open'));
    await t.win.waitForSelector('.modal.combine', { timeout: 10000 });
    await C(() => document.querySelector('.combine [data-a="open"]').click());
    await t.win.waitForFunction(() => window.__ls.doc.pages.length === 15, null, { timeout: 10000 });
    await t.idle(300);
    const shown = await C(() => document.querySelector('.cb-total').textContent);
    await C(() => document.querySelector('.combine [data-a="combine"]').click());
    await t.win.waitForFunction(() => window.__ls.doc?.name === 'Combined', null, { timeout: 20000 });
    const n = await C(() => window.__ls.doc.pages.length);
    assert(shown === `Total: ${n} pages`, `flow 4: the dialog showed what was combined: ${shown} vs ${n}`);
  }
  const errs = t.errors().filter((l) => !/Invalid object ref|parse invalid object|Indexing all PDF objects/.test(l));
  assert(!errs.length, `flow ${F} errors: ` + errs.join('\n'));
  await t.close();
}
export default async ({ launch }) => {
  const failed = [];
  for (const F of ['1', '2', '3', '4']) await flow(launch, F).catch((e) => failed.push(e.message));
  assert(!failed.length, 'review r1 flows failed:\n' + failed.join('\n'));
};
