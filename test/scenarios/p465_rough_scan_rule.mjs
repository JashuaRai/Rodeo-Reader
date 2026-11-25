import assert from 'node:assert/strict';
import { appRender, py } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';

const SCAN = TMP + 'rough-rule.png';
const BEFORE = TMP + 'rough-rule-before.png';
const AFTER = TMP + 'rough-rule-after.png';

export default async ({ launch }) => {
  const [left, top, right, bottom] = py(`import json, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
rng=np.random.default_rng(7105)
w,h,k=900,500,4
font=ImageFont.truetype('/System/Library/Fonts/Supplemental/Courier New.ttf', 42*k)
mask=Image.new('L',(w*k,h*k))
ImageDraw.Draw(mask).text((200*k,240*k),'06/17/2025',font=font,fill=255,anchor='ls')
mask=mask.resize((w,h),Image.Resampling.BOX).filter(ImageFilter.GaussianBlur(.6))
left,top,right,bottom=mask.point(lambda i: 255 if i>100 else 0).getbbox()
a=np.asarray(mask,dtype=float)/255
y,x=np.indices((h,w))
d=np.abs(y-(247-x*.027))
rule=101*np.exp(-d*d/(2*.67**2))
paper=229+rng.normal(0,8,(h,w))-rule
page=paper*(1-a)+(37+rng.normal(0,8,(h,w)))*a
Image.fromarray(np.clip(page,0,255).astype(np.uint8)).convert('RGB').save(sys.argv[1],dpi=(200,200))
print(json.dumps([left,top,right,bottom]))`, SCAN);
  const t = await launch(SCAN);
  await appRender(t, 0, 1, BEFORE);
  await t.tool('text');
  await t.click(0, (left + right) / 2, (top + bottom) / 2, ['Alt']);
  assert.ok(await t.selectText('06/17/2025'), `Opened ${await t.editorText()}`);
  await t.type('06/19/2025');
  await t.key('Escape');
  await appRender(t, 0, 1, AFTER);
  const quality = py(`import json, sys
import numpy as np
from PIL import Image
im=lambda p: np.asarray(Image.open(p).convert('L'),float)
a,b=map(im,sys.argv[1:3])
mask=a!=b; rows,cols=np.where(mask)
assert 288<=cols.min()<cols.max()<=337, (cols.min(), cols.max())
x=np.arange(cols.min(),cols.max()+1)
y=np.rint(247-x*.027).astype(int)
contrast=lambda m: ((m[y-4,x]+m[y+4,x])/2-m[y,x])
paper=contrast(a)
new=contrast(b)
q=float(np.percentile(new,10))
print(json.dumps({'minimumContrast':q,'oldMedianContrast':float(np.median(paper))}))`, BEFORE, AFTER);
  assert.ok(quality.minimumContrast >= quality.oldMedianContrast * .55, JSON.stringify(quality));

  const border = await t.eval(async () => {
    const { scanRules } = await import('./js/scanrules.js');
    const width = 180, height = 90, data = new Uint8Array(width * height * 4).fill(232);
    const stroke = (x, from, to) => {
      for (let y = from; y < to; y++) data.fill(65, (y * width + x) * 4, (y * width + x) * 4 + 3);
    };
    stroke(147, 24, height);
    stroke(80, 24, 61);
    const under = scanRules({ width, height, data }, { x0: 20, x1: 145, y0: 24, y1: 60 }, 2);
    return { outside: under?.(147, 42) || 0, inside: under?.(80, 42) || 0 };
  });
  assert.ok(border.outside > 120 && border.inside < 8, JSON.stringify(border));
};
