// A wide replacement letter in a narrow heading should keep the cap height.
import assert from 'node:assert/strict';
import { py } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';

export default async ({ launch }) => {
  const scan = TMP + 'p469_condensed_heading.png';
  const cut = py(`import json,math,sys
import numpy as np
from PIL import Image,ImageDraw,ImageFont

w,h,k=840,330,4
mask=Image.new('L',(w*k,h*k))
font=ImageFont.truetype('/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf',60*k)
label='ALDER STREET REPAIR SHOP'
ImageDraw.Draw(mask).text((82*k,125*k),label,font=font,fill=255,anchor='lt')
mask=mask.rotate(1.75,Image.Resampling.BICUBIC).resize((w,h),Image.Resampling.BOX)
a=np.asarray(mask)/255
rng=np.random.default_rng(469)
gray=(228+rng.normal(0,15,(h,w)))*(1-a)+(22+rng.normal(0,17,(h,w)))*a
Image.fromarray(np.clip(gray,0,255).astype('uint8')).convert('RGB').save(sys.argv[1],dpi=(150,150))
angle=math.radians(-1.75)
print(json.dumps(82+font.getlength(label[:-1])/k+(math.cos(angle)-1)*w/2+math.sin(angle)*h/2))`, scan);
  const t = await launch(scan);
  await t.tool('text');
  const capHeight = () => t.eval(async ({ cut, angle }) => {
    const p = window.__ls.doc.pages[0], { renderComposite } = await import('./js/render.js');
    const c = await renderComposite(p, 1), pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const cos = Math.cos(angle), sin = Math.sin(angle), rows = new Uint16Array(c.height);
    for (let y = 85; y < 190; y++) for (let x = 530; x < 650; x++) {
      const along = x * cos + y * sin;
      if (along >= cut && along < cut + 45 && pixels[(y * c.width + x) * 4] < 120) {
        rows[Math.round(y * cos - x * sin)]++;
      }
    }
    return rows.findLastIndex((n) => n >= 2) - rows.findIndex((n) => n >= 2) + 1;
  }, { cut, angle: -1.75 * Math.PI / 180 });
  const before = await capHeight();
  await t.click(0, 350, 145);
  assert(await t.selectText('SHOP'), 'Edit Text missed SHOP');
  await t.type('SHOW');
  await t.key('Escape');
  const after = await capHeight();
  assert(before >= 39 && Math.abs(after - before) <= 3, `Capital height before and after was ${before}px and ${after}px`);
};
