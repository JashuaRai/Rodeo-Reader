// Two saves in a row where the first one's encoding is slow: the newer save's
// content must end up on disk, and the document is clean. And a save writes
// exactly the state it marks clean, even when later pages are encoded after
// edits and an Undo that land mid-save. And the target format is checked
// against what's written: pages imported while Save As is open can't be
// squeezed into a PNG.
import { copyFileSync, mkdirSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { TMP } from '../tmp.mjs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../..', import.meta.url));
const assert = (c, m) => { if (!c) throw new Error(m); };
const dir = `${TMP}ls-s23/`;
const { PDFDocument } = createRequire(root + 'package.json')('pdf-lib');
const pngSize = (f) => { const b = readFileSync(f); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

export default async ({ launch }) => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  copyFileSync(root + 'test/fixtures/signature_clean.png', dir + 'sig.png');
  const [w, h] = pngSize(dir + 'sig.png');
  const t = await launch(dir + 'sig.png');
  // any save dialog (older builds always asked) answers with the opened file
  await t.app.evaluate(({ dialog }, f) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: f })), dir + 'sig.png');
  // hold the first encode until released
  await t.eval(() => {
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (cb, ...a) {
      if (window.held) return toBlob.call(this, cb, ...a);
      window.held = () => toBlob.call(this, cb, ...a);
    };
    window.first = window.__ls.commands.save();
  });
  await t.win.waitForFunction(() => !!window.held);
  await t.eval(() => { const a = window.__ls; window.rot = a.commands.rotatePage(); window.second = a.commands.save(); });
  await t.win.waitForTimeout(1500); // the second save gets every chance to finish first
  await t.eval(async () => { window.held(); await Promise.all([window.first, window.rot, window.second]); });
  assert(String(pngSize(dir + 'sig.png')) === String([h, w]), `rotated (newer) save is on disk: ${pngSize(dir + 'sig.png')}`);
  const s = await t.eval(() => ({ rot: window.__ls.current.userRotation, clean: window.__ls.history.stateId === window.__ls.savedTop }));
  assert(s.rot === 90 && s.clean, 'clean after both saves: ' + JSON.stringify(s));
  await t.close();

  // PDF: hold page 1's overlay encode, rotate page 2, let the encode go, Undo the
  // rotation before the write lands. Disk and screen must agree if it's clean.
  copyFileSync(root + 'test/fixtures/word_letter.pdf', dir + 'live.pdf');
  const p = await launch(dir + 'live.pdf');
  await p.eval(async () => { const a = window.__ls; const { maskFromRect } = await import('./js/raster.js'); a.applySelection(a.current, maskFromRect(280, 280, 200, 50)); await a.eraseSelection(); });
  await p.app.evaluate(({ ipcMain, dialog }) => {
    const write = ipcMain._invokeHandlers.get('write-file');
    ipcMain.removeHandler('write-file');
    ipcMain.handle('write-file', async (...a) => { global.writeReady = true; await new Promise((r) => (global.releaseWrite = r)); return write(...a); });
    global.prompts = 0;
    dialog.showMessageBox = async () => (global.prompts++, { response: 2 }); // Cancel
  });
  await p.eval(() => {
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (cb, ...a) {
      if (window.held) return toBlob.call(this, cb, ...a);
      window.held = () => toBlob.call(this, cb, ...a);
    };
    window.saving = window.__ls.commands.save();
  });
  await p.win.waitForFunction(() => !!window.held);
  await p.eval(async () => { const a = window.__ls; a.current = a.doc.pages[1]; await a.commands.rotatePage(); window.held(); });
  for (let i = 0; i < 400 && !(await p.app.evaluate(() => !!global.writeReady)); i++) await p.win.waitForTimeout(50);
  await p.eval(() => window.__ls.commands.undo());
  await p.app.evaluate(() => global.releaseWrite());
  const st = await p.eval(async () => { await window.saving; const a = window.__ls; return { ui: a.doc.pages[1].userRotation, dirty: !!document.querySelector('.tab.dirty') }; });
  st.disk = (await PDFDocument.load(readFileSync(dir + 'live.pdf'))).getPage(1).getRotation().angle;
  assert(st.dirty || st.ui === st.disk, 'clean tab must match the file: ' + JSON.stringify(st));
  assert(st.disk === 0 && st.ui === 0 && !st.dirty, 'the save wrote the state it started from: ' + JSON.stringify(st));
  // closing a clean tab whose file matches needs no prompt
  await p.eval(() => window.__ls.commands.closeTab());
  const after = await p.eval(() => window.__ls.tabs.length);
  assert(after === 0 && (await p.app.evaluate(() => global.prompts)) === 0, 'clean tab closed without a prompt');
  await p.close();

  // PNG open, an Insert Pages import finishes while the Save As dialog is up,
  // and a PNG target is picked: Save asks again (as PDF) instead of writing one page
  copyFileSync(root + 'test/fixtures/signature_clean.png', dir + 'imp.png');
  const q = await launch(dir + 'imp.png');
  await q.app.evaluate(({ ipcMain, dialog }, [img, out]) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [img] });
    const load = ipcMain._invokeHandlers.get('load-file');
    ipcMain.removeHandler('load-file');
    ipcMain.handle('load-file', async (...a) => { global.loading = true; await new Promise((r) => (global.releaseLoad = r)); return load(...a); });
    global.asked = [];
    dialog.showSaveDialog = async (_w, o) => {
      global.asked.push(o.defaultPath);
      if (global.asked.length > 1) return { canceled: false, filePath: out + '.pdf' };
      global.dialogUp = true;
      await new Promise((r) => (global.releaseDialog = r));
      return { canceled: false, filePath: out + '.png' };
    };
    global.prompts = 0;
    dialog.showMessageBox = async () => (global.prompts++, { response: 2 });
  }, [root + 'test/fixtures/signature_clean.png', dir + 'imp out']);
  const until = async (fn) => { for (let i = 0; i < 400 && !(await q.app.evaluate(fn)); i++) await q.win.waitForTimeout(25); };
  await q.eval(() => {
    window.toasts = [];
    const el = document.querySelector('#toast');
    new MutationObserver(() => window.toasts.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true });
    window.adding = window.__ls.commands.addPages();
  });
  await until(() => !!global.loading);
  await q.eval(() => { window.saving = window.__ls.commands.saveAs(); });
  await until(() => !!global.dialogUp);
  await q.app.evaluate(() => global.releaseLoad());
  await q.eval(() => window.adding);
  await q.app.evaluate(() => global.releaseDialog());
  const r = await q.eval(async () => ({ ok: await window.saving, pages: window.__ls.doc.pages.length, dirty: !!document.querySelector('.tab.dirty'), name: window.__ls.doc.name, toasts: window.toasts }));
  const asked = await q.app.evaluate(() => global.asked);
  assert(!existsSync(dir + 'imp out.png'), 'no one-page PNG written for a two-page document');
  assert(asked.length === 2 && asked[1] === dir + 'imp.pdf' && r.toasts.some((x) => /can hold one page/.test(x)), 'asked again, as PDF, saying why: ' + JSON.stringify({ asked, r }));
  assert(r.ok && !r.dirty && r.pages === 2 && r.name === 'imp out.pdf', 'saved as PDF and clean: ' + JSON.stringify(r));
  assert((await PDFDocument.load(readFileSync(dir + 'imp out.pdf'))).getPageCount() === 2, 'both pages in the PDF');
  await q.eval(() => window.__ls.commands.closeTab());
  assert((await q.app.evaluate(() => global.prompts)) === 0, 'clean after the PDF save, closes without a prompt');
  console.log('s23 ok');
};
