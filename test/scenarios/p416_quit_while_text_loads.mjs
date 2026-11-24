// Text typed after a click on a page whose text is still being read (no other change in the document)
// is unsaved work: closing the window, quitting and closing the tab wait for it and ask; Cancel keeps
// it in the editor. A click with nothing typed holds nothing up and asks nothing.
// (Before: main was told the document was clean and closed it, the typed keys gone.)
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { assert } from './lib_editboxes.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([612, 792]);
  p.drawText('Signature completed.', { x: 60, y: 600, size: 11, font: f });
  const src = TMP + 'p416.pdf';
  writeFileSync(src, await d.save());
  const until = async (fn, what, ms = 10000) => { for (const t0 = Date.now(); !(await fn()); await new Promise((r) => setTimeout(r, 50))) assert(Date.now() - t0 < ms, what); };
  const ways = {
    close: (t) => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()),
    quit: (t) => t.app.evaluate(({ app }) => app.quit()),
    tab: (t) => t.eval(() => void window.__ls.run('closeTab')),
  };
  for (const tool of ['text', 'addtext']) for (const [what, go] of Object.entries(ways)) {
    const t = await launch(src);
    let gone = false;
    t.app.process().once('exit', () => (gone = true));
    t.win.once('close', () => (gone = true));
    await t.app.evaluate(({ dialog }) => {
      globalThis.asked = [];
      dialog.showMessageBoxSync = (w, o) => (globalThis.asked.push(o.message), 2);
      dialog.showMessageBox = async (w, o) => (globalThis.asked.push(o.message), { response: 2 });
    });
    const asked = () => t.app.evaluate(() => globalThis.asked);
    await t.tool(tool);
    await t.idle(300);
    const c = tool === 'text' ? await t.pt(0, 100, 189) : await t.pt(0, 200, 400);
    await t.eval(() => (window.__ls.textDelay = 2500));
    await t.win.mouse.click(c.x, c.y);
    await t.win.waitForTimeout(150);
    assert(await t.eval(() => !window.__ls.editor.isOpen && !!document.querySelector('.type-ahead')), `${tool} ${what}: the click waits for its text`);
    await t.win.keyboard.type('TYPED');
    await go(t);
    await until(async () => gone || (await asked()).length, `${tool} ${what}: a question`);
    assert(!gone, `${tool} ${what}: the window closed, what was typed gone`);
    await t.idle(300);
    const q = await asked(), s = await t.eval(() => ({ open: window.__ls.editor.isOpen, text: window.__ls.editor.isOpen ? document.querySelector('.text-editor').innerText : JSON.stringify(window.__ls.doc.pages[0].objects.map((o) => o.lines)) }));
    assert(q.length === 1 && /p416\.pdf/.test(q[0]), `${tool} ${what}: asked once, by name: ${q}`);
    assert(/TYPED/.test(s.text), `${tool} ${what}: Cancel keeps what was typed: ${JSON.stringify(s)}`);
    await t.close();
  }
  // an Add Text press still held when the keys are typed, its release never heard of: the same, at once
  for (const what of ['close', 'quit', 'tab']) {
    const t = await launch(src);
    let gone = false;
    t.app.process().once('exit', () => (gone = true));
    t.win.once('close', () => (gone = true));
    await t.app.evaluate(({ dialog }) => {
      globalThis.asked = [];
      dialog.showMessageBoxSync = (w, o) => (globalThis.asked.push(o.message), 2);
      dialog.showMessageBox = async (w, o) => (globalThis.asked.push(o.message), { response: 2 });
    });
    await t.tool('addtext');
    await t.idle(300);
    const c = await t.pt(0, 200, 400);
    await t.win.mouse.move(c.x, c.y);
    await t.win.mouse.down();
    await t.win.waitForTimeout(300);
    await t.win.keyboard.type('HELD');
    await t.win.waitForTimeout(200);
    await ways[what](t);
    await until(async () => gone || (await t.app.evaluate(() => globalThis.asked)).length, `held, ${what}: a question`, 6000);
    assert(!gone, `held, ${what}: closed, what was typed gone`);
    await t.idle(300);
    const text = await t.eval(() => (window.__ls.editor.isOpen ? document.querySelector('.text-editor').innerText : JSON.stringify(window.__ls.doc.pages[0].objects.map((o) => o.lines))));
    assert(/HELD/.test(text), `held, ${what}: kept: ${text}`);
    await t.close();
  }
  // nothing typed: closes, no question
  const t = await launch(src);
  let gone = false;
  t.app.process().once('exit', () => (gone = true));
  t.win.once('close', () => (gone = true));
  await t.app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 2; });
  await t.tool('text');
  await t.idle(300);
  const c = await t.pt(0, 100, 189);
  await t.eval(() => (window.__ls.textDelay = 6000));
  await t.win.mouse.click(c.x, c.y);
  await t.win.waitForTimeout(150);
  const t0 = Date.now();
  await ways.close(t);
  await until(() => gone, 'nothing typed: the window closes', 4000);
  console.log('nothing typed: closed in', Date.now() - t0, 'ms');
  await t.close();
};
