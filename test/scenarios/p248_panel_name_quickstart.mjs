// After Save As the tab has the file's new name and the left panel its folder and size; the shortcut
// sheet (⌘/, the keyboard in the tab row) lists the newer tools with their menu shortcuts.
import { rmSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const userData = TMP + 'profile-p248';
  rmSync(userData, { recursive: true, force: true });
  const t = await launch('test/fixtures/rev_mixed.pdf', { userData });
  const out = OUT + 'p248_saved_as.pdf';
  await t.app.evaluate(({ dialog }, f) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: f })), out);
  await t.eval(() => window.__ls.run('saveAs'));
  await t.win.waitForFunction(() => /Saved/.test(document.getElementById('toast').textContent), null, { timeout: 30000 });
  await t.idle(300);
  await t.eval(() => void window.__ls.run('help.shortcuts'));
  await t.win.waitForSelector('.modal .keys');
  const p = await t.eval(() => ({ name: document.querySelector('.tab.active .name').textContent, folder: document.querySelector('#panel [data-d=folder]').title, size: document.querySelector('#panel [data-d=bytes]').textContent, text: document.querySelector('.modal .keys').textContent.replace(/\s+/g, ' ') }));
  console.log(JSON.stringify(p));
  assert(p.name === 'p248_saved_as.pdf' && p.folder === out && /^\d+ KB$|MB$/.test(p.size), 'after Save As: ' + JSON.stringify(p));
  for (const s of ['Find⌘F', 'Recognize text (OCR)⌥⌘R', 'Header & Footer', 'Click text to edit the paragraph', 'Type a page number⌥⌘G']) assert(p.text.includes(s), 'the sheet lacks ' + s);
  await t.key('Escape');
  await t.close();
};
