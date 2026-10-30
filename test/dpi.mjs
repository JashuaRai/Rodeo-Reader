// Effective resolution of the images a saved PDF page paints: image pixels /
// placed size, in dpi (pikepdf in the test venv; form XObjects followed).
import { py } from './pdfcheck.mjs';

const WALK = `import sys,json,pikepdf
def mul(a,b): return [a[0]*b[0]+a[1]*b[2],a[0]*b[1]+a[1]*b[3],a[2]*b[0]+a[3]*b[2],a[2]*b[1]+a[3]*b[3],a[4]*b[0]+a[5]*b[2]+b[4],a[4]*b[1]+a[5]*b[3]+b[5]]
def walk(res,src,ctm,out,depth=0):
  stack=[]
  for ops,op in pikepdf.parse_content_stream(src):
    o=str(op)
    if o=='q': stack.append(ctm)
    elif o=='Q': ctm=stack.pop() if stack else ctm
    elif o=='cm': ctm=mul([float(v) for v in ops],ctm)
    elif o=='Do':
      xo=res.get('/XObject',{}).get(str(ops[0]))
      if xo is None: continue
      if xo.get('/Subtype')=='/Image':
        sx=(ctm[0]**2+ctm[1]**2)**.5; sy=(ctm[2]**2+ctm[3]**2)**.5; w,h=int(xo.Width),int(xo.Height)
        out.append({'px':[w,h],'pt':[sx,sy],'dpi':min(w/sx*72,h/sy*72)})
      elif xo.get('/Subtype')=='/Form' and depth<6:
        walk(xo.get('/Resources',{}),xo,mul([float(v) for v in xo.get('/Matrix',[1,0,0,1,0,0])],ctm),out,depth+1)
pdf=pikepdf.open(sys.argv[1]); pg=pdf.pages[int(sys.argv[2])-1]; out=[]
walk(pg.obj.get('/Resources',{}),pg,[1,0,0,1,0,0],out)
print(json.dumps({'mbox':[float(v) for v in pg.mediabox],'images':out}))`;

export const placedImages = (pdf, page = 1) => py(WALK, pdf, String(page));
// images in `pdf` that `base` doesn't have (the edit's overlays)
export function newImages(pdf, base) {
  const key = (i) => i.px.join() + '@' + i.pt.map((v) => v.toFixed(2)).join();
  const old = new Set(placedImages(base).images.map(key));
  return placedImages(pdf).images.filter((i) => !old.has(key(i)));
}
