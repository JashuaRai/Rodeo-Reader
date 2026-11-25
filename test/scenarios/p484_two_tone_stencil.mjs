// A scan can use two ink shades on one stencil grid. A click keeps the grid.
import assert from 'node:assert/strict';
import { TMP } from '../tmp.mjs';
import { pdftext, py } from '../pdfcheck.mjs';

export default async ({ launch }) => {
  const file = TMP + 'two-tone.pdf';
  py(`import json,sys
from PIL import Image,ImageDraw,ImageFont
from pikepdf import Pdf,Name,Dictionary,Stream

scale=300/72
w,h=1500,600
font=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf',42)
mask=Image.new('1',(w,h),1)
draw=ImageDraw.Draw(mask)
ops=[]
for j,word in enumerate(['Panel']*12):
    x=100+j*105
    draw.text((x,300),word,font=font,fill=0,anchor='ls')
    ops.append(f'BT /F 10 Tf 3 Tr 1 0 0 1 {x/scale} 72 Tm ({word}) Tj ET')
p=Pdf.new()
bg=Image.new('L',(w//2,h//2),249)
stencil=Stream(p,mask.tobytes(),Type=Name.XObject,Subtype=Name.Image,Width=w,Height=h,ImageMask=True,BitsPerComponent=1)
paper=Stream(p,bg.tobytes(),Type=Name.XObject,Subtype=Name.Image,Width=w//2,Height=h//2,ColorSpace=Name.DeviceGray,BitsPerComponent=8)
page=p.add_blank_page(page_size=(360,144))
page.Resources=Dictionary(XObject=Dictionary(M=stencil,B=paper),Font=Dictionary(F=Dictionary(Type=Name.Font,Subtype=Name.Type1,BaseFont=Name.Helvetica)))
page.Contents=Stream(p,('q 360 0 0 144 0 0 cm /B Do Q '
    'q 0 0 224 144 re W n .28 g 360 0 0 144 0 0 cm /M Do Q '
    'q 224 0 136 144 re W n .30 g 360 0 0 144 0 0 cm /M Do Q\\n'
    +'\\n'.join(ops)).encode())
p.save(sys.argv[1])
print(json.dumps(True))`, file);
  const t = await launch(file, { dpr: 2 });
  try {
    await t.tool('text');
    await t.click(0, 36, 68);
    const grid = await t.eval(() => window.__ls.editor.active?.obj.grid);
    assert.ok(grid && Math.abs(grid.sx - 300 / 72) < 1e-6, 'the 300 dpi grid survives the second gray ink tone');
    assert.ok(await t.selectText('Panel'));
    await t.type('Site');
    await t.key('Meta+Enter');
    assert.ok(await t.eval(() => window.__ls.doc.pages[0].objects.some((o) => o.lines?.some((line) => line.runs.some((run) => run.text.includes('Site'))))), 'the typed word is committed');
    const saved = TMP + 'two-tone-edited.pdf';
    await t.save(saved);
    assert.match(pdftext(saved), /Site/);
  } finally {
    await t.close();
  }
};
