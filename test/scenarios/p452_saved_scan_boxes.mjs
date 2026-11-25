// A scan recognized, saved and reopened has the edit boxes it had before the Save (batch review
// A: no outline until Recognize Text was run again; a click recognized the page first). Four
// scans (make_post_scan_edits.py): gray under a printed header, grainy JPEG, the same at a
// slope, 1-bit. The boxes, shown without any recognition, are where the recognized lines' were;
// a click opens its line at once, with its words; an edit of it is in the saved file once, the
// old word gone, the other lines as they were; after a third opening the edited line opens the
// same way. A layer another program wrote also opens without running OCR again.
import { execFileSync } from 'node:child_process';
import { showPage } from './lib_editboxes.mjs';
import { findCount } from './lib_find.mjs';
const FILE = 'test/fixtures/post_scan_edits.pdf';
const read = (f, n) => execFileSync('pdftotext', ['-f', String(n + 1), '-l', String(n + 1), '-layout', f, '-'], { encoding: 'utf8' }).replace(/\s+/g, ' ');

export default async ({ launch, OUT }) => {
  const fails = [];
  const check = (what, ok, got) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${JSON.stringify(got)}`); if (!ok) fails.push(`${what}: ${JSON.stringify(got)}`); };
  const count = (t) => t.app.evaluate(({ ipcMain }) => {
    globalThis.__ocr = 0;
    for (const k of ['ocr', 'feat:ocr-recognize']) {
      const was = ipcMain._invokeHandlers.get(k);
      if (was) ipcMain._invokeHandlers.set(k, (...a) => (globalThis.__ocr++, was(...a)));
    }
  });
  const ocr = (t) => t.app.evaluate(() => globalThis.__ocr);
  const boxes = async (t, n) => {
    await t.tool('text');
    await showPage(t, n);
    await t.win.waitForFunction((n) => !window.__lsEditBoxes.busy() && window.__lsEditBoxes.boxes(n), n, { timeout: 30000, polling: 30 });
    return t.eval((n) => window.__lsEditBoxes.lines(n).filter((l) => !l.id.startsWith('v')).map((l) => [l.x, l.y, l.x + l.w, l.y + l.h]), n);
  };
  const shown = (t, n) => t.eval((n) => window.__lsEditBoxes.boxes(n).length, n);

  const t = await launch(FILE);
  await t.eval(async () => { const j = window.__lsOcr.start(window.__ls.doc.pages); await j.promise; });
  const was = [], had = [];
  for (let n = 0; n < 4; n++) was.push(await boxes(t, n)), had.push(await shown(t, n));
  const f1 = OUT + 'p452_1.pdf';
  await t.save(f1);
  await t.close();

  const u = await launch(f1);
  await count(u);
  const LINES = { open: 'Scanned intake', from: '0523', to: '8523' };
  for (let n = 0; n < 4; n++) {
    const now = await boxes(u, n);
    const off = was[n].map((a) => Math.min(...now.map((b) => Math.max(...a.map((v, k) => Math.abs(v - b[k]))))));
    check(`page ${n + 1}: every line has its box, within 1.5 pt`, now.length === was[n].length && off.every((d) => d < 1.5), { lines: [was[n].length, now.length], off: Math.max(...off).toFixed(2) });
    check(`page ${n + 1}: as many outlines`, (await shown(u, n)) === had[n], [had[n], await shown(u, n)]);
  }
  for (let n = 0; n < 4; n++) {
    await showPage(u, n);
    const b = was[n][await u.eval(([n, s]) => window.__ls.doc.pages[n]._textModel.lines.filter((l) => l.source === 'ocr').findIndex((l) => l.text.startsWith(s)), [n, LINES.open])];
    await u.click(n, b[0] + 12, (b[1] + b[3]) / 2);
    const open = await u.eval(() => window.__ls.editor.isOpen);
    const words = open && (await u.editorText()).join(' ');
    check(`page ${n + 1}: a click opens the line`, !!words && words.startsWith('Scanned intake 0523 completed at the desk.'), words);
    if (!open) continue;
    await u.selectText(LINES.from);
    await u.type(LINES.to);
    await u.key('Escape');
    await u.win.waitForFunction(() => !window.__ls.pending, null, { polling: 20 });
  }
  check('nothing was recognized', (await ocr(u)) === 0, await ocr(u));
  const live = [];
  for (const q of ['8523', '0523', 'Floor review 0421']) live.push(await findCount(u, q));
  check('Find in the session', JSON.stringify(live) === '[4,0,4]', live);
  const f2 = OUT + 'p452_2.pdf';
  await u.save(f2);
  await u.close();
  for (let n = 0; n < 4; n++) {
    const s = read(f2, n);
    check(`page ${n + 1}: the saved text`, s.split('8523').length === 2 && !s.includes('0523') && s.split('Floor review 0421 approved for training.').length === 2, s.slice(0, 120));
  }
  const v = await launch(f2);
  await count(v);
  for (let n = 0; n < 4; n++) {
    const now = await boxes(v, n);
    check(`page ${n + 1}: boxes after a second Save`, now.length === was[n].length, [was[n].length, now.length]);
    const b = now[await v.eval(([n, s]) => window.__ls.doc.pages[n]._textModel.lines.filter((l) => l.source === 'ocr').findIndex((l) => l.text.startsWith(s)), [n, LINES.open])];
    if (!b) { check(`page ${n + 1}: the edited line has a box`, false, null); continue; }
    await v.click(n, b[0] + 12, (b[1] + b[3]) / 2);
    const words = (await v.eval(() => window.__ls.editor.isOpen)) && (await v.editorText()).join(' ');
    check(`page ${n + 1}: the edited line opens`, !!words && words.startsWith('Scanned intake 8523 completed at the desk.'), words);
    await v.key('Escape');
  }
  check('nothing was recognized, reopened', (await ocr(v)) === 0, await ocr(v));
  await v.close();
  const w = await launch('test/fixtures/scanned_ocr.pdf');
  await count(w);
  const other = await boxes(w, 0);
  check("another program's layer has boxes", other.length > 0, other.length);
  if (other.length) {
    const [x, y, right, bottom] = other.find(([x, y, right]) => right - x > 60) || other[0];
    await w.click(0, x + (right - x) / 2, (y + bottom) / 2);
    const open = await w.eval(() => window.__ls.editor.isOpen);
    check("another program's layer opens without OCR", open && (await ocr(w)) === 0, { open, calls: await ocr(w) });
  }
  await w.close();
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p452 ok');
};
