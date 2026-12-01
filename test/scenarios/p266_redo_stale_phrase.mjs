import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { findCount, findWords } from './lib_find.mjs';
import { py } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';

const fixture = 'test/fixtures/post_matrix_kept.pdf';
const phrase = 'keep this replacement';
const page = 3;
const render = (file) => execFileSync('pdftoppm', ['-f', '3', '-l', '3', '-r', '144', '-png', file]);
const read = (file) => execFileSync('pdftotext', ['-f', '3', '-l', '3', file, '-'], { encoding: 'utf8' });

export default async ({ launch }) => {
  const input = TMP + 'p266-shifted.pdf';
  py(`import pikepdf, sys
with pikepdf.open(sys.argv[1]) as pdf:
    page = pdf.pages[2]
    content = page.Contents.read_bytes()
    old = b'110 393 Tm 3 Tr'
    assert content.count(old) == 1
    page.Contents = pdf.make_stream(content.replace(old, b'110 443 Tm 3 Tr'))
    pdf.save(sys.argv[2])
print('true')`, fixture, input);
  const t = await launch(input);
  const recognized = await t.eval(async (p) => {
    const target = window.__ls.doc.pages[p - 1];
    const job = window.__lsOcr.start([target], { redo: true });
    await job.promise;
    return target.ocr.lines.map((line) => line.words.map((word) => word.text).join(' '));
  }, page);
  assert.ok(recognized.includes('Keep this replacement'), JSON.stringify(recognized));
  assert.equal(await findCount(t, phrase), 1, 'Find misses the new phrase after Redo');

  assert.equal((await findWords(t, page - 1)).lantern, 1, 'Find indexes the shifted copy twice');

  for (const flatten of [false, true]) {
    const output = TMP + (flatten ? 'p266-flat.pdf' : 'p266-saved.pdf');
    await t.save(output, flatten);
    const text = read(output);
    assert.match(text, /Keep this replacement/i);
    assert.doesNotMatch(text, /archived/i);
    assert.match(text, /WAREHOUSE NOTICE/);
    assert.equal((text.match(/lantern/gi) || []).length, 1, 'the saved text contains the shifted copy');
    if (!flatten) assert.deepEqual(render(output), render(input), 'Redo changed the pixels in a normal save');
    const reopened = await launch(output);
    assert.equal(await findCount(reopened, phrase), 1, 'the saved phrase is not searchable after reopening');
    await reopened.close();
  }

  await t.tool('marquee');
  await t.drag(page - 1, [[194, 267], [313, 289]]);
  await t.key('Backspace');
  const edited = TMP + 'p266-erased.pdf';
  await t.save(edited);
  assert.match(read(edited), /Keep this/i);
  assert.doesNotMatch(read(edited), /archived|replacement/i, 'the stale word came back after an erase');
};
