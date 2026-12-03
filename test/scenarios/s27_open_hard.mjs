// Hard files: a password-protected PDF (cancel, wrong and right password) and a
// 12000x9000 photo. Each opens or fails with a message; the open file is untouched.
import { copyFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../..', import.meta.url));
const assert = (c, m) => { if (!c) throw new Error(m); };
const dir = `${TMP}ls-s27/`;

export default async ({ launch }) => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  copyFileSync(root + 'test/fixtures/word_letter.pdf', dir + 'letter.pdf');
  execSync(`qpdf --encrypt user owner 256 -- "${dir}letter.pdf" "${dir}pw.pdf"`);
  execSync(`sips -z 9000 12000 "${root}test/fixtures/signature_photo.jpg" --out "${dir}big.jpg"`, { stdio: 'ignore' });
  const t = await launch(dir + 'letter.pdf');
  await t.app.evaluate(({ dialog }) => {
    global.offered = [];
    dialog.showSaveDialog = async (_w, o) => (global.offered.push(o.defaultPath), { canceled: false, filePath: o.defaultPath });
  });
  const open = (p) => t.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('open-path', p), p);
  const state = () => t.eval(() => ({ tabs: window.__ls.tabs.length, name: window.__ls.doc.name, pages: window.__ls.doc.pages.length, toast: document.querySelector('#toast').textContent }));
  const answer = async (pw) => {
    await t.win.waitForSelector('#modal-root input[type=password]');
    if (pw == null) await t.win.click('#modal-root [data-x]');
    else await t.win.fill('#modal-root input', pw), await t.win.click('#modal-root [data-ok]');
    await t.idle(400);
  };
  const s0 = await state();

  await open(dir + 'pw.pdf');
  await answer(null);
  let s = await state();
  assert(s.tabs === 1 && s.name === 'letter.pdf' && s.pages === s0.pages && /No password/.test(s.toast), 'cancel keeps the open file: ' + JSON.stringify(s));
  await open(dir + 'pw.pdf');
  await answer('wrong');
  s = await state();
  assert(s.tabs === 1 && s.name === 'letter.pdf' && /password/i.test(s.toast), 'wrong password fails with a message: ' + JSON.stringify(s));
  await open(dir + 'pw.pdf');
  await answer('user');
  s = await state();
  assert(s.tabs === 2 && s.name === 'pw.pdf' && s.pages === s0.pages, 'right password opens: ' + JSON.stringify(s));
  // can't be copied page for page, so Save asks rather than flattening the original
  const enc = readFileSync(dir + 'pw.pdf');
  await t.eval(() => window.__ls.commands.rotatePage());
  assert(await t.eval(() => window.__ls.commands.save()), 'encrypted save');
  assert(JSON.stringify(await t.app.evaluate(() => global.offered)) === JSON.stringify([dir + 'pw copy.pdf']) && enc.equals(readFileSync(dir + 'pw.pdf')), 'encrypted original kept');
  // the copy is built from the unlocked file, and Save says it has no password (W3-G r3, item 2)
  const said = await t.eval(() => document.querySelector('#modal-root .modal h2')?.textContent || '');
  assert(/Saved without the file's password/.test(said), 'the save message: ' + said);
  await t.win.click('#modal-root [data-ok]');
  await t.idle(200);

  await open(dir + 'big.jpg');
  await t.win.waitForFunction(() => window.__ls.tabs.length === 3 || /wrong|could/i.test(document.querySelector('#toast').textContent), null, { timeout: 60000 });
  await t.idle(800);
  s = await t.eval(() => ({ tabs: window.__ls.tabs.length, name: window.__ls.doc.name, w: window.__ls.doc.pages[0].width, base: document.querySelector('.page canvas.base')?.width, toast: document.querySelector('#toast').textContent }));
  assert(s.tabs === 3 && s.name === 'big.jpg' && s.w === 12000 && s.base > 10, 'big photo opens and renders: ' + JSON.stringify(s));
  // and edits / saves in place at full size; the erase is in the file on reopen
  const R = [5000, 4000, 800, 600];
  // pixels on a 20 px grid inside R, from the page's image or from a layer covering it
  const sample = (h, from) => h.eval(([R, from]) => {
    const p = window.__ls.current, l = from === 'layer' ? p.layers.at(-1) : null;
    const c = l ? l.canvas : p.source.canvas, ox = l ? l.x : 0, oy = l ? l.y : 0;
    const d = c.getContext('2d').getImageData(R[0] - ox, R[1] - oy, R[2], R[3]).data, out = [];
    for (let y = 0; y < R[3]; y += 20) for (let x = 0; x < R[2]; x += 20) out.push(d[(y * R[2] + x) * 4], d[(y * R[2] + x) * 4 + 1], d[(y * R[2] + x) * 4 + 2]);
    return out;
  }, [R, from]);
  const diff = (a, b) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;
  const before = await sample(t, 'source');
  const bigBytes = readFileSync(dir + 'big.jpg');
  await t.eval(async (R) => { const a = window.__ls; const { maskFromRect } = await import('./js/raster.js'); a.applySelection(a.current, maskFromRect(...R)); await a.eraseSelection(); }, R);
  const edited = await sample(t, 'layer');
  assert(await t.eval(() => window.__ls.commands.save()), 'big photo saves');
  assert((await t.app.evaluate(() => global.offered)).length === 1, 'big photo saved in place, no dialog');
  assert(!bigBytes.equals(readFileSync(dir + 'big.jpg')), 'big.jpg itself was rewritten');
  const sz = execSync(`sips -g pixelWidth -g pixelHeight "${dir}big.jpg"`).toString();
  assert(/pixelWidth: 12000/.test(sz) && /pixelHeight: 9000/.test(sz), 'saved at full size: ' + sz);
  await t.close();
  const r = await launch(dir + 'big.jpg');
  const reopened = await sample(r, 'source');
  const d = { editVsOrig: diff(edited, before), reopenVsEdit: diff(reopened, edited), reopenVsOrig: diff(reopened, before) };
  assert(d.reopenVsEdit < 6 && d.reopenVsOrig > d.reopenVsEdit * 2, 'erase persisted after reopen: ' + JSON.stringify(d));
  console.log('s27 ok', JSON.stringify(d));
};
