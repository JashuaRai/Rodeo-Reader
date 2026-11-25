import assert from 'node:assert/strict';
import { TMP } from '../tmp.mjs';
import { appRender, pdftext, py } from '../pdfcheck.mjs';

export default async ({ launch }) => {
  const file = TMP + 'stencil-scan.pdf', before = TMP + 'stencil-before.png', after = TMP + 'stencil-after.png';
  py(`import json,sys
import numpy as np
from PIL import Image,ImageDraw,ImageFont
from pikepdf import Pdf,Name,Dictionary,Stream
s=300/72
w,h=2000,1500
rng=np.random.default_rng(19)
paper=np.clip(249+rng.normal(0,3,(h//2,w//2)),0,255).astype(np.uint8)
paper[203:206,60:450]=176
mask=Image.new('1',(w,h),1)
d=ImageDraw.Draw(mask)
regular,bold=[ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial'+suffix+'.ttf',50) for suffix in ('',' Bold')]
ops=[]
for y,words,heavy in [(112,'Inspection summary and follow-up: The service crew notes the condition of',4),(125,'the panel.',0),(144,'Next steps will be listed separately.',0)]:
    x=180
    for j,word in enumerate(words.split()):
        font=bold if j<heavy else regular
        base=y*s-.007*(x-180)
        wide=font.getlength(word)
        d.text((round(x),round(base)),word,font=font,fill=0,anchor='ls')
        assumed=regular.getlength(word)*.8
        ops.append(f'BT /F 9.6 Tf 3 Tr {wide/assumed:.5f} 0 0 1 {x/s+.11:.5f} {360-base/s-.11:.5f} Tm ({word}) Tj ET')
        x+=wide+font.getlength(' ')
p=Pdf.new()
bg=Stream(p,paper.tobytes(),Type=Name.XObject,Subtype=Name.Image,Width=w//2,Height=h//2,ColorSpace=Name.DeviceGray,BitsPerComponent=8)
fg=Stream(p,mask.tobytes(),Type=Name.XObject,Subtype=Name.Image,Width=w,Height=h,ImageMask=True,BitsPerComponent=1)
page=p.add_blank_page(page_size=(480,360))
page.Resources=Dictionary(XObject=Dictionary(B=bg,M=fg),Font=Dictionary(F=Dictionary(Type=Name.Font,Subtype=Name.Type1,BaseFont=Name.Helvetica)))
page.Contents=Stream(p,('q 480 0 0 360 0 0 cm /B Do Q q 0.27 g 480 0 0 360 .11 -.11 cm /M Do Q\\n'+'\\n'.join(ops)).encode())
p.save(sys.argv[1])
print(json.dumps(True))`, file);
  const t = await launch(file);
  await t.tool('text');
  await appRender(t, 0, 300 / 72, before);
  await t.click(0, 63, 121);
  assert.ok(await t.selectText('panel.'));
  const opened = await t.eval(() => {
    const obj = window.__ls.editor.active.obj;
    return { grid: !!obj.grid, lines: obj.lines.length, weights: obj.lines[0].runs.map((r) => r.style.weight) };
  });
  assert.ok(opened.lines >= 2 && opened.weights.includes(700) && opened.weights.includes(400), JSON.stringify(opened));
  await t.type('panel. panel.');
  await t.key('Meta+Enter');
  await appRender(t, 0, 300 / 72, after);
  const stats = py(`import json,sys,numpy as np
from PIL import Image
a,b=[np.asarray(Image.open(f).convert('L')) for f in sys.argv[1:]]
region=np.s_[487:533,180:620]
old,new=a[region]<150,b[region]<150
cols=np.flatnonzero(old.any(axis=0))
split=next(i for i in range(1,len(cols)) if cols[i]-cols[i-1]>8)
left,right=int(cols[split]),int(cols[-1])
mass=float(old[:,left:right+1].sum())
added=float(new[:,right+9:].sum())
print(json.dumps(dict(relative=added/mass, retained=bool(np.array_equal(old[:,:right+1],new[:,:right+1])))))`, before, after);
  assert.ok(opened.grid, 'the new ink uses the existing 300 dpi stencil grid');
  assert.ok(stats.retained && Math.abs(stats.relative - 1) < 0.08, JSON.stringify(stats));
  const saved = TMP + 'stencil-edited.pdf';
  await t.save(saved);
  assert.match(pdftext(saved), /panel\. panel\./);
};
