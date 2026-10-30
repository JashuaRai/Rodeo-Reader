// Hard files: a password-protected PDF (cancel, wrong and right password) and a
// 12000x9000 photo. Each opens or fails with a message; the open file is untouched.
import { copyFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
const root = new URL('../..', import.meta.url).pathname;
const assert = (c, m) => { if (!c) throw new Error(m); };
const dir = '/tmp/ls-s27/';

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
  assert(JSON.stringify(await t.app.evaluate(() => global.offered)) === JSON.stringify([dir + 'pw (edited).pdf']) && enc.equals(readFileSync(dir + 'pw.pdf')), 'encrypted original kept');

  await open(dir + 'big.jpg');
  await t.win.waitForFunction(() => window.__ls.tabs.length === 3 || /wrong|could/i.test(document.querySelector('#toast').textContent), null, { timeout: 60000 });
  await t.idle(800);
  s = await t.eval(() => ({ tabs: window.__ls.tabs.length, name: window.__ls.doc.name, w: window.__ls.doc.pages[0].width, base: document.querySelector('.page canvas.base')?.width, toast: document.querySelector('#toast').textContent }));
  assert(s.tabs === 3 && s.name === 'big.jpg' && s.w === 12000 && s.base > 10, 'big photo opens and renders: ' + JSON.stringify(s));
  // and edits / saves at full size
  await t.eval(async () => { const a = window.__ls; const { maskFromRect } = await import('./js/raster.js'); a.applySelection(a.current, maskFromRect(5000, 4000, 800, 600)); await a.eraseSelection(); });
  assert(await t.eval(() => window.__ls.commands.save()), 'big photo saves');
  const sz = execSync(`sips -g pixelWidth -g pixelHeight "${dir}big.jpg"`).toString();
  assert(/pixelWidth: 12000/.test(sz) && /pixelHeight: 9000/.test(sz), 'saved at full size: ' + sz);
  console.log('s27 ok');
};
