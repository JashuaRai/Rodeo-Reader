import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { TMP } from '../tmp.mjs';
import { labeled } from './lib_organize.mjs';

export default async ({ launch }) => {
  const dir = mkdtempSync(TMP + 'p288-');
  const plain = await labeled(join(dir, 'plain.pdf'), 'Protected page', 1);
  const source = join(dir, 'protected.pdf');
  const alias = join(dir, 'alias.pdf');
  const output = join(dir, 'exported.pdf');
  execFileSync('qpdf', ['--encrypt', 'sample-user', 'sample-owner', '256', '--', plain, source]);
  const original = readFileSync(source);
  symlinkSync(source, alias);
  const t = await launch();
  const pick = (method, result) => t.app.evaluate(({ dialog }, [method, result]) => {
    dialog[method] = async () => result;
  }, [method, result]);

  await pick('showOpenDialog', { canceled: false, filePaths: [source] });
  await t.win.locator('#empty [data-cmd=open]').click();
  await t.win.locator('#modal-root input[type=password]').fill('sample-user');
  await t.win.locator('#modal-root [data-ok]').click();
  await t.idle();
  const exportFlattened = async (filePath) => {
    await pick('showSaveDialog', { canceled: false, filePath });
    await t.app.evaluate(({ BrowserWindow, Menu }) => {
      const item = Menu.getApplicationMenu().items.find((item) => item.label === 'File')
        .submenu.items.find((item) => item.label === 'Export Flattened PDF…');
      item.click(item, BrowserWindow.getAllWindows()[0]);
    });
    await t.idle();
  };

  await exportFlattened(source);
  assert.ok(original.equals(readFileSync(source)), 'flattened export replaced the password-protected input');
  assert.match(await t.win.locator('#toast').textContent(), /encrypted|password/i);

  await exportFlattened(alias);
  assert.ok(original.equals(readFileSync(alias)), 'flattened export replaced the protected file alias');

  await t.app.evaluate(({ dialog }, filePath) => {
    let first = true;
    dialog.showSaveDialog = async () => {
      if (!first) return { canceled: true };
      first = false;
      return { canceled: false, filePath };
    };
  }, alias);
  await t.eval(() => window.__ls.run('saveAs'));
  await t.idle();
  assert.ok(original.equals(readFileSync(source)), 'Save As replaced the encrypted input through an alias');
  assert.match(await t.win.locator('#toast').textContent(), /encrypted|password/i);

  await exportFlattened(output);
  assert.match(await t.win.locator('#modal-root').textContent(), /without .*password/i);
  assert.match(execFileSync('qpdf', ['--show-encryption', output], { encoding: 'utf8' }), /not encrypted/);
  assert.match(execFileSync('pdftotext', [output, '-'], { encoding: 'utf8' }), /Protected page 1/);
};
