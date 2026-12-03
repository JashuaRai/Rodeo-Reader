import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { editorText, select } from './lib_edit.mjs';
import { shown, commitSame, objLines } from './lib_reflow.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const doc = await PDFDocument.create(), page = doc.addPage([440, 620]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const lines = ['Note: This is the document heading.', 'Short line.', 'The next section retains its original place in the note.'];
  lines.forEach((text, i) => page.drawText(text, { font, size: 12, x: 60, y: 540 - 16 * i }));
  const source = TMP + 'p494.pdf';
  writeFileSync(source, await doc.save());
  const paste = async (t, text) => {
    await t.eval((text) => { window.__ls.testClip = { text }; }, text);
    await t.key('Meta+v');
  };
  const long = 'This replacement sentence is long enough that several words need to continue on the next line, with all of its text still inside the original note.';
  const t = await launch(source);
  await t.tool('text');
  await t.click(0, 80, 92);
  const original = await editorText(t);
  const at = original.indexOf('Short line.');
  assert(at >= 0 && original.includes(lines[2]), 'opens the whole note');
  const initial = await shown(t);
  assert(!initial.wrap, 'the PDF note starts with fixed lines');
  await select(t, at, at + 'Short line.'.length);
  await paste(t, long + '\n\nOne more paragraph.');
  const after = await shown(t);
  assert(after.wrap > 0 && after.wrap < 380, 'paste wraps at the original note width');
  assert(after.lines.some((l) => l.soft) && after.lines.some((l) => !l.text), 'wraps downward and keeps the pasted blank line');
  assert((await editorText(t)).includes(long) && (await editorText(t)).endsWith(lines[2]), 'keeps the inserted text and following section');
  assert.equal(await t.eval(() => window.__ls.editor.offPage()), false);
  await t.key('Meta+z');
  assert.equal(await editorText(t), original);
  assert.equal((await shown(t)).wrap, initial.wrap);
  await t.key('Meta+Shift+z');
  assert.deepEqual((await shown(t)).lines, after.lines);
  const { id } = await commitSame(t, 0, 'wrapped paste', 0.65);
  assert((await objLines(t, 0, id)).lines.some((l) => l.soft), 'wrap survives committing');

  await t.tool('move');
  await t.move(0, 195, 330);
  await paste(t, long);
  const placed = await t.eval(() => {
    const { current } = window.__ls, o = current.objects.at(-1);
    return { x: o.x, right: o.x + o.w, wrap: o.wrap, soft: o.lines.some((l) => l.soft) };
  });
  assert(Math.abs(placed.x - 195) < 1 && placed.right <= 440 && placed.soft && placed.wrap,
    'pasting onto the page wraps from the chosen point: ' + JSON.stringify(placed));
  await t.close();

  const waiting = await launch(source);
  await waiting.tool('text');
  await waiting.eval(() => { window.__ls.textDelay = 1500; });
  const click = await waiting.pt(0, 80, 92);
  await waiting.win.mouse.click(click.x, click.y);
  await waiting.win.waitForSelector('.type-ahead:focus');
  await paste(waiting, long);
  assert((await shown(waiting)).lines.some((l) => l.soft), 'paste queued during loading also wraps');
};
