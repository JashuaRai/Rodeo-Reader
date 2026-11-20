// A save that fails mid-write (disk full) keeps the old file, leaves no temp
// file behind, tells the user, and keeps the tab dirty.
import { copyFileSync, mkdirSync, rmSync, readFileSync, readdirSync, chmodSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { TMP } from '../tmp.mjs';
const root = new URL('../..', import.meta.url).pathname;
const { PDFDocument } = createRequire(root + 'package.json')('pdf-lib');
const assert = (c, m) => { if (!c) throw new Error(m); };
const dir = `${TMP}ls-s21/`;

export default async ({ launch }) => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  copyFileSync(root + 'test/fixtures/word_letter.pdf', dir + 'letter.pdf');
  chmodSync(dir + 'letter.pdf', 0o600);
  const before = readFileSync(dir + 'letter.pdf');
  const t = await launch(dir + 'letter.pdf');
  // every file opened in the folder (also via /private/tmp) gets 4 bytes written, then ENOSPC
  await t.app.evaluate((_e, dir) => {
    const fs = process.getBuiltinModule('fs');
    const { openSync, writeSync } = fs;
    const fds = new Set();
    fs.openSync = function (p, ...a) { const fd = openSync.call(this, p, ...a); if (String(p).includes(dir)) fds.add(fd); return fd; };
    fs.writeSync = function (fd, buf, off, len, ...a) {
      if (!fds.has(fd)) return writeSync.call(this, fd, buf, off, len, ...a);
      if (!fds.wrote) return (fds.wrote = true), writeSync.call(this, fd, buf, off, 4, ...a);
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
    };
    global.restoreFs = () => Object.assign(fs, { openSync, writeSync });
  }, '/ls-s21/');
  await t.eval(() => window.__ls.commands.rotatePage());
  const ok = await t.eval(() => window.__ls.commands.save());
  await t.app.evaluate(() => global.restoreFs());
  assert(ok === false, 'failed save reports failure');
  assert(before.equals(readFileSync(dir + 'letter.pdf')), `original intact after failed save (${readFileSync(dir + 'letter.pdf').length} bytes)`);
  assert(String(readdirSync(dir)) === 'letter.pdf', 'no temp file left: ' + readdirSync(dir));
  const toast = await t.eval(() => document.querySelector('#toast').textContent);
  assert(/Couldn't save letter\.pdf: ENOSPC/.test(toast), 'error shown: ' + toast);
  assert(await t.eval(() => document.querySelectorAll('.tab.dirty').length === 1), 'still dirty');
  // the retry works and keeps the file's permissions
  assert(await t.eval(() => window.__ls.commands.save()), 'retry saves');
  assert((await PDFDocument.load(readFileSync(dir + 'letter.pdf'))).getPage(0).getRotation().angle === 90, 'retry wrote the edit');
  assert((statSync(dir + 'letter.pdf').mode & 0o777) === 0o600, 'mode kept: ' + (statSync(dir + 'letter.pdf').mode & 0o777).toString(8));
  assert(String(readdirSync(dir)) === 'letter.pdf', 'no temp file after success');
  // a read-only file is refused, not replaced by the rename
  chmodSync(dir + 'letter.pdf', 0o444);
  const locked = readFileSync(dir + 'letter.pdf');
  await t.eval(() => window.__ls.commands.rotatePage());
  assert((await t.eval(() => window.__ls.commands.save())) === false, 'read-only save fails');
  assert(locked.equals(readFileSync(dir + 'letter.pdf')) && String(readdirSync(dir)) === 'letter.pdf', 'read-only file untouched');
  assert(/EACCES|permission/i.test(await t.eval(() => document.querySelector('#toast').textContent)), 'permission error shown');
  // a new file follows the umask (077 -> 0600) instead of a fixed mode
  await t.app.evaluate(() => (global.oldUmask = process.umask(0o077)));
  try {
    await t.eval((p) => host.writeFile(p, new Uint8Array([1, 2, 3])), dir + 'new.bin');
  } finally {
    await t.app.evaluate(() => process.umask(global.oldUmask));
  }
  assert((statSync(dir + 'new.bin').mode & 0o777) === 0o600, 'new file mode with umask 077: ' + (statSync(dir + 'new.bin').mode & 0o777).toString(8));
  console.log('s21 ok');
};
