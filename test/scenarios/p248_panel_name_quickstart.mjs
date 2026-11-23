// The inspector, pinned open with nothing selected, shows the file's new name after Save As; the
// shortcut sheet (⌘/, the rail's ?) lists the newer tools with their menu shortcuts.
import { rmSync } from 'node:fs';
import { TMP } from '../tmp.mjs';
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const userData = TMP + 'profile-p248'; // (its own: it pins the inspector)
  rmSync(userData, { recursive: true, force: true });
  const t = await launch('test/fixtures/rev_mixed.pdf', { userData });
  const out = OUT + 'p248_saved_as.pdf';
  await t.app.evaluate(({ dialog }, f) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: f })), out);
  await t.eval(() => window.__ls.run('saveAs'));
  await t.win.waitForFunction(() => /Saved/.test(document.getElementById('toast').textContent), null, { timeout: 30000 });
  assert(await t.eval(() => document.getElementById('panel').hidden), 'nothing to show: closed');
  await t.eval(() => window.__ls.run('view.inspector'));
  await t.idle(300);
  await t.eval(() => void window.__ls.run('help.shortcuts'));
  await t.win.waitForSelector('.modal .keys');
  const p = await t.eval(() => ({ shown: !document.getElementById('panel').hidden, name: document.querySelector('#panel .in-name')?.textContent, text: document.querySelector('.modal .keys').textContent.replace(/\s+/g, ' ') }));
  console.log(JSON.stringify(p));
  assert(p.shown && p.name === 'p248_saved_as.pdf', 'panel name after Save As: ' + p.name);
  for (const s of ['Find⌘F', 'Recognize text (OCR)⌥⌘R', 'Header & Footer', 'Click text to edit the paragraph', 'Type a page number⌥⌘G']) assert(p.text.includes(s), 'the sheet lacks ' + s);
  await t.key('Escape');
  await t.close();
};
