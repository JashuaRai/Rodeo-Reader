// Small marks against a table rule (the reviewer's matrix, round 9): a
// period, comma, hyphen, apostrophe, colon and i at 8, 10 and 14 pt, each
// with a thin rule through it, horizontal (at the mark's height) or vertical,
// at the page's left, right, top and bottom edges and inside, printed and
// as a scan with OCR text; each erased (its pixels that differ from the
// rule alone put back to the rule; an i only its dot) and untouched. In
// normal Save and flattened, pdf.js and Poppler: every erased mark gone,
// every untouched one kept, the i kept (its stem shows). An OCR mark whose
// erase changed no pixel (all of it under the rule) isn't judged.
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { TMP } from '../tmp.mjs';
import { gsRender, qpdfCheck } from '../pdfcheck.mjs';
const assert=(c,m)=>{if(!c)throw new Error(m);};
const W=590,H=395,N=PDFName.of, marks=['.',',','-',"' ",':','i'].map(s=>s.trim()), stem=TMP+'p160_';
export default async ({launch,OUT})=>{
 const art=await PDFDocument.create(), d=await PDFDocument.create();
 const f=await art.embedFont(StandardFonts.Helvetica), df=await d.embedFont(StandardFonts.Helvetica);
 const set=(d,p,ops,res)=>{p.node.set(N('Resources'),d.context.obj(res));p.node.set(N('Contents'),d.context.register(d.context.flateStream(ops)));};
 const all=[];
 for(const size of [8,10,14]) for(const orientation of ['H','V']){
  const cases=[];
  for(const edge of ['left','right','top','bottom','inside']) for(const [j,ch] of marks.entries()){
   const width=f.widthOfTextAtSize(ch,size);
   const col=Mark=>50+j*94+Mark;
   for(const mode of ['erase','keep']){
    const m=mode==='erase'?0:1;
    let x=col(35*m), y=200-36*m;
    if(edge==='left'||edge==='right'){
     x=edge==='left'?(m?16:0.15):(W-width-(m?16:0.15));
     y=329-j*53-23*m;
    }
    if(edge==='top')y=H-.75*size-.1-20*m;
    if(edge==='bottom')y=(ch===','?size*.17:.15)+20*m;
    const pen=({'-':.31, "'":.63, ':':.41, 'i':.64}[ch] ?? .055);
    const rect=orientation==='H'
      ? [Math.max(0,x-14),y+size*pen-.3,Math.min(W,x+width+15)-Math.max(0,x-14),.78]
      : [Math.max(0,x+Math.max(.4,width*.36)-.3),Math.max(0,y-13),.70,Math.min(H,y+size+13)-Math.max(0,y-13)];
    cases.push({x,y,size,ch,edge,orientation,mode,width,rect});
   }
  }
  // Table rule painted through the glyph locations, with identical rule-only reference art.
  const rules=cases.map(o=>`0 g ${o.rect.join(' ')} re f\n`).join('');
  const text=tr=>cases.map(o=>`BT /${tr?'OF':'F'} ${o.size} Tf ${tr} Tr ${o.x} ${o.y} Td (${o.ch}) Tj ET\n`).join('');
  const printable=text(0), hidden=text(3);
  set(art,art.addPage([W,H]),rules+printable,{Font:{F:f.ref}});
  set(art,art.addPage([W,H]),rules,{});
  set(d,d.addPage([W,H]),rules+printable,{Font:{F:df.ref}});
  all.push({cases,hidden});
 }
 const raw=stem+'art.pdf';writeFileSync(raw,await art.save());
 for(const [j,{hidden}] of all.entries()){
  for(const k of [0,1]){
   const im=await d.embedPng(readFileSync(gsRender(raw,2*j+k+1,288,stem+`art-${2*j+k+1}.png`)));
   set(d,d.addPage([W,H]),`q ${W} 0 0 ${H} 0 0 cm /Img Do Q\n`+(k?'':hidden),{Font:{OF:df.ref},XObject:{Img:im.ref}});
  }
 }
 const src=stem+'in.pdf';writeFileSync(src,await d.save());
 const t=await launch(src);
 const measured=await t.eval(async ({matrix,W,H})=>{
  const {renderRegion}=await import('./js/pdfengine.js');
  const pages=window.__ls.doc.pages, count=[];
  for(const [j,cases] of matrix.entries()){
   const printed=pages[j], ocr=pages[matrix.length+2*j], ref=pages[matrix.length+2*j+1];
   const local=[];
   for(const {x,y,size,ch,mode,width,edge} of cases){
    if(mode==='keep'){local.push(null);continue;}
    const x0=Math.max(0,Math.floor((x-.6)*4)/4), y0=Math.max(0,Math.floor((H-y-size-.5)*4)/4);
    const rect={x:x0,y:y0,w:Math.min(W-x0,Math.ceil((x+width+1-x0)*4)/4),h:Math.min(H-y0,Math.ceil((H-y+size*.25-y0)*4)/4)};
    const make=(w,h)=>{const c=document.createElement('canvas');c.width=w;c.height=h;return c;};
    const [a,b]=await Promise.all([ocr,ref].map(p=>renderRegion(p.pdfPage,{scale:4,rect})));
    const g=a.getContext('2d'), dim=[0,0,a.width,a.height];
    const prev=g.getImageData(...dim), clean=b.getContext('2d').getImageData(...dim), next=g.createImageData(a.width,a.height);
    const rect2={...rect};
    let n=0, dot=0;
    for(let i=0;i<prev.data.length;i+=4){
     if(prev.data[i]===clean.data[i]) continue;
     n++;
     if(ch==='i'){
      if(rect.y+Math.floor(i/4/a.width)/4>H-y-size*.51)continue;
      dot++;
     }
     next.data.set(clean.data.subarray(i,i+4),i);
    }
    g.putImageData(next,0,0);
    ocr.layers.push({...rect,kind:'patch',id:Math.random(),canvas:a});
    // Printed control uses an opaque patch across the whole glyph, or only its dot.
    // It takes colors from the matching rule-only raster.
    if(ch==='i'){
     const h=Math.max(1,Math.floor((H-y-size*.51-rect.y)*4));
     const small=make(b.width,h);small.getContext('2d').drawImage(b,0,0);
     printed.layers.push({...rect2,h:h/4,kind:'patch',id:Math.random(),canvas:small});
    } else printed.layers.push({...rect2,kind:'patch',id:Math.random(),canvas:b});
    local.push({n,dot});
   }
   // A rule-only erase beside a word with no editing of its actual glyphs.
   count.push(local);
  }
  return count;
 },{matrix:all.map(o=>o.cases),W,H});
 let bad=0;
 for(const flat of [false,true]){
  const out=OUT+'p160_'+(flat?'flat':'save')+'.pdf';await t.save(out,flat);qpdfCheck(out);
  const result=await t.eval(async data=>{
   const {openPdf}=await import('./js/pdfengine.js');
   const pdf=await openPdf(Uint8Array.from(atob(data),ch=>ch.charCodeAt(0))), rows=[];
   for(let i=1;i<=pdf.numPages;i++)rows.push((await (await pdf.getPage(i)).getTextContent()).items.filter(z=>z.str.trim()).map(z=>[z.str,...z.transform.slice(4)]));
   await pdf.loadingTask.destroy();
   return rows;
  },readFileSync(out).toString('base64'));
  const xml=execFileSync('pdftotext',['-bbox',out,'-'],{maxBuffer:8e6}).toString();
  const pop=[...xml.matchAll(/<page [^>]*>([\s\S]*?)<\/page>/g)].map(m=>[...m[1].matchAll(/<word xMin="([^"]*)" yMin="([^"]*)" xMax="[^"]*" yMax="([^"]*)">(.*?)<\/word>/g)].map(([,x,,y,ch])=>[ch.replaceAll('&apos;',"'").replaceAll('&#39;',"'"),Number(x),H-Number(y)]));
  const issues=[];
  for(const [j,{cases}] of all.entries())for(const [k,c] of cases.entries())for(const kind of ['print','ocr']){
   const index=kind==='print'?j:all.length+j*2, n=measured[j][k]?.n;
   if(c.mode==='erase'&&kind==='ocr'&&n===0)continue;
   const expect=c.mode==='keep'||c.ch==='i';
   const match=(a,dy)=>a.some(([ch,x,y])=>ch.includes(c.ch)&&Math.abs(x-c.x)<1&&Math.abs(y+dy-c.y)<2.7);
   const js=match(result[index],0), pp=match(pop[index],c.size*.207);
   if(js!==expect||pp!==expect)issues.push({index:index+1,...c,n,expect,js,pp});
  }
   console.log(flat?'flat':'save','mismatches',issues.length,JSON.stringify(issues.slice(0,25)));
  bad+=issues.length;
 }
 assert(!bad,bad+' mark(s) read wrong');
 assert(!t.errors().length,t.errors().join('\n'));
};
