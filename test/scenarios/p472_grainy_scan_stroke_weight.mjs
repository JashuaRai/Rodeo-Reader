import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pdftext, py } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const t = await launch('test/fixtures/grainy_typewriter_memo.png');
  const before = 'Gate 4 on Thursday';
  const point = await t.eval(async (text) => {
    const page = window.__ls.doc.pages[0];
    await window.__lsOcr.start([page]).promise;
    const line = page.ocr.lines.find((l) => l.text.includes(text));
    return line && [line.x + line.w * 0.74, line.y + line.h / 2];
  }, before);
  assert.ok(point, 'OCR missed the dispatch sentence');
  await t.tool('text');
  await t.click(0, ...point, ['Alt']);
  assert.ok(await t.selectText(before));
  await t.type('Gate 7 on Saturday');
  await t.key('Escape');

  const out = TMP + 'typewriter-weight';
  await t.save(out + '.pdf');
  assert.match(pdftext(out + '.pdf'), /Gate 7 on Saturday/);
  execFileSync('pdftoppm', ['-f', '1', '-l', '1', '-r', '200', '-png', '-singlefile', out + '.pdf', out]);
  const mass = py(`import json, sys
import numpy as np
from PIL import Image
original, edited = [np.asarray(Image.open(path).convert('L')) for path in sys.argv[1:]]
boxes = [(316, 344), (414, 440), (557, 583), (775, 802), (1182, 1210)]
row = slice(73, 106)
relative = []
for level in (70, 125):
    reference = np.median([(original[row, a:b] < level).sum() for a, b in boxes])
    a, b = boxes[-1]
    relative.append(float((edited[row, a:b] < level).sum() / reference))
print(json.dumps(relative))`, 'test/fixtures/grainy_typewriter_memo.png', out + '.png');
  // Compare the new u to the original u's on the same line at two contrasts.
  assert.ok(mass.every((ratio) => ratio >= 0.76 && ratio <= 1.24), JSON.stringify(mass));
};
