import assert from 'node:assert/strict';
import { py } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';

const SCAN = TMP + 'short-field-angle.png';
const FIELDS = [
  ['9.15', -5.25, 325, 180],
  ['12.80', 7.75, 325, 360],
  ['24.90', 0, 325, 540],
];

export default async ({ launch }) => {
  const fields = py(`import json, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
rng=np.random.default_rng(53)
w,h,k=660,720,4
font=ImageFont.truetype('/System/Library/Fonts/Supplemental/Courier New.ttf', 31*k)
mask=Image.new('L',(w*k,h*k))
boxes=[]
for text,angle,x,y in json.loads(sys.argv[1]):
    field=Image.new('L',(190*k,85*k))
    ImageDraw.Draw(field).text((95*k,42*k),text,fill=255,font=font,anchor='mm')
    field=field.rotate(-angle,resample=Image.Resampling.BICUBIC)
    left,top=x*k-field.width//2,y*k-field.height//2
    a,b,c,d=field.getbbox()
    boxes.append(dict(text=text,x=(left+a)/k,y=(top+b)/k,w=(c-a)/k,h=(d-b)/k))
    mask.paste(field,(left,top))
coverage=np.asarray(mask.resize((w,h),Image.Resampling.BOX).filter(ImageFilter.GaussianBlur(.55)),dtype=float)/255
page=(241+rng.normal(0,6,(h,w)))*(1-coverage)+(58+rng.normal(0,13,(h,w)))*coverage
Image.fromarray(np.clip(page,0,255).astype(np.uint8)).convert('RGB').save(sys.argv[2],dpi=(160,160))
print(json.dumps(boxes))`, JSON.stringify(FIELDS), SCAN);
  const t = await launch(SCAN);
  const centers = await t.eval((fields) => {
    const p = window.__ls.doc.pages[0], sx = p.width / 660, sy = p.height / 720;
    const lines = fields.map(({ text, x, y, w, h }) => {
      const field = { text, x: x * sx, y: y * sy, w: w * sx, h: h * sy };
      return { ...field, words: [field] };
    });
    // Vision sometimes reports a horizontal box for a tilted field, especially short amounts.
    p.ocr = { lines };
    return lines.map(({ x, y, w, h }) => [x + w / 2, y + h / 2]);
  }, fields);
  await t.tool('text');
  for (const [i, [x, y]] of centers.entries()) {
    const [text, angle] = FIELDS[i];
    await t.click(0, x, y);
    await t.win.waitForFunction(() => window.__ls.editor.isOpen, null, { polling: 30 });
    assert.deepEqual(await t.editorText(), [text]);
    const result = await t.eval(() => window.__ls.editor.active.obj.rot || 0);
    assert.ok(Math.abs(result - angle) < 1, `${text} opened at ${result.toFixed(2)}°, expected ${angle}°`);
    await t.key('Escape');
  }
};
