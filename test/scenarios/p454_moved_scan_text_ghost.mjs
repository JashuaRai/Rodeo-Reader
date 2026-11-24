// Recognized text edited, then moved, leaves nothing of itself on the scan (hands-on review: a
// faint image of the old line in the saved file, the specks a JPEG has around letters). A white
// page scanned as a 200 dpi JPEG, the same on gray paper with grain, and a lossless one: an edit, a
// drag of the line, Save: its old place is the paper around it, the lines beside it are as they
// were, bit for bit. Fails on ec6985c.
import { execFileSync } from 'node:child_process';
import { showPage } from './lib_editboxes.mjs';
import { py } from '../pdfcheck.mjs';
import { TMP } from '../tmp.mjs';
const PY = new URL('../.venv/bin/python', import.meta.url).pathname;
const MAKE = `
import io,sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from pikepdf import Pdf, Name, Dictionary, Stream
pdf=Pdf.new()
F=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial.ttf',30)
L=['Routine scan of the morning handoff, page 241 of the packet.','Unique lookup token: orchidscan241.','The resident was seen at 0715 and had no new concerns.','Signed by the charge nurse at the end of the shift.']
for kind in ('jpeg','grain','clean'):
    im=Image.new('L',(1700,2200),255 if kind!='grain' else 226); d=ImageDraw.Draw(im)
    for i,s in enumerate(L): d.text((180,300+i*110),s,font=F,fill=20)
    if kind=='grain':
        a=np.asarray(im,float)+np.random.default_rng(3).normal(0,4,(2200,1700)); im=Image.fromarray(np.clip(a,0,255).astype(np.uint8))
    pg=pdf.add_blank_page(page_size=(612,792))
    if kind=='clean': st=Stream(pdf,im.tobytes(),Type=Name.XObject,Subtype=Name.Image,Width=1700,Height=2200,ColorSpace=Name.DeviceGray,BitsPerComponent=8)
    else:
        b=io.BytesIO(); im.save(b,'JPEG',quality=75)
        st=Stream(pdf,b.getvalue(),Type=Name.XObject,Subtype=Name.Image,Width=1700,Height=2200,ColorSpace=Name.DeviceGray,BitsPerComponent=8,Filter=Name.DCTDecode)
    pg.Resources=Dictionary(XObject=Dictionary(I=st)); pg.Contents=Stream(pdf,b'q 612 0 0 792 0 0 cm /I Do Q')
pdf.save(sys.argv[1])`;
export default async ({ launch, OUT }) => {
  const file = TMP + 'p454.pdf', fails = [];
  execFileSync(PY, ['-I', '-c', MAKE, file]);
  const check = (what, ok, got) => { console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${JSON.stringify(got)}`); if (!ok) fails.push(what + ': ' + JSON.stringify(got)); };
  for (const n of [0, 1, 2]) {
    const t = await launch(file);
    await t.tool('text');
    await showPage(t, n);
    await t.eval(async (n) => { const j = window.__lsOcr.start([window.__ls.doc.pages[n]]); await j.promise; }, n);
    const lines = await t.eval((n) => window.__ls.doc.pages[n].ocr.lines.map((l) => [l.text, l.x, l.y, l.w, l.h]), n);
    const L = lines.find((l) => l[0].startsWith('Unique'));
    await t.idle(300);
    await t.click(n, L[1] + 20, L[2] + L[4] / 2);
    if (!(await t.selectText('orchidscan241'))) throw new Error('not opened');
    await t.type('violetscan241');
    await t.key('Escape');
    await t.tool('move');
    await t.drag(n, [[L[1] + L[3] / 2, L[2] + L[4] / 2], [L[1] + L[3] / 2 + 40, L[2] + 300]]);
    const at = await t.eval((n) => window.__ls.doc.pages[n].objects.at(-1).y, n);
    check(`page ${n + 1}: moved`, at > L[2] + 200, at);
    const out = `${OUT}p454_${n}.pdf`;
    await t.save(out);
    await t.close();
    const png = (f, k) => (execFileSync('pdftoppm', ['-r', '200', '-gray', '-f', String(n + 1), '-l', String(n + 1), '-singlefile', f, `${TMP}p454_${k}`]), `${TMP}p454_${k}.pgm`);
    const r = py(`import sys,json,numpy as np
from PIL import Image
a,b=[np.asarray(Image.open(f)).astype(int) for f in sys.argv[1:3]]
k=200/72; x,y,w,h=json.loads(sys.argv[3]); box=(slice(int((y-3)*k),int((y+h+3)*k)),slice(int((x-4)*k),int((x+w+4)*k)))
paper=b[1500:1700,200:1500]; lo,hi=int(np.percentile(paper,.02)),int(np.percentile(paper,99.98))
old=b[box]
off=lambda v:int(((v<lo-3)|(v>hi+3)).sum())
d=np.abs(a-b)>0
rows=np.ones(d.shape,bool); rows[int((y-7)*k):int((y+h+7)*k)]=False; rows[int((y+200)*k):]=False
m=a[int((y-1)*k):int((y+h+1)*k),int(x*k):int((x+w)*k)]
# the letters' shape still there: how the old place goes with the old ink
ink=(a[box]<128).astype(float); c=float(np.corrcoef(ink.ravel(),old.ravel())[0,1]) if old.std()>0 else 0.0
print(json.dumps({'paper':[lo,hi],'min':int(old.min()),'max':int(old.max()),'off':off(old),'shape':round(c,3),'others':int((d&rows).sum()),'ink':int((m<128).sum())}))`, png(file, 'a'), png(out, 'b'), JSON.stringify(L.slice(1)));
    check(`page ${n + 1}: the old place is paper`, r.off === 0, r);
    check(`page ${n + 1}: the other lines as they were`, r.others === 0, r.others);
  }
  if (fails.length) throw new Error(fails.join('\n'));
  console.log('p454 ok');
};
