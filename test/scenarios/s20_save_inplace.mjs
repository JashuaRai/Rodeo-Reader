// Save writes back to the opened PDF / PNG with no dialog; Save As asks once and
// later Saves follow it; files that can't be written back ask for a PDF.
import { copyFileSync, mkdirSync, rmSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { TMP } from '../tmp.mjs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../..', import.meta.url));
const { PDFDocument, PDFName, PDFString } = createRequire(root + 'package.json')('pdf-lib');
const assert = (c, m) => { if (!c) throw new Error(m); };
const dir = `${TMP}ls-s20/`;
const pngSize = (f) => { const b = readFileSync(f); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
const images = (pg) => pg.node.Resources()?.lookup(PDFName.of('XObject'))?.keys().length || 0;

// the save dialog answers with `next` and records what it was offered
async function stubDialog(t) {
  await t.app.evaluate(({ dialog }) => {
    global.offered = [];
    dialog.showSaveDialog = async (_w, o) => (global.offered.push(o.defaultPath), { canceled: false, filePath: global.next });
  });
  return {
    next: (p) => t.app.evaluate((_e, p) => (global.next = p), p),
    offered: () => t.app.evaluate(() => global.offered),
  };
}
const state = (t) => t.eval(() => { const a = window.__ls; return { clean: a.history.stateId === a.savedTop, name: a.doc.name, dirtyTabs: document.querySelectorAll('.tab.dirty').length }; });
const run = (t, cmd) => t.eval((c) => window.__ls.commands[c](), cmd);

export default async ({ launch }) => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  copyFileSync(root + 'test/fixtures/word_letter.pdf', dir + 'letter.pdf');
  copyFileSync(root + 'test/fixtures/signature_clean.png', dir + 'sig.png');
  copyFileSync(root + 'test/fixtures/notes.txt', dir + 'notes.txt');
  execSync(`qpdf --encrypt "" owner 256 -- "${dir}letter.pdf" "${dir}enc.pdf"`);

  // --- PDF: erase + rotate, Save, add a page, Save, reopen
  let t = await launch(dir + 'letter.pdf');
  let dlg = await stubDialog(t);
  await t.eval(async () => { const a = window.__ls; const { maskFromRect } = await import('./js/raster.js'); a.applySelection(a.current, maskFromRect(280, 280, 600, 120)); await a.eraseSelection(); });
  await run(t, 'rotatePage');
  assert(await run(t, 'save'), 'save succeeded');
  assert(!(await dlg.offered()).length, 'Save on an opened PDF shows no dialog');
  let pdf = await PDFDocument.load(readFileSync(dir + 'letter.pdf'));
  const n = pdf.getPageCount();
  assert(pdf.getPage(0).getRotation().angle === 90, 'rotation saved into the opened PDF');
  const imgs0 = images(pdf.getPage(0));
  let s = await state(t);
  assert(s.clean && !s.dirtyTabs && s.name === 'letter.pdf', 'clean after save, same name: ' + JSON.stringify(s));
  await run(t, 'blankPage');
  assert(!(await state(t)).clean, 'edit after save is dirty');
  await run(t, 'save');
  pdf = await PDFDocument.load(readFileSync(dir + 'letter.pdf'));
  assert(pdf.getPageCount() === n + 1, 'second save has the new page');
  assert(images(pdf.getPage(0)) === imgs0, `overlay not doubled by saving over the source (${images(pdf.getPage(0))} vs ${imgs0})`);
  assert(!(await dlg.offered()).length && (await state(t)).clean, 'second save also silent and clean');
  await t.close();
  t = await launch(dir + 'letter.pdf');
  const re = await t.eval(() => ({ pages: window.__ls.doc.pages.length, rot: window.__ls.doc.pages[0].pdfPage.rotate }));
  assert(re.pages === n + 1 && re.rot === 90, 'reopened file has both saves: ' + JSON.stringify(re));
  await t.close();

  // --- Save in place keeps the document's information: form field + value,
  // /Info Title, catalog /Lang (needs the exporter's structure preservation)
  const src = await PDFDocument.create();
  src.addPage([612, 792]);
  src.setTitle('Lasso preservation fixture');
  const fld = src.getForm().createTextField('patient_id');
  fld.setText('A-123');
  fld.addToPage(src.getPage(0), { x: 40, y: 700, width: 160, height: 24 });
  src.catalog.set(PDFName.of('Lang'), PDFString.of('en-US'));
  writeFileSync(dir + 'form.pdf', await src.save());
  t = await launch(dir + 'form.pdf');
  dlg = await stubDialog(t);
  await run(t, 'rotatePage');
  assert(await run(t, 'save'), 'form save');
  assert(!(await dlg.offered()).length, 'form PDF saved in place');
  const fo = await PDFDocument.load(readFileSync(dir + 'form.pdf'));
  const kept = { fields: fo.getForm().getFields().map((f) => f.getName()), value: fo.getForm().getFields()[0]?.getText?.(), title: fo.getTitle() || null, lang: fo.catalog.get(PDFName.of('Lang'))?.decodeText?.() || null, rot: fo.getPage(0).getRotation().angle };
  assert(String(kept.fields) === 'patient_id' && kept.value === 'A-123', 'form field kept: ' + JSON.stringify(kept));
  assert(kept.title === 'Lasso preservation fixture', '/Info Title kept: ' + JSON.stringify(kept));
  assert(kept.lang === 'en-US', 'catalog /Lang kept: ' + JSON.stringify(kept));
  assert(kept.rot === 90, 'rotation saved: ' + JSON.stringify(kept));
  await t.close();
  t = await launch(dir + 'form.pdf');
  assert((await t.eval(() => window.__ls.doc.pages[0].pdfPage.rotate)) === 90, 'form PDF rotation survives reopen');
  await t.close();

  // --- PNG: Save in place, Save As, then Save goes to the copy
  t = await launch(dir + 'sig.png');
  dlg = await stubDialog(t);
  const [w, h] = pngSize(dir + 'sig.png');
  await run(t, 'rotatePage');
  await run(t, 'save');
  assert(!(await dlg.offered()).length, 'Save on an opened PNG shows no dialog');
  assert(String(pngSize(dir + 'sig.png')) === String([h, w]), 'PNG saved in place, rotated');
  await dlg.next(dir + 'sig copy.png');
  await run(t, 'saveAs');
  assert(JSON.stringify(await dlg.offered()) === JSON.stringify([dir + 'sig.png']), 'Save As offers the original name: ' + await dlg.offered());
  assert(existsSync(dir + 'sig copy.png') && (await state(t)).name === 'sig copy.png', 'tab is now the Save As file');
  const orig = readFileSync(dir + 'sig.png');
  await run(t, 'rotatePage');
  await run(t, 'save');
  assert((await dlg.offered()).length === 1, 'Save after Save As shows no dialog');
  assert(String(pngSize(dir + 'sig copy.png')) === String([w, h]) && orig.equals(readFileSync(dir + 'sig.png')), 'later Save went to the copy, not the original');
  // two pages can't go back into a PNG: ask, defaulting to a PDF of the same name
  await run(t, 'blankPage');
  await dlg.next(dir + 'sig copy.pdf');
  await run(t, 'save');
  assert((await dlg.offered())[1] === dir + 'sig copy.pdf', 'multi-page image offers same-name .pdf: ' + (await dlg.offered())[1]);
  assert((await PDFDocument.load(readFileSync(dir + 'sig copy.pdf'))).getPageCount() === 2 && (await state(t)).clean, 'multi-page image saved as PDF');
  await t.close();

  // --- converted text document: first Save asks for notes.pdf, the next one doesn't
  t = await launch(dir + 'notes.txt');
  dlg = await stubDialog(t);
  await dlg.next(dir + 'notes.pdf');
  await run(t, 'rotatePage');
  await run(t, 'save');
  await run(t, 'rotatePage');
  await run(t, 'save');
  assert(JSON.stringify(await dlg.offered()) === JSON.stringify([dir + 'notes.pdf']), 'office doc asks once for same-name .pdf: ' + await dlg.offered());
  assert((await PDFDocument.load(readFileSync(dir + 'notes.pdf'))).getPage(0).getRotation().angle === 180, 'second save went to notes.pdf');
  await t.close();

  // --- encrypted PDF would be flattened by a rewrite: Save asks instead of overwriting it
  const enc = readFileSync(dir + 'enc.pdf');
  t = await launch(dir + 'enc.pdf');
  dlg = await stubDialog(t);
  await dlg.next(dir + 'enc out.pdf');
  await run(t, 'rotatePage');
  await run(t, 'save');
  assert(JSON.stringify(await dlg.offered()) === JSON.stringify([dir + 'enc copy.pdf']), 'encrypted PDF offers a separate copy: ' + await dlg.offered());
  assert(enc.equals(readFileSync(dir + 'enc.pdf')) && existsSync(dir + 'enc out.pdf'), 'encrypted original untouched');
  await t.close();
  console.log('s20 ok');
};
