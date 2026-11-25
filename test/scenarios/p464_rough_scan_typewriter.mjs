// Scan edits use the matching face. Keep the ink of unchanged typewriter
// letters and keep adjoining strokes intact inside a changed script word.
import assert from 'node:assert/strict';
import { py } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const scan = TMP + 'p464_typewriter.png';
  py(`import json,sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

w,h,k = 900,620,4
mask = Image.new('L', (w*k,h*k))
d = ImageDraw.Draw(mask)
font = ImageFont.truetype('/System/Library/Fonts/Supplemental/AmericanTypewriter.ttc', 35*k)
d.line((275*k,159*k,580*k,159*k), fill=150, width=2*k)
d.text((275*k,174*k), 'Slip  R-7191', font=font, fill=255)
d.text((275*k,244*k), 'Item  8065', font=font, fill=255)
script = ImageFont.truetype('/System/Library/Fonts/Supplemental/Brush Script.ttf', 55*k)
d.text((275*k,408*k), 'Paula Reed', font=script, fill=255)
mask = mask.rotate(-8.5, Image.Resampling.BICUBIC).resize((w,h), Image.Resampling.BOX).filter(ImageFilter.GaussianBlur(0.28))
rng = np.random.default_rng(241124)
alpha = np.asarray(mask)/255
gray = np.clip((227+rng.normal(0,12,(h,w)))*(1-alpha)+(25+rng.normal(0,14,(h,w)))*alpha, 0, 255)
Image.fromarray(gray.astype('uint8')).convert('RGB').save(sys.argv[1],dpi=(160,160))
print(json.dumps(True))`, scan);

  const t = await launch(scan);
  await t.tool('text');
  await t.eval(async () => {
    const app = window.__ls, p = app.doc.pages[0];
    await window.__lsOcr.start([p]).promise;
  });
  for (const [before, after, family, changed] of [
    ['R-7191', 'R-7197', /American Typewriter/, ['7']],
    ['Paula Reed', 'Lena Reed', /Brush Script MT/, ['Lena']],
  ]) {
    const at = await t.eval((text) => {
      const line = window.__ls.doc.pages[0].ocr.lines.find((l) => l.text.includes(text));
      return line && [line.x + line.w / 2, line.y + line.h / 2];
    }, before);
    assert(at, `OCR missed ${before}`);
    await t.click(0, ...at);
    assert(await t.selectText(before), `Edit Text missed ${before}`);
    await t.type(after);
    await t.key('Escape');
    const result = await t.eval(() => {
      const o = window.__ls.doc.pages[0].objects.at(-1);
      const r = o.lines[0].runs[0];
      return {
        style: r.style,
        changed: o.kept.pieces['0|0'].filter((p) => !p[2]).map(([i, j]) => r.text.slice(i, j)),
      };
    });
    assert.deepEqual(result.changed, changed);
    assert.match(result.style.family, family);
    assert.equal(result.style.weight, 400);
  }
};
