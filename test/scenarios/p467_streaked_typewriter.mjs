import assert from 'node:assert/strict';
import { pdftext } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';

// Crop of the dispatch memo in the rough-scan test pack. Its typewriter
// strokes have two strong horizontal peaks and a scanner streak between words.
export default async ({ launch }) => {
  const t = await launch('test/fixtures/streaked_typewriter.png');
  await t.tool('text');
  await t.click(0, 220, 50);
  assert.ok(await t.selectText('Carmen Ortiz'), `Opened ${await t.editorText()}`);
  const size = await t.eval(() => window.__ls.editor.active.obj.lines[0].runs[0].style.size);
  assert.ok(size >= 28 && size <= 46, `Font size on a 200 dpi scan was ${size.toFixed(1)} px`);
  await t.type('Lena Flores');
  await t.key('Escape');
  const saved = TMP + 'streaked-typewriter.pdf';
  await t.save(saved);
  assert.match(pdftext(saved), /Lena Flores/);
};
