import assert from 'node:assert/strict';
import { appRender, pdftext, py } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';

// The supplied copy-of-a-copy work order preserves its native JPEG grain.
export default async ({ launch }) => {
  const t = await launch('test/fixtures/worn_toner_heading.pdf');
  await t.tool('text');
  await t.click(0, 165, 64);
  assert.ok(await t.selectText('SHOP'), `Opened ${await t.editorText()}`);
  await t.type('SHOW');
  await t.key('Escape');
  const image = TMP + 'rough-heading-edited.png';
  await appRender(t, 0, 150 / 72, image);
  const stats = py(`import json, sys
import numpy as np
from PIL import Image
pixels=np.asarray(Image.open(sys.argv[1]).convert('L'))[93:158,568:606]
ink=pixels<125
stroke=pixels<146
body=stroke[:-2,1:-1]&stroke[2:,1:-1]&stroke[1:-1,:-2]&stroke[1:-1,2:]
tones=pixels[1:-1,1:-1][body]
rows=np.flatnonzero(ink.sum(axis=1)>=2)
print(json.dumps(dict(ink=int(ink.sum()), tall=int(rows[-1]-rows[0]+1), tail=float(np.percentile(tones,99)))))`, image);
  // The original P has 420 dark pixels. The W in this face has 1.72× its
  // area at the same size. Its stroke interiors also contain light pinholes.
  assert.ok(stats.ink >= 650 && stats.ink <= 792 && stats.tall >= 40 && stats.tail >= 112, JSON.stringify(stats));
  const saved = TMP + 'rough-heading-edited.pdf';
  await t.save(saved);
  assert.match(pdftext(saved), /REPAIR SHOW/);
};
