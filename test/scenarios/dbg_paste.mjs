export default async ({ launch }) => {
  const t = await launch('test/fixtures/word_letter.pdf');
  await t.app.evaluate(async ({ clipboard, ClipboardItem }, p) => { const fs = process.mainModule.require('fs'); await clipboard.write([new ClipboardItem({ 'image/png': new Blob([fs.readFileSync(p)], { type: 'image/png' }) })]); return clipboard.read().then((x) => x.map((i) => i.types)); }, process.cwd() + '/test/fixtures/signature_clean.png').then((r) => console.log('types', JSON.stringify(r)));
  await t.eval(() => document.addEventListener('paste', (e) => console.log('PASTE types', JSON.stringify([...e.clipboardData.items].map((i) => i.kind + ':' + i.type))), true));
  await t.move(0, 300, 400);
  await t.win.keyboard.press('Meta+v');
  await t.idle(1000);
  console.log(JSON.stringify(await t.eval(() => window.__ls.doc.pages.map((p) => p.objects.length))));
  console.log(t.logs.join('\n'));
};
