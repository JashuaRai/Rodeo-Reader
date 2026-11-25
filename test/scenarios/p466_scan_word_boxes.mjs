// Edit Text's own OCR should use word boxes even before Recognize Text runs.
// An unusually wide gap after a number can pull a width-based guess into it.
import assert from 'node:assert/strict';
import { py } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const file = TMP + 'p466_ledger.jpg';
  py(`import sys, json
import numpy as np
from PIL import Image, ImageDraw, ImageFont

w,h,k=700,350,4
mask=Image.new('L',(w*k,h*k))
d=ImageDraw.Draw(mask)
font=ImageFont.truetype('/System/Library/Fonts/Supplemental/AmericanTypewriter.ttc',20*k)
for x,word in zip([80,140,196,250,302,370],['Count','sheet','017','•','June','2025']):
    d.text((x*k,125*k),word,font=font,fill=255)
a=np.asarray(mask.resize((w,h),Image.Resampling.BOX))/255
gray=(232+np.random.default_rng(466).normal(0,13,(h,w)))*(1-a)+18*a
Image.fromarray(np.clip(gray,0,255).astype('uint8')).save(sys.argv[1],quality=48,dpi=(125,125))
print(json.dumps(True))`, file);
  const t = await launch(file);
  await t.tool('text');
  await t.click(0, 212, 139);
  assert(await t.selectText('017'), 'Edit Text missed 017');
  const geometry = await t.eval(() => {
    const a = window.__ls, p = a.doc.pages[0], o = a.editor.active.obj, l = o.scan.lines[0];
    const w = l.find(({ t }) => t === '017');
    const box = p._textModel.lines.find((l) => l.text.includes('017')).words.find((w) => w.text === '017');
    return { recognized: !!p.ocr, ocrStart: box.x, wordStart: w.cols[0], firstCut: w.ch[1] };
  });
  assert.equal(geometry.recognized, false);
  assert(Math.abs(geometry.ocrStart - 196) < 4, `OCR word box is outside its glyphs: ${geometry.ocrStart}`);
  assert(geometry.wordStart < 196 && geometry.firstCut > 204 && geometry.firstCut < 210, JSON.stringify(geometry));
  await t.type('021');
  await t.key('Escape');
};
