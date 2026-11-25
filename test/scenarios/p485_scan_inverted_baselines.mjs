// An OCR artifact over a valid line must not make that line's raster edit disappear.
import assert from 'node:assert/strict';
import { TMP } from '../tmp.mjs';
import { appRender, pdftext, py } from '../pdfcheck.mjs';

export default async ({ launch }) => {
  const file = TMP + 'reversed-scan.pdf';
  py(`import json,sys
from PIL import Image,ImageDraw,ImageFont
from pikepdf import Pdf,Name,Dictionary,Stream

w,h=1250,600
s=300/72
ink=Image.new('1',(w,h),1)
draw=ImageDraw.Draw(ink)
font=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf',38)
draw.text((158,275),'Project Encounter',font=font,fill=0,anchor='ls')
draw.text((158,332),'A short row below the heading',font=font,fill=0,anchor='ls')
paper=Image.new('L',(w//2,h//2),253)
p=Pdf.new()
m=Stream(p,ink.tobytes(),Type=Name.XObject,Subtype=Name.Image,Width=w,Height=h,ImageMask=True,BitsPerComponent=1)
b=Stream(p,paper.tobytes(),Type=Name.XObject,Subtype=Name.Image,Width=w//2,Height=h//2,ColorSpace=Name.DeviceGray,BitsPerComponent=8)
page=p.add_blank_page(page_size=(300,144))
page.Resources=Dictionary(XObject=Dictionary(M=m,B=b),Font=Dictionary(F=Dictionary(Type=Name.Font,Subtype=Name.Type1,BaseFont=Name.Helvetica)))
page.Contents=Stream(p,b'q 300 0 0 144 0 0 cm /B Do Q q .29 g 300 0 0 144 0 0 cm /M Do Q BT /F 8.1 Tf 3 Tr 6 0 0 1 52.38 84.64 Tm (I) Tj ET BT /F 8.1 Tf 3 Tr 1.13 0 0 1 37.98 78 Tm (Project Encounter) Tj ET')
p.save(sys.argv[1])
print(json.dumps(True))`, file);
  const t = await launch(file);
  try {
    await t.tool('text');
    const before = TMP + 'reversed-before.png', after = TMP + 'reversed-after.png';
    await appRender(t, 0, 300 / 72, before);
    await t.click(0, 46, 63);
    const opened = await t.eval(() => {
      const obj = window.__ls.editor.active?.obj;
      return obj && { count: obj.lines.length, lead: obj.lineHeight };
    });
    assert.ok(opened?.lead > 0 && opened.count === 1, 'the printed line opens on its own with positive leading: ' + JSON.stringify(opened));
    assert.ok(await t.selectText('Encounter'));
    await t.win.keyboard.press('ArrowRight');
    await t.type(' insert test');
    await t.key('Meta+Enter');
    await appRender(t, 0, 300 / 72, after);
    const newInk = py(`import json,sys
import numpy as np
from PIL import Image
p,q=[np.asarray(Image.open(f).convert('L'))[237:287,490:740] for f in sys.argv[1:]]
print(json.dumps(int(((p>230)&(q<130)).sum())))`, before, after);
    assert.ok(newInk > 100, 'the new text has visible ink beside the heading');
    const saved = TMP + 'reversed-edited.pdf';
    await t.save(saved);
    assert.match(pdftext(saved), /insert test/);
  } finally {
    await t.close();
  }
};
