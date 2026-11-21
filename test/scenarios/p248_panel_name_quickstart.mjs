// The right-hand panel shows the file's new name after Save As, and its Quick
// start lists the newer tools with their menu shortcuts.
const assert = (c, m) => { if (!c) throw new Error(m); };
export default async ({ launch, OUT }) => {
  const t = await launch('test/fixtures/rev_mixed.pdf');
  const out = OUT + 'p248_saved_as.pdf';
  await t.app.evaluate(({ dialog }, f) => (dialog.showSaveDialog = async () => ({ canceled: false, filePath: f })), out);
  await t.eval(() => window.__ls.run('saveAs'));
  await t.win.waitForFunction(() => /Saved/.test(document.getElementById('toast').textContent), null, { timeout: 30000 });
  const p = await t.eval(() => ({ name: document.querySelector('#panel h3')?.textContent, text: document.querySelector('#panel').textContent.replace(/\s+/g, ' ') }));
  console.log(JSON.stringify(p));
  assert(p.name === 'p248_saved_as.pdf', 'panel name after Save As: ' + p.name);
  for (const s of ['⌘F Find', '⌥⌘R Recognize text', 'Header & Footer', 'Click text to edit the paragraph']) assert(p.text.includes(s), 'Quick start lacks ' + s);
  await t.close();
};
